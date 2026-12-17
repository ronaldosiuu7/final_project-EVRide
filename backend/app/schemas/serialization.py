"""Schema Pydantic tường minh phân tách role (Customer vs Staff) thay cho hàm phản chiếu động (SPEC-07).

Quy tắc:
- Mọi model trả về qua tầng operations/incidents phải có schema khai báo rõ từng field
  (ConfigDict(from_attributes=True)), KHÔNG phản chiếu động `__table__.columns`.
- ID (`id`, `*_id`, `*_by`, `assigned_to`) xuất dạng `str | None`, Decimal xuất dạng `float | None`
  để giữ nguyên contract hiện tại với frontend và test.
- Schema dành cho CUSTOMER ẩn toàn bộ cột vận hành nội bộ (ví dụ `check_cycle`, `alert_*`).
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict

from app.models import (
    AuditLog,
    FileAttachment,
    GPSPoint,
    MaintenanceOrder,
    RentalIncident,
    RentalReview,
    SupportTicket,
    Vehicle,
)


def _to_str(value: Any) -> str:
    return str(value)


def _to_optional_str(value: Any) -> str | None:
    return None if value is None else str(value)


def _to_float(value: Any) -> float:
    return float(value) if isinstance(value, Decimal) else float(value)


def _to_optional_float(value: Any) -> float | None:
    if value is None:
        return None
    return float(value)


StrID = Annotated[str, BeforeValidator(_to_str)]
OptionalStrID = Annotated[str | None, BeforeValidator(_to_optional_str)]
FloatDecimal = Annotated[float, BeforeValidator(_to_float)]
OptionalFloatDecimal = Annotated[float | None, BeforeValidator(_to_optional_float)]


class _BaseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ── SupportTicket ──────────────────────────────────────────

class SupportTicketOut(_BaseOut):
    """View cho CUSTOMER: ẩn các cột cảnh báo nội bộ 24h (check_cycle, alert_*)."""

    id: OptionalStrID = None
    rental_id: StrID
    created_by: OptionalStrID = None
    assigned_to: OptionalStrID = None
    report_source: str | None = None
    received_at: datetime | None = None
    title: str
    description: str
    status: str
    created_at: datetime | None = None
    resolution_note: str | None = None
    resolved_at: datetime | None = None
    updated_at: datetime | None = None


class SupportTicketStaffOut(SupportTicketOut):
    """View cho STAFF/MANAGER: giữ đủ các cột vận hành (gồm check_cycle dùng ở admin UI)."""

    check_cycle: int | None = None
    alert_due_at: datetime | None = None
    next_check_at: datetime | None = None
    alert_outcome: str | None = None
    alert_resolved_by: OptionalStrID = None


# ── MaintenanceOrder ───────────────────────────────────────

class MaintenanceOrderOut(_BaseOut):
    id: OptionalStrID = None
    vehicle_id: StrID
    title: str
    description: str
    status: str
    opened_at: datetime | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    resolution_note: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class MaintenanceOrderStaffOut(MaintenanceOrderOut):
    incident_id: OptionalStrID = None
    created_by: StrID
    assigned_to: OptionalStrID = None


# ── RentalReview ───────────────────────────────────────────

class RentalReviewOut(_BaseOut):
    id: OptionalStrID = None
    rental_id: StrID
    rating: int
    comment: str | None = None
    created_at: datetime | None = None


class RentalReviewStaffOut(RentalReviewOut):
    pass


# ── FileAttachment ─────────────────────────────────────────

class FileAttachmentOut(_BaseOut):
    id: OptionalStrID = None
    file_id: StrID
    vehicle_id: OptionalStrID = None
    maintenance_order_id: OptionalStrID = None
    handover_id: OptionalStrID = None
    user_document_id: OptionalStrID = None
    support_ticket_id: OptionalStrID = None
    purpose: str
    attached_by: StrID
    created_at: datetime | None = None


class FileAttachmentStaffOut(FileAttachmentOut):
    pass


# ── GPSPoint ───────────────────────────────────────────────

class GPSPointOut(_BaseOut):
    id: OptionalStrID = None
    rental_id: StrID
    latitude: FloatDecimal
    longitude: FloatDecimal
    recorded_at: datetime | None = None


class GPSPointStaffOut(GPSPointOut):
    pass


# ── Vehicle (trong các response của operations/incident_recovery) ──

class VehicleOpsOut(_BaseOut):
    id: OptionalStrID = None
    current_station_id: OptionalStrID = None
    name: str
    model: str
    battery_percent: int
    status: str
    first_30_minutes_price: FloatDecimal
    extra_minute_price: FloatDecimal
    deposit_amount: FloatDecimal
    created_at: datetime | None = None


class VehicleOpsStaffOut(VehicleOpsOut):
    pass


# ── RentalIncident ─────────────────────────────────────────

class RentalIncidentOut(_BaseOut):
    """View rút gọn an toàn cho CUSTOMER (ẩn metadata thẩm định/vận hành nội bộ)."""

    id: OptionalStrID = None
    rental_id: StrID
    status: str
    verified_outcome: str | None = None
    billing_cutoff_at: datetime | None = None
    billing_cutoff_reason: str | None = None
    recovered_at: datetime | None = None
    recovery_condition: str | None = None
    compensation_assessed_amount: OptionalFloatDecimal = None
    agreement_status: str
    rent_settled_at: datetime | None = None
    compensation_settled_at: datetime | None = None
    closed_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class RentalIncidentStaffOut(RentalIncidentOut):
    """View đầy đủ cho STAFF/MANAGER (52 cột theo hợp đồng vận hành)."""

    assigned_to: OptionalStrID = None
    verification_reason: str | None = None
    verified_by: OptionalStrID = None
    verified_at: datetime | None = None
    valid_report_ticket_id: OptionalStrID = None
    valid_report_received_at: datetime | None = None
    received_by: OptionalStrID = None
    recovery_note: str | None = None
    arrived_station_at: datetime | None = None
    received_station_id: OptionalStrID = None
    station_received_by: OptionalStrID = None
    inspected_at: datetime | None = None
    inspected_by: OptionalStrID = None
    inspection_note: str | None = None
    inspection_ticket_id: OptionalStrID = None
    vehicle_value_snapshot: OptionalFloatDecimal = None
    valuation_basis: str | None = None
    valuation_by: OptionalStrID = None
    valuation_at: datetime | None = None
    valuation_ticket_id: OptionalStrID = None
    approved_repair_cost: OptionalFloatDecimal = None
    repair_cost_basis: str | None = None
    repair_cost_approved_by: OptionalStrID = None
    repair_cost_approved_at: datetime | None = None
    repair_cost_ticket_id: OptionalStrID = None
    recovered_asset_value: OptionalFloatDecimal = None
    recovered_asset_basis: str | None = None
    recovered_asset_valued_by: OptionalStrID = None
    recovered_asset_valued_at: datetime | None = None
    recovered_asset_ticket_id: OptionalStrID = None
    compensation_proposed_amount: OptionalFloatDecimal = None
    compensation_basis: str | None = None
    compensation_approved_by: OptionalStrID = None
    compensation_approved_at: datetime | None = None
    compensation_ticket_id: OptionalStrID = None
    closed_by: OptionalStrID = None
    closure_note: str | None = None


# ── AuditLog (cho danh sách sự kiện sự cố) ────────────────

class AuditEventOut(_BaseOut):
    id: OptionalStrID = None
    actor_id: OptionalStrID = None
    action: str
    resource_type: str
    resource_id: str | None = None
    request_id: str | None = None
    before_data: Any | None = None
    after_data: Any | None = None
    created_at: datetime | None = None


class AuditEventStaffOut(AuditEventOut):
    pass


_SCHEMA_REGISTRY: dict[type, tuple[type[BaseModel], type[BaseModel]]] = {
    SupportTicket: (SupportTicketOut, SupportTicketStaffOut),
    MaintenanceOrder: (MaintenanceOrderOut, MaintenanceOrderStaffOut),
    RentalReview: (RentalReviewOut, RentalReviewStaffOut),
    FileAttachment: (FileAttachmentOut, FileAttachmentStaffOut),
    GPSPoint: (GPSPointOut, GPSPointStaffOut),
    Vehicle: (VehicleOpsOut, VehicleOpsStaffOut),
    RentalIncident: (RentalIncidentOut, RentalIncidentStaffOut),
    AuditLog: (AuditEventOut, AuditEventStaffOut),
}


def serialize_resource(row: Any, *, is_staff: bool = True) -> dict[str, Any]:
    """Chuyển ORM model sang dict bằng schema Pydantic tường minh theo vai trò người gọi."""
    pair = _SCHEMA_REGISTRY.get(type(row))
    if pair is None:
        # Hỗ trợ lớp con/proxy nếu có
        for model_cls, schemas in _SCHEMA_REGISTRY.items():
            if isinstance(row, model_cls):
                pair = schemas
                break
    if pair is None:
        raise TypeError(f"Chưa khai báo schema serialization cho model {type(row).__name__}")
    schema_cls = pair[1] if is_staff else pair[0]
    return schema_cls.model_validate(row).model_dump()
