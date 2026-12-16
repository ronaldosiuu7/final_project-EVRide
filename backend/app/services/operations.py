from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.core.settings import demo_gps_enabled
from app.models import (
    AuditLog,
    FileAttachment,
    GPSPoint,
    MaintenanceOrder,
    Rental,
    RentalIncident,
    RentalReview,
    Station,
    StoredFile,
    SupportTicket,
    User,
    Vehicle,
)
from app.schemas.serialization import serialize_resource
from app.services.errors import ServiceError
from app.services.rental_guards import vehicle_blocking_clause


STAFF_ROLES = {"STAFF", "MANAGER"}
ACTIVE_MAINTENANCE = {"OPEN", "IN_PROGRESS"}
GPS_STALE_SECONDS = 60


def utcnow():
    return datetime.now(timezone.utc)


def load(db, model, row_id, *, lock=False):
    query = (
        select(model)
        .where(model.id == row_id)
        .execution_options(populate_existing=True)
    )

    if lock:
        query = query.with_for_update()

    row = db.scalar(query)

    if row is None:
        raise ServiceError(404, "NOT_FOUND", "Không tìm thấy dữ liệu.")

    return row


def rental_access(db, rental_id, actor, *, lock=False):
    rental = load(db, Rental, rental_id, lock=lock)

    if actor.role not in STAFF_ROLES:
        if actor.role != "CUSTOMER" or rental.customer_id != actor.id:
            raise ServiceError(404, "NOT_FOUND", "Không tìm thấy lượt thuê.")

    return rental


def ticket_access(db, ticket_id, actor, *, lock=False):
    ticket = load(db, SupportTicket, ticket_id, lock=lock)

    if (
        ticket.check_cycle is not None
        and actor.role not in STAFF_ROLES
    ):
        raise ServiceError(
            404,
            "NOT_FOUND",
            "Không tìm thấy ticket.",
        )

    rental_access(db, ticket.rental_id, actor)
    return ticket


def validate_assignee(db, user_id):
    if user_id is None:
        return

    employee = db.get(User, user_id)

    if (
        employee is None
        or employee.role not in STAFF_ROLES
        or employee.status != "ACTIVE"
    ):
        raise ServiceError(
            422,
            "INVALID_ASSIGNEE",
            "Người phụ trách phải là STAFF/MANAGER đang hoạt động.",
        )


def audit(db, actor, action, row, before=None, extra=None):
    after = {
        "status": getattr(row, "status", None),
        **(extra or {}),
    }

    db.add(
        AuditLog(
            actor_id=actor.id if actor is not None else None,
            action=action,
            resource_type=row.__tablename__,
            resource_id=str(row.id),
            before_data=before,
            after_data=after,
        )
    )


def list_page(db, query, page, page_size, *, is_staff=True):
    total = db.scalar(
        select(func.count()).select_from(
            query.order_by(None).subquery()
        )
    ) or 0

    rows = db.scalars(
        query.offset((page - 1) * page_size).limit(page_size)
    ).all()

    return [serialize_resource(row, is_staff=is_staff) for row in rows], total
def create_ticket(db, rental, actor, body):
    if rental.status not in {
        "IN_RENT",
        "RETURN_PENDING",
        "STOLEN",
        "INCIDENT_PENDING",
        "COMPLETED",
    }:
        raise ServiceError(
            409,
            "INVALID_RENTAL_STATE",
            "Chuyến chưa đủ điều kiện báo sự cố.",
        )

    now = db.scalar(select(func.clock_timestamp()))

    ticket = SupportTicket(
        rental_id=rental.id,
        created_by=actor.id,
        report_source=(
            "CUSTOMER"
            if actor.role == "CUSTOMER"
            else "STAFF"
        ),
        received_at=now,
        title=body.title,
        description=body.description,
        status="OPEN",
        created_at=now,
        updated_at=now,
    )

    db.add(ticket)
    db.flush()

    audit(db, actor, "SUPPORT_TICKET_CREATED", ticket)
    return serialize_resource(ticket, is_staff=actor.role in STAFF_ROLES)


