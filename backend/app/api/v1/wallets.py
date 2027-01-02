"""Wallet and promotion APIs."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Body, Depends, Header, Query, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, require_role
from app.core.rate_limit import enforce_user_rate_limit
from app.core.responses import make_list_response, make_response
from app.core.settings import get_settings
from app.core.validation import OptionalQueryID, PageQuery, PathID, SafeAPIRoute
from app.database import get_db
from app.models import User
from app.schemas.wallet import (
    PromotionCreate,
    PromotionStatusUpdate,
    TopUpApproveRequest,
    TopUpRejectRequest,
    TopUpRequest,
    WalletStatusUpdate,
)
from app.services import wallets as wallet_service
from app.services.uow import WriteResult

router = APIRouter(tags=["Wallets and promotions"], route_class=SafeAPIRoute)


def _json_write(result: WriteResult) -> JSONResponse:
    return JSONResponse(status_code=result.status_code, content=result.body)


@router.get("/wallets/me")
def get_my_wallet(
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    return make_response(wallet_service.get_wallet_view(db, current_user.id))


@router.get("/wallets/me/summary")
def get_my_wallet_summary(
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    return make_response(wallet_service.get_wallet_summary(db, current_user.id))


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
    data, total = wallet_service.list_wallet_transactions(
        db,
        user_id=current_user.id,
        type_filter=type_filter,
        status_filter=status_filter,
        from_time=from_time,
        to_time=to_time,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/users/{user_id}/wallet")
def get_user_wallet(
    user_id: PathID,
    _current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return make_response(wallet_service.get_wallet_view(db, user_id))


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
    data, total = wallet_service.list_wallet_transactions(
        db,
        user_id=user_id,
        type_filter=type_filter,
        status_filter=status_filter,
        from_time=from_time,
        to_time=to_time,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.patch("/wallets/{wallet_id}/status")
def patch_wallet_status(
    wallet_id: PathID,
    body: WalletStatusUpdate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        wallet_service.update_wallet_status_tx(
            db, current_user, wallet_id, body, encode=jsonable_encoder
        )
    )


@router.post("/wallets/me/topups", status_code=status.HTTP_201_CREATED)
def post_top_up(
    request: Request,
    body: TopUpRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    enforce_user_rate_limit(
        request,
        current_user.id,
        scope="wallet_topup_create",
        max_requests=settings.wallet_topup_rate_limit_max_attempts,
        window_seconds=settings.wallet_topup_rate_limit_window_seconds,
        message="Bạn gửi yêu cầu nạp tiền quá nhiều lần. Vui lòng thử lại sau.",
    )
    return _json_write(
        wallet_service.create_topup_request_tx(
            db,
            current_user,
            body,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )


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
    data, total = wallet_service.list_my_topup_requests(
        db,
        current_user,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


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
    data, total = wallet_service.list_all_topup_requests(
        db,
        customer_id=customer_id,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.get("/wallet-topup-requests/{request_id}")
def get_topup_request_detail(
    request_id: PathID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return make_response(
        wallet_service.get_topup_request_detail(db, request_id, current_user)
    )


@router.post("/wallet-topup-requests/{request_id}/approve")
def post_approve_topup_request(
    request_id: PathID,
    body: TopUpApproveRequest = Body(default_factory=TopUpApproveRequest),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        wallet_service.approve_topup_request_tx(
            db,
            current_user,
            request_id,
            body,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )


@router.post("/wallet-topup-requests/{request_id}/reject")
def post_reject_topup_request(
    request_id: PathID,
    body: TopUpRejectRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("STAFF", "MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        wallet_service.reject_topup_request_tx(
            db,
            current_user,
            request_id,
            body,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )


@router.get("/promotions")
def list_promotions(
    status_filter: str | None = Query(default=None, alias="status"),
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data, total = wallet_service.list_promotions(
        db,
        current_user,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)


@router.post("/promotions", status_code=status.HTTP_201_CREATED)
def post_promotion(
    body: PromotionCreate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        wallet_service.create_promotion_tx(
            db, current_user, body, encode=jsonable_encoder
        )
    )


@router.patch("/promotions/{promotion_id}")
def patch_promotion(
    promotion_id: PathID,
    body: PromotionStatusUpdate,
    current_user: User = Depends(require_role("MANAGER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        wallet_service.update_promotion_status_tx(
            db,
            current_user,
            promotion_id,
            body,
            encode=jsonable_encoder,
        )
    )


@router.post("/promotions/{promotion_id}/claim")
def post_promotion_claim(
    promotion_id: PathID,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    return _json_write(
        wallet_service.claim_promotion_tx(
            db,
            current_user,
            promotion_id,
            idempotency_key=idempotency_key,
            encode=jsonable_encoder,
        )
    )


@router.get("/users/me/promotions")
def list_my_promotions(
    is_used: bool | None = None,
    page: PageQuery = 1,
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_role("CUSTOMER")),
    db: Session = Depends(get_db),
):
    data, total = wallet_service.list_my_promotions(
        db,
        current_user,
        is_used=is_used,
        page=page,
        page_size=page_size,
    )
    return make_list_response(data, page=page, page_size=page_size, total=total)
