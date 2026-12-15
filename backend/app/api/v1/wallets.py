"""Wallet and promotion APIs."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, require_role
from app.core.rate_limit import enforce_user_rate_limit, env_int
from app.core.responses import make_list_response, make_response
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import Promotion, User, UserPromotion, WalletTransaction
from app.schemas.wallet import (
    PromotionCreate,
    PromotionStatusUpdate,
    TopUpApproveRequest,
    TopUpRejectRequest,
    TopUpRequest,
    WalletStatusUpdate,
    promotion_out,
    topup_request_out,
    user_promotion_out,
    wallet_out,
    wallet_transaction_out,
)
from app.services.errors import ServiceError
from app.services.idempotency import (
    begin_idempotent_request,
    complete_idempotent_request,
)
from app.services.tx_retry import run_with_deadlock_retry
from app.services.wallets import (
    approve_topup_request,
    claim_promotion,
    create_promotion,
    create_topup_request,
    get_topup_request,
    get_wallet_for_user,
    list_topup_requests,
    reject_topup_request,
    update_promotion_status,
    update_wallet_status,
)

router = APIRouter(tags=["Wallets and promotions"], route_class=SafeAPIRoute)
WALLET_TX_TYPES = {
    "TOPUP",
    "WITHDRAW",
    "RENTAL_PAYMENT",
    "RENTAL_DEPOSIT",
    "RENTAL_REFUND",
    "COMPENSATION_PAYMENT",
    "COMPENSATION_REFUND",
}
WALLET_TX_STATUSES = {"PENDING", "SUCCESS", "FAILED"}
PROMOTION_STATUSES = {"ACTIVE", "EXPIRED", "DISABLED"}


def _raise_service_error(error: ServiceError) -> None:
    raise HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    ) from error


def _validate_enum_filter(value: str | None, allowed: set[str], field: str) -> str | None:
    if value is None:
        return None
    normalized = value.strip().upper()
    if normalized not in allowed:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "VALIDATION_ERROR",
                "message": f"Giá trị lọc {field} không hợp lệ.",
            },
        )
    return normalized


def _query_wallet_transactions(
    db: Session,
    *,
    user_id: int,
    type_filter: str | None,
    status_filter: str | None,
    from_time: AwareDatetime | None,
    to_time: AwareDatetime | None,
    page: int,
    page_size: int,
):
    normalized_type = _validate_enum_filter(type_filter, WALLET_TX_TYPES, "type")
    normalized_status = _validate_enum_filter(status_filter, WALLET_TX_STATUSES, "status")
    if from_time is not None and to_time is not None and from_time > to_time:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "INVALID_DATE_RANGE",
                "message": "Khoảng thời gian không hợp lệ.",
            },
        )
    try:
        wallet = get_wallet_for_user(db, user_id)
    except ServiceError as error:
        _raise_service_error(error)
    predicates = [WalletTransaction.wallet_id == wallet.id]
    if normalized_type:
        predicates.append(WalletTransaction.type == normalized_type)
    if normalized_status:
        predicates.append(WalletTransaction.status == normalized_status)
    if from_time is not None:
        predicates.append(WalletTransaction.created_at >= from_time)
    if to_time is not None:
        predicates.append(WalletTransaction.created_at <= to_time)
    count_query = (
        select(func.count()).select_from(WalletTransaction).where(*predicates)
    )
    rows = db.scalars(
        select(WalletTransaction)
        .where(*predicates)
        .order_by(WalletTransaction.created_at.desc(), WalletTransaction.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = db.scalar(count_query) or 0
    return make_list_response(
        [wallet_transaction_out(row) for row in rows],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get("/wallets/me")
def get_my_wallet(
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    try:
        return make_response(wallet_out(get_wallet_for_user(db, current_user.id)))
    except ServiceError as error:
        _raise_service_error(error)


@router.get("/wallets/me/transactions")
def list_my_wallet_transactions(
    type_filter: str | None = Query(default=None, alias="type"),
    status_filter: str | None = Query(default=None, alias="status"),
    from_time: AwareDatetime | None = Query(default=None, alias="from"),
    to_time: AwareDatetime | None = Query(default=None, alias="to"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    return _query_wallet_transactions(
        db,
        user_id=current_user.id,
        type_filter=type_filter,
        status_filter=status_filter,
        from_time=from_time,
        to_time=to_time,
        page=page,
        page_size=page_size,
    )


@router.get("/users/{user_id}/wallet")
def get_user_wallet(
    user_id: PathID,
    _current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    try:
        return make_response(wallet_out(get_wallet_for_user(db, user_id)))
    except ServiceError as error:
        _raise_service_error(error)


@router.get("/users/{user_id}/wallet/transactions")
def list_user_wallet_transactions(
    user_id: PathID,
    type_filter: str | None = Query(default=None, alias="type"),
    status_filter: str | None = Query(default=None, alias="status"),
    from_time: AwareDatetime | None = Query(default=None, alias="from"),
    to_time: AwareDatetime | None = Query(default=None, alias="to"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    _current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _query_wallet_transactions(
        db,
        user_id=user_id,
        type_filter=type_filter,
        status_filter=status_filter,
        from_time=from_time,
        to_time=to_time,
        page=page,
        page_size=page_size,
    )


@router.patch("/wallets/{wallet_id}/status")
def patch_wallet_status(
    wallet_id: PathID,
    body: WalletStatusUpdate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    try:
        wallet = update_wallet_status(db, wallet_id, body.status, current_user.id)
        db.commit()
        db.refresh(wallet)
        return make_response(wallet_out(wallet))
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)


@router.post("/wallets/me/topups", status_code=status.HTTP_201_CREATED)
def post_top_up(
    request: Request,
    body: TopUpRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    enforce_user_rate_limit(
        request,
        current_user.id,
        scope="wallet_topup_create",
        max_requests=env_int("WALLET_TOPUP_RATE_LIMIT_MAX_ATTEMPTS", 10),
        window_seconds=env_int("WALLET_TOPUP_RATE_LIMIT_WINDOW_SECONDS", 60),
        message="Bạn gửi yêu cầu nạp tiền quá nhiều lần. Vui lòng thử lại sau.",
    )
    try:
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path="/api/v1/wallets/me/topups",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        topup_request = create_topup_request(
            db,
            user_id=current_user.id,
            amount=body.amount,
            idempotency_record_id=record.id,
        )
        encoded = jsonable_encoder(make_response(topup_request_out(topup_request)))
        complete_idempotent_request(record, status_code=201, response_body=encoded)
        db.commit()
        return JSONResponse(status_code=201, content=encoded)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)
    except IntegrityError as error:
        db.rollback()
        diagnostic = getattr(error.orig, "diag", None)
        constraint_name = getattr(diagnostic, "constraint_name", "")
        if constraint_name == "uq_wallet_topup_requests_idempotency_record":
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "IDEMPOTENCY_CONFLICT",
                    "message": "Yêu cầu nạp tiền trùng lặp.",
                },
            ) from error
        raise


@router.get("/wallets/me/topups")
def list_my_topup_requests(
    status_filter: Literal["PENDING", "APPROVED", "REJECTED"] | None = Query(
        default=None, alias="status"
    ),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    try:
        wallet = get_wallet_for_user(db, current_user.id)
        rows, total = list_topup_requests(
            db,
            wallet_id=wallet.id,
            status_filter=status_filter,
            page=page,
            page_size=page_size,
        )
        return make_list_response(
            [topup_request_out(row) for row in rows],
            page=page,
            page_size=page_size,
            total=total,
        )
    except ServiceError as error:
        _raise_service_error(error)


@router.get("/wallet-topup-requests")
def list_all_topup_requests(
    status_filter: Literal["PENDING", "APPROVED", "REJECTED"] | None = Query(
        default=None, alias="status"
    ),
    customer_id: OptionalQueryID = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    _current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    try:
        rows, total = list_topup_requests(
            db,
            customer_id=customer_id,
            status_filter=status_filter,
            page=page,
            page_size=page_size,
        )
        return make_list_response(
            [topup_request_out(row) for row in rows],
            page=page,
            page_size=page_size,
            total=total,
        )
    except ServiceError as error:
        _raise_service_error(error)


@router.get("/wallet-topup-requests/{request_id}")
def get_topup_request_detail(
    request_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        topup_request = get_topup_request(
            db,
            request_id=request_id,
            actor=current_user,
        )
        return make_response(topup_request_out(topup_request))
    except ServiceError as error:
        _raise_service_error(error)


@router.post("/wallet-topup-requests/{request_id}/approve")
def post_approve_topup_request(
    request_id: PathID,
    body: TopUpApproveRequest = Body(default_factory=TopUpApproveRequest),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    def _execute():
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/wallet-topup-requests/{request_id}/approve",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        topup_request, entry, wallet = approve_topup_request(
            db,
            request_id=request_id,
            actor_id=current_user.id,
            idempotency_record_id=record.id,
        )
        encoded = jsonable_encoder(
            make_response(
                {
                    **topup_request_out(topup_request),
                    "wallet_transaction": wallet_transaction_out(entry),
                    "wallet": wallet_out(wallet),
                }
            )
        )
        complete_idempotent_request(record, status_code=200, response_body=encoded)
        db.commit()
        return JSONResponse(status_code=200, content=encoded)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)
    except IntegrityError as error:
        db.rollback()
        diagnostic = getattr(error.orig, "diag", None)
        constraint_name = getattr(diagnostic, "constraint_name", "")
        if constraint_name in {
            "uq_wallet_topup_requests_wallet_transaction",
            "ck_wallet_topup_requests_state_details",
        }:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "INVALID_STATE_TRANSITION",
                    "message": "Yêu cầu nạp tiền đã được xử lý trước đó.",
                },
            ) from error
        raise


@router.post("/wallet-topup-requests/{request_id}/reject")
def post_reject_topup_request(
    request_id: PathID,
    body: TopUpRejectRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    def _execute():
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/wallet-topup-requests/{request_id}/reject",
            key=idempotency_key,
            payload=body.model_dump(mode="json"),
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        topup_request = reject_topup_request(
            db,
            request_id=request_id,
            actor_id=current_user.id,
            reason=body.reason,
        )
        encoded = jsonable_encoder(make_response(topup_request_out(topup_request)))
        complete_idempotent_request(record, status_code=200, response_body=encoded)
        db.commit()
        return JSONResponse(status_code=200, content=encoded)

    try:
        return run_with_deadlock_retry(db, _execute)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)
    except IntegrityError as error:
        db.rollback()
        diagnostic = getattr(error.orig, "diag", None)
        constraint_name = getattr(diagnostic, "constraint_name", "")
        if constraint_name == "ck_wallet_topup_requests_state_details":
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "INVALID_STATE_TRANSITION",
                    "message": "Yêu cầu nạp tiền đã được xử lý trước đó.",
                },
            ) from error
        raise


@router.get("/promotions")
def list_promotions(
    status_filter: str | None = Query(default=None, alias="status"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role not in ("CUSTOMER", "MANAGER"):
        raise HTTPException(403, detail={"code": "FORBIDDEN", "message": "Không đủ quyền."})
    now = datetime.now(timezone.utc)
    query = select(Promotion)
    count_query = select(func.count()).select_from(Promotion)
    if current_user.role == "CUSTOMER":
        predicates = [
            Promotion.status == "ACTIVE",
            Promotion.start_date <= now,
            Promotion.end_date > now,
            or_(
                Promotion.usage_limit.is_(None),
                Promotion.used_count < Promotion.usage_limit,
            ),
        ]
    else:
        predicates = []
        normalized_status = _validate_enum_filter(
            status_filter, PROMOTION_STATUSES, "status"
        )
        if normalized_status:
            predicates.append(Promotion.status == normalized_status)
    if predicates:
        query = query.where(*predicates)
        count_query = count_query.where(*predicates)
    promotions = db.scalars(
        query.order_by(Promotion.start_date.desc(), Promotion.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = db.scalar(count_query) or 0
    return make_list_response(
        [promotion_out(promotion) for promotion in promotions],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.post("/promotions", status_code=status.HTTP_201_CREATED)
def post_promotion(
    body: PromotionCreate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    try:
        promotion = create_promotion(
            db, body.model_dump(), actor_id=current_user.id
        )
        db.commit()
        db.refresh(promotion)
        return make_response(promotion_out(promotion), status_code=201)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)
    except IntegrityError as error:
        db.rollback()
        diagnostic = getattr(error.orig, "diag", None)
        constraint_name = getattr(diagnostic, "constraint_name", "")
        if constraint_name not in ("promotions_code_key", "uq_promotions_code"):
            raise
        raise HTTPException(
            status_code=409,
            detail={
                "code": "PROMOTION_CODE_EXISTS",
                "message": "Mã khuyến mãi đã tồn tại.",
            },
        ) from error


@router.patch("/promotions/{promotion_id}")
def patch_promotion(
    promotion_id: PathID,
    body: PromotionStatusUpdate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    try:
        promotion = update_promotion_status(
            db, promotion_id, body.status, actor_id=current_user.id
        )
        db.commit()
        db.refresh(promotion)
        return make_response(promotion_out(promotion))
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)


@router.post("/promotions/{promotion_id}/claim")
def post_promotion_claim(
    promotion_id: PathID,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    try:
        record, replay = begin_idempotent_request(
            db,
            actor_id=current_user.id,
            method="POST",
            path=f"/api/v1/promotions/{promotion_id}/claim",
            key=idempotency_key,
            payload={},
        )
        if replay is not None:
            db.rollback()
            return JSONResponse(status_code=replay[0], content=replay[1])
        claim, promotion, created = claim_promotion(
            db, user_id=current_user.id, promotion_id=promotion_id
        )
        response_status = 201 if created else 200
        encoded = jsonable_encoder(
            make_response(user_promotion_out(claim, promotion), status_code=response_status)
        )
        complete_idempotent_request(
            record, status_code=response_status, response_body=encoded
        )
        db.commit()
        return JSONResponse(status_code=response_status, content=encoded)
    except ServiceError as error:
        db.rollback()
        _raise_service_error(error)


@router.get("/users/me/promotions")
def list_my_promotions(
    is_used: bool | None = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    predicates = [UserPromotion.user_id == current_user.id]
    if is_used is not None:
        predicates.append(UserPromotion.is_used.is_(is_used))
    count_query = select(func.count()).select_from(UserPromotion).where(*predicates)
    rows = db.execute(
        select(UserPromotion, Promotion)
        .join(Promotion, Promotion.id == UserPromotion.promotion_id)
        .where(*predicates)
        .order_by(UserPromotion.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = db.scalar(count_query) or 0
    return make_list_response(
        [user_promotion_out(claim, promotion) for claim, promotion in rows],
        page=page,
        page_size=page_size,
        total=total,
    )
