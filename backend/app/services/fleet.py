"""Transactional business rules for stations, vehicles, and their prices."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.models import (
    AuditLog,
    MaintenanceOrder,
    Rental,
    Station,
    User,
    Vehicle,
    VehicleMoveAudit,
    VehiclePricingHistory,
)
from app.schemas.fleet import (
    BatteryUpdate,
    PriceCreate,
    StationCreate,
    StationUpdate,
    VehicleCreate,
    VehicleMoveRequest,
    VehicleStatusUpdate,
    VehicleUpdate,
    price_out,
    station_out,
    vehicle_out,
)
from app.services import uow
from app.services.errors import ServiceError
from app.services.uow import WriteResult
from app.services.rental_guards import vehicle_blocking_clause

LOCAL_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
BATTERY_UPDATABLE_STATUSES = ("AVAILABLE", "RESERVED", "MAINTENANCE")
STATUS_TRANSITION_SOURCES = ("AVAILABLE", "MAINTENANCE")


def _clock(session: Session) -> datetime:
    now = session.scalar(select(func.clock_timestamp()))
    if now is None:
        raise RuntimeError("The database did not return clock_timestamp().")
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def station_is_open(station: Station, now: datetime | None = None) -> bool:
    if station.status != "ACTIVE":
        return False
    if station.opens_at is None:
        return True
    local_time = (now or datetime.now(timezone.utc)).astimezone(LOCAL_TZ).time()
    if station.opens_at < station.closes_at:
        return station.opens_at <= local_time < station.closes_at
    return local_time >= station.opens_at or local_time < station.closes_at


def station_counts_map(
    session: Session, station_ids: Sequence[int]
) -> dict[int, tuple[int, int]]:
    unique_ids = list(dict.fromkeys(station_ids))
    if not unique_ids:
        return {}
    blocked_vehicle = (
        select(MaintenanceOrder.id)
        .where(
            MaintenanceOrder.vehicle_id == Vehicle.id,
            MaintenanceOrder.status.in_(("OPEN", "IN_PROGRESS")),
        )
        .exists()
    )
    rows = session.execute(
        select(
            Vehicle.current_station_id,
            func.count(Vehicle.id).label("occupied"),
            func.count(Vehicle.id)
            .filter(
                Vehicle.status == "AVAILABLE",
                Vehicle.battery_percent >= 30,
                ~blocked_vehicle,
            )
            .label("rentable"),
        )
        .where(Vehicle.current_station_id.in_(unique_ids))
        .group_by(Vehicle.current_station_id)
    ).all()
    counts = {station_id: (0, 0) for station_id in unique_ids}
    for station_id, occupied, rentable in rows:
        if station_id is not None:
            counts[station_id] = (int(occupied or 0), int(rentable or 0))
    return counts


def station_counts(session: Session, station_id: int) -> tuple[int, int]:
    return station_counts_map(session, [station_id]).get(station_id, (0, 0))


def _free_slots_for_locked_station(session: Session, station: Station) -> int:
    occupied, _ = station_counts(session, station.id)
    if occupied > station.capacity:
        raise ServiceError(
            409,
            "STATION_CAPACITY_INCONSISTENT",
            "Sức chứa trạm đã vượt giới hạn.",
        )
    return station.capacity - occupied


def count_free_slots(session: Session, station_id: int) -> int:
    station = session.scalar(
        select(Station)
        .where(Station.id == station_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if station is None:
        raise ServiceError(404, "NOT_FOUND", "Trạm không tồn tại.")
    return _free_slots_for_locked_station(session, station)


def require_no_active_rental(session: Session, vehicle_id: int) -> None:
    exists = session.scalar(
        select(Rental.id).where(
            Rental.vehicle_id == vehicle_id,
            vehicle_blocking_clause(),
        ).limit(1)
    )
    if exists is not None:
        raise ServiceError(409, "ACTIVE_RENTAL_EXISTS", "Xe đang có lượt thuê/giữ chỗ.")


def create_station(
    session: Session, payload: dict, actor_id: int | None = None
) -> Station:
    station = Station(**payload, status="ACTIVE")
    session.add(station)
    session.flush()
    if actor_id is not None:
        now = _clock(session)
        session.add(
            AuditLog(
                actor_id=actor_id,
                action="STATION_CREATED",
                resource_type="stations",
                resource_id=str(station.id),
                before_data=None,
                after_data={
                    "name": station.name,
                    "capacity": station.capacity,
                    "status": station.status,
                },
                created_at=now,
            )
        )
        session.flush()
    return station


def update_station(
    session: Session,
    station_id: int,
    payload: dict,
    actor_id: int | None = None,
) -> Station:
    station = session.scalar(
        select(Station)
        .where(Station.id == station_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if station is None:
        raise ServiceError(404, "NOT_FOUND", "Trạm không tồn tại.")
    values = dict(payload)
    for required_field in ("name", "address", "latitude", "longitude", "capacity", "status"):
        if required_field in values and values[required_field] is None:
            raise ServiceError(422, "VALIDATION_ERROR", f"Trường {required_field} không được là null.")
    if "capacity" in values:
        occupied = session.scalar(
            select(func.count()).select_from(Vehicle).where(
                Vehicle.current_station_id == station_id
            )
        ) or 0
        if values["capacity"] < occupied:
            raise ServiceError(409, "STATION_FULL", "Không thể giảm sức chứa dưới số xe đang ở trạm.")
    if values.get("status") == "INACTIVE":
        occupied_or_reserved = session.scalar(
            select(func.count()).select_from(Vehicle).where(
                Vehicle.current_station_id == station_id
            )
        ) or 0
        held = session.scalar(
            select(func.count()).select_from(Rental).where(
                Rental.pickup_station_id == station_id,
                Rental.status == "RESERVED",
            )
        ) or 0
        if occupied_or_reserved or held:
            raise ServiceError(
                409, "STATION_NOT_EMPTY", "Không thể ngừng trạm còn xe hoặc lượt giữ chỗ."
            )
    before = {
        "name": station.name,
        "capacity": station.capacity,
        "status": station.status,
    }
    for key, value in values.items():
        setattr(station, key, value)
    if actor_id is not None and values:
        now = _clock(session)
        session.add(
            AuditLog(
                actor_id=actor_id,
                action="STATION_UPDATED",
                resource_type="stations",
                resource_id=str(station.id),
                before_data=before,
                after_data={
                    "name": station.name,
                    "capacity": station.capacity,
                    "status": station.status,
                },
                created_at=now,
            )
        )
    session.flush()
    return station


def create_vehicle(session: Session, payload: dict, actor_id: int) -> Vehicle:
    station = session.scalar(
        select(Station)
        .where(Station.id == payload["current_station_id"])
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    now = _clock(session)
    if station is None or not station_is_open(station, now):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm không tồn tại hoặc đang đóng.")
    if _free_slots_for_locked_station(session, station) <= 0:
        raise ServiceError(409, "STATION_FULL", "Trạm đã hết chỗ.")
    vehicle = Vehicle(**payload, status="AVAILABLE", created_at=now)
    session.add(vehicle)
    session.flush()
    session.add(
        VehiclePricingHistory(
            vehicle_id=vehicle.id,
            changed_by=actor_id,
            version_number=1,
            old_first_30_minutes_price=None,
            new_first_30_minutes_price=vehicle.first_30_minutes_price,
            old_extra_minute_price=None,
            new_extra_minute_price=vehicle.extra_minute_price,
            old_deposit_amount=None,
            new_deposit_amount=vehicle.deposit_amount,
            created_at=now,
        )
    )
    session.add(
        AuditLog(
            actor_id=actor_id,
            action="VEHICLE_CREATED",
            resource_type="vehicle",
            resource_id=str(vehicle.id),
            before_data=None,
            after_data={
                "current_station_id": str(vehicle.current_station_id),
                "name": vehicle.name,
                "model": vehicle.model,
                "battery_percent": vehicle.battery_percent,
                "status": vehicle.status,
            },
            created_at=now,
        )
    )
    session.flush()
    return vehicle


def update_vehicle(
    session: Session,
    vehicle_id: int,
    payload: dict,
    actor_id: int | None = None,
) -> Vehicle:
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    for required_field in ("name", "model"):
        if required_field in payload and payload[required_field] is None:
            raise ServiceError(422, "VALIDATION_ERROR", f"Trường {required_field} không được là null.")
    if vehicle.status in ("STOLEN", "SUSPECTED_STOLEN"):
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Không thể sửa xe đang báo mất.")
    if payload.get("model") and payload["model"].casefold() != vehicle.model.casefold():
        require_no_active_rental(session, vehicle_id)
    before = {"name": vehicle.name, "model": vehicle.model}
    for key, value in payload.items():
        setattr(vehicle, key, value)
    if actor_id is not None and payload:
        now = _clock(session)
        session.add(
            AuditLog(
                actor_id=actor_id,
                action="VEHICLE_UPDATED",
                resource_type="vehicle",
                resource_id=str(vehicle.id),
                before_data=before,
                after_data={"name": vehicle.name, "model": vehicle.model},
                created_at=now,
            )
        )
    session.flush()
    return vehicle


def set_vehicle_battery(
    session: Session, vehicle_id: int, battery_percent: int, note: str, actor_id: int
) -> Vehicle:
    normalized_note = note.strip()
    if not normalized_note:
        raise ServiceError(422, "VALIDATION_ERROR", "Ghi chú không được để trống.")
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    if (
        vehicle.current_station_id is None
        or vehicle.status not in BATTERY_UPDATABLE_STATUSES
    ):
        raise ServiceError(
            409,
            "INVALID_VEHICLE_STATE",
            "Chỉ được cập nhật pin khi xe ở trạm và ở trạng thái AVAILABLE, RESERVED hoặc MAINTENANCE.",
        )
    now = _clock(session)
    before = {"battery_percent": vehicle.battery_percent}
    vehicle.battery_percent = battery_percent
    session.add(
        AuditLog(
            actor_id=actor_id,
            action="VEHICLE_BATTERY_UPDATED",
            resource_type="vehicle",
            resource_id=str(vehicle.id),
            before_data=before,
            after_data={"battery_percent": battery_percent, "note": normalized_note},
            created_at=now,
        )
    )
    session.flush()
    return vehicle


def set_vehicle_status(
    session: Session, vehicle_id: int, target_status: str, note: str, actor_id: int
) -> Vehicle:
    normalized_note = note.strip()
    if not normalized_note:
        raise ServiceError(422, "VALIDATION_ERROR", "Ghi chú không được để trống.")
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    if target_status not in STATUS_TRANSITION_SOURCES:
        raise ServiceError(422, "INVALID_REQUEST", "Trạng thái đích không hợp lệ.")
    if vehicle.status not in STATUS_TRANSITION_SOURCES:
        raise ServiceError(
            409,
            "INVALID_VEHICLE_STATE",
            "Chỉ được chuyển trạng thái giữa AVAILABLE và MAINTENANCE.",
        )
    if (
        vehicle.status == "MAINTENANCE"
        and target_status == "AVAILABLE"
    ):
        actor = session.get(User, actor_id)

        if (
            actor is None
            or actor.role != "MANAGER"
            or actor.status != "ACTIVE"
        ):
            raise ServiceError(
                403,
                "FORBIDDEN",
                "Chỉ MANAGER được mở lại xe sau bảo trì.",
            )
    if target_status == vehicle.status:
        return vehicle
    if vehicle.current_station_id is None:
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Xe phải đang ở trạm.")
    require_no_active_rental(session, vehicle.id)
    if target_status == "AVAILABLE":
        active_order = session.scalar(
            select(MaintenanceOrder.id).where(
                MaintenanceOrder.vehicle_id == vehicle.id,
                MaintenanceOrder.status.in_(("OPEN", "IN_PROGRESS")),
            ).limit(1)
        )
        if active_order is not None:
            raise ServiceError(409, "ACTIVE_MAINTENANCE_ORDER", "Xe còn phiếu bảo trì đang xử lý.")
    now = _clock(session)
    before = {"status": vehicle.status}
    vehicle.status = target_status
    session.add(
        AuditLog(
            actor_id=actor_id,
            action="VEHICLE_STATUS_UPDATED",
            resource_type="vehicle",
            resource_id=str(vehicle.id),
            before_data=before,
            after_data={"status": target_status, "note": normalized_note},
            created_at=now,
        )
    )
    session.flush()
    return vehicle


def move_vehicle(
    session: Session,
    vehicle_id: int,
    target_station_id: int,
    note: str | None,
    actor_id: int,
    idempotency_record_id: int | None = None,
) -> Vehicle:
    preliminary = session.execute(
        select(Vehicle.id, Vehicle.current_station_id).where(Vehicle.id == vehicle_id)
    ).one_or_none()
    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    if preliminary.current_station_id is None:
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Xe hiện không ở trạm.")
    source_id = preliminary.current_station_id
    if source_id == target_station_id:
        raise ServiceError(422, "INVALID_REQUEST", "Trạm đích phải khác trạm hiện tại.")

    stations = session.scalars(
        select(Station)
        .where(Station.id.in_(sorted((source_id, target_station_id))))
        .order_by(Station.id)
        .execution_options(populate_existing=True)
        .with_for_update()
    ).all()
    stations_by_id = {station.id: station for station in stations}
    source = stations_by_id.get(source_id)
    target = stations_by_id.get(target_station_id)
    now = _clock(session)
    if source is None or target is None or not station_is_open(target, now):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm nguồn/đích không khả dụng.")

    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if vehicle is None or vehicle.current_station_id != source_id:
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Vị trí xe đã thay đổi, hãy thử lại.")
    if vehicle.status in ("RESERVED", "RENTED", "RETURN_PENDING", "SUSPECTED_STOLEN", "STOLEN"):
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Không thể điều chuyển xe đang giữ/thuê.")
    require_no_active_rental(session, vehicle.id)
    if _free_slots_for_locked_station(session, target) <= 0:
        raise ServiceError(409, "STATION_FULL", "Trạm đích đã hết chỗ.")

    vehicle.current_station_id = target.id
    audit = VehicleMoveAudit(
        vehicle_id=vehicle.id,
        from_station_id=source.id,
        to_station_id=target.id,
        actor_id=actor_id,
        idempotency_record_id=idempotency_record_id,
        note=note.strip() if isinstance(note, str) and note.strip() else None,
        moved_at=now,
    )
    session.add(audit)
    session.flush()
    return vehicle


def create_price_version(
    session: Session, vehicle_id: int, prices: dict, actor_id: int
) -> VehiclePricingHistory:
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    now = _clock(session)
    last_version = session.scalar(
        select(func.max(VehiclePricingHistory.version_number)).where(
            VehiclePricingHistory.vehicle_id == vehicle.id
        )
    ) or 0
    row = VehiclePricingHistory(
        vehicle_id=vehicle.id,
        changed_by=actor_id,
        version_number=last_version + 1,
        old_first_30_minutes_price=vehicle.first_30_minutes_price,
        new_first_30_minutes_price=prices["first_30_minutes_price"],
        old_extra_minute_price=vehicle.extra_minute_price,
        new_extra_minute_price=prices["extra_minute_price"],
        old_deposit_amount=vehicle.deposit_amount,
        new_deposit_amount=prices["deposit_amount"],
        created_at=now,
    )
    vehicle.first_30_minutes_price = prices["first_30_minutes_price"]
    vehicle.extra_minute_price = prices["extra_minute_price"]
    vehicle.deposit_amount = prices["deposit_amount"]
    session.add(row)
    session.flush()
    session.add(
        AuditLog(
            actor_id=actor_id,
            action="VEHICLE_PRICE_UPDATED",
            resource_type="vehicle",
            resource_id=str(vehicle.id),
            before_data={
                "first_30_minutes_price": f"{row.old_first_30_minutes_price:.2f}",
                "extra_minute_price": f"{row.old_extra_minute_price:.2f}",
                "deposit_amount": f"{row.old_deposit_amount:.2f}",
            },
            after_data={
                "version_number": row.version_number,
                "first_30_minutes_price": f"{row.new_first_30_minutes_price:.2f}",
                "extra_minute_price": f"{row.new_extra_minute_price:.2f}",
                "deposit_amount": f"{row.new_deposit_amount:.2f}",
            },
            created_at=now,
        )
    )
    session.flush()
    return row

STATION_STATUSES = {"ACTIVE", "INACTIVE"}
VEHICLE_STATUSES = {
    "AVAILABLE",
    "RESERVED",
    "RENTED",
    "RETURN_PENDING",
    "MAINTENANCE",
    "SUSPECTED_STOLEN",
    "STOLEN",
}


def _identity(value: Any) -> Any:
    return value


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _validate_enum_filter(value: str | None, allowed: set[str], field: str) -> str | None:
    if value is None:
        return None
    normalized = value.strip().upper()
    if normalized not in allowed:
        raise ServiceError(
            422,
            "VALIDATION_ERROR",
            f"Giá trị lọc {field} không hợp lệ.",
        )
    return normalized


def _public_vehicle_query():
    local_time = datetime.now(LOCAL_TZ).time()
    active_maintenance = (
        select(MaintenanceOrder.id)
        .where(
            MaintenanceOrder.vehicle_id == Vehicle.id,
            MaintenanceOrder.status.in_(("OPEN", "IN_PROGRESS")),
        )
        .exists()
    )
    active_station = (
        select(Station.id)
        .where(
            Station.id == Vehicle.current_station_id,
            Station.status == "ACTIVE",
            or_(
                Station.opens_at.is_(None),
                and_(
                    Station.opens_at < Station.closes_at,
                    Station.opens_at <= local_time,
                    Station.closes_at > local_time,
                ),
                and_(
                    Station.opens_at > Station.closes_at,
                    or_(
                        Station.opens_at <= local_time,
                        Station.closes_at > local_time,
                    ),
                ),
            ),
        )
        .exists()
    )
    return select(Vehicle).where(
        Vehicle.status == "AVAILABLE",
        Vehicle.battery_percent >= 30,
        Vehicle.current_station_id.is_not(None),
        active_station,
        ~active_maintenance,
    )


def _station_view(
    session: Session,
    station: Station,
    *,
    counts_by_id: dict[int, tuple[int, int]] | None = None,
    now: datetime | None = None,
) -> dict:
    if counts_by_id is not None:
        occupied, rentable = counts_by_id.get(station.id, (0, 0))
    else:
        occupied, rentable = station_counts(session, station.id)
    if not station_is_open(station, now):
        rentable = 0
    return station_out(station, occupied=occupied, rentable=rentable)


def _paginate(query, count_query, session: Session, page: int, page_size: int):
    total = session.scalar(count_query) or 0
    items = session.scalars(
        query.offset((page - 1) * page_size).limit(page_size)
    ).all()
    return items, total


def list_public_stations(
    db: Session,
    *,
    q: str | None = None,
    has_available_vehicles: bool | None = None,
    has_return_space: bool | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    query = select(Station).where(Station.status == "ACTIVE")
    if q and q.strip():
        pattern = f"%{_escape_like(q.strip())}%"
        query = query.where(
            Station.name.ilike(pattern, escape="\\")
            | Station.address.ilike(pattern, escape="\\")
        )
    stations = db.scalars(query.order_by(Station.id)).all()
    counts_by_id = station_counts_map(db, [station.id for station in stations])
    now = datetime.now(timezone.utc)
    result = []
    for station in stations:
        occupied, rentable = counts_by_id.get(station.id, (0, 0))
        is_open = station_is_open(station, now)
        if not is_open:
            rentable = 0
        if (
            has_available_vehicles is not None
            and (rentable > 0) != has_available_vehicles
        ):
            continue
        has_space = station.capacity - occupied > 0 and is_open
        if has_return_space is not None and has_space != has_return_space:
            continue
        result.append(station_out(station, occupied=occupied, rentable=rentable))
    total = len(result)
    start = (page - 1) * page_size
    return result[start : start + page_size], total


def get_station_detail(
    db: Session,
    station_id: int,
    actor: User | None,
) -> dict:
    station = db.get(Station, station_id)
    is_staff = actor is not None and actor.role in ("STAFF", "MANAGER")
    if station is None or (not is_staff and station.status != "ACTIVE"):
        raise ServiceError(404, "NOT_FOUND", "Trạm không tồn tại.")
    return _station_view(db, station)


def list_station_vehicles(
    db: Session,
    station_id: int,
    *,
    model: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    station = db.get(Station, station_id)
    if station is None or station.status != "ACTIVE":
        raise ServiceError(404, "NOT_FOUND", "Trạm không tồn tại.")
    query = _public_vehicle_query().where(Vehicle.current_station_id == station_id)
    if model and model.strip():
        query = query.where(func.upper(Vehicle.model) == model.strip().upper())
    count_query = select(func.count()).select_from(query.subquery())
    vehicles, total = _paginate(
        query.order_by(Vehicle.id), count_query, db, page, page_size
    )
    return [vehicle_out(vehicle) for vehicle in vehicles], total


def list_vehicles(
    db: Session,
    actor: User | None,
    *,
    station_id: int | None = None,
    model: str | None = None,
    q: str | None = None,
    status: str | None = None,
    min_battery: int | None = None,
    max_battery: int | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    if (
        min_battery is not None
        and max_battery is not None
        and min_battery > max_battery
    ):
        raise ServiceError(
            422,
            "VALIDATION_ERROR",
            "min_battery không được lớn hơn max_battery.",
        )
    query = _public_vehicle_query()
    is_staff = actor is not None and actor.role in ("STAFF", "MANAGER")
    if is_staff:
        query = select(Vehicle)
        normalized_status = _validate_enum_filter(status, VEHICLE_STATUSES, "status")
        if normalized_status:
            query = query.where(Vehicle.status == normalized_status)
        if min_battery is not None:
            query = query.where(Vehicle.battery_percent >= min_battery)
        if max_battery is not None:
            query = query.where(Vehicle.battery_percent <= max_battery)
    if station_id is not None:
        query = query.where(Vehicle.current_station_id == station_id)
    if model and model.strip():
        query = query.where(func.upper(Vehicle.model) == model.strip().upper())
    if q and q.strip():
        pattern = f"%{_escape_like(q.strip())}%"
        query = query.where(
            Vehicle.name.ilike(pattern, escape="\\")
            | Vehicle.model.ilike(pattern, escape="\\")
        )
    count_query = select(func.count()).select_from(query.subquery())
    vehicles, total = _paginate(
        query.order_by(Vehicle.id), count_query, db, page, page_size
    )
    return [vehicle_out(vehicle) for vehicle in vehicles], total


def get_vehicle_detail(
    db: Session,
    vehicle_id: int,
    actor: User | None,
) -> dict:
    vehicle = db.get(Vehicle, vehicle_id)
    is_staff = actor is not None and actor.role in ("STAFF", "MANAGER")
    if vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    if not is_staff:
        public_vehicle = db.scalar(
            _public_vehicle_query().where(Vehicle.id == vehicle_id)
        )
        if public_vehicle is None:
            raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    return vehicle_out(vehicle)


def list_admin_stations(
    db: Session,
    *,
    q: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    query = select(Station)
    count_query = select(func.count()).select_from(Station)
    normalized_status = _validate_enum_filter(status, STATION_STATUSES, "status")
    if normalized_status:
        query = query.where(Station.status == normalized_status)
        count_query = count_query.where(Station.status == normalized_status)
    if q and q.strip():
        pattern = f"%{_escape_like(q.strip())}%"
        predicate = Station.name.ilike(pattern, escape="\\") | Station.address.ilike(
            pattern, escape="\\"
        )
        query = query.where(predicate)
        count_query = count_query.where(predicate)
    stations, total = _paginate(
        query.order_by(Station.id), count_query, db, page, page_size
    )
    counts_by_id = station_counts_map(db, [station.id for station in stations])
    now = datetime.now(timezone.utc)
    return [
        _station_view(db, station, counts_by_id=counts_by_id, now=now)
        for station in stations
    ], total


def create_station_tx(
    db: Session,
    actor: User,
    body: StationCreate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        station = create_station(db, body.model_dump(), actor_id=actor.id)
        db.flush()
        db.refresh(station)
        return _station_view(db, station)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=201,
        idempotent=False,
    )


def update_station_tx(
    db: Session,
    actor: User,
    station_id: int,
    body: StationUpdate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        station = update_station(
            db,
            station_id,
            body.model_dump(exclude_unset=True),
            actor_id=actor.id,
        )
        db.flush()
        db.refresh(station)
        return _station_view(db, station)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=200,
        idempotent=False,
    )


def create_vehicle_tx(
    db: Session,
    actor: User,
    body: VehicleCreate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        vehicle = create_vehicle(db, body.model_dump(), actor.id)
        db.flush()
        db.refresh(vehicle)
        return vehicle_out(vehicle)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=201,
        idempotent=False,
    )


def update_vehicle_tx(
    db: Session,
    actor: User,
    vehicle_id: int,
    body: VehicleUpdate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        vehicle = update_vehicle(
            db,
            vehicle_id,
            body.model_dump(exclude_unset=True),
            actor_id=actor.id,
        )
        db.flush()
        db.refresh(vehicle)
        return vehicle_out(vehicle)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=200,
        idempotent=False,
    )


def set_vehicle_battery_tx(
    db: Session,
    actor: User,
    vehicle_id: int,
    body: BatteryUpdate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        vehicle = set_vehicle_battery(
            db, vehicle_id, body.battery_percent, body.note, actor.id
        )
        db.flush()
        db.refresh(vehicle)
        return vehicle_out(vehicle)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=200,
        idempotent=False,
    )


def set_vehicle_status_tx(
    db: Session,
    actor: User,
    vehicle_id: int,
    body: VehicleStatusUpdate,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        vehicle = set_vehicle_status(
            db, vehicle_id, body.status, body.note, actor.id
        )
        db.flush()
        db.refresh(vehicle)
        return vehicle_out(vehicle)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=200,
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/vehicles/{vehicle_id}/status",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
    )


def move_vehicle_tx(
    db: Session,
    actor: User,
    vehicle_id: int,
    body: VehicleMoveRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx, record):
        vehicle = move_vehicle(
            db,
            vehicle_id,
            body.target_station_id,
            body.note,
            actor.id,
            record.id,
        )
        db.flush()
        db.refresh(vehicle)
        return vehicle_out(vehicle)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=200,
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/vehicles/{vehicle_id}/move",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        pass_idempotency_record=True,
        retry_deadlock=True,
    )


def list_vehicle_move_history(
    db: Session,
    vehicle_id: int,
    *,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    if db.get(Vehicle, vehicle_id) is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    query = select(VehicleMoveAudit).where(VehicleMoveAudit.vehicle_id == vehicle_id)
    count_query = select(func.count()).select_from(VehicleMoveAudit).where(
        VehicleMoveAudit.vehicle_id == vehicle_id
    )
    records, total = _paginate(
        query.order_by(VehicleMoveAudit.moved_at.desc(), VehicleMoveAudit.id.desc()),
        count_query,
        db,
        page,
        page_size,
    )
    data = [
        {
            "id": str(row.id),
            "vehicle_id": str(row.vehicle_id),
            "from_station_id": str(row.from_station_id),
            "to_station_id": str(row.to_station_id),
            "actor_id": str(row.actor_id),
            "note": row.note,
            "moved_at": row.moved_at,
        }
        for row in records
    ]
    return data, total


def list_prices(
    db: Session,
    *,
    vehicle_id: int | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    query = select(VehiclePricingHistory)
    if vehicle_id is not None:
        query = query.where(VehiclePricingHistory.vehicle_id == vehicle_id)
        count_query = select(func.count()).select_from(VehiclePricingHistory).where(
            VehiclePricingHistory.vehicle_id == vehicle_id
        )
        order = (VehiclePricingHistory.version_number.desc(), VehiclePricingHistory.id.desc())
    else:
        latest = (
            select(
                VehiclePricingHistory.vehicle_id,
                func.max(VehiclePricingHistory.version_number).label("version_number"),
            )
            .group_by(VehiclePricingHistory.vehicle_id)
            .subquery()
        )
        query = query.join(
            latest,
            (latest.c.vehicle_id == VehiclePricingHistory.vehicle_id)
            & (latest.c.version_number == VehiclePricingHistory.version_number),
        )
        count_query = select(func.count()).select_from(latest)
        order = (VehiclePricingHistory.vehicle_id.asc(),)
    rows, total = _paginate(query.order_by(*order), count_query, db, page, page_size)
    return [price_out(row) for row in rows], total


def get_price_detail(db: Session, price_id: int) -> dict:
    row = db.get(VehiclePricingHistory, price_id)
    if row is None:
        raise ServiceError(404, "NOT_FOUND", "Phiên bản giá không tồn tại.")
    return price_out(row)


def create_price_version_tx(
    db: Session,
    actor: User,
    body: PriceCreate,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _execute(_ctx):
        row = create_price_version(
            db,
            body.vehicle_id,
            {
                "first_30_minutes_price": body.first_30_minutes_price,
                "extra_minute_price": body.extra_minute_price,
                "deposit_amount": body.deposit_amount,
            },
            actor.id,
        )
        db.flush()
        db.refresh(row)
        return price_out(row)

    return uow.run_write(
        db,
        execute=_execute,
        encode=encode,
        status_code=201,
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path="/api/v1/prices",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
    )
