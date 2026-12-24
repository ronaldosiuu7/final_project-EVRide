"""Hồ sơ cá nhân và quản lý tài khoản."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.core.auth_http import clear_session_cookies, require_web_request
from app.core.auth_sessions import change_session_password, update_account
from app.core.dependencies import get_current_user, require_role
from app.core.rate_limit import enforce_user_rate_limit, env_int
from app.core.responses import make_list_response, make_response
from app.core.validation import PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import User
from app.schemas.auth import ChangePasswordRequest
from app.schemas.user import (
    CreateStaffRequest,
    UpdateProfileRequest,
    UpdateUserRequest,
    UserOut,
)
from app.services import users as users_service

router = APIRouter(tags=["Users"], route_class=SafeAPIRoute)

# Giữ alias tương thích ngược cho unit test gọi trực tiếp
_escape_like = users_service.escape_like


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
    user = users_service.update_profile(db, current_user, body)
    return make_response(UserOut.from_model(user).model_dump())


@router.post("/users/me/change-password", dependencies=[Depends(require_web_request)])
def change_password(
    body: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
):
    enforce_user_rate_limit(
        request,
        current_user.id,
        scope="change_password",
        max_requests=env_int("CHANGE_PASSWORD_RATE_LIMIT_MAX_ATTEMPTS", 5),
        window_seconds=env_int("CHANGE_PASSWORD_RATE_LIMIT_WINDOW_SECONDS", 60),
        message="Bạn thử đổi mật khẩu quá nhiều lần. Vui lòng thử lại sau.",
    )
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
    users, total = users_service.list_users(
        db,
        role=role,
        status=status_filter,
        q=q,
        page=page,
        page_size=page_size,
    )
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
    user = users_service.get_user(db, user_id)
    return make_response(UserOut.from_model(user).model_dump())


# ── Tạo tài khoản nhân viên (M) ──────────────────────────
@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_staff(
    body: CreateStaffRequest,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    """MANAGER tạo tài khoản STAFF hoặc MANAGER. Không dùng để tạo CUSTOMER."""
    user = users_service.create_staff(db, current_user, body)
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
