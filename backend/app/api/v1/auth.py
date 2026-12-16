"""Đăng ký, đăng nhập."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.auth_http import (
    clear_session_cookies,
    cookie_candidates,
    require_web_request,
    session_header,
    set_grant_cookie,
)
from app.core.auth_sessions import login_session, logout_session, refresh_session
from app.core.rate_limit import env_int, make_ip_rate_limit_dependency
from app.core.responses import make_response
from app.core.validation import SafeAPIRoute
from app.database import get_db
from app.schemas.auth import LoginRequest, RegisterRequest
from app.schemas.user import UserOut, WalletOut
from app.services import auth as auth_service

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


class EmptyAuthBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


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
    user, wallet = auth_service.register_customer(db, body)
    return make_response({
        "user": UserOut.from_model(user).model_dump(),
        "wallet": WalletOut.from_model(wallet).model_dump(),
    })


@router.post("/auth/login", dependencies=[Depends(require_web_request)])
def login(body: LoginRequest, request: Request, response: Response):
    grant = login_session(
        str(body.email),
        body.password,
        request.headers.get("user-agent"),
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
