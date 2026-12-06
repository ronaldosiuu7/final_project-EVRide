"""Upload và tải file nhị phân (ảnh giấy tờ, bảo trì, sự cố)."""

from __future__ import annotations

import hashlib
import struct
import uuid
import zlib
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.routing import get_route_path

from app.core.dependencies import get_current_user
from app.core.responses import make_response
from app.database import get_db
from app.models import FileAttachment, StoredFile, User, UserDocument

from app.models import Rental, SupportTicket
router = APIRouter(tags=["Files"])

BACKEND_DIR = Path(__file__).resolve().parents[3]
UPLOAD_DIR = BACKEND_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
CONTENT_TYPE_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MiB (theo contract mục 2 và CHECK constraint)
MAX_UPLOAD_REQUEST_BYTES = MAX_FILE_SIZE + 256 * 1024  # 10 MiB file + tối đa 256 KiB multipart overhead
UPLOAD_CHUNK_SIZE = 1024 * 1024  # Đọc từng 1 MiB để tránh nạp body quá lớn vào RAM
MAX_ORIGINAL_FILENAME_LEN = 255
MAX_IMAGE_DIMENSION = 16384
MAX_IMAGE_PIXELS = 40_000_000
MAX_PNG_DECOMPRESSED_BYTES = 64 * 1024 * 1024  # Chống PNG decompression bomb

_PNG_COLOR_CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
_PNG_VALID_BIT_DEPTHS = {
    0: {1, 2, 4, 8, 16},
    2: {8, 16},
    3: {1, 2, 4, 8},
    4: {8, 16},
    6: {8, 16},
}
_ADAM7_PASSES = (
    (0, 0, 8, 8),
    (4, 0, 8, 8),
    (0, 4, 4, 8),
    (2, 0, 4, 4),
    (0, 2, 2, 4),
    (1, 0, 2, 2),
    (0, 1, 1, 2),
)
_JPEG_SOF_MARKERS = frozenset({
    0xC0, 0xC1, 0xC2, 0xC3,
    0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB,
    0xCD, 0xCE, 0xCF,
})


class _UploadBodyTooLarge(Exception):
    """Ngắt sớm luồng nhận ASGI khi request upload vượt giới hạn trước khi spool multipart."""


class UploadSizeLimitMiddleware:
    """Pure ASGI middleware chặn request upload quá khổ ngay trong quá trình nhận dữ liệu."""

    def __init__(
        self,
        app,
        *,
        upload_path: str = "/api/v1/files/upload",
        max_body_bytes: int = MAX_UPLOAD_REQUEST_BYTES,
    ) -> None:
        self.app = app
        self.upload_path = upload_path
        self.max_body_bytes = max_body_bytes

    async def _send_413(self, scope, receive, send) -> None:
        response = JSONResponse(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            content={
                "error": {
                    "code": "FILE_TOO_LARGE",
                    "message": "Kích thước file phải từ 1 byte đến tối đa 10 MiB.",
                },
                "meta": make_response(None)["meta"],
            },
            headers={"Cache-Control": "no-store"},
        )
        await response(scope, receive, send)

    async def __call__(self, scope, receive, send):
        if (
            scope.get("type") != "http"
            or scope.get("method", "").upper() != "POST"
            or get_route_path(scope) != self.upload_path
        ):
            await self.app(scope, receive, send)
            return

        for raw_name, raw_value in scope.get("headers") or ():
            if raw_name.lower() == b"content-length":
                try:
                    content_length = int(raw_value.decode("ascii").strip())
                except (ValueError, UnicodeDecodeError):
                    content_length = None
                if content_length is not None and content_length > self.max_body_bytes:
                    await self._send_413(scope, receive, send)
                    return
                break

        received_bytes = 0
        too_large = False
        response_started = False

        async def limited_receive():
            nonlocal received_bytes, too_large
            message = await receive()
            if message.get("type") == "http.request":
                body = message.get("body", b"")
                received_bytes += len(body)
                if received_bytes > self.max_body_bytes:
                    too_large = True
                    raise _UploadBodyTooLarge()
            return message

        async def tracked_send(message):
            nonlocal response_started
            # FastAPI có thể bắt lỗi từ MultiPartParser và chuyển thành HTTP 400;
            # chặn phản hồi 400 đó để middleware trả đúng 413 FILE_TOO_LARGE.
            if too_large:
                return
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _UploadBodyTooLarge:
            pass

        if too_large and not response_started:
            await self._send_413(scope, receive, send)


def _valid_dimensions(width: int, height: int) -> bool:
    return (
        1 <= width <= MAX_IMAGE_DIMENSION
        and 1 <= height <= MAX_IMAGE_DIMENSION
        and width * height <= MAX_IMAGE_PIXELS
    )


