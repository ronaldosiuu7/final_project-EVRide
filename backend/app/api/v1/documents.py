"""Nộp và duyệt giấy tờ."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, require_role
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import User
from app.schemas.document import (
    CreateDocumentRequest,
    DocumentOut,
    VerifyDocumentRequest,
)
from app.services import documents as documents_service

router = APIRouter(tags=["Documents"], route_class=SafeAPIRoute)


# ── Khách xem giấy tờ của mình ───────────────────────────
@router.get("/users/me/documents")
def list_my_documents(
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Xem danh sách giấy tờ của chính mình."""
    docs, total = documents_service.list_my_documents(
        db,
        current_user,
        page=page,
        page_size=page_size,
    )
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
    items, total = documents_service.list_user_documents(
        db,
        status_filter=status_filter,
        document_type=document_type,
        user_id=user_id,
        page=page,
        page_size=page_size,
    )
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
    doc = documents_service.create_document(db, current_user, body)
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
    doc = documents_service.verify_document(db, current_user, doc_id, body)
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
    data = documents_service.get_sensitive_document(db, current_user, doc_id)
    return make_response(data)
