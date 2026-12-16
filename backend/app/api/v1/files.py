"""Upload và tải file nhị phân (ảnh giấy tờ, bảo trì, sự cố)."""

from __future__ import annotations

import hashlib
import io
import struct
import zlib

from fastapi import APIRouter, Depends, File, Request, UploadFile, status
from fastapi.responses import FileResponse
from PIL import Image, ImageFile, UnidentifiedImageError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.dependencies import get_current_user
from app.core.errors import ServiceError
from app.core.middleware import (
    MAX_FILE_SIZE,
    MAX_UPLOAD_REQUEST_BYTES,
    UploadSizeLimitMiddleware,  # backward-compat for tests
)
from app.core.rate_limit import enforce_user_rate_limit, env_int
from app.core.responses import make_response
from app.core.validation import PathID, SafeAPIRoute
from app.database import get_db
from app.models import User
from app.services import files as files_service

router = APIRouter(tags=["Files"], route_class=SafeAPIRoute)

# Giữ alias tương thích ngược cho unit test gọi trực tiếp
_sanitize_original_filename = files_service.sanitize_original_filename

ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
ALLOWED_PIL_FORMATS = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
}
UPLOAD_CHUNK_SIZE = 1024 * 1024  # Đọc từng 1 MiB để tránh nạp body quá lớn vào RAM
MAX_IMAGE_DIMENSION = 8192
MAX_IMAGE_PIXELS = 16_000_000  # 16 MP: giới hạn tài nguyên giải mã (chống decompression bomb)

Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
ImageFile.LOAD_TRUNCATED_IMAGES = False


class _MemoryViewStream(io.RawIOBase):
    """Stream chỉ đọc zero-copy bọc trên bytearray/bytes để Pillow không tạo bản sao thứ hai trong RAM."""

    def __init__(self, data: bytes | bytearray) -> None:
        self._view = memoryview(data)
        self._pos = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self._pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            new_pos = offset
        elif whence == io.SEEK_CUR:
            new_pos = self._pos + offset
        elif whence == io.SEEK_END:
            new_pos = len(self._view) + offset
        else:
            raise ValueError("Invalid whence")
        if new_pos < 0:
            raise ValueError("Negative seek position")
        self._pos = new_pos
        return self._pos

    def readinto(self, b) -> int:
        if self._pos >= len(self._view):
            return 0
        count = min(len(b), len(self._view) - self._pos)
        b[:count] = self._view[self._pos : self._pos + count]
        self._pos += count
        return count


def _valid_dimensions(width: int, height: int) -> bool:
    return (
        1 <= width <= MAX_IMAGE_DIMENSION
        and 1 <= height <= MAX_IMAGE_DIMENSION
        and width * height <= MAX_IMAGE_PIXELS
    )


_JPEG_SOF_MARKERS = frozenset({
    0xC0, 0xC1, 0xC2, 0xC3,
    0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB,
    0xCD, 0xCE, 0xCF,
})


def _has_complete_png_chunks(data: bytes | bytearray) -> bool:
    """Kiểm tra trước header/kích thước IHDR, cấu trúc chunk + CRC32 và IEND (không gọi decoder)."""
    view = memoryview(data)
    total_len = len(view)
    if total_len < 33 or view[:8] != b"\x89PNG\r\n\x1a\n":
        return False

    offset = 8
    seen_idat = False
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
            width, height = struct.unpack(">II", view[data_start : data_start + 8])
            if not _valid_dimensions(width, height):
                return False
        if chunk_type in (b"acTL", b"fcTL", b"fdAT"):
            return False
        if chunk_type == b"IDAT":
            seen_idat = True
        elif chunk_type == b"IEND":
            return length == 0 and seen_idat

        offset = crc_end

    return False


def _has_valid_webp_header(data: bytes | bytearray) -> bool:
    """Đọc kích thước và cờ ảnh động từ header WebP trước khi khởi tạo libwebp/Image.open()."""
    view = memoryview(data)
    total_len = len(view)
    if total_len < 20 or view[:4] != b"RIFF" or view[8:12] != b"WEBP":
        return False

    riff_size = int.from_bytes(view[4:8], "little")
    end = 8 + riff_size
    if riff_size < 12 or end > total_len:
        return False

    offset = 12
    has_image_chunk = False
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

        if fourcc in (b"ANIM", b"ANMF"):
            return False
        if fourcc == b"VP8X":
            if chunk_size != 10 or (view[chunk_start] & 0x02) != 0:
                return False
            width = int.from_bytes(view[chunk_start + 4 : chunk_start + 7], "little") + 1
            height = int.from_bytes(view[chunk_start + 7 : chunk_start + 10], "little") + 1
            if not _valid_dimensions(width, height):
                return False
        elif fourcc == b"VP8 ":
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
            has_image_chunk = True
        elif fourcc == b"VP8L":
            if chunk_size < 5 or view[chunk_start] != 0x2F:
                return False
            bits = int.from_bytes(view[chunk_start + 1 : chunk_start + 5], "little")
            width = (bits & 0x3FFF) + 1
            height = ((bits >> 14) & 0x3FFF) + 1
            if not _valid_dimensions(width, height):
                return False
            has_image_chunk = True

        offset = padded_end

    return has_image_chunk