def update_ticket(db, ticket, actor, body):
    if ticket.check_cycle is not None:
        raise ServiceError(
            409,
            "ALERT_WORKFLOW_REQUIRED",
            "Cảnh báo chuyến thuê phải được xử lý qua luồng cảnh báo.",
        )
    values = body.model_dump(exclude_unset=True)
    before = {
        "status": ticket.status,
        "assigned_to": (
            str(ticket.assigned_to)
            if ticket.assigned_to is not None
            else None
        ),
    }

    target = values.get("status", ticket.status)

    next_status = {
        "OPEN": "IN_PROGRESS",
        "IN_PROGRESS": "RESOLVED",
        "RESOLVED": "CLOSED",
        "CLOSED": None,
    }

    if (
        target != ticket.status
        and next_status[ticket.status] != target
    ):
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            "Không được bỏ qua bước hoặc chuyển ngược trạng thái.",
        )

    if "assigned_to" in values:
        validate_assignee(db, values["assigned_to"])
        ticket.assigned_to = values["assigned_to"]

    if target == "IN_PROGRESS" and ticket.assigned_to is None:
        raise ServiceError(
            422,
            "ASSIGNEE_REQUIRED",
            "Cần phân công nhân viên trước khi xử lý.",
        )

    note = values.get("resolution_note")

    if note is not None and target != "RESOLVED":
        raise ServiceError(
            422,
            "INVALID_REQUEST",
            "Chỉ ghi kết quả xử lý ở trạng thái RESOLVED.",
        )

    if target == "RESOLVED" and ticket.status != "RESOLVED":
        if not note:
            raise ServiceError(
                422,
                "RESOLUTION_REQUIRED",
                "Phải nhập kết quả xử lý.",
            )
        ticket.resolved_at = utcnow()

    if note is not None:
        ticket.resolution_note = note

    ticket.status = target
    ticket.updated_at = utcnow()

    db.flush()

    audit(
        db,
        actor,
        "SUPPORT_TICKET_UPDATED",
        ticket,
        before=before,
        extra={
            "assigned_to": (
                str(ticket.assigned_to)
                if ticket.assigned_to is not None
                else None
            )
        },
    )

    return serialize_resource(ticket, is_staff=True)


def lock_ticket_file(db, actor, ticket_id, file_id):
    # Thứ tự cố định: ticket rồi file.
    ticket = ticket_access(db, ticket_id, actor, lock=True)
    stored_file = load(db, StoredFile, file_id, lock=True)
    return ticket, stored_file


def attach_ticket_file(db, context, actor):
    ticket, stored_file = context

    # Bản này chỉ cho gắn file do chính người thao tác upload.
    if stored_file.uploaded_by != actor.id:
        raise ServiceError(404, "NOT_FOUND", "Không tìm thấy file.")

    if stored_file.status != "READY":
        raise ServiceError(409, "FILE_NOT_READY", "File chưa sẵn sàng.")

    if stored_file.content_type not in {
        "image/jpeg", "image/png", "image/webp"
    }:
        raise ServiceError(415, "UNSUPPORTED_MEDIA_TYPE", "Chỉ nhận ảnh.")

    existing = db.scalar(
        select(FileAttachment.id)
        .where(FileAttachment.file_id == stored_file.id)
        .limit(1)
    )

    if existing is not None:
        raise ServiceError(
            409,
            "FILE_ALREADY_ATTACHED",
            "Ảnh đã được gắn vào tài nguyên khác.",
        )

    attachment = FileAttachment(
        file_id=stored_file.id,
        support_ticket_id=ticket.id,
        purpose="TICKET_EVIDENCE",
        attached_by=actor.id,
    )

    db.add(attachment)
    db.flush()

    audit(db, actor, "TICKET_EVIDENCE_ATTACHED", attachment)
    return serialize_resource(attachment, is_staff=actor.role in STAFF_ROLES)
def lock_maintenance(db, order_id):
    # Đọc vehicle_id trước, chưa lấy khóa phiếu.
    vehicle_id = db.scalar(
        select(MaintenanceOrder.vehicle_id)
        .where(MaintenanceOrder.id == order_id)
    )

    if vehicle_id is None:
        raise ServiceError(404, "NOT_FOUND", "Không tìm thấy phiếu bảo trì.")

    # Luôn khóa vehicle trước maintenance order.
    vehicle = load(db, Vehicle, vehicle_id, lock=True)
    order = load(db, MaintenanceOrder, order_id, lock=True)

    return vehicle, order


def prepare_maintenance_create(db, body):
    if body.incident_id is None:
        return {
            "station": None,
            "vehicle": load(db, Vehicle, body.vehicle_id, lock=True),
            "rental": None,
            "incident": None,
        }

    preliminary = db.execute(
        select(
            RentalIncident.rental_id.label("rental_id"),
            RentalIncident.received_station_id.label("station_id"),
        ).where(RentalIncident.id == body.incident_id)
    ).one_or_none()

    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Không tìm thấy hồ sơ sự cố.")

    station = (
        load(db, Station, preliminary.station_id, lock=True)
        if preliminary.station_id is not None
        else None
    )
    vehicle = load(db, Vehicle, body.vehicle_id, lock=True)
    rental = load(db, Rental, preliminary.rental_id, lock=True)
    incident = load(db, RentalIncident, body.incident_id, lock=True)

    return {
        "station": station,
        "vehicle": vehicle,
        "rental": rental,
        "incident": incident,
    }


def create_maintenance(db, context, actor, body):
    if isinstance(context, Vehicle):
        vehicle = context
        incident = None
        rental = None
        station = None
    else:
        vehicle = context["vehicle"]
        incident = context["incident"]
        rental = context["rental"]
        station = context["station"]

    if incident is not None:
        if rental.vehicle_id != vehicle.id:
            raise ServiceError(
                409,
                "INVALID_INCIDENT_VEHICLE",
                "Xe không khớp với hồ sơ sự cố.",
            )

        if (
            incident.status not in {"CONFIRMED", "CLOSED"}
            or incident.verified_outcome not in {"LOSS_THEFT", "ABANDONMENT"}
        ):
            raise ServiceError(
                409,
                "INVALID_INCIDENT_STATE",
                "Hồ sơ chưa xác nhận sự cố hoặc không ở luồng thu hồi xe.",
            )

        if rental.vehicle_released_at is not None:
            raise ServiceError(
                409,
                "VEHICLE_ALREADY_RELEASED",
                "Xe của hồ sơ sự cố này đã được giải phóng.",
            )

        if (
            incident.arrived_station_at is None
            or station is None
            or incident.received_station_id != station.id
            or vehicle.current_station_id != station.id
        ):
            raise ServiceError(
                409,
                "VEHICLE_NOT_AT_RECEIVED_STATION",
                "Xe chưa được tiếp nhận tại trạm của hồ sơ.",
            )

        if vehicle.status != "MAINTENANCE":
            raise ServiceError(
                409,
                "INVALID_VEHICLE_STATE",
                "Xe phải đang ở trạng thái bảo trì.",
            )

        if incident.recovery_condition not in {"INTACT", "REPAIRABLE"}:
            raise ServiceError(
                409,
                "INSPECTION_REQUIRED",
                "Cần kết quả kiểm tra ban đầu INTACT hoặc REPAIRABLE để mở "
                "phiếu kiểm tra/sửa chữa phục vụ đưa xe hoạt động lại.",
            )

        other_active_rental = db.scalar(
            select(Rental.id)
            .where(
                Rental.vehicle_id == vehicle.id,
                Rental.id != rental.id,
                vehicle_blocking_clause(),
            )
            .limit(1)
        )
        if other_active_rental is not None:
            raise ServiceError(
                409,
                "ACTIVE_RENTAL_EXISTS",
                "Xe đang có lượt giữ hoặc chuyến khác chưa giải quyết.",
            )
    else:
        if (
            vehicle.current_station_id is None
            or vehicle.status not in {"AVAILABLE", "MAINTENANCE"}
        ):
            raise ServiceError(
                409,
                "INVALID_VEHICLE_STATE",
                "Xe phải ở trạm và có trạng thái AVAILABLE/MAINTENANCE.",
            )

        active_rental = db.scalar(
            select(Rental.id)
            .where(
                Rental.vehicle_id == vehicle.id,
                vehicle_blocking_clause(),
            )
            .limit(1)
        )

        if active_rental is not None:
            raise ServiceError(
                409,
                "ACTIVE_RENTAL_EXISTS",
                "Xe đang có lượt giữ hoặc chuyến chưa giải quyết.",
            )

    active_order = db.scalar(
        select(MaintenanceOrder.id)
        .where(
            MaintenanceOrder.vehicle_id == vehicle.id,
            MaintenanceOrder.status.in_(ACTIVE_MAINTENANCE),
        )
        .limit(1)
    )

    if active_order is not None:
        raise ServiceError(
            409,
            "ACTIVE_MAINTENANCE_ORDER",
            "Xe đã có phiếu bảo trì đang hoạt động.",
        )

    validate_assignee(db, body.assigned_to)
    now = db.scalar(select(func.clock_timestamp()))

    order = MaintenanceOrder(
        vehicle_id=vehicle.id,
        incident_id=incident.id if incident is not None else None,
        created_by=actor.id,
        assigned_to=body.assigned_to,
        title=body.title,
        description=body.description,
        status="OPEN",
        opened_at=now,
        updated_at=now,
    )

    before_vehicle = {"status": vehicle.status}
    vehicle.status = "MAINTENANCE"

    db.add(order)
    db.flush()

    audit(
        db,
        actor,
        "MAINTENANCE_CREATED",
        order,
        extra=(
            {"incident_id": str(incident.id)}
            if incident is not None
            else None
        ),
    )
    audit(
        db,
        actor,
        "VEHICLE_MAINTENANCE_BLOCKED",
        vehicle,
        before=before_vehicle,
    )

    if incident is not None:
        incident.updated_at = now
        db.add(
            AuditLog(
                actor_id=actor.id,
                action="RENTAL_INCIDENT_MAINTENANCE_CREATED",
                resource_type="rental_incidents",
                resource_id=str(incident.id),
                after_data={
                    "status": incident.status,
                    "maintenance_order_id": str(order.id),
                    "note": body.description,
                },
                created_at=now,
            )
        )

    return serialize_resource(order, is_staff=True)


