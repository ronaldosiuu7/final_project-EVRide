from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from app.core.dependencies import (
    DB,
    IdempotencyKey,
    Manager,
    Staff,
)
from app.core.responses import make_response
from app.core.validation import PathID, SafeAPIRoute
from app.schemas.incident_finance import (
    ExternalCompensationSettlement,
    IncidentRentSettlement,
)
from app.services import incident_finance as service
from app.services import incident_rent_settlement as settlement


router = APIRouter(
    prefix="/rental-incidents",
    tags=["Incident finance"],
    route_class=SafeAPIRoute,
)


def _json_write(result) -> JSONResponse:
    return JSONResponse(status_code=result.status_code, content=result.body)


@router.post("/{incident_id}/compensation/external-settlement")
def settle_external_compensation(
    incident_id: PathID,
    body: ExternalCompensationSettlement,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return _json_write(
        service.financial_write(
            db,
            actor,
            body,
            incident_id,
            key,
            service.settle_external_compensation,
            method=request.method,
            path=request.url.path,
            encode=jsonable_encoder,
        )
    )


@router.get("/{incident_id}/rent-preview")
def rent_preview(
    incident_id: PathID,
    db: DB,
    actor: Staff,
):
    return make_response(service.get_rent_preview(db, incident_id))


@router.post("/{incident_id}/settle-rent")
def settle_rent(
    incident_id: PathID,
    body: IncidentRentSettlement,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return _json_write(
        service.financial_write(
            db,
            actor,
            body,
            incident_id,
            key,
            settlement.settle_rent,
            method=request.method,
            path=request.url.path,
            encode=jsonable_encoder,
            with_wallet=True,
            with_record=True,
        )
    )
