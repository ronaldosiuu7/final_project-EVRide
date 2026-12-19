"""Rental lifecycle, return quotes, invoices, and transactions."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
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
)
from app.services import rentals as rentals_service
from app.services.errors import ServiceError
from app.services.uow import WriteResult

router = APIRouter(tags=["Rentals"], route_class=SafeAPIRoute)


def _json_write(result: WriteResult) -> JSONResponse:
    return JSONResponse(status_code=result.status_code, content=result.body)


# Giữ adapter HTTP mỏng tương thích ngược cho test_domain_fixes.py
def _idempotency_error_response(
    session: Session,
    record,
    error: ServiceError,
) -> JSONResponse:
    result = rentals_service.finalize_idempotent_error(session, record, error)
    return _json_write(result)


@router.post("/rentals", status_code=status.HTTP_201_CREATED)
def post_rental(
    body: RentalCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    result = rentals_service.create_rental_tx(
        db,
        current_user,
        body,
        idempotency_key=idempotency_key,
        encode=jsonable_encoder,
    )
    return _json_write(result)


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
    result = rentals_service.cancel_rental_tx(
        db,
        current_user,
        rental_id,
        idempotency_key=idempotency_key,
        encode=jsonable_encoder,
    )
    return _json_write(result)


@router.post("/rentals/{rental_id}/cancel-operational")
def post_operational_cancel(
    rental_id: PathID,
    body: OperationalCancelRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    result = rentals_service.cancel_operational_tx(
        db,
        current_user,
        rental_id,
        body,
        idempotency_key=idempotency_key,
        encode=jsonable_encoder,
    )
    return _json_write(result)


@router.post("/rentals/{rental_id}/pickup")
def post_pickup(
    rental_id: PathID,
    body: PickupRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    result = rentals_service.pickup_rental_tx(
        db,
        current_user,
        rental_id,
        body,
        idempotency_key=idempotency_key,
        encode=jsonable_encoder,
    )
    return _json_write(result)


@router.post("/rentals/{rental_id}/initiate-return")
def post_initiate_return(
    rental_id: PathID,
    body: InitiateReturnRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    result = rentals_service.initiate_return_tx(
        db,
        current_user,
        rental_id,
        body,
        idempotency_key=idempotency_key,
        encode=jsonable_encoder,
    )
    return _json_write(result)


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
    result = rentals_service.settle_return_tx(
        db,
        current_user,
        rental_id,
        body,
        idempotency_key=idempotency_key,
        encode=jsonable_encoder,
    )
    return _json_write(result)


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
