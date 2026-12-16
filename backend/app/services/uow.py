"""Unit of Work: điều phối transaction ghi, idempotency và ánh xạ IntegrityError."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.responses import make_response
from app.services.errors import ServiceError
from app.services.idempotency import (
    begin_idempotent_request,
    complete_idempotent_request,
)

KNOWN_INTEGRITY_CONFLICTS: dict[str, tuple[str, str]] = {
    "uq_maintenance_orders_active_vehicle": (
        "ACTIVE_MAINTENANCE_ORDER",
        "Xe đã có phiếu bảo trì đang hoạt động.",
    ),
    "uq_file_attachments_file": (
        "FILE_ALREADY_ATTACHED",
        "Ảnh đã được gắn vào tài nguyên.",
    ),
}


@dataclass(frozen=True)
class WriteResult:
    """Kết quả trả về của một transaction ghi đã chuẩn bị xong payload response."""

    status_code: int
    body: Any


def _identity(value: Any) -> Any:
    return value


def run_write(
    db: Session,
    *,
    prepare: Callable[[], Any],
    execute: Callable[..., Any],
    encode: Callable[[Any], Any] = _identity,
    status_code: int = 200,
    idempotent: bool = False,
    actor_id: int | None = None,
    method: str | None = None,
    path: str | None = None,
    key: str | None = None,
    payload: Any = None,
    pass_idempotency_record: bool = False,
) -> WriteResult:
    """
    Chạy một transaction ghi theo đúng thứ tự:
    1. prepare(): lấy khóa tài nguyên theo Global Lock Order trước idempotency.
    2. Nếu idempotent: kiểm tra/tạo bản ghi idempotency; nếu replay thì rollback để nhả khóa.
    3. execute(): kiểm tra trạng thái và thực hiện thay đổi.
    4. flush → encode(make_response(result)) → hoàn tất idempotency → commit.
    5. Rollback và ánh xạ các IntegrityError đã biết sang ServiceError 409.
    """
    try:
        context = prepare()
        record = None

        if idempotent:
            record, replay = begin_idempotent_request(
                db,
                actor_id=actor_id,
                method=method,
                path=path,
                key=key,
                payload=payload,
            )

            if replay is not None:
                db.rollback()  # Giải phóng các khóa đã lấy.
                return WriteResult(status_code=replay[0], body=replay[1])

        if pass_idempotency_record:
            result = execute(context, record)
        else:
            result = execute(context)
        db.flush()

        response_body = encode(make_response(result))

        if record is not None:
            complete_idempotent_request(
                record,
                status_code=status_code,
                response_body=response_body,
            )

        db.commit()

        return WriteResult(status_code=status_code, body=response_body)

    except IntegrityError as error:
        db.rollback()

        diagnostic = getattr(error.orig, "diag", None)
        constraint = getattr(diagnostic, "constraint_name", None)

        if constraint in KNOWN_INTEGRITY_CONFLICTS:
            code, message = KNOWN_INTEGRITY_CONFLICTS[constraint]
            raise ServiceError(409, code, message) from error

        raise

    except Exception:
        db.rollback()
        raise
