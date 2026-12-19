"""Nghiệp vụ nộp, xem và duyệt giấy tờ người dùng."""

from __future__ import annotations

from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.errors import ServiceError
from app.models import FileAttachment, StoredFile, User, UserDocument
from app.schemas.document import CreateDocumentRequest, DocumentOut, VerifyDocumentRequest

ALLOWED_DOCUMENT_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
LOCAL_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
MIN_BIRTH_DATE = date(1900, 1, 1)


def _validate_verification_dates(
    *,
    document_type: str,
    verified_birth_date: date | None,
    expires_on: date | None,
    local_today: date,
) -> None:
    if document_type == "CCCD":
        if verified_birth_date is None or expires_on is None:
            raise ServiceError(
                422,
                "VALIDATION_ERROR",
                "Duyệt CCCD cần có verified_birth_date và expires_on.",
            )
    if verified_birth_date is not None:
        if verified_birth_date > local_today or verified_birth_date < MIN_BIRTH_DATE:
            raise ServiceError(
                422,
                "VALIDATION_ERROR",
                "Ngày sinh xác minh không hợp lệ (không được ở tương lai).",
            )
    if expires_on is not None:
        if expires_on < local_today:
            raise ServiceError(
                422,
                "VALIDATION_ERROR",
                "Không thể duyệt giấy tờ đã hết hạn.",
            )
    if (
        verified_birth_date is not None
        and expires_on is not None
        and expires_on <= verified_birth_date
    ):
        raise ServiceError(
            422,
            "VALIDATION_ERROR",
            "Ngày hết hạn giấy tờ phải sau ngày sinh.",
        )


