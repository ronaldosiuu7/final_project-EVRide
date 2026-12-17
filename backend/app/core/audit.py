"""Helper ghi AuditLog thống nhất (áp dụng redact() và hỗ trợ commit độc lập cho nhánh lỗi)."""

from __future__ import annotations

import hashlib
import logging
from typing import Any

from sqlalchemy.orm import Session

from app.core.logging import redact
from app.core.request_context import current_request_id
from app.core.settings import env_str, load_rate_limit_settings
from app.database import SessionLocal as _DEFAULT_SESSION_LOCAL
from app.models import AuditLog

logger = logging.getLogger(__name__)

# Cho phép test monkeypatch `app.core.audit.SessionLocal` để kiểm tra nhánh standalone không cần Postgres thật.
SessionLocal = _DEFAULT_SESSION_LOCAL


def email_hash(email: str) -> str:
    """Băm email đã chuẩn hóa (24 ký tự hex SHA-256) để không lưu email thô ở audit login thất bại."""
    return hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest()[:24]


def record_audit(
    db: Session,
    *,
    actor_id: int | None,
    action: str,
    resource_type: str,
    resource_id: str | int | None = None,
    before_data: dict[str, Any] | None = None,
    after_data: dict[str, Any] | None = None,
    request_id: str | None = None,
) -> AuditLog:
    """Tạo và gắn bản ghi AuditLog vào session hiện tại (request_id sẽ tự điền qua before_insert nếu None)."""
    entry = AuditLog(
        actor_id=actor_id,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        request_id=request_id if request_id is not None else current_request_id(),
        before_data=redact(before_data) if before_data is not None else None,
        after_data=redact(after_data) if after_data is not None else None,
    )
    db.add(entry)
    return entry


def record_standalone_audit(
    *,
    actor_id: int | None,
    action: str,
    resource_type: str,
    resource_id: str | int | None = None,
    before_data: dict[str, Any] | None = None,
    after_data: dict[str, Any] | None = None,
    session_factory=None,
) -> None:
    """Ghi AuditLog trên một session độc lập (cho nhánh thất bại/bị khóa vốn rollback transaction chính).

    Không bao giờ ném ngoại lệ ra ngoài để không làm hỏng response hoặc rate limiter.
    """
    factory = session_factory if session_factory is not None else SessionLocal
    app_env = load_rate_limit_settings().app_env
    if (
        app_env == "test"
        and factory is _DEFAULT_SESSION_LOCAL
        and not env_str("TEST_DATABASE_URL", "")
    ):
        return

    req_id = current_request_id()
    db = None
    try:
        db = factory()
        record_audit(
            db,
            actor_id=actor_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            before_data=before_data,
            after_data=after_data,
            request_id=req_id,
        )
        db.commit()
    except Exception as exc:
        if db is not None:
            try:
                db.rollback()
            except Exception:
                pass
        logger.warning(
            "Không thể ghi audit độc lập action=%s (%s)",
            action,
            type(exc).__name__,
        )
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass
