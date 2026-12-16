"""Schemas cho giấy tờ người dùng."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.validation import MAX_BIGINT


def mask_document_number(number: str) -> str:
    """Che số giấy tờ (PT-25): độ dài <= 4 che toàn bộ ('****'); > 4 chỉ lộ 4 ký tự cuối."""
    cleaned = (number or "").strip()
    if len(cleaned) <= 4:
        return "****"
    return "*" * (len(cleaned) - 4) + cleaned[-4:]


class DocumentOut(BaseModel):
    """Trả về giấy tờ — số giấy tờ bị che (masked)."""

    id: str
    user_id: str
    document_type: str
    document_number_masked: str
    verified_status: str
    expires_on: date | None
    verified_birth_date: date | None
    verified_by: str | None
    verified_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime

    @classmethod
    def from_model(cls, doc) -> DocumentOut:
        masked = mask_document_number(doc.document_number)

        return cls(
            id=str(doc.id),
            user_id=str(doc.user_id),
            document_type=doc.document_type,
            document_number_masked=masked,
            verified_status=doc.verified_status,
            expires_on=doc.expires_on,
            verified_birth_date=doc.verified_birth_date,
            verified_by=str(doc.verified_by) if doc.verified_by else None,
            verified_at=doc.verified_at,
            revoked_at=doc.revoked_at,
            created_at=doc.created_at,
        )


class CreateDocumentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    document_type: Literal["CCCD", "PASSPORT", "DRIVER_LICENSE"]
    document_number: str
    front_file_id: int = Field(gt=0, le=MAX_BIGINT)
    back_file_id: int = Field(gt=0, le=MAX_BIGINT)
    birth_date: date | None = None
    expires_on: date | None = None

    @field_validator("document_number")
    @classmethod
    def number_not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v or len(v) > 50:
            raise ValueError("Số giấy tờ phải từ 1 đến 50 ký tự.")
        return v


class VerifyDocumentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    verified_status: Literal["VERIFIED", "REJECTED"]
    verified_birth_date: date | None = None
    expires_on: date | None = None
