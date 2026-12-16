from datetime import datetime, timezone
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.request_context import set_current_user_id
from app.core.security import decode_access_token
from app.database import get_db
from app.models import User, UserSession
from app.core.errors import ServiceError, BEARER_CHALLENGE

bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None:
        raise ServiceError(401, "UNAUTHENTICATED", "Thiếu access token.", headers=BEARER_CHALLENGE)
    try:
        payload = decode_access_token(credentials.credentials)
    except jwt.InvalidTokenError:
        raise ServiceError(401, "UNAUTHENTICATED", "Access token không hợp lệ.", headers=BEARER_CHALLENGE)
    row = db.execute(
        select(User, UserSession)
        .join(UserSession, UserSession.user_id == User.id)
        .where(User.id == int(payload["sub"]), UserSession.id == UUID(payload["sid"]))
        .execution_options(populate_existing=True)
    ).first()
    if row is None:
        raise ServiceError(401, "SESSION_INVALID", "Phiên không hợp lệ.", headers=BEARER_CHALLENGE)
    user, session = row
    if user.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản không hoạt động.")
    if session.revoked_at is not None:
        raise ServiceError(401, "SESSION_REVOKED", "Phiên đã thu hồi.", headers=BEARER_CHALLENGE)
    if session.expires_at <= datetime.now(timezone.utc):
        raise ServiceError(401, "SESSION_EXPIRED", "Phiên đã hết hạn.", headers=BEARER_CHALLENGE)
    if payload["expired"]:
        raise ServiceError(401, "TOKEN_EXPIRED", "Access token đã hết hạn.", headers=BEARER_CHALLENGE)
    request.state.auth_sid = session.id
    request.state.user_id = user.id
    set_current_user_id(user.id)
    return user


def get_optional_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User | None:
    if credentials is None:
        return None
    return get_current_user(request, credentials, db)


def require_role(*allowed_roles: str):
    def checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise ServiceError(403, "FORBIDDEN", "Không đủ quyền.")
        return current_user
    return checker


DB = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]
Staff = Annotated[
    User,
    Depends(require_role("STAFF", "MANAGER")),
]
Customer = Annotated[
    User,
    Depends(require_role("CUSTOMER")),
]
Manager = Annotated[
    User,
    Depends(require_role("MANAGER")),
]
IdempotencyKey = Annotated[
    str | None,
    Header(alias="Idempotency-Key"),
]