def _png_expected_decompressed_size(
    width: int, height: int, channels: int, bit_depth: int, interlace: int
) -> int:
    if interlace == 0:
        row_bytes = (width * channels * bit_depth + 7) // 8
        return height * (1 + row_bytes)
    total = 0
    for x0, y0, dx, dy in _ADAM7_PASSES:
        pass_w = (width - x0 + dx - 1) // dx if width > x0 else 0
        pass_h = (height - y0 + dy - 1) // dy if height > y0 else 0
        if pass_w > 0 and pass_h > 0:
            row_bytes = (pass_w * channels * bit_depth + 7) // 8
            total += pass_h * (1 + row_bytes)
    return total


def _is_valid_png(data: bytes | bytearray) -> bool:
    view = memoryview(data)
    total_len = len(view)
    if total_len < 33 or view[:8] != b"\x89PNG\r\n\x1a\n":
        return False

    offset = 8
    expected_bytes: int | None = None
    seen_idat = False
    decompressor = zlib.decompressobj()
    total_decompressed = 0

    while offset + 12 <= total_len:
        length = int.from_bytes(view[offset : offset + 4], "big")
        chunk_type = bytes(view[offset + 4 : offset + 8])
        data_start = offset + 8
        data_end = data_start + length
        crc_end = data_end + 4
        if crc_end > total_len:
            return False

        expected_crc = int.from_bytes(view[data_end:crc_end], "big")
        actual_crc = zlib.crc32(view[offset + 4 : data_end]) & 0xFFFFFFFF
        if actual_crc != expected_crc:
            return False

        if offset == 8:
            if chunk_type != b"IHDR" or length != 13:
                return False
            width, height, bit_depth, color_type, comp, flt, interlace = struct.unpack(
                ">IIBBBBB", view[data_start:data_end]
            )
            if (
                not _valid_dimensions(width, height)
                or color_type not in _PNG_VALID_BIT_DEPTHS
                or bit_depth not in _PNG_VALID_BIT_DEPTHS[color_type]
                or comp != 0
                or flt != 0
                or interlace not in (0, 1)
            ):
                return False
            expected_bytes = _png_expected_decompressed_size(
                width, height, _PNG_COLOR_CHANNELS[color_type], bit_depth, interlace
            )
            if expected_bytes > MAX_PNG_DECOMPRESSED_BYTES:
                return False
        elif chunk_type == b"IDAT":
            if expected_bytes is None:
                return False
            seen_idat = True
            remaining = expected_bytes - total_decompressed
            try:
                out = decompressor.decompress(view[data_start:data_end], remaining + 1)
            except zlib.error:
                return False
            total_decompressed += len(out)
            if total_decompressed > expected_bytes or decompressor.unconsumed_tail:
                return False
        elif chunk_type == b"IEND":
            if length != 0 or not seen_idat or expected_bytes is None:
                return False
            try:
                tail = decompressor.flush()
            except zlib.error:
                return False
            total_decompressed += len(tail)
            return decompressor.eof and total_decompressed == expected_bytes

        offset = crc_end

    return False


def _is_valid_jpeg(data: bytes | bytearray) -> bool:
    view = memoryview(data)
    total_len = len(view)
    if total_len < 4 or view[:2] != b"\xff\xd8":
        return False

    offset = 2
    has_sof = False
    has_sos = False

    while offset < total_len:
        if view[offset] != 0xFF:
            return False
        while offset < total_len and view[offset] == 0xFF:
            offset += 1
        if offset >= total_len:
            return False

        marker = view[offset]
        offset += 1

        if marker == 0xD9:  # EOI
            return has_sof and has_sos
        if marker in (0x00, 0xD8):
            return False
        if marker == 0x01 or 0xD0 <= marker <= 0xD7:  # TEM / RSTn
            continue

        if offset + 2 > total_len:
            return False
        seg_len = int.from_bytes(view[offset : offset + 2], "big")
        if seg_len < 2 or offset + seg_len > total_len:
            return False

        if marker in _JPEG_SOF_MARKERS:
            if seg_len < 8:
                return False
            precision, height, width, components = struct.unpack(
                ">BHHB", view[offset + 2 : offset + 8]
            )
            if (
                precision not in (8, 12, 16)
                or not _valid_dimensions(width, height)
                or not 1 <= components <= 4
                or seg_len != 8 + 3 * components
            ):
                return False
            has_sof = True

        offset += seg_len

        if marker == 0xDA:  # SOS -> quét dữ liệu nén cho tới marker tiếp theo
            has_sos = True
            scan_pos = offset
            found_marker = False
            while scan_pos < total_len:
                ff_pos = data.find(b"\xff", scan_pos)
                if ff_pos == -1:
                    return False
                idx = ff_pos + 1
                while idx < total_len and view[idx] == 0xFF:
                    idx += 1
                if idx >= total_len:
                    return False
                next_byte = view[idx]
                if next_byte == 0x00 or 0xD0 <= next_byte <= 0xD7:
                    scan_pos = idx + 1
                    continue
                offset = idx - 1
                found_marker = True
                break
            if not found_marker:
                return False

    return False


