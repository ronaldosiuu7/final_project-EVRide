"""Hồ sơ cá nhân và quản lý tài khoản."""
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.core.dependencies import get_current_user, require_role
from app.core.login_guard import login_guard
from app.core.responses import make_list_response, make_response
from app.core.security import hash_password
from app.core.validation import PageQuery, PathID
from app.database import get_db
from app.models import User
from app.schemas.auth import ChangePasswordRequest
from app.schemas.user import (
    CreateStaffRequest,
    UpdateProfileRequest,
    UpdateUserRequest,
    UserOut,
)
from app.core.auth_http import require_web_request, clear_session_cookies
from app.core.auth_sessions import change_session_password, update_account
router = APIRouter(tags=["Users"])

USER_ROLES = {"CUSTOMER", "STAFF", "MANAGER"}
USER_STATUSES = {"ACTIVE", "INACTIVE", "BLOCKED", "BLACKLISTED"}


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _validate_enum_filter(value: str | None, allowed: set[str], field: str) -> str | None:
    if value is None:
        return None
    normalized = value.strip().upper()
    if normalized not in allowed:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "VALIDATION_ERROR",
                "message": f"Giá trị lọc {field} không hợp lệ.",
            },
        )
    return normalized
# ── Hồ sơ cá nhân ────────────────────────────────────────
@router.get("/users/me")
def get_me(current_user: User = Depends(get_current_user)):
    """Xem hồ sơ của chính mình."""
    return make_response(UserOut.from_model(current_user).model_dump())
@router.patch("/users/me")
def update_me(
    body: UpdateProfileRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Sửa tên hiển thị."""
    current_user.name = body.name
    db.commit()
    db.refresh(current_user)
    return make_response(UserOut.from_model(current_user).model_dump())
@router.post("/users/me/change-password", dependencies=[Depends(require_web_request)])
def change_password(
    body: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
):
    sid = request.state.auth_sid
    result = change_session_password(
        current_user.id, sid, body.current_password, body.new_password
    )
    # Cookie Path=/api/v1/auth không gửi tới /users/me/change-password.
    # Tất cả phiên đã revoke trong DB; frontend gọi logout sau đó để dọn cookie hiện tại.
    clear_session_cookies(request, response, sid)
    return make_response(result)
# ── Quản lý tài khoản (S/M) ──────────────────────────────
@router.get("/users")
def list_users(
    role: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=100),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    """S/M xem danh sách tài khoản."""
    normalized_role = _validate_enum_filter(role, USER_ROLES, "role")
    normalized_status = _validate_enum_filter(status_filter, USER_STATUSES, "status")

    query = select(User)
    count_query = select(func.count()).select_from(User)
    # Lọc theo role
    if normalized_role:
        query = query.where(User.role == normalized_role)
        count_query = count_query.where(User.role == normalized_role)
    # Lọc theo status
    if normalized_status:
        query = query.where(User.status == normalized_status)
        count_query = count_query.where(User.status == normalized_status)
    # Tìm kiếm theo tên hoặc email (escape wildcard %, _, \)
    if q and q.strip():
        pattern = f"%{_escape_like(q.strip())}%"
        predicate = User.name.ilike(pattern, escape="\\") | User.email.ilike(pattern, escape="\\")
        query = query.where(predicate)
        count_query = count_query.where(predicate)
    total = db.scalar(count_query) or 0
    users = db.scalars(
        query.order_by(User.created_at.desc(), User.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return make_list_response(
        [UserOut.from_model(u).model_dump() for u in users],
        page=page,
        page_size=page_size,
        total=total,
    )
@router.get("/users/{user_id}")
def get_user(
    user_id: PathID,
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    """S/M xem chi tiết một tài khoản."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOT_FOUND", "message": "Người dùng không tồn tại."},
        )
    return make_response(UserOut.from_model(user).model_dump())
# ── Tạo tài khoản nhân viên (M) ──────────────────────────
@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_staff(
    body: CreateStaffRequest,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    """MANAGER tạo tài khoản STAFF hoặc MANAGER. Không dùng để tạo CUSTOMER."""
    email = body.email.strip().lower()
    exists = db.scalars(select(User).where(User.email == email)).first()
    if exists:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_EXISTS", "message": "Email đã được sử dụng."},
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
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        diagnostic = getattr(exc.orig, "diag", None)
        constraint_name = getattr(diagnostic, "constraint_name", "") or ""
        if constraint_name in ("", "users_email_key", "uq_users_email") or "email" in str(exc.orig).lower():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "EMAIL_EXISTS", "message": "Email đã được sử dụng."},
            ) from exc
        raise
    login_guard.register_email(email)
    db.refresh(user)
    return make_response(UserOut.from_model(user).model_dump())
# ── Cập nhật tài khoản (M) ───────────────────────────────
@router.patch("/users/{user_id}")
def update_user(
    user_id: PathID,
    body: UpdateUserRequest,
    request: Request,
    current_user: User = Depends(require_role("MANAGER")),
):
    data = update_account(current_user.id, request.state.auth_sid, user_id, body)
    return make_response(data)