"""Các helper HTTP/transaction dùng chung cho nhiều router API."""

from __future__ import annotations

from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from app.core.responses import make_list_response, make_response
from app.services import incident_finance
from app.services import operations as ops_service
from app.services.errors import ServiceError
from app.services.idempotency import (
    begin_idempotent_request,
    complete_idempotent_request,
)


def write_response(
    db,
    request,
    actor,
    body,
    prepare,
    execute,
    *,
    status_code=200,
    idempotent=False,
    key=None,
    pass_idempotency_record=False,
):
    """
    prepare: lấy khóa tài nguyên theo thứ tự trước idempotency.
    execute: kiểm tra trạng thái và thực hiện thay đổi.
    """
    try:
        context = prepare()
        record = None

        if idempotent:
            record, replay = begin_idempotent_request(
                db,
                actor_id=actor.id,
                method=request.method,
                path=request.url.path,
                key=key,
                payload=body.model_dump(
                    mode="json",
                    exclude_unset=True,
                ),
            )

            if replay is not None:
                db.rollback()  # Giải phóng các khóa đã lấy.
                return JSONResponse(
                    status_code=replay[0],
                    content=replay[1],
                )

        if pass_idempotency_record:
            result = execute(context, record)
        else:
            result = execute(context)
        db.flush()

        response_body = jsonable_encoder(make_response(result))

        if record is not None:
            complete_idempotent_request(
                record,
                status_code=status_code,
                response_body=response_body,
            )

        db.commit()

        return JSONResponse(
            status_code=status_code,
            content=response_body,
        )

    except IntegrityError as error:
        db.rollback()

        diagnostic = getattr(error.orig, "diag", None)
        constraint = getattr(
            diagnostic, "constraint_name", None
        )

        known_conflicts = {
            "uq_maintenance_orders_active_vehicle": (
                "ACTIVE_MAINTENANCE_ORDER",
                "Xe đã có phiếu bảo trì đang hoạt động.",
            ),
            "uq_file_attachments_file": (
                "FILE_ALREADY_ATTACHED",
                "Ảnh đã được gắn vào tài nguyên.",
            ),
        }

        if constraint in known_conflicts:
            code, message = known_conflicts[constraint]
            raise ServiceError(409, code, message) from error

        raise

    except Exception:
        db.rollback()
        raise


def paginated(db, query, page, page_size, *, is_staff=True):
    rows, total = ops_service.list_page(
        db, query, page, page_size, is_staff=is_staff
    )

    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


def financial_write(
    db,
    request,
    actor,
    body,
    incident_id,
    key,
    action,
    *,
    with_wallet=False,
    with_record=False,
):
    if with_record:
        execute = lambda context, record: action(
            db, context, actor, body, record
        )
    else:
        execute = lambda context: action(
            db, context, actor, body
        )

    return write_response(
        db,
        request,
        actor,
        body,
        prepare=lambda: incident_finance.lock_context(
            db,
            incident_id,
            body.evidence_ticket_id,
            with_wallet=with_wallet,
        ),
        execute=execute,
        idempotent=True,
        key=key,
        pass_idempotency_record=with_record,
    )
