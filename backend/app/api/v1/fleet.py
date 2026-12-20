"""Fleet and station APIs."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.dependencies import get_optional_current_user, require_role
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import User
from app.schemas.fleet import (
    BatteryUpdate,
    PriceCreate,
    StationCreate,
    StationUpdate,
    VehicleCreate,
    VehicleMoveRequest,
    VehicleStatusUpdate,
    VehicleUpdate,
)
from app.services import fleet as fleet_service
from app.services.uow import WriteResult

router = APIRouter(tags=["Fleet"], route_class=SafeAPIRoute)


def _json_write(result: WriteResult) -> JSONResponse:
    return JSONResponse(status_code=result.status_code, content=result.body)


@router.get("/stations")
def list_stations(
    q: str | None = Query(default=None, max_length=120),
    has_available_vehicles: bool | None = None,
    has_return_space: bool | None = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    data, total = fleet_service.list_public_stations(
        db,
        q=q,
        has_available_vehicles=has_available_vehicles,
        has_return_space=has_return_space,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/stations/{station_id}")
def get_station(
    station_id: PathID,
    current_user: User | None = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
):
    return make_response(
        fleet_service.get_station_detail(db, station_id, current_user)
    )


@router.get("/stations/{station_id}/vehicles")
def list_station_vehicles(
    station_id: PathID,
    model: str | None = Query(default=None, max_length=100),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    data, total = fleet_service.list_station_vehicles(
        db,
        station_id,
        model=model,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/vehicles")
def list_vehicles(
    station_id: OptionalQueryID = None,
    model: str | None = Query(default=None, max_length=100),
    q: str | None = Query(default=None, max_length=120),
    status_filter: str | None = Query(default=None, alias="status"),
    min_battery: int | None = Query(default=None, ge=0, le=100),
    max_battery: int | None = Query(default=None, ge=0, le=100),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User | None = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
):
    data, total = fleet_service.list_vehicles(
        db,
        current_user,
        station_id=station_id,
        model=model,
        q=q,
        status=status_filter,
        min_battery=min_battery,
        max_battery=max_battery,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/vehicles/{vehicle_id}")
def get_vehicle(
    vehicle_id: PathID,
    current_user: User | None = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
):
    return make_response(
        fleet_service.get_vehicle_detail(db, vehicle_id, current_user)
    )


@router.get("/admin/stations")
def list_admin_stations(
    q: str | None = Query(default=None, max_length=120),
    status_filter: str | None = Query(default=None, alias="status"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    _current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    data, total = fleet_service.list_admin_stations(
        db,
        q=q,
        status=status_filter,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.post("/stations", status_code=status.HTTP_201_CREATED)
def post_station(
    body: StationCreate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.create_station_tx(
            db, current_user, body, encode=jsonable_encoder
        )
    )


@router.patch("/stations/{station_id}")
def patch_station(
    station_id: PathID,
    body: StationUpdate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.update_station_tx(
            db, current_user, station_id, body, encode=jsonable_encoder
        )
    )


@router.post("/vehicles", status_code=status.HTTP_201_CREATED)
def post_vehicle(
    body: VehicleCreate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.create_vehicle_tx(
            db, current_user, body, encode=jsonable_encoder
        )
    )


@router.patch("/vehicles/{vehicle_id}")
def patch_vehicle(
    vehicle_id: PathID,
    body: VehicleUpdate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.update_vehicle_tx(
            db, current_user, vehicle_id, body, encode=jsonable_encoder
        )
    )


@router.patch("/vehicles/{vehicle_id}/battery")
def patch_vehicle_battery(
    vehicle_id: PathID,
    body: BatteryUpdate,
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.set_vehicle_battery_tx(
            db, current_user, vehicle_id, body, encode=jsonable_encoder
        )
    )


@router.post("/vehicles/{vehicle_id}/status")
def post_vehicle_status(
    vehicle_id: PathID,
    body: VehicleStatusUpdate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.set_vehicle_status_tx(
            db,
            current_user,
            vehicle_id,
            body,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )


@router.post("/vehicles/{vehicle_id}/move")
def post_vehicle_move(
    vehicle_id: PathID,
    body: VehicleMoveRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.move_vehicle_tx(
            db,
            current_user,
            vehicle_id,
            body,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )


@router.get("/vehicles/{vehicle_id}/move-history")
def list_move_history(
    vehicle_id: PathID,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    _current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    data, total = fleet_service.list_vehicle_move_history(
        db,
        vehicle_id,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/prices")
def list_prices(
    vehicle_id: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    _current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    data, total = fleet_service.list_prices(
        db,
        vehicle_id=vehicle_id,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/prices/{price_id}")
def get_price(
    price_id: PathID,
    _current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    return make_response(fleet_service.get_price_detail(db, price_id))


@router.post("/prices", status_code=status.HTTP_201_CREATED)
def post_price(
    body: PriceCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        fleet_service.create_price_version_tx(
            db,
            current_user,
            body,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )
