from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Query, Request

from app.api.helpers import write_response
from app.core.dependencies import (
    DB,
    IdempotencyKey,
    Manager,
    Staff,
)
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.schemas.incidents import (
    IncidentIntake,
    IncidentVerify,
)
from app.services import incidents as service


router = APIRouter(tags=["Rental incidents"], route_class=SafeAPIRoute)


@router.post("/rentals/{rental_id}/incident/intake")
def intake_incident(
    rental_id: PathID,
    body: IncidentIntake,
    request: Request,
    db: DB,
    actor: Staff,
    key: IdempotencyKey = None,
):
    return write_response(
        db,
        request,
        actor,
        body,
        prepare=lambda: service.lock_rental_context(
            db,
            rental_id,
            [body.source_ticket_id],
        ),
        execute=lambda context: service.intake_incident(
            db, context, actor, body
        ),
        idempotent=True,
        key=key,
    )


@router.get("/rental-incidents")
def list_incidents(
    db: DB,
    actor: Staff,
    status_filter: Literal[
        "OPEN",
        "INVESTIGATING",
        "CONFIRMED",
        "DISMISSED",
        "CLOSED",
    ] | None = Query(None, alias="status"),
    rental_id: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
):
    rows, total = service.list_incidents(
        db,
        status=status_filter,
        rental_id=rental_id,
        page=page,
        page_size=page_size,
    )
    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/rental-incidents/{incident_id}")
def get_incident(
    incident_id: PathID,
    db: DB,
    actor: Staff,
):
    return make_response(service.get_incident(db, incident_id))


@router.get("/rental-incidents/{incident_id}/events")
def list_incident_events(
    incident_id: PathID,
    db: DB,
    actor: Staff,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
):
    rows, total = service.list_incident_events(
        db,
        incident_id,
        page=page,
        page_size=page_size,
    )
    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


@router.post("/rental-incidents/{incident_id}/verify")
def verify_incident(
    incident_id: PathID,
    body: IncidentVerify,
    request: Request,
    db: DB,
    actor: Manager,
    key: IdempotencyKey = None,
):
    return write_response(
        db,
        request,
        actor,
        body,
        prepare=lambda: service.lock_incident_context(
            db,
            incident_id,
            [
                body.evidence_ticket_id,
                body.valid_report_ticket_id,
            ],
        ),
        execute=lambda context: service.verify_incident(
            db, context, actor, body
        ),
        idempotent=True,
        key=key,
    )
