from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import AwareDatetime

from app.api.helpers import write_response
from app.core.dependencies import (
    Actor,
    Customer,
    DB,
    IdempotencyKey,
    Staff,
)
from app.core.rate_limit import enforce_user_rate_limit, env_int
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, QueryID, SafeAPIRoute
from app.schemas.operations import (
    ChatMessage,
    GPSCreate,
    MaintenanceCancel,
    MaintenanceComplete,
    MaintenanceCreate,
    MaintenanceStart,
    ReviewCreate,
    TicketAttachmentCreate,
    TicketCreate,
    TicketUpdate,
)
from app.services import faq
from app.services import operations as service


router = APIRouter(tags=["Operations"], route_class=SafeAPIRoute)


@router.post(
    "/rentals/{rental_id}/support-tickets",
    status_code=201,
)
def post_ticket(
    rental_id: PathID,
    body: TicketCreate,
    request: Request,
    db: DB,
    actor: Actor,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.rental_access(
            db, rental_id, actor, lock=True
        ),
        execute=lambda rental: service.create_ticket(
            db, rental, actor, body
        ),
        status_code=201,
    )


@router.get("/support-tickets")
def list_tickets(
    db: DB,
    actor: Actor,
    status_filter: Literal[
        "OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"
    ] | None = Query(None, alias="status"),
    rental_id: OptionalQueryID = None,
    assigned_to: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
):
    rows, total = service.list_tickets(
        db,
        actor,
        status=status_filter,
        rental_id=rental_id,
        assigned_to=assigned_to,
        page=page,
        page_size=page_size,
    )
    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/support-tickets/{ticket_id}")
def get_ticket(ticket_id: PathID, db: DB, actor: Actor):
    return make_response(service.get_ticket(db, ticket_id, actor))


@router.patch("/support-tickets/{ticket_id}")
def patch_ticket(
    ticket_id: PathID,
    body: TicketUpdate,
    request: Request,
    db: DB,
    actor: Staff,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.ticket_access(
            db, ticket_id, actor, lock=True
        ),
        execute=lambda ticket: service.update_ticket(
            db, ticket, actor, body
        ),
    )


@router.post("/files/{file_id}/attachments", status_code=201)
def attach_ticket_photo(
    file_id: PathID,
    body: TicketAttachmentCreate,
    request: Request,
    db: DB,
    actor: Actor,
    key: IdempotencyKey = None,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.lock_ticket_file(
            db, actor, body.support_ticket_id, file_id
        ),
        execute=lambda context: service.attach_ticket_file(
            db, context, actor
        ),
        status_code=201,
        idempotent=True,
        key=key,
    )


@router.get("/files/attachments")
def list_ticket_photos(
    db: DB,
    actor: Actor,
    owner_type: Literal["SUPPORT_TICKET"],
    owner_id: QueryID,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
):
    rows, total = service.list_ticket_attachments(
        db,
        actor,
        owner_id,
        page=page,
        page_size=page_size,
    )
    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


@router.post("/maintenance-orders", status_code=201)
def post_maintenance(
    body: MaintenanceCreate,
    request: Request,
    db: DB,
    actor: Staff,
    key: IdempotencyKey = None,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.prepare_maintenance_create(
            db, body
        ),
        execute=lambda context: service.create_maintenance(
            db, context, actor, body
        ),
        status_code=201,
        idempotent=True,
        key=key,
    )


@router.get("/maintenance-orders")
def list_maintenance(
    db: DB,
    actor: Staff,
    vehicle_id: OptionalQueryID = None,
    incident_id: OptionalQueryID = None,
    status_filter: Literal[
        "OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"
    ] | None = Query(None, alias="status"),
    assigned_to: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
):
    rows, total = service.list_maintenance_orders(
        db,
        vehicle_id=vehicle_id,
        incident_id=incident_id,
        status=status_filter,
        assigned_to=assigned_to,
        page=page,
        page_size=page_size,
    )
    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/maintenance-orders/{order_id}")
def get_maintenance(order_id: PathID, db: DB, actor: Staff):
    return make_response(service.get_maintenance_order(db, order_id))


