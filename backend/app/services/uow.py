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
from app.services.tx_retry import run_with_deadlock_retry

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
    prepare: Callable[[], Any] | None = None,
    execute: Callable[..., Any],
    encode: Callable[[Any], Any] = _identity,
    status_code: int | Callable[[Any], int] = 200,
    serialize: Callable[[Any], Any] | None = None,
    idempotent: bool = False,
    actor_id: int | None = None,
    method: str | None = None,
    path: str | None = None,
    key: str | None = None,
    payload: Any = None,
    pass_idempotency_record: bool = False,
    retry_deadlock: bool = False,
    integrity_conflicts: dict[str, tuple[str, str]] | None = None,
) -> WriteResult:
    """
    Chạy một transaction ghi theo đúng thứ tự:
    1. prepare() (nếu có): lấy khóa tài nguyên theo Global Lock Order trước idempotency.
       Khi prepare=None, context=None được truyền vào execute để giữ thứ tự
       begin_idempotent_request -> khóa nội bộ trong service.
    2. Nếu idempotent: kiểm tra/tạo bản ghi idempotency; nếu replay thì rollback để nhả khóa.
    3. execute(context[, record]): kiểm tra trạng thái và thực hiện thay đổi.
    4. flush → tính status_code → serialize(result) → encode(make_response(...))
       → hoàn tất idempotency → commit.
    5. Rollback và ánh xạ các IntegrityError đã biết sang ServiceError 409.
    """
    conflict_map = (
        {**KNOWN_INTEGRITY_CONFLICTS, **integrity_conflicts}
        if integrity_conflicts
        else KNOWN_INTEGRITY_CONFLICTS
    )

    def _attempt() -> WriteResult:
        context = prepare() if prepare is not None else None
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

        resolved_status = status_code(result) if callable(status_code) else status_code
        data = serialize(result) if serialize is not None else result
        response_body = encode(make_response(data, status_code=resolved_status))

        if record is not None:
            complete_idempotent_request(
                record,
                status_code=resolved_status,
                response_body=response_body,
            )

        db.commit()

        return WriteResult(status_code=resolved_status, body=response_body)

    try:
        if retry_deadlock:
            return run_with_deadlock_retry(db, _attempt)
        return _attempt()

    except IntegrityError as error:
        db.rollback()

        diagnostic = getattr(error.orig, "diag", None)
        constraint = getattr(diagnostic, "constraint_name", None)

        if constraint in conflict_map:
            code, message = conflict_map[constraint]
            raise ServiceError(409, code, message) from error

        raise

    except Exception:
        db.rollback()
        raise