def list_my_documents(
    db: Session,
    actor: User,
    *,
    page: int,
    page_size: int,
) -> tuple[list[UserDocument], int]:
    """Lấy danh sách giấy tờ có phân trang của chính người dùng hiện tại."""
    base = select(UserDocument).where(UserDocument.user_id == actor.id)
    total = (
        db.scalar(
            select(func.count())
            .select_from(UserDocument)
            .where(UserDocument.user_id == actor.id)
        )
        or 0
    )

    docs = db.scalars(
        base.order_by(UserDocument.created_at.desc(), UserDocument.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(docs), total


def list_user_documents(
    db: Session,
    *,
    status_filter: str | None = "PENDING",
    document_type: str | None = None,
    user_id: int | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    """Lấy hàng đợi hồ sơ KYC dành cho STAFF/MANAGER (số giấy tờ đã che, không trả ảnh)."""
    conditions = []
    if status_filter is not None:
        conditions.append(UserDocument.verified_status == status_filter)
    if document_type is not None:
        conditions.append(UserDocument.document_type == document_type)
    if user_id is not None:
        conditions.append(UserDocument.user_id == user_id)

    total = (
        db.scalar(
            select(func.count())
            .select_from(UserDocument)
            .where(*conditions)
        )
        or 0
    )

    order_cols = (
        (UserDocument.created_at.asc(), UserDocument.id.asc())
        if status_filter == "PENDING"
        else (UserDocument.created_at.desc(), UserDocument.id.desc())
    )

    rows = db.execute(
        select(UserDocument, User.name, User.email)
        .join(User, User.id == UserDocument.user_id)
        .where(*conditions)
        .order_by(*order_cols)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    items = [
        {
            **DocumentOut.from_model(doc).model_dump(),
            "customer_name": customer_name,
            "customer_email": customer_email,
        }
        for doc, customer_name, customer_email in rows
    ]
    return items, total


def create_document(
    db: Session,
    actor: User,
    body: CreateDocumentRequest,
) -> UserDocument:
    """
    Nộp giấy tờ mới — luôn tạo bản PENDING mới và gắn ảnh mặt trước/mặt sau
    trong cùng một transaction.
    """
    if body.front_file_id == body.back_file_id:
        raise ServiceError(
            422,
            "VALIDATION_ERROR",
            "Ảnh mặt trước và mặt sau phải là hai tệp khác nhau.",
        )

    # Khóa các bản ghi StoredFile theo thứ tự ID tăng dần để tránh race condition khi đính kèm.
    file_ids = sorted((body.front_file_id, body.back_file_id))
    locked_files = {
        stored.id: stored
        for stored in db.scalars(
            select(StoredFile)
            .where(StoredFile.id.in_(file_ids))
            .order_by(StoredFile.id)
            .with_for_update()
        ).all()
    }

    # 1. Kiểm tra file ảnh mặt trước (bắt buộc, đúng chủ sở hữu và định dạng ảnh)
    front_file = locked_files.get(body.front_file_id)
    if (
        front_file is None
        or front_file.status != "READY"
        or front_file.uploaded_by != actor.id
        or front_file.content_type not in ALLOWED_DOCUMENT_IMAGE_TYPES
    ):
        raise ServiceError(
            422,
            "VALIDATION_ERROR",
            "Ảnh mặt trước (front_file_id) không hợp lệ hoặc chưa sẵn sàng.",
        )

    # 2. Kiểm tra file ảnh mặt sau (bắt buộc, đúng chủ sở hữu và định dạng ảnh)
    back_file = locked_files.get(body.back_file_id)
    if (
        back_file is None
        or back_file.status != "READY"
        or back_file.uploaded_by != actor.id
        or back_file.content_type not in ALLOWED_DOCUMENT_IMAGE_TYPES
    ):
        raise ServiceError(
            422,
            "VALIDATION_ERROR",
            "Ảnh mặt sau (back_file_id) không hợp lệ hoặc chưa sẵn sàng.",
        )

    # 2b. Đảm bảo hai file chưa được gắn vào bất kỳ tài nguyên nào khác
    already_attached = db.scalar(
        select(FileAttachment.file_id)
        .where(FileAttachment.file_id.in_(file_ids))
        .limit(1)
    )
    if already_attached is not None:
        raise ServiceError(
            409,
            "FILE_ALREADY_ATTACHED",
            "Ảnh đã được gắn vào tài nguyên khác.",
        )

    # 3. Tạo UserDocument PENDING
    doc = UserDocument(
        user_id=actor.id,
        document_type=body.document_type,
        document_number=body.document_number,
        birth_date=body.birth_date,
        expires_on=body.expires_on,
        verified_status="PENDING",
    )
    db.add(doc)
    try:
        db.flush()  # Lấy doc.id

        # 4. Tạo FileAttachment cho mặt trước
        front_att = FileAttachment(
            file_id=front_file.id,
            user_document_id=doc.id,
            purpose="USER_DOCUMENT_FRONT",
            attached_by=actor.id,
        )
        db.add(front_att)

        # 5. Tạo FileAttachment cho mặt sau
        back_att = FileAttachment(
            file_id=back_file.id,
            user_document_id=doc.id,
            purpose="USER_DOCUMENT_BACK",
            attached_by=actor.id,
        )
        db.add(back_att)

        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ServiceError(
            409,
            "FILE_ALREADY_ATTACHED",
            "Ảnh đã được gắn vào tài nguyên khác.",
        ) from exc
    db.refresh(doc)
    return doc


def verify_document(
    db: Session,
    actor: User,
    doc_id: int,
    body: VerifyDocumentRequest,
) -> UserDocument:
    """
    STAFF/MANAGER duyệt hoặc từ chối giấy tờ.
    - Khóa hàng user_documents bằng SELECT ... FOR UPDATE.
    - Không được tự duyệt giấy tờ của chính mình.
    - Khi duyệt CCCD: bắt buộc có verified_birth_date và expires_on.
    """
    doc = db.scalar(
        select(UserDocument)
        .where(UserDocument.id == doc_id)
        .with_for_update()
    )
    if doc is None:
        raise ServiceError(
            404,
            "NOT_FOUND",
            "Giấy tờ không tồn tại.",
        )

    # Chỉ duyệt/từ chối giấy tờ đang PENDING
    if doc.verified_status != "PENDING":
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Giấy tờ đang ở trạng thái {doc.verified_status}, không thể duyệt lại.",
        )

    # Không tự duyệt của mình
    if doc.user_id == actor.id:
        raise ServiceError(
            403,
            "FORBIDDEN",
            "Không được tự duyệt giấy tờ của chính mình.",
        )

    now = datetime.now(timezone.utc)
    before_status = doc.verified_status

    if body.verified_status == "VERIFIED":
        local_today = now.astimezone(LOCAL_TZ).date()
        # Kết hợp giá trị trong request với giá trị đã lưu trong DB để kiểm tra ngày thực tế sẽ lưu.
        if doc.document_type == "CCCD":
            effective_birth_date = body.verified_birth_date
            effective_expires_on = body.expires_on
        else:
            effective_birth_date = (
                body.verified_birth_date
                if body.verified_birth_date is not None
                else doc.verified_birth_date
            )
            effective_expires_on = (
                body.expires_on if body.expires_on is not None else doc.expires_on
            )

        _validate_verification_dates(
            document_type=doc.document_type,
            verified_birth_date=effective_birth_date,
            expires_on=effective_expires_on,
            local_today=local_today,
        )
        doc.verified_birth_date = effective_birth_date
        doc.expires_on = effective_expires_on

        doc.verified_status = "VERIFIED"
        doc.verified_by = actor.id
        doc.verified_at = now
    else:
        doc.verified_status = "REJECTED"
        doc.verified_by = actor.id
        doc.verified_at = now

    record_audit(
        db,
        actor_id=actor.id,
        action="DOCUMENT_VERIFIED" if doc.verified_status == "VERIFIED" else "DOCUMENT_REJECTED",
        resource_type="USER_DOCUMENT",
        resource_id=str(doc.id),
        before_data={"verified_status": before_status},
        after_data={"verified_status": doc.verified_status, "document_type": doc.document_type},
    )
    db.commit()
    db.refresh(doc)
    return doc


def get_sensitive_document(
    db: Session,
    actor: User,
    doc_id: int,
) -> dict:
    """
    Xem số giấy tờ đầy đủ (không bị che) và link tải ảnh mặt trước/mặt sau.
    Chỉ chủ sở hữu, STAFF hoặc MANAGER được xem.
    """
    doc = db.get(UserDocument, doc_id)
    if doc is None:
        raise ServiceError(
            404,
            "NOT_FOUND",
            "Giấy tờ không tồn tại.",
        )

    # Kiểm tra quyền: chủ sở hữu hoặc S/M
    is_owner = doc.user_id == actor.id
    is_staff_or_manager = actor.role in ("STAFF", "MANAGER")

    if not is_owner and not is_staff_or_manager:
        raise ServiceError(
            404,
            "NOT_FOUND",
            "Giấy tờ không tồn tại.",
        )

    # Lấy các file đính kèm mặt trước/mặt sau
    attachments = db.scalars(
        select(FileAttachment).where(FileAttachment.user_document_id == doc.id)
    ).all()

    front_download_url = None
    back_download_url = None

    for att in attachments:
        if att.purpose == "USER_DOCUMENT_FRONT":
            front_download_url = f"/api/v1/files/{att.file_id}/download"
        elif att.purpose == "USER_DOCUMENT_BACK":
            back_download_url = f"/api/v1/files/{att.file_id}/download"

    record_audit(
        db,
        actor_id=actor.id,
        action="DOCUMENT_SENSITIVE_VIEWED",
        resource_type="USER_DOCUMENT",
        resource_id=str(doc.id),
        after_data={
            "document_type": doc.document_type,
            "owner_id": str(doc.user_id),
            "viewer_role": actor.role,
        },
    )
    db.commit()

    return {
        "id": str(doc.id),
        "document_number": doc.document_number,
        "document_type": doc.document_type,
        "front_download_url": front_download_url,
        "back_download_url": back_download_url,
    }
