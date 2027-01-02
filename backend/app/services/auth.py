"""Nghiệp vụ đăng ký tài khoản khách hàng."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.errors import ServiceError
from app.core.login_guard import login_guard
from app.core.security import hash_password
from app.core.validation import is_email_unique_violation
from app.models import User, Wallet
from app.schemas.auth import RegisterRequest


def register_customer(
    db: Session,
    body: RegisterRequest,
) -> tuple[User, Wallet]:
    """
    Đăng ký tài khoản CUSTOMER.
    Tạo user + wallet (balance=0) và ghi audit AUTH_REGISTER trong cùng một transaction.
    """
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
        role="CUSTOMER",
        status="ACTIVE",
    )
    try:
        db.add(user)
        db.flush()  # flush để có user.id cho wallet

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
    db.refresh(wallet)
    return user, wallet
