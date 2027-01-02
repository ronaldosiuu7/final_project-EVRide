"""Nghiệp vụ lưu trữ file nhị phân và phân quyền tải file riêng tư."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.errors import ServiceError
from app.models import FileAttachment, Rental, StoredFile, SupportTicket, User, UserDocument

BACKEND_DIR = Path(__file__).resolve().parents[2]
UPLOAD_DIR = BACKEND_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

CONTENT_TYPE_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
MAX_ORIGINAL_FILENAME_LEN = 255


@dataclass(frozen=True)
class DownloadTarget:
    """Thông tin file đã được kiểm quyền và xác nhận tồn tại trong UPLOAD_DIR."""

    path: Path
    media_type: str
    filename: str


def sanitize_original_filename(raw_filename: str | None, fallback: str) -> str:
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


def _write_bytes_to_path(file_path: Path, data: bytearray) -> None:
    with open(file_path, "wb") as f:
        f.write(data)


def persist_upload(
    db: Session,
    actor: User,
    *,
    chunks: bytearray,
    detected_content_type: str,
    size: int,
    sha256: str,
    raw_filename: str | None,
) -> StoredFile:
    """
    Hàm đồng bộ (gọi qua run_in_threadpool từ router theo SPEC-08):
    sinh tên file duy nhất, ghi file ra đĩa và lưu StoredFile trong cùng phạm vi xử lý lỗi.
    Rollback DB và xóa file vật lý nếu ghi đĩa hoặc commit gặp lỗi.
    """
    ext = CONTENT_TYPE_TO_EXT[detected_content_type]
    unique_filename = f"{uuid.uuid4().hex}{ext}"
    original_filename = sanitize_original_filename(raw_filename, unique_filename)
    file_path = UPLOAD_DIR / unique_filename

    stored_file = StoredFile(
        object_key=f"uploads/{unique_filename}",
        original_filename=original_filename,
        content_type=detected_content_type,
        size_bytes=size,
        sha256=sha256,
        status="READY",
        uploaded_by=actor.id,
        verified_at=datetime.now(timezone.utc),
    )

    committed = False
    try:
        _write_bytes_to_path(file_path, chunks)
        chunks.clear()
        db.add(stored_file)
        db.commit()
        committed = True
    except Exception:
        chunks.clear()
        if not committed:
            db.rollback()
            file_path.unlink(missing_ok=True)
        raise
    db.refresh(stored_file)
    return stored_file


def resolve_download(
    db: Session,
    actor: User,
    file_id: int,
) -> DownloadTarget:
    """
    Kiểm tra quyền tải file riêng tư, xác thực đường dẫn nằm trong UPLOAD_DIR,
    và ghi audit FILE_DOWNLOADED_BY_STAFF khi STAFF/MANAGER tải file của người khác.
    """
    stored_file = db.get(StoredFile, file_id)
    if stored_file is None:
        raise ServiceError(
            404,
            "NOT_FOUND",
            "File không tồn tại.",
        )

    # 1. STAFF hoặc MANAGER được xem
    is_staff_or_manager = actor.role in ("STAFF", "MANAGER")
    # 2. Người upload trực tiếp
    is_uploader = stored_file.uploaded_by == actor.id
    # 3. Chủ sở hữu tài liệu hoặc chủ sở hữu ticket không phải cảnh báo được đính kèm file
    is_document_owner = False
    is_ticket_owner = False

    # Phải truy vấn attachment TRƯỚC khi kiểm tra
    attachment = db.scalars(
        select(FileAttachment).where(FileAttachment.file_id == stored_file.id)
    ).first()

    if attachment:
        if attachment.user_document_id is not None:
            doc = db.get(UserDocument, attachment.user_document_id)
            if doc and doc.user_id == actor.id:
                is_document_owner = True

        if attachment.support_ticket_id is not None:
            ticket = db.get(SupportTicket, attachment.support_ticket_id)
            if (
                ticket is not None
                and ticket.check_cycle is None
                and ticket.rental_id is not None
            ):
                rental = db.get(Rental, ticket.rental_id)
                if rental is not None and rental.customer_id == actor.id:
                    is_ticket_owner = True

    if not (is_staff_or_manager or is_uploader or is_document_owner or is_ticket_owner):
        raise ServiceError(
            404,
            "NOT_FOUND",
            "File không tồn tại.",
        )

    # Đọc file từ đĩa (đảm bảo luôn nằm trong UPLOAD_DIR)
    file_path = (BACKEND_DIR / stored_file.object_key).resolve()
    if not file_path.is_relative_to(UPLOAD_DIR.resolve()) or not file_path.exists():
        raise ServiceError(
            404,
            "NOT_FOUND",
            "File vật lý không tìm thấy trên hệ thống lưu trữ.",
        )

    if is_staff_or_manager and not (is_uploader or is_document_owner):
        record_audit(
            db,
            actor_id=actor.id,
            action="FILE_DOWNLOADED_BY_STAFF",
            resource_type="STORED_FILE",
            resource_id=str(stored_file.id),
            after_data={
                "uploaded_by": str(stored_file.uploaded_by),
                "viewer_role": actor.role,
            },
        )
        db.commit()

    return DownloadTarget(
        path=file_path,
        media_type=stored_file.content_type,
        filename=stored_file.original_filename,
    )
