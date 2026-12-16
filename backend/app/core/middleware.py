"""Các ASGI middleware bảo mật và kiểm soát request dùng chung cho ứng dụng FastAPI."""

from __future__ import annotations

import logging
import re
import time
from urllib.parse import unquote_plus

from fastapi import status
from fastapi.responses import JSONResponse
from starlette.routing import get_route_path

from app.core.auth_config import APP_ENV
from app.core.request_context import (
    current_user_id,
    generate_request_id,
    is_valid_request_id,
    request_id_var,
    user_id_var,
)
from app.core.responses import make_response

access_logger = logging.getLogger("app.access")

MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MiB (theo contract mục 2 và CHECK constraint)
MAX_UPLOAD_REQUEST_BYTES = MAX_FILE_SIZE + 256 * 1024  # 10 MiB file + tối đa 256 KiB multipart overhead

_STRICT_NO_STORE_PREFIXES = (
    "/api/v1/auth/",
)
_STRICT_NO_STORE_EXACT = frozenset({
    "/api/v1/users/me/change-password",
})
_PRIVATE_NO_STORE_PREFIXES = (
    "/api/v1/users",
    "/api/v1/user-documents",
    "/api/v1/wallets",
    "/api/v1/wallet-topup-requests",
    "/api/v1/rentals",
    "/api/v1/rental-incidents",
    "/api/v1/rental-check-ins",
    "/api/v1/support-tickets",
    "/api/v1/maintenance-orders",
    "/api/v1/promotions",
    "/api/v1/files",
    "/api/v1/analytics",
)
_PRIVATE_NO_STORE_PATTERNS = (
    re.compile(r"^/api/v1/vehicles/[^/]+/move-history$"),
)
_DEV_DOCS_PATHS = frozenset({"/docs", "/docs/oauth2-redirect", "/redoc"})


def _matches_prefix(path: str, prefix: str) -> bool:
    return path == prefix or path.startswith(prefix + "/")


def _needs_private_no_store(path: str) -> bool:
    return any(_matches_prefix(path, prefix) for prefix in _PRIVATE_NO_STORE_PREFIXES) or any(
        pattern.match(path) for pattern in _PRIVATE_NO_STORE_PATTERNS
    )


def base_security_headers(*, app_env: str, path: str) -> dict[str, str]:
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
    }
    if app_env == "production" or path not in _DEV_DOCS_PATHS:
        headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    if app_env == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return headers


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


class NullByteGuardMiddleware:
    """Pure ASGI middleware từ chối ký tự NUL (\\x00 / %00) trên path và query string mà không đọc body."""

    def __init__(self, app) -> None:
        self.app = app

    async def _send_422(self, scope, receive, send) -> None:
        response = JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Dữ liệu không hợp lệ (không được chứa ký tự NUL).",
                },
                "meta": make_response(None)["meta"],
            },
            headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
        )
        await response(scope, receive, send)

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        raw_path = scope.get("raw_path") or b""
        query_string = scope.get("query_string") or b""

        if (
            "\x00" in path
            or b"\x00" in raw_path
            or b"%00" in raw_path.lower()
            or b"\x00" in query_string
            or "\x00" in unquote_plus(query_string.decode("latin-1"))
        ):
            await self._send_422(scope, receive, send)
            return

        await self.app(scope, receive, send)


class SecurityHeadersMiddleware:
    """Pure ASGI middleware gắn HTTP Security Headers và chính sách Cache-Control cho mọi phản hồi."""

    def __init__(self, app, *, app_env: str = APP_ENV) -> None:
        self.app = app
        self.app_env = app_env

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = get_route_path(scope)

        async def send_with_security_headers(message):
            if message.get("type") == "http.response.start":
                raw_headers = list(message.get("headers") or ())
                existing_names = {name.lower() for name, _ in raw_headers}

                def _set_if_missing(name: str, value: str) -> None:
                    key = name.lower().encode("latin-1")
                    if key not in existing_names:
                        raw_headers.append((key, value.encode("latin-1")))
                        existing_names.add(key)

                def _upsert(name: str, value: str) -> None:
                    key = name.lower().encode("latin-1")
                    raw_headers[:] = [(k, v) for k, v in raw_headers if k.lower() != key]
                    raw_headers.append((key, value.encode("latin-1")))
                    existing_names.add(key)

                for header_name, header_value in base_security_headers(
                    app_env=self.app_env, path=path
                ).items():
                    _set_if_missing(header_name, header_value)

                if path in _STRICT_NO_STORE_EXACT or any(
                    path.startswith(prefix) for prefix in _STRICT_NO_STORE_PREFIXES
                ):
                    _upsert("Cache-Control", "no-store")
                    _upsert("Pragma", "no-cache")
                elif _needs_private_no_store(path):
                    _set_if_missing("Cache-Control", "private, no-store")
                    _set_if_missing("Pragma", "no-cache")

                message = {**message, "headers": raw_headers}
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


class RequestIdMiddleware:
    """Pure ASGI middleware đặt ngoài cùng: gán/echo X-Request-ID, lưu ContextVar và ghi access log JSON."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        incoming: str | None = None
        for raw_name, raw_value in scope.get("headers") or ():
            if raw_name.lower() == b"x-request-id":
                try:
                    incoming = raw_value.decode("latin-1").strip()
                except Exception:
                    incoming = None
                break

        req_id = incoming if is_valid_request_id(incoming) else generate_request_id()
        scope.setdefault("state", {})["request_id"] = req_id

        req_token = request_id_var.set(req_id)
        user_token = user_id_var.set(None)
        started = time.perf_counter()
        status_code = 500

        async def send_with_request_id(message):
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = int(message.get("status", 500))
                raw_headers = [
                    (k, v)
                    for k, v in (message.get("headers") or ())
                    if k.lower() != b"x-request-id"
                ]
                raw_headers.append((b"x-request-id", req_id.encode("latin-1")))
                message = {**message, "headers": raw_headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            access_logger.info(
                "http_request",
                extra={
                    "request_id": req_id,
                    "method": scope.get("method", ""),
                    "path": scope.get("path", ""),
                    "status": status_code,
                    "duration_ms": duration_ms,
                    "user_id": scope.get("state", {}).get("user_id") or current_user_id(),
                },
            )
            user_id_var.reset(user_token)
            request_id_var.reset(req_token)