def change_maintenance(db, context, actor, action, body):
    vehicle, order = context

    required_status = {
        "start": "OPEN",
        "complete": "IN_PROGRESS",
        "cancel": "OPEN",
    }

    if order.status != required_status[action]:
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            "Trạng thái phiếu không cho phép thao tác này.",
        )

    if vehicle.status != "MAINTENANCE":
        raise ServiceError(
            409,
            "INVALID_VEHICLE_STATE",
            "Xe không còn ở trạng thái bảo trì.",
        )

    before = {"status": order.status}
    now = db.scalar(select(func.clock_timestamp()))
    extra = {}

    if action == "start":
        if "assigned_to" in body.model_fields_set:
            validate_assignee(db, body.assigned_to)
            order.assigned_to = body.assigned_to

        if order.assigned_to is None:
            order.assigned_to = actor.id

        validate_assignee(db, order.assigned_to)
        order.status = "IN_PROGRESS"
        order.started_at = now

    elif action == "complete":
        order.status = "COMPLETED"
        order.completed_at = now
        order.resolution_note = body.resolution_note

    else:
        order.status = "CANCELLED"
        # Lý do hủy lưu audit, không gán completed_at.
        extra["reason"] = body.reason

    order.updated_at = now

    # Không đặt vehicle.status = AVAILABLE tại đây.
    db.flush()

    audit(
        db,
        actor,
        f"MAINTENANCE_{action.upper()}",
        order,
        before=before,
        extra=extra,
    )

    return serialize_resource(order, is_staff=True)


def require_demo_gps():
    if not demo_gps_enabled():
        raise ServiceError(
            503,
            "FEATURE_NOT_ENABLED",
            "Chức năng cập nhật tọa độ GPS hiện chưa được bật cho môi trường này.",
        )


def create_gps(db, rental, body):
    require_demo_gps()

    if rental.status != "IN_RENT":
        raise ServiceError(
            409,
            "INVALID_RENTAL_STATE",
            "Chỉ ghi GPS khi chuyến đang IN_RENT.",
        )

    now = utcnow()
    recorded_at = body.recorded_at.astimezone(timezone.utc)

    if (
        rental.actual_start_time is None
        or recorded_at < rental.actual_start_time
        or recorded_at > now + timedelta(seconds=30)
    ):
        raise ServiceError(
            422,
            "INVALID_GPS_TIME",
            "Thời điểm GPS không hợp lệ.",
        )

    point = GPSPoint(
        rental_id=rental.id,
        latitude=body.latitude,
        longitude=body.longitude,
        recorded_at=recorded_at,
    )

    db.add(point)
    db.flush()

    return serialize_resource(point, is_staff=False)


def latest_gps(db, rental):
    point = db.scalar(
        select(GPSPoint)
        .where(GPSPoint.rental_id == rental.id)
        .order_by(
            GPSPoint.recorded_at.desc(),
            GPSPoint.id.desc(),
        )
        .limit(1)
    )

    now = utcnow()

    is_stale = (
        point is None
        or (now - point.recorded_at).total_seconds()
        > GPS_STALE_SECONDS
    )

    return {
        "point": serialize_resource(point, is_staff=False) if point is not None else None,
        "stale_after_seconds": GPS_STALE_SECONDS,
        "is_stale": is_stale,
    }


