"""Lỗi nghiệp vụ dùng chung cho toàn bộ backend (SPEC-03).

`ServiceError` kế thừa `fastapi.HTTPException` (quyết định Q-04):
- Exception handler trong `app.main` trả cùng JSON envelope cho mọi lỗi.
- Code/test cũ bắt `HTTPException` và đọc `.status_code`, `.detail["code"]`, `.headers` vẫn hoạt động.
- Luồng `core.auth_sessions.transaction()` trả về (không raise) lỗi để commit trước rồi kiểm
  `isinstance(result, HTTPException)`; vì vậy lớp này BẮT BUỘC là lớp con của HTTPException.

Quy ước: đọc `.code` / `.message` / `.detail`, không dùng `str(error)` (trả "status: detail").
"""

from __future__ import annotations

from collections.abc import Mapping

from fastapi import HTTPException

BEARER_CHALLENGE: Mapping[str, str] = {"WWW-Authenticate": "Bearer"}


class ServiceError(HTTPException):
    """Lỗi nghiệp vụ có mã ổn định, map trực tiếp sang HTTP status."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(
            status_code=status_code,
            detail={"code": code, "message": message},
            headers=dict(headers) if headers else None,
        )
        self.code = code
        self.message = message
