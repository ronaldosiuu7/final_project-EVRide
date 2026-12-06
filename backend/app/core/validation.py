"""Ràng buộc đầu vào dùng chung (chống tràn BIGINT, pagination, JSON body/NUL guard, lỗi DB)."""

from __future__ import annotations

import json
from typing import Annotated, Any

from fastapi import HTTPException, Path, Query, Request, Response, params, status
from fastapi.routing import APIRoute
from sqlalchemy.exc import IntegrityError

MAX_BIGINT = 9223372036854775807
MAX_PAGE = 2147483647
MAX_JSON_BODY_BYTES = 1 * 1024 * 1024  # 1 MiB tối đa cho request JSON

_EMAIL_UNIQUE_CONSTRAINTS = frozenset({"users_email_key", "uq_users_email"})

PathID = Annotated[int, Path(gt=0, le=MAX_BIGINT)]
QueryID = Annotated[int, Query(gt=0, le=MAX_BIGINT)]
OptionalQueryID = Annotated[int | None, Query(gt=0, le=MAX_BIGINT)]
PageQuery = Annotated[int, Query(ge=1, le=MAX_PAGE)]


def contains_nul(value: Any) -> bool:
    """Kiểm tra đệ quy xem dữ liệu đã parse có chứa ký tự NUL (\\x00) hay không."""
    if isinstance(value, str):
        return "\x00" in value
    if isinstance(value, dict):
        return any(contains_nul(k) or contains_nul(v) for k, v in value.items())
    if isinstance(value, list):
        return any(contains_nul(item) for item in value)
    return False


def is_email_unique_violation(exc: IntegrityError) -> bool:
    """Chỉ xác nhận trùng email khi PostgreSQL trả 23505 đúng trên constraint email."""
    orig = getattr(exc, "orig", None)
    if orig is None:
        return False
    sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
    diagnostic = getattr(orig, "diag", None)
    constraint_name = getattr(diagnostic, "constraint_name", None)
    return sqlstate == "23505" and constraint_name in _EMAIL_UNIQUE_CONSTRAINTS


class SafeJsonRequest(Request):
    """Request bọc giới hạn kích thước JSON body khi đọc stream và kiểm tra NUL ngay trên JSON đã parse."""

    def __init__(
        self,
        scope,
        receive,
        send,
        *,
        max_body_bytes: int = MAX_JSON_BODY_BYTES,
    ) -> None:
        super().__init__(scope, receive, send)
        self._max_body_bytes = max_body_bytes

    def _raise_payload_too_large(self) -> None:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={
                "code": "PAYLOAD_TOO_LARGE",
                "message": "Kích thước dữ liệu gửi lên vượt quá giới hạn cho phép.",
            },
        )

    async def body(self) -> bytes:
        if not hasattr(self, "_body"):
            raw_cl = self.headers.get("content-length")
            if raw_cl is not None:
                try:
                    if int(raw_cl.strip()) > self._max_body_bytes:
                        self._raise_payload_too_large()
                except ValueError:
                    pass

            chunks = bytearray()
            async for chunk in self.stream():
                if len(chunks) + len(chunk) > self._max_body_bytes:
                    self._raise_payload_too_large()
                chunks.extend(chunk)
            self._body = bytes(chunks)
        return self._body

    async def json(self) -> Any:
        if not hasattr(self, "_json"):
            body = await self.body()
            if b"\x00" in body:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "code": "VALIDATION_ERROR",
                        "message": "Dữ liệu không hợp lệ (không được chứa ký tự NUL).",
                    },
                )
            # Dùng trực tiếp json.loads(bytes) giống Starlette (xử lý UTF-8 BOM nhất quán)
            # và cache vào self._json để FastAPI dùng lại mà không parse lần hai.
            data = json.loads(body)
            if contains_nul(data):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "code": "VALIDATION_ERROR",
                        "message": "Dữ liệu không hợp lệ (không được chứa ký tự NUL).",
                    },
                )
            self._json = data
        return self._json


class SafeAPIRoute(APIRoute):
    """APIRoute chỉ đọc & giới hạn body khi endpoint thực sự khai báo body không phải Form/Upload."""

    def get_route_handler(self):
        original_route_handler = super().get_route_handler()
        is_body_form = bool(
            self.body_field and isinstance(self.body_field.field_info, params.Form)
        )
        enforce_json_limits = bool(self.body_field and not is_body_form)

        async def custom_route_handler(request: Request) -> Response:
            if enforce_json_limits:
                request = SafeJsonRequest(
                    request.scope,
                    request.receive,
                    request._send,
                )
            return await original_route_handler(request)

        return custom_route_handler
