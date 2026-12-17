"""Đăng ký, đăng nhập."""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.core.audit import record_audit
from app.core.login_guard import login_guard
from app.core.rate_limit import env_int, make_ip_rate_limit_dependency
from app.core.responses import make_response
from app.core.security import hash_password
from app.core.validation import SafeAPIRoute, is_email_unique_violation
from app.database import get_db
from app.models import User, Wallet
from app.schemas.auth import LoginRequest, RegisterRequest
from app.schemas.user import UserOut, WalletOut
router = APIRouter(tags=["Auth"], route_class=SafeAPIRoute)
register_rate_limit = make_ip_rate_limit_dependency(
    scope="auth_register",
    max_requests=env_int("REGISTER_RATE_LIMIT_MAX_ATTEMPTS", 10),
    window_seconds=env_int("REGISTER_RATE_LIMIT_WINDOW_SECONDS", 60),
    message="Bạn gửi quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau.",
)
refresh_rate_limit = make_ip_rate_limit_dependency(
    scope="auth_refresh",
    max_requests=env_int("REFRESH_RATE_LIMIT_MAX_ATTEMPTS", 30),
    window_seconds=env_int("REFRESH_RATE_LIMIT_WINDOW_SECONDS", 60),
    message="Bạn làm mới phiên quá nhiều lần. Vui lòng thử lại sau.",
)
@router.post(
    "/auth/register",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(register_rate_limit)],
)
def register(body: RegisterRequest, db: Session = Depends(get_db)):
    """
    Đăng ký tài khoản CUSTOMER.
    Tạo user + wallet (balance=0) trong cùng một transaction.
    """
    # 1. Chuẩn hóa email
    email = body.email.strip().lower()
    # 2. Kiểm tra email đã tồn tại chưa
    exists = db.scalars(select(User).where(User.email == email)).first()
    if exists:
        raise ServiceError(
            status.HTTP_409_CONFLICT,
            "EMAIL_EXISTS",
            "Email đã được sử dụng.",
        )
    # 3. Tạo User + Wallet trong cùng transaction (bắt IntegrityError chống race condition)
    user = User(
        name=body.name.strip(),
        email=email,
        password=hash_password(body.password),
        role="CUSTOMER",
        status="ACTIVE",
    )
    try:
        db.add(user)
        db.flush()  # flush để có user.id cho wallet
        # 4. Tạo Wallet trong cùng transaction
        wallet = Wallet(
            user_id=user.id,
            balance=0,
            status="ACTIVE",
        )
        db.add(wallet)
        record_audit(
            db,
            actor_id=user.id,
            action="AUTH_REGISTER",
            resource_type="USER",
            resource_id=str(user.id) if user.id is not None else None,
            after_data={"role": user.role, "status": user.status},
        )
        # 5. Commit cả hai
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if is_email_unique_violation(exc):
            raise ServiceError(
                status.HTTP_409_CONFLICT,
                "EMAIL_EXISTS",
                "Email đã được sử dụng.",
            ) from exc
        raise
    login_guard.register_email(email)
    db.refresh(user)
    db.refresh(wallet)
    return make_response({
        "user": UserOut.from_model(user).model_dump(),
        "wallet": WalletOut.from_model(wallet).model_dump(),
    })
from fastapi import Request, Response
from pydantic import BaseModel, ConfigDict

from app.core.auth_http import (
    require_web_request, session_header, cookie_candidates,
    set_grant_cookie, clear_session_cookies,
)
from app.core.auth_sessions import login_session, refresh_session, logout_session
from app.core.errors import ServiceError


class EmptyAuthBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


@router.post("/auth/login", dependencies=[Depends(require_web_request)])
def login(body: LoginRequest, request: Request, response: Response):
    grant = login_session(
        str(body.email), body.password, request.headers.get("user-agent"),
        request.client.host if request.client else None,
    )
    set_grant_cookie(request, response, grant)
    return make_response(grant["data"])


@router.post(
    "/auth/refresh",
    dependencies=[Depends(refresh_rate_limit), Depends(require_web_request)],
)
def refresh(body: EmptyAuthBody, request: Request, response: Response):
    sid = session_header(request)
    grant = refresh_session(sid, cookie_candidates(request, sid))
    set_grant_cookie(request, response, grant)
    return make_response(grant["data"])


@router.post("/auth/logout", dependencies=[Depends(require_web_request)])
def logout(body: EmptyAuthBody, request: Request, response: Response):
    sid = session_header(request)
    result = logout_session(sid, cookie_candidates(request, sid))
    clear_session_cookies(request, response, sid)
    return make_response(result)