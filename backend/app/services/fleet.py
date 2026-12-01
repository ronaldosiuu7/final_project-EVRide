"""Transactional business rules for stations, vehicles, and their prices."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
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
from app.services.errors import ServiceError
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
