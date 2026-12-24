from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from app.core.dependencies import (
    Actor,
    DB,
    IdempotencyKey,
    Manager,
)
from app.core.responses import make_response
from app.core.validation import PathID, SafeAPIRoute
from app.schemas.incident_finance import (
    ExpectedAmountAction,
    FinancialEvidence,
)
from app.services import incident_completion as service
from app.services import incident_finance as finance_service


router = APIRouter(
    prefix="/rental-incidents",
    tags=["Incident completion"],
    route_class=SafeAPIRoute,
)


def write_action(
    db, request, actor, body, incident_id, key, action
):
    result = finance_service.financial_write(
        db,
        actor,
        body,
        incident_id,
        key,
        action,
        method=request.method,
        path=request.url.path,
        encode=jsonable_encoder,
        with_wallet=True,
        with_record=True,
    )
    return JSONResponse(status_code=result.status_code, content=result.body)


@router.get("/{incident_id}/finance-summary")
def finance_summary(
    incident_id: PathID,
    db: DB,
    actor: Actor,
):
    return make_response(
        service.get_finance_summary(db, incident_id, actor)
    )


@router.post("/{incident_id}/deposit/refund")
def refund_deposit(
    incident_id: PathID,
    body: ExpectedAmountAction,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return write_action(
        db, request, actor, body, incident_id, key,
        service.refund_deposit,
    )


@router.post("/{incident_id}/close")
def close_incident(
    incident_id: PathID,
    body: FinancialEvidence,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return write_action(
        db, request, actor, body, incident_id, key,
        service.close_incident,
    )
