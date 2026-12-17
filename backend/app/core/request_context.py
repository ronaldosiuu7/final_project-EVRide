"""Ngữ cảnh request dùng chung qua ContextVar (request_id, user_id) cho log, response và AuditLog."""

from __future__ import annotations

from contextvars import ContextVar
import re
import uuid

_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

request_id_var: ContextVar[str | None] = ContextVar("evride_request_id", default=None)
user_id_var: ContextVar[int | None] = ContextVar("evride_user_id", default=None)


def generate_request_id() -> str:
    return f"req_{uuid.uuid4().hex[:12]}"


def is_valid_request_id(value: str | None) -> bool:
    if not value:
        return False
    return bool(_REQUEST_ID_PATTERN.fullmatch(value))


def current_request_id() -> str | None:
    return request_id_var.get()


def get_or_create_request_id() -> str:
    return request_id_var.get() or generate_request_id()


def current_user_id() -> int | None:
    return user_id_var.get()


def set_current_user_id(user_id: int | None) -> None:
    user_id_var.set(user_id)
