"""Nghiệp vụ hồ sơ cá nhân và quản lý tài khoản."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.errors import ServiceError
from app.core.login_guard import login_guard
from app.core.security import hash_password
from app.core.validation import is_email_unique_violation
from app.models import User
from app.schemas.user import CreateStaffRequest, UpdateProfileRequest

USER_ROLES = {"CUSTOMER", "STAFF", "MANAGER"}
USER_STATUSES = {"ACTIVE", "INACTIVE", "BLOCKED", "BLACKLISTED"}


def escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def validate_enum_filter(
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


def update_profile(
    db: Session,
    actor: User,
    body: UpdateProfileRequest,
) -> User:
    """Cập nhật tên hiển thị của chính người dùng hiện tại."""
    actor.name = body.name
    db.commit()
    db.refresh(actor)
    return actor


def list_users(
    db: Session,
    *,
    role: str | None,
    status: str | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[User], int]:
    """Lấy danh sách tài khoản có lọc theo role, status, từ khóa và phân trang."""
    normalized_role = validate_enum_filter(role, USER_ROLES, "role")
    normalized_status = validate_enum_filter(status, USER_STATUSES, "status")

    query = select(User)
    count_query = select(func.count()).select_from(User)

    if normalized_role:
        query = query.where(User.role == normalized_role)
        count_query = count_query.where(User.role == normalized_role)

    if normalized_status:
        query = query.where(User.status == normalized_status)
        count_query = count_query.where(User.status == normalized_status)

    # Tìm kiếm theo tên hoặc email (giữ nguyên khoảng trắng, chỉ escape \, %, _)
    if q:
        pattern = f"%{escape_like(q)}%"
        predicate = User.name.ilike(pattern, escape="\\") | User.email.ilike(
            pattern, escape="\\"
        )
        query = query.where(predicate)
        count_query = count_query.where(predicate)

    total = db.scalar(count_query) or 0
    users = db.scalars(
        query.order_by(User.created_at.desc(), User.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(users), total


def get_user(db: Session, user_id: int) -> User:
    """Lấy chi tiết một tài khoản theo ID."""
    user = db.get(User, user_id)
    if user is None:
        raise ServiceError(
            404,
            "NOT_FOUND",
            "Người dùng không tồn tại.",
        )
    return user


def create_staff(
    db: Session,
    actor: User,
    body: CreateStaffRequest,
) -> User:
    """MANAGER tạo tài khoản STAFF hoặc MANAGER và ghi audit log."""
    email = body.email.strip().lower()
    exists = db.scalars(select(User).where(User.email == email)).first()
    if exists:
        raise ServiceError(
            409,
            "EMAIL_EXISTS",
            "Email đã được sử dụng.",
        )

    user = User(
        name=body.name.strip(),
        email=email,
        password=hash_password(body.password),
        role=body.role,
        status="ACTIVE",
    )
    try:
        db.add(user)
        db.flush()
        record_audit(
            db,
            actor_id=actor.id,
            action="USER_STAFF_CREATED",
            resource_type="USER",
            resource_id=str(user.id) if user.id is not None else None,
            after_data={"role": user.role, "status": user.status},
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if is_email_unique_violation(exc):
            raise ServiceError(
                409,
                "EMAIL_EXISTS",
                "Email đã được sử dụng.",
            ) from exc
        raise

    login_guard.register_email(email)
    db.refresh(user)
    return user