def create_review(db, rental, body):
    if rental.status != "COMPLETED":
        raise ServiceError(
            409,
            "RENTAL_NOT_COMPLETED",
            "Chỉ đánh giá chuyến đã hoàn tất.",
        )

    review_id = db.scalar(
        insert(RentalReview)
        .values(
            rental_id=rental.id,
            rating=body.rating,
            comment=body.comment,
        )
        .on_conflict_do_nothing(
            index_elements=[RentalReview.rental_id]
        )
        .returning(RentalReview.id)
    )

    if review_id is None:
        raise ServiceError(
            409,
            "ALREADY_REVIEWED",
            "Chuyến này đã được đánh giá.",
        )

    review = db.get(RentalReview, review_id)
    return serialize_resource(review, is_staff=False)

def list_tickets(
    db,
    actor,
    *,
    status=None,
    rental_id=None,
    assigned_to=None,
    page: int = 1,
    page_size: int = 20,
):
    query = select(SupportTicket).join(
        Rental, Rental.id == SupportTicket.rental_id
    )

    if actor.role not in STAFF_ROLES:
        query = query.where(
            Rental.customer_id == actor.id,
            SupportTicket.check_cycle.is_(None),
        )

    if status:
        query = query.where(SupportTicket.status == status)

    if rental_id is not None:
        query = query.where(SupportTicket.rental_id == rental_id)

    if assigned_to is not None:
        if actor.role not in STAFF_ROLES:
            raise ServiceError(403, "FORBIDDEN", "Không đủ quyền lọc nhân viên.")
        query = query.where(SupportTicket.assigned_to == assigned_to)

    return list_page(
        db,
        query.order_by(SupportTicket.id.desc()),
        page,
        page_size,
        is_staff=actor.role in STAFF_ROLES,
    )


def get_ticket(db, ticket_id, actor):
    ticket = ticket_access(db, ticket_id, actor)
    return serialize_resource(ticket, is_staff=actor.role in STAFF_ROLES)


def list_ticket_attachments(
    db,
    actor,
    ticket_id,
    *,
    page: int = 1,
    page_size: int = 20,
):
    ticket_access(db, ticket_id, actor)

    query = (
        select(FileAttachment)
        .where(FileAttachment.support_ticket_id == ticket_id)
        .order_by(FileAttachment.id)
    )

    return list_page(
        db,
        query,
        page,
        page_size,
        is_staff=actor.role in STAFF_ROLES,
    )


def list_maintenance_orders(
    db,
    *,
    vehicle_id=None,
    incident_id=None,
    status=None,
    assigned_to=None,
    page: int = 1,
    page_size: int = 20,
):
    query = select(MaintenanceOrder)

    if vehicle_id is not None:
        query = query.where(MaintenanceOrder.vehicle_id == vehicle_id)

    if incident_id is not None:
        query = query.where(MaintenanceOrder.incident_id == incident_id)

    if status:
        query = query.where(MaintenanceOrder.status == status)

    if assigned_to is not None:
        query = query.where(MaintenanceOrder.assigned_to == assigned_to)

    return list_page(
        db,
        query.order_by(MaintenanceOrder.id.desc()),
        page,
        page_size,
        is_staff=True,
    )


def get_maintenance_order(db, order_id):
    order = load(db, MaintenanceOrder, order_id)
    return serialize_resource(order, is_staff=True)


def get_latest_gps(db, rental_id, actor):
    rental = rental_access(db, rental_id, actor)
    return latest_gps(db, rental)


def list_gps_history(
    db,
    rental_id,
    actor,
    *,
    from_time=None,
    to_time=None,
    page: int = 1,
    page_size: int = 20,
):
    rental_access(db, rental_id, actor)

    if (
        from_time is not None
        and to_time is not None
        and from_time > to_time
    ):
        raise ServiceError(422, "INVALID_TIME_RANGE", "Khoảng thời gian không hợp lệ.")

    query = select(GPSPoint).where(GPSPoint.rental_id == rental_id)

    if from_time is not None:
        query = query.where(GPSPoint.recorded_at >= from_time)

    if to_time is not None:
        query = query.where(GPSPoint.recorded_at <= to_time)

    return list_page(
        db,
        query.order_by(GPSPoint.recorded_at, GPSPoint.id),
        page,
        page_size,
        is_staff=actor.role in STAFF_ROLES,
    )


def get_rental_review(db, rental_id, actor):
    rental_access(db, rental_id, actor)

    review = db.scalar(
        select(RentalReview)
        .where(RentalReview.rental_id == rental_id)
    )

    if review is None:
        raise ServiceError(404, "NOT_FOUND", "Chuyến chưa được đánh giá.")

    return serialize_resource(review, is_staff=actor.role in STAFF_ROLES)
