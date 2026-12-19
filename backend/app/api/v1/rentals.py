"""Rental lifecycle, return quotes, invoices, and transactions."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, Query, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, require_role
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import User
from app.schemas.rental import (
    InitiateReturnRequest,
    OperationalCancelRequest,
    PickupRequest,
    RentalCreate,
    ReturnQuoteRequest,
    ReturnRequest,
    handover_out,
    invoice_out,
    rental_out,
    transaction_out,
)
from app.schemas.wallet import wallet_out
from app.services import rentals as rentals_service
from app.services.errors import ServiceError
from app.services.idempotency import (
    begin_idempotent_request,
    complete_idempotent_request,
)
from app.services.tx_retry import run_with_deadlock_retry

router = APIRouter(tags=["Rentals"], route_class=SafeAPIRoute)


def _raise_service_error(error: ServiceError) -> None:
    raise ServiceError(
        error.status_code,
        error.code,
        error.message,
    ) from error


def _commit_idempotent_response(
    session: Session,
    record,
    body: dict,
    status_code: int,
) -> JSONResponse:
    session.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, None)
    encoded = jsonable_encoder(body)
    complete_idempotent_request(
        record, status_code=status_code, response_body=encoded
    )
    session.commit()
    return JSONResponse(status_code=status_code, content=encoded)


def _idempotency_error_response(session: Session, record, error: ServiceError):
    has_expiration = bool(session.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, False))
    if record is None:
        session.rollback()
        raise ServiceError(
            error.status_code,
            error.code,
            error.message,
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
    raise ServiceError(
        error.status_code,
        error.code,
        error.message,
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
        db.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, None)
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
        rental = rentals_service.create_rental(
            db,
            customer_id=current_user.id,
            vehicle_id=body.vehicle_id,
            pickup_station_id=body.pickup_station_id,
        )
        snapshot = rentals_service.get_rental_snapshot(db, rental)
        now = datetime.now(timezone.utc)
        response_body = make_response(rental_out(rental, snapshot, now=now))
        return _commit_idempotent_response(db, record, response_body, 201)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        return _idempotency_error_response(db, state["record"], error)
    except IntegrityError as error:
        db.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, None)
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
        if constraint == "uq_active_customer_rental":
            raise ServiceError(
                409,
                "ACTIVE_RENTAL_EXISTS",
                "Khách đang có lượt thuê chưa giải quyết.",
            ) from error
        if constraint == "uq_active_vehicle_rental":
            raise ServiceError(
                409,
                "VEHICLE_UNAVAILABLE",
                "Xe đã có lượt giữ/thuê khác.",
            ) from error
        raise


@router.get("/users/me/rental-summary")
def get_my_rental_summary(
    created_from: AwareDatetime | None = None,
    created_to: AwareDatetime | None = None,
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    """Tổng hợp số liệu chuyến thuê đã hoàn tất của chính khách hàng."""
    return make_response(
        rentals_service.get_customer_rental_summary(
            db,
            current_user,
            created_from=created_from,
            created_to=created_to,
        )
    )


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
    data, total = rentals_service.list_rentals(
        db,
        current_user,
        status=status_filter,
        vehicle_id=vehicle_id,
        pickup_station_id=pickup_station_id,
        created_from=created_from,
        created_to=created_to,
        customer_id=customer_id,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/rentals/{rental_id}")
def get_rental(
    rental_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return make_response(
        rentals_service.get_rental_detail(db, rental_id, current_user)
    )


@router.post("/rentals/{rental_id}/cancel")
def post_cancel(
    rental_id: PathID,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    record = None
    db.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, None)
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
        rental = rentals_service.cancel_rental(
            db, rental_id=rental_id, customer_id=current_user.id
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            rental_out(rental, rentals_service.get_rental_snapshot(db, rental), now=now)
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
        rental = rentals_service.cancel_operational_rental(
            db,
            rental_id=rental_id,
            reason=body.reason,
            note=body.note,
            actor_id=current_user.id,
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            rental_out(rental, rentals_service.get_rental_snapshot(db, rental), now=now)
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
        db.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, None)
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
        rental, handover, wallet = rentals_service.pickup_rental(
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
                "rental": rental_out(
                    rental, rentals_service.get_rental_snapshot(db, rental), now=now
                ),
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
        db.info.pop(rentals_service.LAZY_EXPIRATION_FLAG, None)
        db.rollback()
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
        if constraint == "uq_handovers_rental_kind":
            raise ServiceError(
                409,
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được bàn giao trước đó.",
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
        rental, handover = rentals_service.initiate_return(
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
                "rental": rental_out(
                    rental, rentals_service.get_rental_snapshot(db, rental), now=now
                ),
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
            raise ServiceError(
                409,
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được tiếp nhận trả trước đó.",
            ) from error
        raise


@router.post("/rentals/{rental_id}/return-quote")
def post_return_quote(
    rental_id: PathID,
    body: ReturnQuoteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return make_response(
        rentals_service.request_return_quote(db, current_user, rental_id, body)
    )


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
        rental, handover, invoice, transactions, wallet = rentals_service.settle_return(
            db,
            rental_id=rental_id,
            quote_token=body.quote_token,
            staff_id=current_user.id,
            idempotency_record_id=record.id,
        )
        now = datetime.now(timezone.utc)
        response_body = make_response(
            {
                "rental": rental_out(
                    rental, rentals_service.get_rental_snapshot(db, rental), now=now
                ),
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
            raise ServiceError(
                409,
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được quyết toán trước đó.",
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
    rows, total = rentals_service.list_rental_handovers(
        db,
        rental_id,
        current_user,
        page=page,
        page_size=page_size,
    )
    return make_list_response(rows, page=page, page_size=page_size, total=total)


@router.get("/rentals/{rental_id}/invoice")
def get_invoice(
    rental_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return make_response(
        rentals_service.get_rental_invoice(db, rental_id, current_user)
    )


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
    rows, total = rentals_service.list_rental_transactions(
        db,
        rental_id,
        current_user,
        kind=kind,
        status=status_filter,
        page=page,
        page_size=page_size,
    )
    return make_list_response(rows, page=page, page_size=page_size, total=total)