def _has_valid_jpeg_header(data: bytes | bytearray) -> bool:
    """Đọc kích thước SOF từ header JPEG trước khi gọi Image.open()."""
    view = memoryview(data)
    total_len = len(view)
    if total_len < 4 or view[:2] != b"\xff\xd8":
        return False

    offset = 2
    while offset < total_len:
        if view[offset] != 0xFF:
            return False
        while offset < total_len and view[offset] == 0xFF:
            offset += 1
        if offset >= total_len:
            return False

        marker = view[offset]
        offset += 1
        if marker in (0x00, 0xD8, 0xD9):
            return False
        if marker == 0x01 or 0xD0 <= marker <= 0xD7:
            continue
        if offset + 2 > total_len:
            return False
        seg_len = int.from_bytes(view[offset : offset + 2], "big")
        if seg_len < 2 or offset + seg_len > total_len:
            return False

        if marker in _JPEG_SOF_MARKERS:
            if seg_len < 8:
                return False
            height, width = struct.unpack(">HH", view[offset + 3 : offset + 7])
            return _valid_dimensions(width, height)
        if marker == 0xDA:  # Đã tới SOS mà chưa thấy SOF
            return False

        offset += seg_len

    return False


def _prevalidate_image_header(data: bytes | bytearray) -> str | None:
    """Kiểm tra chữ ký và kích thước header trước khi khởi tạo bất kỳ bộ giải mã C nào."""
    if len(data) < 12:
        return None
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP" if _has_valid_webp_header(data) else None
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG" if _has_complete_png_chunks(data) else None
    if data[:3] == b"\xff\xd8\xff":
        return "JPEG" if _has_valid_jpeg_header(data) else None
    return None


def _detect_image_content_type(data: bytes | bytearray) -> str | None:
    """Giải mã và xác thực ảnh tĩnh JPEG/PNG/WebP bằng Pillow sau khi đã chặn kích thước từ header."""
    expected_fmt = _prevalidate_image_header(data)
    if expected_fmt is None:
        return None
    try:
        with Image.open(
            io.BufferedReader(_MemoryViewStream(data)),
            formats=(expected_fmt,),
        ) as probe:
            fmt = probe.format
            if fmt != expected_fmt or fmt not in ALLOWED_PIL_FORMATS:
                return None
            width, height = probe.size
            if not _valid_dimensions(width, height):
                return None
            if getattr(probe, "is_animated", False) or getattr(probe, "n_frames", 1) != 1:
                return None
            if fmt == "PNG":
                probe.verify()

        # Mở lại và ép Pillow giải mã toàn bộ pixel ảnh tĩnh (libjpeg / zlib / libwebp)
        with Image.open(
            io.BufferedReader(_MemoryViewStream(data)),
            formats=(expected_fmt,),
        ) as img:
            if getattr(img, "is_animated", False) or getattr(img, "n_frames", 1) != 1:
                return None
            img.load()

        return ALLOWED_PIL_FORMATS[fmt]
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        OSError,
        SyntaxError,
        ValueError,
        EOFError,
    ):
        return None


@router.post("/files/upload", status_code=status.HTTP_201_CREATED)
async def upload_file(
    request: Request,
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
    enforce_user_rate_limit(
        request,
        current_user.id,
        scope="file_upload",
        max_requests=env_int("UPLOAD_RATE_LIMIT_MAX_ATTEMPTS", 20),
        window_seconds=env_int("UPLOAD_RATE_LIMIT_WINDOW_SECONDS", 60),
        message="Bạn tải tệp lên quá nhiều lần. Vui lòng thử lại sau.",
        dimensions=("pair", "user", "ip"),
    )
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise ServiceError(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "UNSUPPORTED_MEDIA_TYPE",
            "Chỉ chấp nhận file ảnh định dạng JPEG, PNG hoặc WebP.",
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
            raise ServiceError(
                status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                "FILE_TOO_LARGE",
                "Kích thước file phải từ 1 byte đến tối đa 10 MiB.",
            )
        chunks.extend(chunk)
        hasher.update(chunk)

    if size < 1:
        raise ServiceError(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            "FILE_TOO_LARGE",
            "Kích thước file phải từ 1 byte đến tối đa 10 MiB.",
        )

    # Giải mã kiểm tra ảnh ngoài event loop để tránh nghẽn worker
    detected_content_type = await run_in_threadpool(_detect_image_content_type, chunks)
    if detected_content_type is None or detected_content_type != file.content_type:
        raise ServiceError(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "UNSUPPORTED_MEDIA_TYPE",
            "Nội dung tệp không phải ảnh JPEG, PNG hoặc WebP hợp lệ.",
        )

    sha256_hash = hasher.hexdigest()

    # Ghi file ra đĩa và lưu metadata ngoài event loop; xóa file vật lý nếu ghi đĩa hoặc commit lỗi.
    stored_file = await run_in_threadpool(
        files_service.persist_upload,
        db,
        current_user,
        chunks=chunks,
        detected_content_type=detected_content_type,
        size=size,
        sha256=sha256_hash,
        raw_filename=file.filename,
    )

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
    file_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Tải file riêng tư.
    Chỉ người tải lên, chủ sở hữu giấy tờ được gắn file, hoặc STAFF/MANAGER mới được xem.
    """
    target = files_service.resolve_download(db, current_user, file_id)
    return FileResponse(
        path=target.path,
        media_type=target.media_type,
        filename=target.filename,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )
