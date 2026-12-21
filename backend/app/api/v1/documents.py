"""Nộp và duyệt giấy tờ."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.dependencies import get_current_user, require_role
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import FileAttachment, StoredFile, User, UserDocument
from app.schemas.document import (
    CreateDocumentRequest,
    DocumentOut,
    VerifyDocumentRequest,
)
from app.core.errors import ServiceError

router = APIRouter(tags=["Documents"], route_class=SafeAPIRoute)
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
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "VALIDATION_ERROR",
                "Duyệt CCCD cần có verified_birth_date và expires_on.",
            )
    if verified_birth_date is not None:
        if verified_birth_date > local_today or verified_birth_date < MIN_BIRTH_DATE:
            raise ServiceError(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "VALIDATION_ERROR",
                "Ngày sinh xác minh không hợp lệ (không được ở tương lai).",
            )
    if expires_on is not None:
        if expires_on < local_today:
            raise ServiceError(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "VALIDATION_ERROR",
                "Không thể duyệt giấy tờ đã hết hạn.",
            )
    if (
        verified_birth_date is not None
        and expires_on is not None
        and expires_on <= verified_birth_date
    ):
        raise ServiceError(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "VALIDATION_ERROR",
            "Ngày hết hạn giấy tờ phải sau ngày sinh.",
        )


# ── Khách xem giấy tờ của mình ───────────────────────────
@router.get("/users/me/documents")
def list_my_documents(
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Xem danh sách giấy tờ của chính mình."""
    base = select(UserDocument).where(UserDocument.user_id == current_user.id)
    total = (
        db.scalar(
            select(func.count())
            .select_from(UserDocument)
            .where(UserDocument.user_id == current_user.id)
        )
        or 0
    )

    docs = db.scalars(
        base.order_by(UserDocument.created_at.desc(), UserDocument.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return make_list_response(
        [DocumentOut.from_model(d).model_dump() for d in docs],
        page=page,
        page_size=page_size,
        total=total,
    )


# ── Hàng đợi duyệt giấy tờ (S/M) ────────────────────────
@router.get("/user-documents")
def list_user_documents(
    status_filter: Literal["PENDING", "VERIFIED", "REJECTED"] | None = Query(
        "PENDING", alias="status"
    ),
    document_type: Literal["CCCD", "PASSPORT", "DRIVER_LICENSE"] | None = None,
    user_id: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    _current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    """Hàng đợi hồ sơ KYC dành cho STAFF/MANAGER (trả về số giấy tờ đã che, không trả ảnh)."""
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

    return make_list_response(
        items,
        page=page,
        page_size=page_size,
        total=total,
    )


# ── Nộp giấy tờ mới kèm ảnh mặt trước / mặt sau ───────────
@router.post("/users/me/documents", status_code=status.HTTP_201_CREATED)
def create_document(
    body: CreateDocumentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Nộp giấy tờ mới — luôn tạo bản PENDING mới.
    - front_file_id và back_file_id phải trỏ tới file READY do luồng upload cấp.
    - Gắn file với giấy tờ bằng FileAttachment (USER_DOCUMENT_FRONT, USER_DOCUMENT_BACK)
      trong cùng một transaction.
    """
    if body.front_file_id == body.back_file_id:
        raise ServiceError(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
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
        or front_file.uploaded_by != current_user.id
        or front_file.content_type not in ALLOWED_DOCUMENT_IMAGE_TYPES
    ):
        raise ServiceError(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "VALIDATION_ERROR",
            "Ảnh mặt trước (front_file_id) không hợp lệ hoặc chưa sẵn sàng.",
        )

    # 2. Kiểm tra file ảnh mặt sau (bắt buộc, đúng chủ sở hữu và định dạng ảnh)
    back_file = locked_files.get(body.back_file_id)
    if (
        back_file is None
        or back_file.status != "READY"
        or back_file.uploaded_by != current_user.id
        or back_file.content_type not in ALLOWED_DOCUMENT_IMAGE_TYPES
    ):
        raise ServiceError(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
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
            status.HTTP_409_CONFLICT,
            "FILE_ALREADY_ATTACHED",
            "Ảnh đã được gắn vào tài nguyên khác.",
        )

    # 3. Tạo UserDocument PENDING
    doc = UserDocument(
        user_id=current_user.id,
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
            attached_by=current_user.id,
        )
        db.add(front_att)

        # 5. Tạo FileAttachment cho mặt sau
        back_att = FileAttachment(
            file_id=back_file.id,
            user_document_id=doc.id,
            purpose="USER_DOCUMENT_BACK",
            attached_by=current_user.id,
        )
        db.add(back_att)

        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ServiceError(
            status.HTTP_409_CONFLICT,
            "FILE_ALREADY_ATTACHED",
            "Ảnh đã được gắn vào tài nguyên khác.",
        ) from exc
    db.refresh(doc)
    return make_response(DocumentOut.from_model(doc).model_dump())


# ── Duyệt / Từ chối giấy tờ (S/M) ───────────────────────
@router.patch("/user-documents/{doc_id}/verification")
def verify_document(
    doc_id: PathID,
    body: VerifyDocumentRequest,
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    """
    STAFF/MANAGER duyệt hoặc từ chối giấy tờ.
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
            status.HTTP_404_NOT_FOUND,
            "NOT_FOUND",
            "Giấy tờ không tồn tại.",
        )

    # Chỉ duyệt/từ chối giấy tờ đang PENDING
    if doc.verified_status != "PENDING":
        raise ServiceError(
            status.HTTP_409_CONFLICT,
            "INVALID_STATE_TRANSITION",
            f"Giấy tờ đang ở trạng thái {doc.verified_status}, không thể duyệt lại.",
        )

    # Không tự duyệt của mình
    if doc.user_id == current_user.id:
        raise ServiceError(
            status.HTTP_403_FORBIDDEN,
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
        doc.verified_by = current_user.id
        doc.verified_at = now
    else:
        doc.verified_status = "REJECTED"
        doc.verified_by = current_user.id
        doc.verified_at = now

    record_audit(
        db,
        actor_id=current_user.id,
        action="DOCUMENT_VERIFIED" if doc.verified_status == "VERIFIED" else "DOCUMENT_REJECTED",
        resource_type="USER_DOCUMENT",
        resource_id=str(doc.id),
        before_data={"verified_status": before_status},
        after_data={"verified_status": doc.verified_status, "document_type": doc.document_type},
    )
    db.commit()
    db.refresh(doc)
    return make_response(DocumentOut.from_model(doc).model_dump())


# ── Xem số giấy tờ đầy đủ & link tải ảnh (Owner/S/M) ────
@router.get("/user-documents/{doc_id}/sensitive")
def get_sensitive_document(
    doc_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Xem số giấy tờ đầy đủ (không bị che) và link tải ảnh mặt trước/mặt sau.
    Chỉ chủ sở hữu, STAFF hoặc MANAGER được xem.
    """
    doc = db.get(UserDocument, doc_id)
    if doc is None:
        raise ServiceError(
            status.HTTP_404_NOT_FOUND,
            "NOT_FOUND",
            "Giấy tờ không tồn tại.",
        )

    # Kiểm tra quyền: chủ sở hữu hoặc S/M
    is_owner = doc.user_id == current_user.id
    is_staff_or_manager = current_user.role in ("STAFF", "MANAGER")

    if not is_owner and not is_staff_or_manager:
        raise ServiceError(
            status.HTTP_404_NOT_FOUND,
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
        actor_id=current_user.id,
        action="DOCUMENT_SENSITIVE_VIEWED",
        resource_type="USER_DOCUMENT",
        resource_id=str(doc.id),
        after_data={
            "document_type": doc.document_type,
            "owner_id": str(doc.user_id),
            "viewer_role": current_user.role,
        },
    )
    db.commit()

    return make_response({
        "id": str(doc.id),
        "document_number": doc.document_number,
        "document_type": doc.document_type,
        "front_download_url": front_download_url,
        "back_download_url": back_download_url,
    })
