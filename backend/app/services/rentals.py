"""Rental, handover, quote, and settlement transactions."""

from __future__ import annotations

import hashlib
import math
import secrets
from collections.abc import Callable
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased, selectinload

from app.models import (
    AuditLog,
    Handover,
    Invoice,
    MaintenanceOrder,
    Promotion,
    Rental,
    RentalPricingSnapshot,
    RentalReturnQuote,
    Station,
    Transaction,
    User,
    UserDocument,
    UserPromotion,
    Vehicle,
    Wallet,
)
from app.core.responses import make_response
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
from app.services import fleet as fleet_service
from app.services import wallets as wallet_service
from app.services.errors import ServiceError
from app.services.idempotency import (
    begin_idempotent_request,
    complete_idempotent_request,
)
from app.services.tx_retry import run_with_deadlock_retry
from app.services.uow import WriteResult
from app.services.promotions import (
    PromotionNotApplicable,
    calculate_promotion_discount,
    consume_promotion,
)
from app.services.rental_guards import (
    customer_blocking_clause,
    vehicle_blocking_clause,
)

MIN_BATTERY_PERCENT = 30
HOLD_DURATION = timedelta(minutes=30)
QUOTE_DURATION = timedelta(minutes=10)
BILLING_UNIT = "FIRST_1800_SECONDS_THEN_CEIL_MINUTE"
PRICING_POLICY_VERSION = "EVRIDE_V1_20261102_R2"
LOCAL_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
CENT = Decimal("0.01")
WHOLE_DONG = Decimal("1")
MAX_WALLET_MONEY = Decimal("9999999999.99")
LAZY_EXPIRATION_FLAG = "has_lazy_expiration"


def pricing_policy_snapshot_payload() -> dict[str, Any]:
    """Snapshot chính sách tính cước R2 mặc định lưu kèm từng chuyến thuê."""
    return {
        "pricing_policy_version": PRICING_POLICY_VERSION,
        "billing_unit": BILLING_UNIT,
        "first_block_seconds": 1800,
        "extra_minute_rounding": "CEIL",
        "currency": "VND",
    }