def _is_valid_webp(data: bytes | bytearray) -> bool:
    view = memoryview(data)
    total_len = len(view)
    if total_len < 20 or view[:4] != b"RIFF" or view[8:12] != b"WEBP":
        return False

    riff_size = int.from_bytes(view[4:8], "little")
    end = 8 + riff_size
    if riff_size < 12 or end > total_len:
        return False

    offset = 12
    has_vp8x = False
    has_image_data = False

    while offset < end:
        if offset + 8 > end:
            return False
        fourcc = bytes(view[offset : offset + 4])
        chunk_size = int.from_bytes(view[offset + 4 : offset + 8], "little")
        chunk_start = offset + 8
        chunk_end = chunk_start + chunk_size
        padded_end = chunk_end + (chunk_size & 1)
        if chunk_end > end or padded_end > end:
            return False

        if fourcc == b"VP8 ":
            if (
                chunk_size < 10
                or (view[chunk_start] & 1) != 0
                or view[chunk_start + 3 : chunk_start + 6] != b"\x9d\x01\x2a"
            ):
                return False
            width = int.from_bytes(view[chunk_start + 6 : chunk_start + 8], "little") & 0x3FFF
            height = int.from_bytes(view[chunk_start + 8 : chunk_start + 10], "little") & 0x3FFF
            if not _valid_dimensions(width, height):
                return False
            has_image_data = True
        elif fourcc == b"VP8L":
            if chunk_size < 5 or view[chunk_start] != 0x2F:
                return False
            bits = int.from_bytes(view[chunk_start + 1 : chunk_start + 5], "little")
            width = (bits & 0x3FFF) + 1
            height = ((bits >> 14) & 0x3FFF) + 1
            if not _valid_dimensions(width, height):
                return False
            has_image_data = True
        elif fourcc == b"VP8X":
            if chunk_size != 10:
                return False
            width = int.from_bytes(view[chunk_start + 4 : chunk_start + 7], "little") + 1
            height = int.from_bytes(view[chunk_start + 7 : chunk_start + 10], "little") + 1
            if not _valid_dimensions(width, height):
                return False
            has_vp8x = True
        elif fourcc == b"ANMF" and has_vp8x:
            if chunk_size < 16:
                return False
            has_image_data = True

        offset = padded_end

    return has_image_data


def _detect_image_content_type(data: bytes | bytearray) -> str | None:
    """Xác định định dạng và kiểm tra ảnh hoàn chỉnh, đọc được trong giới hạn tài nguyên."""
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg" if _is_valid_jpeg(data) else None
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png" if _is_valid_png(data) else None
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp" if _is_valid_webp(data) else None
    return None


def _sanitize_original_filename(raw_filename: str | None, fallback: str) -> str:
    """Làm sạch tên file gốc và cắt tối đa 255 ký tự (giữ phần mở rộng)."""
    if not raw_filename:
        return fallback
    basename = Path(raw_filename.replace("\\", "/")).name
    cleaned = "".join(ch for ch in basename if ord(ch) >= 32 and ord(ch) != 127).strip()
    if not cleaned or cleaned in {".", ".."}:
        return fallback
    if len(cleaned) <= MAX_ORIGINAL_FILENAME_LEN:
        return cleaned
    suffix = Path(cleaned).suffix
    if suffix and len(suffix) < MAX_ORIGINAL_FILENAME_LEN:
        stem = cleaned[: -len(suffix)]
        return f"{stem[: MAX_ORIGINAL_FILENAME_LEN - len(suffix)]}{suffix}"
    return cleaned[:MAX_ORIGINAL_FILENAME_LEN]