@router.post("/maintenance-orders/{order_id}/start")
def start_maintenance(
    order_id: PathID,
    body: MaintenanceStart,
    request: Request,
    db: DB,
    actor: Staff,
    key: IdempotencyKey = None,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.lock_maintenance(db, order_id),
        execute=lambda context: service.change_maintenance(
            db, context, actor, "start", body
        ),
        idempotent=True,
        key=key,
    )


@router.post("/maintenance-orders/{order_id}/complete")
def complete_maintenance(
    order_id: PathID,
    body: MaintenanceComplete,
    request: Request,
    db: DB,
    actor: Staff,
    key: IdempotencyKey = None,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.lock_maintenance(db, order_id),
        execute=lambda context: service.change_maintenance(
            db, context, actor, "complete", body
        ),
        idempotent=True,
        key=key,
    )


@router.post("/maintenance-orders/{order_id}/cancel")
def cancel_maintenance(
    order_id: PathID,
    body: MaintenanceCancel,
    request: Request,
    db: DB,
    actor: Staff,
    key: IdempotencyKey = None,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.lock_maintenance(db, order_id),
        execute=lambda context: service.change_maintenance(
            db, context, actor, "cancel", body
        ),
        idempotent=True,
        key=key,
    )


@router.post("/rentals/{rental_id}/gps", status_code=201)
def post_gps(
    rental_id: PathID,
    body: GPSCreate,
    request: Request,
    db: DB,
    actor: Staff,
    key: IdempotencyKey = None,
):
    service.require_demo_gps()

    return write_response(
        db, request, actor, body,
        prepare=lambda: service.rental_access(
            db, rental_id, actor, lock=True
        ),
        execute=lambda rental: service.create_gps(
            db, rental, body
        ),
        status_code=201,
        idempotent=True,
        key=key,
    )


@router.get("/rentals/{rental_id}/gps/latest")
def get_latest_gps(rental_id: PathID, db: DB, actor: Actor):
    return make_response(service.get_latest_gps(db, rental_id, actor))


@router.get("/rentals/{rental_id}/gps")
def get_gps_history(
    rental_id: PathID,
    db: DB,
    actor: Actor,
    from_time: AwareDatetime | None = Query(None, alias="from"),
    to_time: AwareDatetime | None = Query(None, alias="to"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
):
    rows, total = service.list_gps_history(
        db,
        rental_id,
        actor,
        from_time=from_time,
        to_time=to_time,
        page=page,
        page_size=page_size,
    )
    return make_list_response(
        rows,
        page=page,
        page_size=page_size,
        total=total,
    )


@router.post("/rentals/{rental_id}/review", status_code=201)
def post_review(
    rental_id: PathID,
    body: ReviewCreate,
    request: Request,
    db: DB,
    actor: Customer,
):
    return write_response(
        db, request, actor, body,
        prepare=lambda: service.rental_access(
            db, rental_id, actor, lock=True
        ),
        execute=lambda rental: service.create_review(
            db, rental, body
        ),
        status_code=201,
    )


@router.get("/rentals/{rental_id}/review")
def get_review(rental_id: PathID, db: DB, actor: Actor):
    return make_response(service.get_rental_review(db, rental_id, actor))


@router.get("/faq/sources/{source_id}", name="faq_source")
def get_faq_source(source_id: str):
    return PlainTextResponse(faq.read_source(source_id))


@router.get("/faq")
def get_faqs(request: Request):
    def source_url(source_id):
        return str(
            request.url_for("faq_source", source_id=source_id)
        )

    return make_response([
        faq.public_faq(item, source_url)
        for item in faq.FAQS
    ])


@router.post("/chatbot/messages")
def post_chat_message(
    body: ChatMessage,
    request: Request,
    actor: Customer,
):
    enforce_user_rate_limit(
        request,
        actor.id,
        scope="chatbot",
        max_requests=env_int("CHATBOT_RATE_LIMIT_MAX_ATTEMPTS", 30),
        window_seconds=env_int("CHATBOT_RATE_LIMIT_WINDOW_SECONDS", 60),
        message="Bạn gửi câu hỏi quá nhanh. Vui lòng thử lại sau.",
    )

    def source_url(source_id):
        return str(
            request.url_for("faq_source", source_id=source_id)
        )

    return make_response(
        faq.answer(body.message, source_url)
    )
