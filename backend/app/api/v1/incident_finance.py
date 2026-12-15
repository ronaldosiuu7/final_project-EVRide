from __future__ import annotations

from fastapi import APIRouter, Request

from app.api.helpers import financial_write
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


@router.post("/{incident_id}/compensation/external-settlement")
def settle_external_compensation(
    incident_id: PathID,
    body: ExternalCompensationSettlement,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return financial_write(
        db, request, actor, body, incident_id, key,
        service.settle_external_compensation,
    )


@router.get("/{incident_id}/rent-preview")
def rent_preview(
    incident_id: PathID,
    db: DB,
    actor: Staff,
):
    try:
        context = service.lock_context(db, incident_id)
        return make_response(service.rent_preview(db, context))
    finally:
        # Giải phóng khóa của lần đọc nhất quán.
        db.rollback()


@router.post("/{incident_id}/settle-rent")
def settle_rent(
    incident_id: PathID,
    body: IncidentRentSettlement,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return financial_write(
        db, request, actor, body, incident_id, key,
        settlement.settle_rent,
        with_wallet=True,
        with_record=True,
    )