@router.post("/files/upload", status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Tải file ảnh lên hệ thống (CCCD, ảnh xe, hóa đơn...).
    - Kiểm tra định dạng (JPEG, PNG, WebP).
    - Giới hạn tối đa 10 MiB.
    - Tính sha256 và lưu vào kho lưu trữ nội bộ.
    - Tạo bản ghi StoredFile trạng thái READY.
    """
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail={
                "code": "UNSUPPORTED_MEDIA_TYPE",
                "message": "Chỉ chấp nhận file ảnh định dạng JPEG, PNG hoặc WebP.",
            },
        )

    chunks = bytearray()
    hasher = hashlib.sha256()
    size = 0
    while True:
        chunk = await file.read(UPLOAD_CHUNK_SIZE)
        if not chunk:
            break
        size += len(chunk)
        if size > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail={
                    "code": "FILE_TOO_LARGE",
                    "message": "Kích thước file phải từ 1 byte đến tối đa 10 MiB.",
                },
            )
        chunks.extend(chunk)
        hasher.update(chunk)

    if size < 1:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={
                "code": "FILE_TOO_LARGE",
                "message": "Kích thước file phải từ 1 byte đến tối đa 10 MiB.",
            },
        )

    detected_content_type = _detect_image_content_type(chunks)
    if detected_content_type is None or detected_content_type != file.content_type:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail={
                "code": "UNSUPPORTED_MEDIA_TYPE",
                "message": "Nội dung tệp không phải ảnh JPEG, PNG hoặc WebP hợp lệ.",
            },
        )

    sha256_hash = hasher.hexdigest()

    # Sinh tên file duy nhất dựa trên định dạng đã xác thực
    ext = CONTENT_TYPE_TO_EXT[detected_content_type]
    unique_filename = f"{uuid.uuid4().hex}{ext}"
    original_filename = _sanitize_original_filename(file.filename, unique_filename)
    file_path = UPLOAD_DIR / unique_filename

    # Ghi trực tiếp buffer chunks ra đĩa rồi giải phóng bộ nhớ ngay trước bước DB
    with open(file_path, "wb") as f:
        f.write(chunks)
    chunks.clear()

    # Lưu metadata vào DB; chỉ dọn file vật lý nếu transaction chưa commit thành công.
    committed = False
    try:
        stored_file = StoredFile(
            object_key=f"uploads/{unique_filename}",
            original_filename=original_filename,
            content_type=detected_content_type,
            size_bytes=size,
            sha256=sha256_hash,
            status="READY",
            uploaded_by=current_user.id,
            verified_at=datetime.now(timezone.utc),
        )
        db.add(stored_file)
        db.commit()
        committed = True
    except Exception:
        if not committed:
            db.rollback()
            file_path.unlink(missing_ok=True)
        raise

    db.refresh(stored_file)

    return make_response(
        {
            "file_id": str(stored_file.id),
            "original_filename": stored_file.original_filename,
            "content_type": stored_file.content_type,
            "size_bytes": stored_file.size_bytes,
            "sha256": stored_file.sha256,
            "status": stored_file.status,
        },
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/files/{file_id}/download")
def download_file(
    file_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Tải file riêng tư.
    Chỉ người tải lên, chủ sở hữu giấy tờ được gắn file, hoặc STAFF/MANAGER mới được xem.
    """
    stored_file = db.get(StoredFile, file_id)
    if stored_file is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "File không tồn tại."},
        )

    # Kiểm tra phân quyền bảo mật:
    # 1. STAFF hoặc MANAGER được xem
    is_staff_or_manager = current_user.role in ("STAFF", "MANAGER")
    # 2. Người upload trực tiếp
    is_uploader = stored_file.uploaded_by == current_user.id
    # 3. Chủ sở hữu tài liệu hoặc chủ sở hữu ticket được đính kèm file
    is_document_owner = False
    is_ticket_owner = False

    # Phải truy vấn attachment TRƯỚC khi kiểm tra
    attachment = db.scalars(
        select(FileAttachment).where(FileAttachment.file_id == stored_file.id)
    ).first()

    if attachment:
        if attachment.user_document_id is not None:
            doc = db.get(UserDocument, attachment.user_document_id)
            if doc and doc.user_id == current_user.id:
                is_document_owner = True

        if attachment.support_ticket_id is not None:
            ticket = db.get(SupportTicket, attachment.support_ticket_id)
            if (
                ticket is not None
                and ticket.check_cycle is None
                and ticket.rental_id is not None
            ):
                rental = db.get(Rental, ticket.rental_id)
                if rental is not None and rental.customer_id == current_user.id:
                    is_ticket_owner = True

    if not (is_staff_or_manager or is_uploader or is_document_owner or is_ticket_owner):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "File không tồn tại."},
        )

    # Đọc file từ đĩa (đảm bảo luôn nằm trong UPLOAD_DIR)
    file_path = (BACKEND_DIR / stored_file.object_key).resolve()
    if not file_path.is_relative_to(UPLOAD_DIR.resolve()) or not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "File vật lý không tìm thấy trên hệ thống lưu trữ."},
        )

    return FileResponse(
        path=file_path,
        media_type=stored_file.content_type,
        filename=stored_file.original_filename,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )

