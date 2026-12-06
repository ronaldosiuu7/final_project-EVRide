"""Rental lifecycle, return quotes, invoices, and transactions."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.dependencies import get_current_user, require_role
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import (
    Handover,
    Invoice,
    Rental,
    Transaction,
    User,
)
from app.schemas.rental import (
    InitiateReturnRequest,
    OperationalCancelRequest,
    PickupRequest,
    RentalCreate,
    ReturnQuoteRequest,
    ReturnRequest,
    handover_out,
    invoice_out,
    quote_out,
    rental_out,
    transaction_out,
)
from app.schemas.wallet import wallet_out
from app.services.errors import ServiceError
from app.services.idempotency import (
    begin_idempotent_request,
    complete_idempotent_request,
)
from app.services.tx_retry import run_with_deadlock_retry
from app.services.rentals import (
    LAZY_EXPIRATION_FLAG,
    cancel_operational_rental,
    cancel_rental,
    create_rental,
    create_return_quote,
    get_rental_snapshot,
    initiate_return,
    pickup_rental,
    settle_return,
)

router = APIRouter(tags=["Rentals"], route_class=SafeAPIRoute)
RENTAL_STATUSES = {
    "RESERVED",
    "IN_RENT",
    "RETURN_PENDING",
    "STOLEN",
    "INCIDENT_PENDING",
    "CLOSED_INCIDENT",
    "COMPLETED",
    "CANCELLED",
    "EXPIRED",
}
TRANSACTION_KINDS = {"PAYMENT", "DEPOSIT", "REFUND", "FEE", "ADJUSTMENT"}
TRANSACTION_STATUSES = {"PENDING", "SUCCESS", "FAILED"}


def _raise_service_error(error: ServiceError) -> None:
    raise HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    ) from error


def _validate_enum_filter(value: str | None, allowed: set[str], field: str) -> str | None:
    if value is None:
        return None
    normalized = value.strip().upper()
    if normalized not in allowed:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "VALIDATION_ERROR",
                "message": f"Giá trị lọc {field} không hợp lệ.",
            },
        )
    return normalized


def _rental_or_404(session: Session, rental_id: int, user: User) -> Rental:
    rental = session.get(Rental, rental_id)
    if rental is None or (
        user.role == "CUSTOMER" and rental.customer_id != user.id
    ):
        raise HTTPException(404, detail={"code": "NOT_FOUND", "message": "Lượt thuê không tồn tại."})
    return rental


def _commit_idempotent_response(
    session: Session,
    record,
    body: dict,
    status_code: int,
) -> JSONResponse:
    session.info.pop(LAZY_EXPIRATION_FLAG, None)
    encoded = jsonable_encoder(body)
    complete_idempotent_request(
        record, status_code=status_code, response_body=encoded
    )
    session.commit()
    return JSONResponse(status_code=status_code, content=encoded)


def _idempotency_error_response(session: Session, record, error: ServiceError):
    has_expiration = bool(session.info.pop(LAZY_EXPIRATION_FLAG, False))
    if record is None:
        session.rollback()
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": error.message},
        ) from error
    body = {
        "error": {"code": error.code, "message": error.message},
        "meta": make_response(None)["meta"],
    }
    if has_expiration:
        complete_idempotent_request(
            record, status_code=error.status_code, response_body=body
        )
        session.commit()
        return JSONResponse(status_code=error.status_code, content=body)
    session.rollback()
    raise HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    ) from error


@router.post("/rentals", status_code=status.HTTP_201_CREATED)
def post_rental(
    body: RentalCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    state: dict = {"record": None}

    def _execute():
        state["record"] = None
        db.info.pop(LAZY_EXPIRATION_FLAG, None)
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path="/api/v1/rentals",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        state["record"] = record
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        rental = create_rental(
            db,
            customer_id=current_user.id,
            vehicle_id=body.vehicle_id,
            pickup_station_id=body.pickup_station_id,
        )
        snapshot = get_rental_snapshot(db, rental)
        now = datetime.now(timezone.utc)
        response_body = make_response(rental_out(rental, snapshot, now=now))
        return _commit_idempotent_response(db, record, response_body, 201)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        return _idempotency_error_response(db, state["record"], error)
    except IntegrityError as error:
        db.info.pop(LAZY_EXPIRATION_FLAG, None)
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
        if constraint == "uq_active_customer_rental":
            raise HTTPException(
                409,
                detail={
                    "code": "ACTIVE_RENTAL_EXISTS",
                    "message": "Khách đang có lượt thuê chưa giải quyết.",
                },
            ) from error
        if constraint == "uq_active_vehicle_rental":
            raise HTTPException(
                409,
                detail={
                    "code": "VEHICLE_UNAVAILABLE",
                    "message": "Xe đã có lượt giữ/thuê khác.",
                },
            ) from error
        raise


@router.get("/rentals")
def list_rentals(
    status_filter: str | None = Query(default=None, alias="status"),
    vehicle_id: OptionalQueryID = None,
    pickup_station_id: OptionalQueryID = None,
    created_from: AwareDatetime | None = None,
    created_to: AwareDatetime | None = None,
    customer_id: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    normalized_status = _validate_enum_filter(
        status_filter, RENTAL_STATUSES, "status"
    )
    if (
        created_from is not None
        and created_to is not None
        and created_from > created_to
    ):
        raise HTTPException(
            status_code=400,
            detail={
                "code": "INVALID_DATE_RANGE",
                "message": "Khoảng thời gian không hợp lệ.",
            },
        )
    now = datetime.now(timezone.utc)
    predicates = []
    if current_user.role == "CUSTOMER":
        predicates.append(Rental.customer_id == current_user.id)
    elif customer_id is not None:
        predicates.append(Rental.customer_id == customer_id)
    if normalized_status == "RESERVED":
        predicates.append(Rental.status == "RESERVED")
        predicates.append(Rental.expires_at > now)
    elif normalized_status == "EXPIRED":
        predicates.append(
            or_(
                Rental.status == "EXPIRED",
                and_(Rental.status == "RESERVED", Rental.expires_at <= now),
            )
        )
    elif normalized_status:
        predicates.append(Rental.status == normalized_status)
    if vehicle_id is not None:
        predicates.append(Rental.vehicle_id == vehicle_id)
    if pickup_station_id is not None:
        predicates.append(Rental.pickup_station_id == pickup_station_id)
    if created_from is not None:
        predicates.append(Rental.created_at >= created_from)
    if created_to is not None:
        predicates.append(Rental.created_at <= created_to)
    count_query = select(func.count()).select_from(Rental).where(*predicates)
    rentals = db.scalars(
        select(Rental)
        .options(selectinload(Rental.pricing_snapshot))
        .where(*predicates)
        .order_by(Rental.created_at.desc(), Rental.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = db.scalar(count_query) or 0
    data = [
        rental_out(rental, rental.pricing_snapshot, now=now)
        for rental in rentals
    ]
    for row in data:
        if row["status"] == "RESERVED" and row["expires_at"] <= now:
            row["status"] = "EXPIRED"
            row["remaining_hold_seconds"] = 0
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/rentals/{rental_id}")
def get_rental(
    rental_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rental = _rental_or_404(db, rental_id, current_user)
    now = datetime.now(timezone.utc)
    data = rental_out(rental, get_rental_snapshot(db, rental), now=now)
    if data["status"] == "RESERVED" and rental.expires_at <= now:
        data["status"] = "EXPIRED"
        data["remaining_hold_seconds"] = 0
    return make_response(data)


@router.post("/rentals/{rental_id}/cancel")
def post_cancel(
    rental_id: PathID,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    record = None
    db.info.pop(LAZY_EXPIRATION_FLAG, None)
    try:
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/rentals/{rental_id}/cancel",
            key=idempotency_key,
            payload={},
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        rental = cancel_rental(db, rental_id=rental_id, customer_id=current_user.id)
        now = datetime.now(timezone.utc)
        response_body = make_response(
            rental_out(rental, get_rental_snapshot(db, rental), now=now)
        )
        return _commit_idempotent_response(db, record, response_body, 200)
    except ServiceError as error:
        return _idempotency_error_response(db, record, error)


@router.post("/rentals/{rental_id}/cancel-operational")
def post_operational_cancel(
    rental_id: PathID,
    body: OperationalCancelRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    record = None
    try:
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/rentals/{rental_id}/cancel-operational",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        rental = cancel_operational_rental(
            db,
            rental_id=rental_id,
            reason=body.reason,
            note=body.note,
            actor_id=current_user.id,
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            rental_out(rental, get_rental_snapshot(db, rental), now=now)
        )
        return _commit_idempotent_response(db, record, response_body, 200)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)


@router.post("/rentals/{rental_id}/pickup")
def post_pickup(
    rental_id: PathID,
    body: PickupRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    state: dict = {"record": None}

    def _execute():
        state["record"] = None
        db.info.pop(LAZY_EXPIRATION_FLAG, None)
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/rentals/{rental_id}/pickup",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        state["record"] = record
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        rental, handover, wallet = pickup_rental(
            db,
            rental_id=rental_id,
            station_id=body.station_id,
            battery_percent=body.battery_percent,
            note=body.note,
            staff_id=current_user.id,
            idempotency_record_id=record.id,
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            {
                "rental": rental_out(rental, get_rental_snapshot(db, rental), now=now),
                "handover": handover_out(handover),
                "wallet": wallet_out(wallet),
            }
        )
        return _commit_idempotent_response(db, record, response_body, 200)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        return _idempotency_error_response(db, state["record"], error)
    except IntegrityError as error:
        db.info.pop(LAZY_EXPIRATION_FLAG, None)
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
        if constraint == "uq_handovers_rental_kind":
            raise HTTPException(
                409,
                detail={
                    "code": "INVALID_RENTAL_STATE",
                    "message": "Lượt thuê đã được bàn giao trước đó.",
                },
            ) from error
        raise


@router.post("/rentals/{rental_id}/initiate-return")
def post_initiate_return(
    rental_id: PathID,
    body: InitiateReturnRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    def _execute():
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/rentals/{rental_id}/initiate-return",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        rental, handover = initiate_return(
            db,
            rental_id=rental_id,
            return_station_id=body.return_station_id,
            battery_percent=body.battery_percent,
            vehicle_condition=body.vehicle_condition,
            note=body.note,
            staff_id=current_user.id,
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            {
                "rental": rental_out(rental, get_rental_snapshot(db, rental), now=now),
                "handover": handover_out(handover),
            }
        )
        return _commit_idempotent_response(db, record, response_body, 200)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)
    except IntegrityError as error:
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
        if constraint == "uq_handovers_rental_kind":
            raise HTTPException(
                409,
                detail={
                    "code": "INVALID_RENTAL_STATE",
                    "message": "Lượt thuê đã được tiếp nhận trả trước đó.",
                },
            ) from error
        raise


@router.post("/rentals/{rental_id}/return-quote")
def post_return_quote(
    rental_id: PathID,
    body: ReturnQuoteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role not in ("CUSTOMER", "STAFF", "MANAGER"):
        raise HTTPException(403, detail={"code": "FORBIDDEN", "message": "Không đủ quyền."})
    try:
        quote, token = create_return_quote(
            db,
            rental_id=rental_id,
            return_station_id=body.return_station_id,
            promotion_code=body.promotion_code,
            actor_id=current_user.id,
            is_owner=current_user.role == "CUSTOMER",
        )
        db.commit()
        db.refresh(quote)
        return make_response(quote_out(quote, token))
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)


@router.post("/rentals/{rental_id}/return")
def post_return(
    rental_id: PathID,
    body: ReturnRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    def _execute():
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/rentals/{rental_id}/return",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        rental, handover, invoice, transactions, wallet = settle_return(
            db,
            rental_id=rental_id,
            quote_token=body.quote_token,
            staff_id=current_user.id,
            idempotency_record_id=record.id,
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            {
                "rental": rental_out(rental, get_rental_snapshot(db, rental), now=now),
                "handover": handover_out(handover),
                "invoice": invoice_out(invoice),
                "transactions": [transaction_out(row) for row in transactions],
                "wallet": wallet_out(wallet),
            }
        )
        return _commit_idempotent_response(db, record, response_body, 200)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)
    except IntegrityError as error:
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
        if constraint in {"invoices_rental_id_key", "uq_wallet_transactions_transaction"}:
            raise HTTPException(
                409,
                detail={
                    "code": "INVALID_RENTAL_STATE",
                    "message": "Lượt thuê đã được quyết toán trước đó.",
                },
            ) from error
        raise


@router.get("/rentals/{rental_id}/handovers")
def list_handovers(
    rental_id: PathID,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _rental_or_404(db, rental_id, current_user)
    query = select(Handover).where(Handover.rental_id == rental_id)
    total = db.scalar(
        select(func.count()).select_from(Handover).where(Handover.rental_id == rental_id)
    ) or 0
    rows = db.scalars(
        query.order_by(Handover.time, Handover.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return make_list_response(
        [handover_out(row) for row in rows],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/rentals/{rental_id}/invoice")
def get_invoice(
    rental_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _rental_or_404(db, rental_id, current_user)
    invoice = db.scalar(select(Invoice).where(Invoice.rental_id == rental_id))
    if invoice is None:
        raise HTTPException(404, detail={"code": "NOT_FOUND", "message": "Hóa đơn chưa được phát hành."})
    return make_response(invoice_out(invoice))


@router.get("/rentals/{rental_id}/transactions")
def list_rental_transactions(
    rental_id: PathID,
    kind: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _rental_or_404(db, rental_id, current_user)
    normalized_kind = _validate_enum_filter(kind, TRANSACTION_KINDS, "kind")
    normalized_status = _validate_enum_filter(
        status_filter, TRANSACTION_STATUSES, "status"
    )
    predicates = [Transaction.rental_id == rental_id]
    if normalized_kind:
        predicates.append(Transaction.kind == normalized_kind)
    if normalized_status:
        predicates.append(Transaction.status == normalized_status)
    total = db.scalar(
        select(func.count()).select_from(Transaction).where(*predicates)
    ) or 0
    rows = db.scalars(
        select(Transaction)
        .where(*predicates)
        .order_by(Transaction.created_at.desc(), Transaction.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return make_list_response(
        [transaction_out(row) for row in rows],
        page=page,
        page_size=page_size,
        total=total,
    )
