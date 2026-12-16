"""Structured JSON logging và hàm redact() che secret/PII cho EVRide Backend (SPEC-04)."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
import json
import logging
import re
import sys
from typing import Any

from app.core.request_context import current_request_id

REDACTED = "[REDACTED]"

_SENSITIVE_KEY_EXACT = frozenset({
    "password",
    "current_password",
    "new_password",
    "token",
    "access_token",
    "refresh_token",
    "authorization",
    "cookie",
    "set-cookie",
    "document_number",
    "secret",
    "jwt_secret_key",
    "refresh_replay_keys",
    "db_password",
    "redis_password",
})

_SAFE_KEY_EXCEPTIONS = frozenset({
    "document_number_masked",
    "token_type",
    "expires_in",
})

_BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+")
_REDIS_AUTH_RE = re.compile(r"(?i)\b(rediss?://)([^@\s/]+)@")
_KV_SECRET_RE = re.compile(
    r"(?i)\b(password|current_password|new_password|refresh_token|access_token|authorization|cookie)\s*([=:])\s*([^\s,&;\"']+)"
)


def _is_sensitive_key(key: str) -> bool:
    lowered = key.strip().lower()
    if lowered in _SAFE_KEY_EXCEPTIONS:
        return False
    if lowered in _SENSITIVE_KEY_EXACT:
        return True
    if any(part in lowered for part in ("password", "secret", "refresh_token", "access_token")):
        return True
    return False


def _redact_string(text: str) -> str:
    masked = _BEARER_RE.sub(f"Bearer {REDACTED}", text)
    masked = _REDIS_AUTH_RE.sub(rf"\1{REDACTED}@", masked)
    masked = _KV_SECRET_RE.sub(rf"\1\2{REDACTED}", masked)
    return masked


def redact(value: Any) -> Any:
    """Che đệ quy các trường nhạy cảm (password, token, cookie, document_number, REDIS_URL)."""
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return _redact_string(value)
    if isinstance(value, Mapping):
        sanitized: dict[str, Any] = {}
        for k, v in value.items():
            key_str = str(k)
            if _is_sensitive_key(key_str):
                sanitized[key_str] = REDACTED
            else:
                sanitized[key_str] = redact(v)
        return sanitized
    if isinstance(value, (list, tuple)):
        items = [redact(item) for item in value]
        return tuple(items) if isinstance(value, tuple) else items
    return _redact_string(str(value))


_ACCESS_LOG_FIELDS = ("method", "path", "status", "duration_ms", "user_id")


class JsonFormatter(logging.Formatter):
    """Định dạng mỗi bản ghi log thành 1 dòng JSON có request_id và đã qua redact()."""

    def format(self, record: logging.LogRecord) -> str:
        req_id = getattr(record, "request_id", None) or current_request_id()
        payload: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, tz=timezone.utc).strftime(
                "%Y-%m-%dT%H:%M:%S.%fZ"
            ),
            "level": record.levelname,
            "logger": record.name,
            "msg": redact(record.getMessage()),
            "request_id": req_id,
        }
        for field in _ACCESS_LOG_FIELDS:
            if hasattr(record, field):
                payload[field] = redact(getattr(record, field))
        if record.exc_info and record.exc_info[0] is not None:
            payload["exc_type"] = record.exc_info[0].__name__
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def configure_logging(level: str = "INFO") -> None:
    """Cấu hình structured JSON logging cho ứng dụng (idempotent)."""
    numeric_level = getattr(logging, level.upper(), logging.INFO)
    app_logger = logging.getLogger("app")
    app_logger.disabled = False
    app_logger.setLevel(numeric_level)

    # Khôi phục các logger con app.* nếu bị disable bởi logging.config.fileConfig (ví dụ Alembic).
    for name, logger_obj in list(logging.Logger.manager.loggerDict.items()):
        if isinstance(logger_obj, logging.Logger) and (name == "app" or name.startswith("app.")):
            logger_obj.disabled = False

    if not any(isinstance(getattr(h, "formatter", None), JsonFormatter) for h in app_logger.handlers):
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(JsonFormatter())
        app_logger.handlers = [handler]
    app_logger.propagate = False
