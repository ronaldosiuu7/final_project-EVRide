"""Các helper HTTP mỏng dùng chung cho nhiều router API."""

from __future__ import annotations

from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from app.core.responses import make_list_response
from app.services import incident_finance
from app.services import operations as ops_service
from app.services import uow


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
    Bọc HTTP cho uow.run_write:
    - prepare: lấy khóa tài nguyên theo thứ tự trước idempotency.
    - execute: kiểm tra trạng thái và thực hiện thay đổi.
    """
    payload = (
        body.model_dump(mode="json", exclude_unset=True)
        if idempotent
        else None
    )
    result = uow.run_write(
        db,
        prepare=prepare,
        execute=execute,
        encode=jsonable_encoder,
        status_code=status_code,
        idempotent=idempotent,
        actor_id=actor.id if idempotent else None,
        method=request.method if idempotent else None,
        path=request.url.path if idempotent else None,
        key=key,
        payload=payload,
        pass_idempotency_record=pass_idempotency_record,
    )
    return JSONResponse(
        status_code=result.status_code,
        content=result.body,
    )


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