def _clock(session: Session) -> datetime:
    value = session.scalar(select(func.clock_timestamp()))
    if value is None:
        raise RuntimeError("The database did not return clock_timestamp().")
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _lock_station(
    session: Session, station_id: int, *, require_open: bool = True
):
    station = session.scalar(
        select(Station)
        .where(Station.id == station_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if station is None:
        raise ServiceError(404, "NOT_FOUND", "Trạm không tồn tại.")
    if require_open and not fleet_service.station_is_open(station):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm đang đóng hoặc không hoạt động.")
    return station


def _lock_customer_and_wallet(session: Session, customer_id: int) -> tuple[User, Wallet]:
    customer = session.scalar(
        select(User)
        .where(User.id == customer_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if customer is None or customer.role != "CUSTOMER" or customer.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản khách không hoạt động.")
    wallet = session.scalar(
        select(Wallet)
        .where(Wallet.user_id == customer_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if wallet is None:
        raise ServiceError(404, "NOT_FOUND", "Ví không tồn tại.")
    return customer, wallet


def _check_customer_documents(session: Session, customer_id: int, now: datetime) -> None:
    local_today = now.astimezone(LOCAL_TZ).date()
    documents = session.scalars(
        select(UserDocument).where(
            UserDocument.user_id == customer_id,
            UserDocument.document_type == "CCCD",
            UserDocument.verified_status == "VERIFIED",
            UserDocument.revoked_at.is_(None),
        ).order_by(UserDocument.verified_at.desc(), UserDocument.id.desc())
    ).all()
    for document in documents:
        birth = document.verified_birth_date
        expiry = document.expires_on
        if birth is None or expiry is None or expiry < local_today:
            continue
        age = local_today.year - birth.year - (
            (local_today.month, local_today.day) < (birth.month, birth.day)
        )
        if age >= 16:
            return
    raise ServiceError(
        409, "VERIFIED_CCCD_REQUIRED", "Cần CCCD đã xác minh, còn hạn và đủ điều kiện tuổi."
    )


def _set_reserved_vehicle_after_expiry(
    session: Session, vehicle: Vehicle, expired_rental: Rental
) -> None:
    if vehicle.status != "RESERVED":
        return
    other_live = session.scalar(
        select(Rental.id).where(
            Rental.vehicle_id == vehicle.id,
            Rental.id != expired_rental.id,
            vehicle_blocking_clause(),
        ).limit(1)
    )
    if other_live is not None:
        return
    active_maintenance = session.scalar(
        select(MaintenanceOrder.id).where(
            MaintenanceOrder.vehicle_id == vehicle.id,
            MaintenanceOrder.status.in_(("OPEN", "IN_PROGRESS")),
        ).limit(1)
    )
    vehicle.status = "MAINTENANCE" if active_maintenance is not None else "AVAILABLE"


def _lock_reservation_candidates(
    session: Session, *, candidates: list[tuple[int, int, int]], selected_vehicle_id: int
) -> tuple[dict[int, Vehicle], list[Rental]]:
    if not candidates:
        vehicles = session.scalars(
            select(Vehicle)
            .where(Vehicle.id == selected_vehicle_id)
            .execution_options(populate_existing=True)
            .with_for_update()
        ).all()
        return {vehicle.id: vehicle for vehicle in vehicles}, []
    candidate_vehicle_ids = sorted(
        {vehicle_id for _, _, vehicle_id in candidates} | {selected_vehicle_id}
    )
    vehicles = session.scalars(
        select(Vehicle)
        .where(Vehicle.id.in_(candidate_vehicle_ids))
        .order_by(Vehicle.id)
        .execution_options(populate_existing=True)
        .with_for_update()
    ).all()
    vehicle_by_id = {vehicle.id: vehicle for vehicle in vehicles}
    rentals = session.scalars(
        select(Rental)
        .where(Rental.id.in_([rental_id for rental_id, _, _ in candidates]))
        .order_by(Rental.id)
        .execution_options(populate_existing=True)
        .with_for_update()
    ).all()
    return vehicle_by_id, rentals


def _reservation_candidates(
    session: Session, *, customer_id: int, selected_vehicle_id: int
) -> list[tuple[int, int, int]]:
    rows = session.execute(
        select(Rental.id, Rental.customer_id, Rental.vehicle_id)
        .where(
            Rental.status == "RESERVED",
            or_(
                Rental.customer_id == customer_id,
                Rental.vehicle_id == selected_vehicle_id,
            ),
        )
        .order_by(Rental.id)
    ).all()
    return [(row.id, row.customer_id, row.vehicle_id) for row in rows]


def _expire_locked_reservations(
    session: Session,
    *,
    vehicles: dict[int, Vehicle],
    rentals: list[Rental],
    now: datetime,
) -> bool:
    expired_any = False
    for rental in rentals:
        if rental.status == "RESERVED" and rental.expires_at <= now:
            rental.status = "EXPIRED"
            expired_any = True
            vehicle = vehicles.get(rental.vehicle_id)
            if vehicle is not None:
                _set_reserved_vehicle_after_expiry(session, vehicle, rental)
    if expired_any:
        session.info[LAZY_EXPIRATION_FLAG] = True
        session.flush()
    return expired_any


def _daily_cancellations(session: Session, customer_id: int, now: datetime) -> int:
    local_day = now.astimezone(LOCAL_TZ).date()
    day_start = datetime.combine(local_day, time.min, tzinfo=LOCAL_TZ).astimezone(timezone.utc)
    day_end = datetime.combine(local_day + timedelta(days=1), time.min, tzinfo=LOCAL_TZ).astimezone(timezone.utc)
    return session.scalar(
        select(func.count()).select_from(Rental).where(
            Rental.customer_id == customer_id,
            or_(
                (Rental.status == "CANCELLED")
                & (Rental.cancelled_at >= day_start)
                & (Rental.cancelled_at < day_end),
                (Rental.status == "EXPIRED")
                & (Rental.expires_at >= day_start)
                & (Rental.expires_at < day_end),
            ),
            Rental.cancellation_limit_exempt.is_(False),
        )
    ) or 0


def create_rental(
    session: Session, *, customer_id: int, vehicle_id: int, pickup_station_id: int
) -> Rental:
    station = _lock_station(session, pickup_station_id)
    candidates = _reservation_candidates(
        session, customer_id=customer_id, selected_vehicle_id=vehicle_id
    )
    candidate_customer_ids = sorted(
        {cand_customer_id for _, cand_customer_id, _ in candidates} | {customer_id}
    )
    customers = session.scalars(
        select(User)
        .where(User.id.in_(candidate_customer_ids))
        .order_by(User.id)
        .execution_options(populate_existing=True)
        .with_for_update()
    ).all()
    customer_by_id = {row.id: row for row in customers}
    customer = customer_by_id.get(customer_id)
    if customer is None or customer.role != "CUSTOMER" or customer.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản khách không hoạt động.")
    refreshed_candidates = _reservation_candidates(
        session, customer_id=customer_id, selected_vehicle_id=vehicle_id
    )
    if any(
        cand_customer_id not in customer_by_id
        for _, cand_customer_id, _ in refreshed_candidates
    ):
        raise ServiceError(
            409,
            "CONCURRENT_STATE_CHANGED",
            "Dữ liệu giữ xe vừa thay đổi; hãy thử lại cùng Idempotency-Key.",
        )
    candidates = refreshed_candidates
    wallet = session.scalar(
        select(Wallet)
        .where(Wallet.user_id == customer_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if wallet is None:
        raise ServiceError(404, "NOT_FOUND", "Ví không tồn tại.")
    vehicles, locked_rentals = _lock_reservation_candidates(
        session, candidates=candidates, selected_vehicle_id=vehicle_id
    )
    now = _clock(session)
    if not fleet_service.station_is_open(station, now):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm đã đóng.")
    _expire_locked_reservations(
        session, vehicles=vehicles, rentals=locked_rentals, now=now
    )
    vehicle = vehicles.get(vehicle_id)
    if vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Xe không tồn tại.")
    _check_customer_documents(session, customer_id, now)
    if _daily_cancellations(session, customer_id, now) >= 3:
        raise ServiceError(
            409,
            "DAILY_CANCELLATION_LIMIT_REACHED",
            "Đã đạt giới hạn hủy/hết hạn giữ xe trong ngày.",
        )
    active_customer_rental = session.scalar(
        select(Rental.id).where(
            Rental.customer_id == customer_id,
            customer_blocking_clause(),
        ).limit(1)
    )
    if active_customer_rental is not None:
        raise ServiceError(409, "ACTIVE_RENTAL_EXISTS", "Khách đang có lượt thuê chưa giải quyết.")
    if (
        vehicle.status != "AVAILABLE"
        or vehicle.current_station_id != station.id
        or vehicle.battery_percent < MIN_BATTERY_PERCENT
    ):
        raise ServiceError(409, "VEHICLE_UNAVAILABLE", "Xe không đủ điều kiện giữ.")
    if fleet_service._free_slots_for_locked_station(session, station) < 0:
        raise ServiceError(409, "STATION_CAPACITY_INCONSISTENT", "Sức chứa trạm không hợp lệ.")
    active_maintenance = session.scalar(
        select(MaintenanceOrder.id).where(
            MaintenanceOrder.vehicle_id == vehicle.id,
            MaintenanceOrder.status.in_(("OPEN", "IN_PROGRESS")),
        ).limit(1)
    )
    if active_maintenance is not None:
        raise ServiceError(409, "VEHICLE_UNAVAILABLE", "Xe đang bị chặn bởi bảo trì.")
    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")
    required_balance = vehicle.deposit_amount + vehicle.first_30_minutes_price
    if wallet.balance < required_balance:
        raise ServiceError(409, "INSUFFICIENT_BALANCE", "Số dư không đủ cọc và block thuê đầu.")

    rental = Rental(
        customer_id=customer.id,
        vehicle_id=vehicle.id,
        pickup_station_id=station.id,
        created_at=now,
        expires_at=now + HOLD_DURATION,
        status="RESERVED",
        deposit_held=Decimal("0.00"),
    )
    session.add(rental)
    vehicle.status = "RESERVED"
    session.flush()
    snapshot = RentalPricingSnapshot(
        rental_id=rental.id,
        vehicle_name=vehicle.name,
        vehicle_model_snapshot=vehicle.model,
        first_30_minutes_price_snapshot=vehicle.first_30_minutes_price,
        extra_minute_price_snapshot=vehicle.extra_minute_price,
        deposit_amount_snapshot=vehicle.deposit_amount,
        pricing_policy_version=PRICING_POLICY_VERSION,
        billing_unit=BILLING_UNIT,
        pricing_policy_snapshot=pricing_policy_snapshot_payload(),
        discount_amount=Decimal("0.00"),
        created_at=now,
    )
    session.add(snapshot)
    session.flush()
    return rental


def cancel_rental(
    session: Session, *, rental_id: int, customer_id: int
) -> Rental:
    preliminary = session.execute(
        select(Rental.id, Rental.customer_id, Rental.vehicle_id).where(
            Rental.id == rental_id
        )
    ).one_or_none()
    if preliminary is None or preliminary.customer_id != customer_id:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    session.scalar(
        select(User)
        .where(User.id == customer_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == preliminary.vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    rental = session.scalar(
        select(Rental)
        .where(Rental.id == rental_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if rental is None or rental.customer_id != customer_id:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    if rental.status != "RESERVED":
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Chỉ có thể hủy lượt đang RESERVED.")
    now = _clock(session)
    if rental.expires_at <= now:
        rental.status = "EXPIRED"
        if vehicle is not None:
            _set_reserved_vehicle_after_expiry(session, vehicle, rental)
        session.info[LAZY_EXPIRATION_FLAG] = True
        session.flush()
        raise ServiceError(409, "RESERVATION_EXPIRED", "Lượt giữ xe đã hết hạn.")
    rental.status = "CANCELLED"
    rental.cancelled_at = now
    rental.cancelled_by = customer_id
    rental.cancellation_reason = "CUSTOMER_CANCELLED"
    if vehicle is not None:
        _set_reserved_vehicle_after_expiry(session, vehicle, rental)
    session.flush()
    return rental


def cancel_operational_rental(
    session: Session,
    *,
    rental_id: int,
    reason: str,
    note: str,
    actor_id: int,
) -> Rental:
    normalized_note = note.strip()
    if not normalized_note:
        raise ServiceError(422, "VALIDATION_ERROR", "Ghi chú không được để trống.")
    preliminary = session.execute(
        select(Rental.id, Rental.customer_id, Rental.vehicle_id).where(
            Rental.id == rental_id
        )
    ).one_or_none()
    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    session.scalar(
        select(User)
        .where(User.id == preliminary.customer_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == preliminary.vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    rental = session.scalar(
        select(Rental)
        .where(Rental.id == rental_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if rental is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    if rental.status != "RESERVED":
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Chỉ có thể hủy lượt đang RESERVED.")
    now = _clock(session)
    if rental.expires_at <= now:
        rental.status = "EXPIRED"
        rental.cancellation_limit_exempt = False
    else:
        rental.status = "CANCELLED"
        rental.cancelled_at = now
        rental.cancelled_by = actor_id
        rental.cancellation_reason = reason
        rental.cancellation_limit_exempt = True
    if vehicle is not None:
        _set_reserved_vehicle_after_expiry(session, vehicle, rental)
    session.add(
        AuditLog(
            actor_id=actor_id,
            action="RENTAL_OPERATIONAL_CANCELLED",
            resource_type="rental",
            resource_id=str(rental.id),
            before_data={"status": "RESERVED"},
            after_data={
                "status": rental.status,
                "reason": reason,
                "note": normalized_note,
                "cancellation_limit_exempt": rental.cancellation_limit_exempt,
            },
            created_at=now,
        )
    )
    session.flush()
    return rental


def pickup_rental(
    session: Session,
    *,
    rental_id: int,
    station_id: int,
    battery_percent: int,
    note: str | None,
    staff_id: int,
    idempotency_record_id: int,
) -> tuple[Rental, Handover, Wallet]:
    preliminary = session.execute(
        select(Rental.id, Rental.customer_id, Rental.vehicle_id).where(
            Rental.id == rental_id
        )
    ).one_or_none()
    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    station = _lock_station(session, station_id)
    _, wallet = _lock_customer_and_wallet(session, preliminary.customer_id)
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == preliminary.vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    rental = session.scalar(
        select(Rental)
        .where(Rental.id == rental_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if rental is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    now = _clock(session)
    if not fleet_service.station_is_open(station, now):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm đã đóng.")
    if rental.status != "RESERVED":
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Lượt thuê không còn RESERVED.")
    if rental.expires_at <= now:
        rental.status = "EXPIRED"
        if vehicle is not None:
            _set_reserved_vehicle_after_expiry(session, vehicle, rental)
        session.info[LAZY_EXPIRATION_FLAG] = True
        session.flush()
        raise ServiceError(409, "RESERVATION_EXPIRED", "Lượt giữ xe đã hết hạn.")
    if station.id != rental.pickup_station_id:
        raise ServiceError(409, "PICKUP_STATION_MISMATCH", "Trạm nhận xe không khớp lượt giữ chỗ.")
    if (
        vehicle is None
        or vehicle.status != "RESERVED"
        or vehicle.current_station_id != station.id
    ):
        raise ServiceError(409, "VEHICLE_UNAVAILABLE", "Xe không ở trạm nhận của lượt thuê.")

    active_maintenance = session.scalar(
        select(MaintenanceOrder.id)
        .where(
            MaintenanceOrder.vehicle_id == vehicle.id,
            MaintenanceOrder.status.in_(("OPEN", "IN_PROGRESS")),
        )
        .limit(1)
    )

    if active_maintenance is not None:
        raise ServiceError(
            409,
            "VEHICLE_UNAVAILABLE",
            "Xe đang có phiếu bảo trì hoạt động.",
        )

    if battery_percent < MIN_BATTERY_PERCENT:
        raise ServiceError(409, "VEHICLE_UNAVAILABLE", "Pin xe dưới ngưỡng cho phép nhận.")
    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")
    snapshot = session.scalar(
        select(RentalPricingSnapshot).where(
            RentalPricingSnapshot.rental_id == rental.id
        )
    )
    if snapshot is None:
        raise ServiceError(503, "POLICY_NOT_CONFIGURED", "Thiếu snapshot giá của lượt thuê.")
    _check_customer_documents(session, rental.customer_id, now)
    deposit = snapshot.deposit_amount_snapshot
    minimum_fee = snapshot.first_30_minutes_price_snapshot
    if wallet.balance < deposit + minimum_fee:
        raise ServiceError(409, "INSUFFICIENT_BALANCE", "Số dư không đủ cọc và block thuê đầu.")
    handover = Handover(
        rental_id=rental.id,
        staff_id=staff_id,
        kind="PICKUP",
        time=now,
        created_at=now,
        battery_percent=battery_percent,
        note=note,
    )
    wallet_service.collect_rental_deposit(
        session,
        wallet=wallet,
        rental_id=rental.id,
        amount=deposit,
        actor_id=staff_id,
        idempotency_record_id=idempotency_record_id,
        now=now,
    )
    rental.status = "IN_RENT"
    rental.actual_start_time = now
    rental.deposit_held = deposit
    vehicle.battery_percent = battery_percent
    vehicle.status = "RENTED"
    vehicle.current_station_id = None
    session.add(handover)
    session.add(
        AuditLog(
            actor_id=staff_id,
            action="RENTAL_PICKED_UP",
            resource_type="rental",
            resource_id=str(rental.id),
            before_data={"status": "RESERVED"},
            after_data={
                "status": "IN_RENT",
                "station_id": str(station.id),
                "vehicle_id": str(vehicle.id),
                "battery_percent": battery_percent,
                "deposit_held": f"{deposit:.2f}",
            },
            created_at=now,
        )
    )
    session.flush()
    return rental, handover, wallet


def initiate_return(
    session: Session,
    *,
    rental_id: int,
    return_station_id: int,
    battery_percent: int,
    vehicle_condition: str,
    note: str | None,
    staff_id: int,
) -> tuple[Rental, Handover]:
    preliminary = session.execute(
        select(
            Rental.id,
            Rental.customer_id,
            Rental.vehicle_id,
            Rental.status,
        ).where(Rental.id == rental_id)
    ).one_or_none()
    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    station = _lock_station(
        session,
        return_station_id,
        require_open=preliminary.status != "RETURN_PENDING",
    )
    session.scalar(
        select(User)
        .where(User.id == preliminary.customer_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == preliminary.vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    rental = session.scalar(
        select(Rental)
        .where(Rental.id == rental_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if rental is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    if rental.status == "RETURN_PENDING":
        if rental.actual_return_station_id == station.id:
            handover = session.scalar(
                select(Handover).where(
                    Handover.rental_id == rental.id, Handover.kind == "RETURN"
                )
            )
            if (
                handover is not None
                and handover.battery_percent == battery_percent
                and handover.vehicle_condition == vehicle_condition
                and handover.note == note
            ):
                return rental, handover
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Thông tin tiếp nhận khác phiên đã lưu.")
    if rental.status != "IN_RENT" or vehicle is None or vehicle.status != "RENTED":
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Lượt thuê không ở trạng thái IN_RENT.")
    if vehicle.current_station_id is not None:
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Xe đã ở một trạm.")
    if fleet_service._free_slots_for_locked_station(session, station) <= 0:
        raise ServiceError(409, "STATION_FULL", "Trạm trả đã hết chỗ.")
    now = _clock(session)
    if not fleet_service.station_is_open(station, now):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm đã đóng.")
    handover = Handover(
        rental_id=rental.id,
        staff_id=staff_id,
        kind="RETURN",
        time=now,
        created_at=now,
        battery_percent=battery_percent,
        vehicle_condition=vehicle_condition,
        note=note,
    )
    rental.status = "RETURN_PENDING"
    rental.return_initiated_at = now
    rental.actual_end_time = now
    rental.actual_return_station_id = station.id
    vehicle.current_station_id = station.id
    vehicle.battery_percent = battery_percent
    vehicle.status = "RETURN_PENDING"
    session.add(handover)
    session.add(
        AuditLog(
            actor_id=staff_id,
            action="RENTAL_RETURN_INITIATED",
            resource_type="rental",
            resource_id=str(rental.id),
            before_data={"status": "IN_RENT"},
            after_data={
                "status": "RETURN_PENDING",
                "return_station_id": str(station.id),
                "battery_percent": battery_percent,
                "vehicle_condition": vehicle_condition,
            },
            created_at=now,
        )
    )
    session.flush()
    return rental, handover


def _quote_financials(
    *,
    rental: Rental,
    snapshot: RentalPricingSnapshot,
    return_time: datetime,
    promotion: Promotion | None,
    promotion_now: datetime,
) -> dict:
    if rental.actual_start_time is None or return_time < rental.actual_start_time:
        raise ServiceError(409, "INVALID_RENTAL_TIME", "Thời gian trả trước thời gian nhận.")
    elapsed_delta = return_time - rental.actual_start_time
    elapsed_microseconds = (
        (elapsed_delta.days * 86400 + elapsed_delta.seconds) * 1_000_000
        + elapsed_delta.microseconds
    )
    elapsed = (elapsed_microseconds + 999_999) // 1_000_000
    extra_microseconds = max(elapsed_microseconds - 1_800_000_000, 0)
    extra_minutes = (extra_microseconds + 59_999_999) // 60_000_000
    fee = (
        snapshot.first_30_minutes_price_snapshot
        + Decimal(extra_minutes) * snapshot.extra_minute_price_snapshot
    ).quantize(CENT, rounding=ROUND_HALF_UP)
    discount = Decimal("0.00")
    if promotion is not None:
        try:
            discount = calculate_promotion_discount(
                promotion,
                rental_amount=fee,
                vehicle_model=snapshot.vehicle_model_snapshot,
                now=promotion_now,
            )
        except PromotionNotApplicable as error:
            raise ServiceError(409, error.code, str(error)) from error
    total = max(Decimal("0.00"), fee - discount).quantize(
        WHOLE_DONG, rounding=ROUND_HALF_UP
    ).quantize(CENT)
    deposit = rental.deposit_held
    applied = min(deposit, total)
    additional = max(Decimal("0.00"), total - applied)
    refund = max(Decimal("0.00"), deposit - applied)
    return {
        "elapsed_seconds": elapsed,
        "rental_fee": fee,
        "discount_amount": discount,
        "total_amount": total,
        "deposit_held": deposit,
        "deposit_applied": applied,
        "additional_payment": additional,
        "deposit_refund": refund,
    }


def _promotion_for_quote(
    session: Session,
    *,
    customer_id: int,
    code: str | None,
    now: datetime,
    lock_promotion: bool = False,
) -> tuple[Promotion | None, dict | None]:
    if code is None:
        return None, None
    normalized_code = code.strip().upper()
    if not normalized_code:
        raise ServiceError(422, "VALIDATION_ERROR", "Mã khuyến mãi không được để trống.")
    query = select(Promotion).where(func.upper(Promotion.code) == normalized_code)
    if lock_promotion:
        query = query.execution_options(populate_existing=True).with_for_update()
    promotion = session.scalar(query)
    if promotion is None:
        raise ServiceError(409, "PROMOTION_INVALID", "Mã khuyến mãi không tồn tại.")
    claim = session.scalar(
        select(UserPromotion).where(
            UserPromotion.user_id == customer_id,
            UserPromotion.promotion_id == promotion.id,
        )
    )
    if claim is None or claim.is_used:
        raise ServiceError(409, "PROMOTION_INVALID", "Mã chưa được nhận hoặc đã sử dụng.")
    if (
        promotion.status != "ACTIVE"
        or promotion.start_date > now
        or promotion.end_date <= now
    ):
        raise ServiceError(409, "PROMOTION_INVALID", "Mã khuyến mãi không còn hiệu lực.")
    if promotion.usage_limit is not None and promotion.used_count >= promotion.usage_limit:
        raise ServiceError(409, "PROMOTION_EXHAUSTED", "Mã khuyến mãi đã hết lượt.")
    source = {
        "id": str(promotion.id),
        "code": promotion.code,
        "discount_type": promotion.discount_type,
        "discount_value": str(promotion.discount_value),
        "max_discount_amount": (
            str(promotion.max_discount_amount)
            if promotion.max_discount_amount is not None
            else None
        ),
        "min_rental_amount": (
            str(promotion.min_rental_amount)
            if promotion.min_rental_amount is not None
            else None
        ),
        "vehicle_model": promotion.vehicle_model,
        "claim_id": str(claim.id),
    }
    return promotion, source


def create_return_quote(
    session: Session,
    *,
    rental_id: int,
    return_station_id: int,
    promotion_code: str | None,
    actor_id: int,
    is_owner: bool,
) -> tuple[RentalReturnQuote, str]:
    preliminary = session.execute(
        select(
            Rental.id,
            Rental.customer_id,
            Rental.vehicle_id,
            Rental.status,
        ).where(Rental.id == rental_id)
    ).one_or_none()
    if preliminary is None or (is_owner and preliminary.customer_id != actor_id):
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")

    # Quote ước tính (IN_RENT) chỉ đọc nên không giữ khóa ghi FOR UPDATE trên trạm/xe/khuyến mãi.
    is_preliminary_estimate = preliminary.status == "IN_RENT"
    if is_preliminary_estimate:
        station = session.get(Station, return_station_id)
        if station is None:
            raise ServiceError(404, "NOT_FOUND", "Trạm không tồn tại.")
        vehicle = session.get(Vehicle, preliminary.vehicle_id)
        rental = session.scalar(
            select(Rental)
            .where(Rental.id == rental_id)
            .execution_options(populate_existing=True)
        )
    else:
        station = _lock_station(
            session,
            return_station_id,
            require_open=False,
        )
        session.scalar(
            select(User)
            .where(User.id == preliminary.customer_id)
            .execution_options(populate_existing=True)
            .with_for_update()
        )
        vehicle = session.scalar(
            select(Vehicle)
            .where(Vehicle.id == preliminary.vehicle_id)
            .execution_options(populate_existing=True)
            .with_for_update()
        )
        rental = session.scalar(
            select(Rental)
            .where(Rental.id == rental_id)
            .execution_options(populate_existing=True)
            .with_for_update()
        )
    if rental is None or vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    if rental.status not in ("IN_RENT", "RETURN_PENDING"):
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Chưa thể báo giá lượt thuê này.")
    if rental.status == "RETURN_PENDING" and rental.actual_return_station_id != station.id:
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Trạm không khớp nơi tiếp nhận xe.")
    if rental.status == "IN_RENT":
        occupied, _ = fleet_service.station_counts(session, station.id)
        if occupied > station.capacity:
            raise ServiceError(
                409, "STATION_CAPACITY_INCONSISTENT", "Sức chứa trạm đã vượt giới hạn."
            )
        if station.capacity - occupied <= 0:
            raise ServiceError(409, "STATION_FULL", "Trạm trả đã hết chỗ.")
    snapshot = session.scalar(
        select(RentalPricingSnapshot).where(
            RentalPricingSnapshot.rental_id == rental.id
        )
    )
    if snapshot is None or rental.actual_start_time is None:
        raise ServiceError(503, "POLICY_NOT_CONFIGURED", "Thiếu snapshot giá của lượt thuê.")
    now = _clock(session)
    if rental.status == "IN_RENT" and not fleet_service.station_is_open(station, now):
        raise ServiceError(409, "STATION_UNAVAILABLE", "Trạm đang đóng.")
    promotion, promo_source = _promotion_for_quote(
        session,
        customer_id=rental.customer_id,
        code=promotion_code,
        now=now,
        lock_promotion=False,
    )
    is_estimate = rental.status == "IN_RENT"
    billable_time = now if is_estimate else rental.return_initiated_at
    if billable_time is None:
        raise ServiceError(503, "POLICY_NOT_CONFIGURED", "Thiếu mốc tiếp nhận xe.")
    amounts = _quote_financials(
        rental=rental,
        snapshot=snapshot,
        return_time=billable_time,
        promotion=promotion,
        promotion_now=now,
    )
    token = secrets.token_urlsafe(32)
    source_snapshot = {
        "rental_id": str(rental.id),
        "vehicle_id": str(vehicle.id),
        "return_station_id": str(station.id),
        "pricing_snapshot_id": str(snapshot.id),
        "return_initiated_at": (
            rental.return_initiated_at.isoformat()
            if rental.return_initiated_at is not None
            else None
        ),
        "deposit_held": str(rental.deposit_held),
        "pricing_policy_version": snapshot.pricing_policy_version,
        "promotion": promo_source,
    }
    quote = RentalReturnQuote(
        rental_id=rental.id,
        return_station_id=station.id,
        is_estimate=is_estimate,
        return_initiated_at=rental.return_initiated_at,
        quote_created_at=now,
        quote_expires_at=now + QUOTE_DURATION,
        currency="VND",
        pricing_policy_version=snapshot.pricing_policy_version,
        **amounts,
        promotion_code=promotion.code if promotion else None,
        quote_token_hash=hashlib.sha256(token.encode("utf-8")).hexdigest(),
        source_snapshot=source_snapshot,
    )
    session.add(quote)
    session.flush()
    return quote, token


def settle_return(
    session: Session,
    *,
    rental_id: int,
    quote_token: str,
    staff_id: int,
    idempotency_record_id: int,
) -> tuple[Rental, Handover, Invoice, list[Transaction], Wallet]:
    preliminary = session.execute(
        select(
            Rental.id,
            Rental.customer_id,
            Rental.vehicle_id,
            Rental.actual_return_station_id,
        ).where(Rental.id == rental_id)
    ).one_or_none()
    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    if preliminary.actual_return_station_id is None:
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Lượt thuê chưa được tiếp nhận.")
    station = _lock_station(
        session, preliminary.actual_return_station_id, require_open=False
    )
    _, wallet = _lock_customer_and_wallet(session, preliminary.customer_id)
    vehicle = session.scalar(
        select(Vehicle)
        .where(Vehicle.id == preliminary.vehicle_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    rental = session.scalar(
        select(Rental)
        .where(Rental.id == rental_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if rental is None or vehicle is None:
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    if (
        rental.customer_id != preliminary.customer_id
        or rental.vehicle_id != preliminary.vehicle_id
        or rental.actual_return_station_id != station.id
    ):
        raise ServiceError(409, "CONCURRENT_STATE_CHANGED", "Thông tin lượt thuê vừa thay đổi, hãy thử lại.")
    if rental.status != "RETURN_PENDING":
        raise ServiceError(409, "INVALID_RENTAL_STATE", "Lượt thuê không chờ quyết toán.")
    if vehicle.current_station_id != station.id or vehicle.status != "RETURN_PENDING":
        raise ServiceError(409, "INVALID_VEHICLE_STATE", "Xe không còn ở trạm tiếp nhận.")
    quote_hash = hashlib.sha256(quote_token.encode("utf-8")).hexdigest()
    quote = session.scalar(
        select(RentalReturnQuote)
        .where(
            RentalReturnQuote.rental_id == rental.id,
            RentalReturnQuote.quote_token_hash == quote_hash,
        )
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if quote is None or quote.is_estimate:
        raise ServiceError(409, "STALE_QUOTE", "Báo giá không tồn tại hoặc chưa chốt.")
    now = _clock(session)
    if quote.quote_expires_at <= now:
        raise ServiceError(409, "STALE_QUOTE", "Báo giá đã hết hạn.")
    snapshot = session.scalar(
        select(RentalPricingSnapshot)
        .where(RentalPricingSnapshot.rental_id == rental.id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if snapshot is None:
        raise ServiceError(503, "POLICY_NOT_CONFIGURED", "Thiếu snapshot giá của lượt thuê.")
    if (
        quote.return_station_id != station.id
        or quote.return_initiated_at != rental.return_initiated_at
        or quote.source_snapshot.get("pricing_snapshot_id") != str(snapshot.id)
    ):
        raise ServiceError(409, "STALE_QUOTE", "Nguồn báo giá đã thay đổi.")
    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")
    if wallet.balance < quote.additional_payment:
        raise ServiceError(409, "INSUFFICIENT_BALANCE", "Số dư không đủ thanh toán phần còn thiếu.")
    projected_balance = wallet.balance - quote.additional_payment + quote.deposit_refund
    if projected_balance > MAX_WALLET_MONEY:
        raise ServiceError(
            409,
            "WALLET_LIMIT_EXCEEDED",
            "Số dư ví sau quyết toán vượt giới hạn cho phép.",
        )
    if (
        quote.deposit_held != rental.deposit_held
        or quote.source_snapshot.get("deposit_held") != str(rental.deposit_held)
        or quote.pricing_policy_version != snapshot.pricing_policy_version
        or quote.source_snapshot.get("pricing_policy_version")
        != snapshot.pricing_policy_version
    ):
        raise ServiceError(409, "STALE_QUOTE", "Snapshot tiền cọc hoặc chính sách đã thay đổi.")
    promotion = None
    if quote.promotion_code is not None:
        promotion, current_source = _promotion_for_quote(
            session,
            customer_id=rental.customer_id,
            code=quote.promotion_code,
            now=now,
            lock_promotion=True,
        )
        if current_source != quote.source_snapshot.get("promotion"):
            raise ServiceError(409, "STALE_QUOTE", "Điều kiện khuyến mãi đã thay đổi.")
    handover = session.scalar(
        select(Handover)
        .where(
            Handover.rental_id == rental.id,
            Handover.kind == "RETURN",
        )
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if handover is None:
        raise ServiceError(503, "POLICY_NOT_CONFIGURED", "Thiếu biên bản nhận trả xe.")
    if promotion is not None:
        try:
            actual_discount = consume_promotion(
                session,
                user_id=rental.customer_id,
                promotion_id=promotion.id,
                rental_amount=quote.rental_fee,
                vehicle_model=snapshot.vehicle_model_snapshot,
                now=now,
            )
        except PromotionNotApplicable as error:
            raise ServiceError(409, error.code, str(error)) from error
        if actual_discount != quote.discount_amount:
            raise ServiceError(409, "STALE_QUOTE", "Mức giảm không còn khớp báo giá.")
        snapshot.promotion_id = promotion.id
        snapshot.promotion_code = promotion.code
        snapshot.discount_type = promotion.discount_type
        snapshot.discount_value = promotion.discount_value
        snapshot.max_discount_amount = promotion.max_discount_amount
        snapshot.discount_amount = actual_discount

    invoice = Invoice(
        rental_id=rental.id,
        total_amount=quote.total_amount,
        status="PAID",
        created_at=now,
    )
    session.add(invoice)
    session.flush()
    transactions = wallet_service.settle_rental_deposit_and_payment(
        session,
        wallet=wallet,
        rental_id=rental.id,
        invoice_id=invoice.id,
        deposit_applied=quote.deposit_applied,
        additional_payment=quote.additional_payment,
        deposit_refund=quote.deposit_refund,
        actor_id=staff_id,
        idempotency_record_id=idempotency_record_id,
        now=now,
    )
    rental.total_price = quote.total_amount
    rental.deposit_held = Decimal("0.00")
    rental.status = "COMPLETED"
    rental.settled_at = now
    vehicle.status = (
        "MAINTENANCE" if handover.vehicle_condition == "NEEDS_MAINTENANCE" else "AVAILABLE"
    )
    session.add(
        AuditLog(
            actor_id=staff_id,
            action="RENTAL_SETTLED",
            resource_type="rental",
            resource_id=str(rental.id),
            before_data={"status": "RETURN_PENDING"},
            after_data={
                "status": "COMPLETED",
                "invoice_id": str(invoice.id),
                "total_amount": f"{quote.total_amount:.2f}",
                "discount_amount": f"{quote.discount_amount:.2f}",
                "deposit_applied": f"{quote.deposit_applied:.2f}",
                "additional_payment": f"{quote.additional_payment:.2f}",
                "deposit_refund": f"{quote.deposit_refund:.2f}",
                "vehicle_status": vehicle.status,
            },
            created_at=now,
        )
    )
    session.flush()
    return rental, handover, invoice, transactions, wallet


def get_rental_snapshot(session: Session, rental: Rental) -> RentalPricingSnapshot | None:
    return session.scalar(
        select(RentalPricingSnapshot).where(
            RentalPricingSnapshot.rental_id == rental.id
        )
    )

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


def _validate_enum_filter(
    value: str | None,
    allowed: set[str],
    field: str,
) -> str | None:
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


def _rental_or_404(session: Session, rental_id: int, actor: User) -> Rental:
    rental = session.get(Rental, rental_id)
    if rental is None or (
        actor.role == "CUSTOMER" and rental.customer_id != actor.id
    ):
        raise ServiceError(404, "NOT_FOUND", "Lượt thuê không tồn tại.")
    return rental


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    h = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2) ** 2
    )
    return 6371.0 * 2.0 * math.atan2(math.sqrt(h), math.sqrt(1.0 - h))


def get_customer_rental_summary(
    session: Session,
    actor: User,
    *,
    created_from: datetime | None = None,
    created_to: datetime | None = None,
) -> dict[str, Any]:
    """Tổng hợp số liệu chuyến thuê đã hoàn tất của chính khách hàng."""
    if (
        created_from is not None
        and created_to is not None
        and created_from > created_to
    ):
        raise ServiceError(
            400,
            "INVALID_DATE_RANGE",
            "Khoảng thời gian không hợp lệ.",
        )

    pickup_station = aliased(Station)
    return_station = aliased(Station)
    predicates = [
        Rental.customer_id == actor.id,
        Rental.status == "COMPLETED",
    ]
    if created_from is not None:
        predicates.append(Rental.created_at >= created_from)
    if created_to is not None:
        predicates.append(Rental.created_at <= created_to)

    rows = session.execute(
        select(
            Rental.total_price,
            Rental.actual_start_time,
            Rental.actual_end_time,
            Rental.actual_return_station_id,
            pickup_station.latitude.label("pickup_lat"),
            pickup_station.longitude.label("pickup_lng"),
            return_station.latitude.label("return_lat"),
            return_station.longitude.label("return_lng"),
        )
        .join(pickup_station, pickup_station.id == Rental.pickup_station_id)
        .outerjoin(return_station, return_station.id == Rental.actual_return_station_id)
        .where(*predicates)
    ).all()

    total_spent = Decimal("0.00")
    total_duration_seconds = 0
    total_distance_km = 0.0

    for row in rows:
        if row.total_price is not None:
            total_spent += Decimal(row.total_price)
        if row.actual_start_time is not None and row.actual_end_time is not None:
            elapsed = int((row.actual_end_time - row.actual_start_time).total_seconds())
            if elapsed > 0:
                total_duration_seconds += elapsed
        if (
            row.actual_return_station_id is not None
            and row.pickup_lat is not None
            and row.pickup_lng is not None
            and row.return_lat is not None
            and row.return_lng is not None
        ):
            total_distance_km += _haversine_km(
                float(row.pickup_lat),
                float(row.pickup_lng),
                float(row.return_lat),
                float(row.return_lng),
            )

    return {
        "completed_count": len(rows),
        "total_spent": format(total_spent.quantize(Decimal("0.01")), ".2f"),
        "total_duration_seconds": total_duration_seconds,
        "total_distance_km": round(total_distance_km, 1),
        "distance_is_estimate": True,
    }


def list_rentals(
    session: Session,
    actor: User,
    *,
    status: str | None = None,
    vehicle_id: int | None = None,
    pickup_station_id: int | None = None,
    created_from: datetime | None = None,
    created_to: datetime | None = None,
    customer_id: int | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    normalized_status = _validate_enum_filter(status, RENTAL_STATUSES, "status")
    if (
        created_from is not None
        and created_to is not None
        and created_from > created_to
    ):
        raise ServiceError(
            400,
            "INVALID_DATE_RANGE",
            "Khoảng thời gian không hợp lệ.",
        )
    now = datetime.now(timezone.utc)
    predicates = []
    if actor.role == "CUSTOMER":
        predicates.append(Rental.customer_id == actor.id)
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
    rentals = session.scalars(
        select(Rental)
        .options(selectinload(Rental.pricing_snapshot))
        .where(*predicates)
        .order_by(Rental.created_at.desc(), Rental.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = session.scalar(count_query) or 0
    data = [
        rental_out(rental, rental.pricing_snapshot, now=now)
        for rental in rentals
    ]
    for row in data:
        if row["status"] == "RESERVED" and row["expires_at"] <= now:
            row["status"] = "EXPIRED"
            row["remaining_hold_seconds"] = 0
    return data, total


def get_rental_detail(session: Session, rental_id: int, actor: User) -> dict:
    rental = _rental_or_404(session, rental_id, actor)
    now = datetime.now(timezone.utc)
    data = rental_out(rental, get_rental_snapshot(session, rental), now=now)
    if data["status"] == "RESERVED" and rental.expires_at <= now:
        data["status"] = "EXPIRED"
        data["remaining_hold_seconds"] = 0
    return data


def request_return_quote(
    session: Session,
    actor: User,
    rental_id: int,
    body: ReturnQuoteRequest,
) -> dict:
    if actor.role not in ("CUSTOMER", "STAFF", "MANAGER"):
        raise ServiceError(403, "FORBIDDEN", "Không đủ quyền.")
    try:
        quote, token = create_return_quote(
            session,
            rental_id=rental_id,
            return_station_id=body.return_station_id,
            promotion_code=body.promotion_code,
            actor_id=actor.id,
            is_owner=actor.role == "CUSTOMER",
        )
        session.commit()
        session.refresh(quote)
        return quote_out(quote, token)
    except Exception:
        session.rollback()
        raise


def list_rental_handovers(
    session: Session,
    rental_id: int,
    actor: User,
    *,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    _rental_or_404(session, rental_id, actor)
    query = select(Handover).where(Handover.rental_id == rental_id)
    total = (
        session.scalar(
            select(func.count())
            .select_from(Handover)
            .where(Handover.rental_id == rental_id)
        )
        or 0
    )
    rows = session.scalars(
        query.order_by(Handover.time, Handover.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return [handover_out(row) for row in rows], total


def get_rental_invoice(session: Session, rental_id: int, actor: User) -> dict:
    _rental_or_404(session, rental_id, actor)
    invoice = session.scalar(select(Invoice).where(Invoice.rental_id == rental_id))
    if invoice is None:
        raise ServiceError(404, "NOT_FOUND", "Hóa đơn chưa được phát hành.")
    return invoice_out(invoice)


def list_rental_transactions(
    session: Session,
    rental_id: int,
    actor: User,
    *,
    kind: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    _rental_or_404(session, rental_id, actor)
    normalized_kind = _validate_enum_filter(kind, TRANSACTION_KINDS, "kind")
    normalized_status = _validate_enum_filter(status, TRANSACTION_STATUSES, "status")
    predicates = [Transaction.rental_id == rental_id]
    if normalized_kind:
        predicates.append(Transaction.kind == normalized_kind)
    if normalized_status:
        predicates.append(Transaction.status == normalized_status)
    total = (
        session.scalar(
            select(func.count()).select_from(Transaction).where(*predicates)
        )
        or 0
    )
    rows = session.scalars(
        select(Transaction)
        .where(*predicates)
        .order_by(Transaction.created_at.desc(), Transaction.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return [transaction_out(row) for row in rows], total

def _identity(value: Any) -> Any:
    return value


def _commit_idempotent_write(
    session: Session,
    record,
    body: dict,
    status_code: int,
    *,
    encode: Callable[[Any], Any],
) -> WriteResult:
    session.info.pop(LAZY_EXPIRATION_FLAG, None)
    encoded = encode(body)
    complete_idempotent_request(
        record, status_code=status_code, response_body=encoded
    )
    session.commit()
    return WriteResult(status_code=status_code, body=encoded)


def finalize_idempotent_error(
    session: Session,
    record,
    error: ServiceError,
) -> WriteResult:
    has_expiration = bool(session.info.pop(LAZY_EXPIRATION_FLAG, False))
    if record is None:
        session.rollback()
        raise error
    body = {
        "error": {"code": error.code, "message": error.message},
        "meta": make_response(None)["meta"],
    }
    if has_expiration:
        complete_idempotent_request(
            record, status_code=error.status_code, response_body=body
        )
        session.commit()
        return WriteResult(status_code=error.status_code, body=body)
    session.rollback()
    raise error


def _run_idempotent_rental_write(
    session: Session,
    *,
    actor_id: int,
    method: str,
    path: str,
    key: str | None,
    payload: dict,
    execute: Callable[[Any], dict],
    encode: Callable[[Any], Any] = _identity,
    status_code: int = 200,
    retry_deadlock: bool = False,
    commit_lazy_expiration_on_error: bool = False,
    integrity_conflicts: dict[str, tuple[str, str]] | None = None,
) -> WriteResult:
    state: dict[str, Any] = {"record": None}

    def _execute() -> WriteResult:
        state["record"] = None
        if commit_lazy_expiration_on_error:
            session.info.pop(LAZY_EXPIRATION_FLAG, None)
        record, replay = begin_idempotent_request(
            session,
            actor_id=actor_id,
            method=method,
            path=path,
            key=key,
            payload=payload,
        )
        state["record"] = record
        if replay is not None:
            session.rollback()
            return WriteResult(status_code=replay[0], body=replay[1])
        response_body = make_response(execute(record))
        return _commit_idempotent_write(
            session, record, response_body, status_code, encode=encode
        )

    try:
        if retry_deadlock:
            return run_with_deadlock_retry(session, _execute)
        return _execute()
    except ServiceError as error:
        if commit_lazy_expiration_on_error:
            return finalize_idempotent_error(session, state["record"], error)
        session.rollback()
        raise
    except IntegrityError as error:
        if commit_lazy_expiration_on_error:
            session.info.pop(LAZY_EXPIRATION_FLAG, None)
        session.rollback()
        if integrity_conflicts:
            constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "")
            if constraint in integrity_conflicts:
                code, message = integrity_conflicts[constraint]
                raise ServiceError(409, code, message) from error
        raise


def create_rental_tx(
    session: Session,
    actor: User,
    body: RentalCreate,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _run(_record) -> dict:
        rental = create_rental(
            session,
            customer_id=actor.id,
            vehicle_id=body.vehicle_id,
            pickup_station_id=body.pickup_station_id,
        )
        snapshot = get_rental_snapshot(session, rental)
        now = datetime.now(timezone.utc)
        return rental_out(rental, snapshot, now=now)

    return _run_idempotent_rental_write(
        session,
        actor_id=actor.id,
        method="POST",
        path="/api/v1/rentals",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        execute=_run,
        encode=encode,
        status_code=201,
        retry_deadlock=True,
        commit_lazy_expiration_on_error=True,
        integrity_conflicts={
            "uq_active_customer_rental": (
                "ACTIVE_RENTAL_EXISTS",
                "Khách đang có lượt thuê chưa giải quyết.",
            ),
            "uq_active_vehicle_rental": (
                "VEHICLE_UNAVAILABLE",
                "Xe đã có lượt giữ/thuê khác.",
            ),
        },
    )


def cancel_rental_tx(
    session: Session,
    actor: User,
    rental_id: int,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _run(_record) -> dict:
        rental = cancel_rental(session, rental_id=rental_id, customer_id=actor.id)
        now = datetime.now(timezone.utc)
        return rental_out(rental, get_rental_snapshot(session, rental), now=now)

    return _run_idempotent_rental_write(
        session,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/rentals/{rental_id}/cancel",
        key=idempotency_key,
        payload={},
        execute=_run,
        encode=encode,
        status_code=200,
        retry_deadlock=False,
        commit_lazy_expiration_on_error=True,
    )


def cancel_operational_tx(
    session: Session,
    actor: User,
    rental_id: int,
    body: OperationalCancelRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _run(_record) -> dict:
        rental = cancel_operational_rental(
            session,
            rental_id=rental_id,
            reason=body.reason,
            note=body.note,
            actor_id=actor.id,
        )
        now = datetime.now(timezone.utc)
        return rental_out(rental, get_rental_snapshot(session, rental), now=now)

    return _run_idempotent_rental_write(
        session,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/rentals/{rental_id}/cancel-operational",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        execute=_run,
        encode=encode,
        status_code=200,
        retry_deadlock=False,
        commit_lazy_expiration_on_error=False,
    )


def pickup_rental_tx(
    session: Session,
    actor: User,
    rental_id: int,
    body: PickupRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _run(record) -> dict:
        rental, handover, wallet = pickup_rental(
            session,
            rental_id=rental_id,
            station_id=body.station_id,
            battery_percent=body.battery_percent,
            note=body.note,
            staff_id=actor.id,
            idempotency_record_id=record.id,
        )
        now = datetime.now(timezone.utc)
        return {
            "rental": rental_out(
                rental, get_rental_snapshot(session, rental), now=now
            ),
            "handover": handover_out(handover),
            "wallet": wallet_out(wallet),
        }

    return _run_idempotent_rental_write(
        session,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/rentals/{rental_id}/pickup",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        execute=_run,
        encode=encode,
        status_code=200,
        retry_deadlock=True,
        commit_lazy_expiration_on_error=True,
        integrity_conflicts={
            "uq_handovers_rental_kind": (
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được bàn giao trước đó.",
            ),
        },
    )


def initiate_return_tx(
    session: Session,
    actor: User,
    rental_id: int,
    body: InitiateReturnRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _run(_record) -> dict:
        rental, handover = initiate_return(
            session,
            rental_id=rental_id,
            return_station_id=body.return_station_id,
            battery_percent=body.battery_percent,
            vehicle_condition=body.vehicle_condition,
            note=body.note,
            staff_id=actor.id,
        )
        now = datetime.now(timezone.utc)
        return {
            "rental": rental_out(
                rental, get_rental_snapshot(session, rental), now=now
            ),
            "handover": handover_out(handover),
        }

    return _run_idempotent_rental_write(
        session,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/rentals/{rental_id}/initiate-return",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        execute=_run,
        encode=encode,
        status_code=200,
        retry_deadlock=True,
        commit_lazy_expiration_on_error=False,
        integrity_conflicts={
            "uq_handovers_rental_kind": (
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được tiếp nhận trả trước đó.",
            ),
        },
    )


def settle_return_tx(
    session: Session,
    actor: User,
    rental_id: int,
    body: ReturnRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def _run(record) -> dict:
        rental, handover, invoice, transactions, wallet = settle_return(
            session,
            rental_id=rental_id,
            quote_token=body.quote_token,
            staff_id=actor.id,
            idempotency_record_id=record.id,
        )
        now = datetime.now(timezone.utc)
        return {
            "rental": rental_out(
                rental, get_rental_snapshot(session, rental), now=now
            ),
            "handover": handover_out(handover),
            "invoice": invoice_out(invoice),
            "transactions": [transaction_out(row) for row in transactions],
            "wallet": wallet_out(wallet),
        }

    return _run_idempotent_rental_write(
        session,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/rentals/{rental_id}/return",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        execute=_run,
        encode=encode,
        status_code=200,
        retry_deadlock=True,
        commit_lazy_expiration_on_error=False,
        integrity_conflicts={
            "invoices_rental_id_key": (
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được quyết toán trước đó.",
            ),
            "uq_wallet_transactions_transaction": (
                "INVALID_RENTAL_STATE",
                "Lượt thuê đã được quyết toán trước đó.",
            ),
        },
    )
