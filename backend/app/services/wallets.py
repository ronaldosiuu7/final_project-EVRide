"""Wallet and promotion management operations."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.core.settings import get_settings
from app.models import (
    AuditLog,
    Promotion,
    Transaction,
    User,
    UserPromotion,
    Wallet,
    WalletTopupRequest,
    WalletTransaction,
)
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
from app.services import uow
from app.services.errors import ServiceError
from app.services.payment_provider import get_payment_provider
from app.services.uow import WriteResult

ZERO = Decimal("0.00")
MAX_WALLET_MONEY = Decimal("9999999999.99")
TOPUP_REQUEST_STATUSES = ("PENDING", "APPROVED", "REJECTED")
REVIEWER_ROLES = ("STAFF", "MANAGER")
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
LOCAL_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


def _format_vnd_amount(amount: Decimal) -> str:
    quantized = amount.quantize(Decimal("0.01"))
    if quantized == quantized.to_integral_value():
        return f"{int(quantized):,}".replace(",", ".")
    return f"{quantized:,.2f}".replace(",", ".")


def _require_demo_payments_enabled():
    provider = get_payment_provider()
    provider.ensure_enabled()
    return provider


def _validate_nonnegative_money(amount: Decimal, label: str = "số tiền") -> Decimal:
    if (
        not isinstance(amount, Decimal)
        or not amount.is_finite()
        or amount < ZERO
        or amount > MAX_WALLET_MONEY
        or amount.as_tuple().exponent < -2
    ):
        raise ServiceError(409, "INVALID_FINANCIAL_DATA", f"Giá trị {label} không hợp lệ.")
    return amount.quantize(Decimal("0.01"))


def collect_rental_deposit(
    session: Session,
    *,
    wallet: Wallet,
    rental_id: int,
    amount: Decimal,
    actor_id: int,
    idempotency_record_id: int | None,
    now: datetime,
) -> tuple[Transaction | None, WalletTransaction | None]:
    """Thu tiền cọc từ ví đang bị khóa trong cùng transaction pickup.

    Không ghi bút toán 0 đồng; đảm bảo balance_before - balance_after == amount.
    """
    deposit = _validate_nonnegative_money(amount, "tiền cọc")
    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")
    if deposit == ZERO:
        return None, None
    before = _validate_nonnegative_money(wallet.balance, "số dư ví")
    if before < deposit:
        raise ServiceError(409, "INSUFFICIENT_BALANCE", "Số dư không đủ thu tiền cọc.")

    after = before - deposit
    wallet.balance = after
    wallet.updated_at = now

    transaction = Transaction(
        rental_id=rental_id,
        actor_id=actor_id,
        idempotency_record_id=idempotency_record_id,
        amount=deposit,
        kind="DEPOSIT",
        status="SUCCESS",
        created_at=now,
    )
    session.add(transaction)
    session.flush()

    wallet_entry = WalletTransaction(
        wallet_id=wallet.id,
        rental_id=rental_id,
        transaction_id=transaction.id,
        idempotency_record_id=idempotency_record_id,
        amount=deposit,
        type="RENTAL_DEPOSIT",
        balance_before=before,
        balance_after=after,
        status="SUCCESS",
        created_at=now,
    )
    session.add(wallet_entry)
    return transaction, wallet_entry


def settle_rental_deposit_and_payment(
    session: Session,
    *,
    wallet: Wallet,
    rental_id: int,
    invoice_id: int,
    deposit_applied: Decimal,
    additional_payment: Decimal,
    deposit_refund: Decimal,
    actor_id: int,
    idempotency_record_id: int | None,
    now: datetime,
) -> list[Transaction]:
    """Quyết toán cấn cọc, thu thêm và hoàn cọc dư nguyên tử trong cùng transaction trả xe.

    Cọc đã thu lúc pickup chỉ ghi Transaction PAYMENT (không trừ ví lần hai).
    Chỉ phần additional_payment (trừ ví) và deposit_refund (cộng ví) mới ghi WalletTransaction.
    """
    applied = _validate_nonnegative_money(deposit_applied, "cọc cấn trừ")
    additional = _validate_nonnegative_money(additional_payment, "phần thu thêm")
    refund = _validate_nonnegative_money(deposit_refund, "phần hoàn cọc")

    if additional > ZERO and refund > ZERO:
        raise ServiceError(
            409,
            "INVALID_FINANCIAL_DATA",
            "Không thể đồng thời thu thêm và hoàn cọc trong cùng một quyết toán.",
        )
    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")

    before = _validate_nonnegative_money(wallet.balance, "số dư ví")
    if before < additional:
        raise ServiceError(
            409,
            "INSUFFICIENT_BALANCE",
            "Số dư không đủ thanh toán phần còn thiếu.",
        )
    projected_after = before - additional + refund
    if projected_after > MAX_WALLET_MONEY:
        raise ServiceError(
            409,
            "WALLET_LIMIT_EXCEEDED",
            "Số dư ví sau quyết toán vượt giới hạn cho phép.",
        )

    transactions: list[Transaction] = []
    additional_transaction: Transaction | None = None
    refund_transaction: Transaction | None = None

    if applied > ZERO:
        transactions.append(
            Transaction(
                rental_id=rental_id,
                invoice_id=invoice_id,
                actor_id=actor_id,
                idempotency_record_id=idempotency_record_id,
                amount=applied,
                kind="PAYMENT",
                status="SUCCESS",
                created_at=now,
            )
        )
    if additional > ZERO:
        additional_transaction = Transaction(
            rental_id=rental_id,
            invoice_id=invoice_id,
            actor_id=actor_id,
            idempotency_record_id=idempotency_record_id,
            amount=additional,
            kind="PAYMENT",
            status="SUCCESS",
            created_at=now,
        )
        transactions.append(additional_transaction)
    if refund > ZERO:
        refund_transaction = Transaction(
            rental_id=rental_id,
            invoice_id=invoice_id,
            actor_id=actor_id,
            idempotency_record_id=idempotency_record_id,
            amount=refund,
            kind="REFUND",
            status="SUCCESS",
            created_at=now,
        )
        transactions.append(refund_transaction)

    if transactions:
        session.add_all(transactions)
        session.flush()

    running_balance = before
    wallet.balance = projected_after
    wallet.updated_at = now

    if additional > ZERO:
        if additional_transaction is None:
            raise RuntimeError("Missing additional-payment ledger transaction.")
        next_balance = running_balance - additional
        session.add(
            WalletTransaction(
                wallet_id=wallet.id,
                rental_id=rental_id,
                transaction_id=additional_transaction.id,
                idempotency_record_id=idempotency_record_id,
                amount=additional,
                type="RENTAL_PAYMENT",
                balance_before=running_balance,
                balance_after=next_balance,
                status="SUCCESS",
                created_at=now,
            )
        )
        running_balance = next_balance

    if refund > ZERO:
        if refund_transaction is None:
            raise RuntimeError("Missing deposit-refund ledger transaction.")
        next_balance = running_balance + refund
        session.add(
            WalletTransaction(
                wallet_id=wallet.id,
                rental_id=rental_id,
                transaction_id=refund_transaction.id,
                idempotency_record_id=idempotency_record_id,
                amount=refund,
                type="RENTAL_REFUND",
                balance_before=running_balance,
                balance_after=next_balance,
                status="SUCCESS",
                created_at=now,
            )
        )
    return transactions


def _clock(session: Session) -> datetime:
    now = session.scalar(select(func.clock_timestamp()))
    if now is None:
        raise RuntimeError("The database did not return clock_timestamp().")
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def _validate_positive_amount(amount: Decimal) -> Decimal:
    if (
        not isinstance(amount, Decimal)
        or not amount.is_finite()
        or amount <= ZERO
        or amount > MAX_WALLET_MONEY
        or amount.as_tuple().exponent < -2
    ):
        raise ServiceError(422, "INVALID_AMOUNT", "Số tiền nạp phải lớn hơn 0 và hợp lệ.")
    return amount.quantize(Decimal("0.01"))


def get_wallet_for_user(session: Session, user_id: int) -> Wallet:
    wallet = session.scalar(select(Wallet).where(Wallet.user_id == user_id))
    if wallet is None:
        raise ServiceError(404, "NOT_FOUND", "Ví không tồn tại.")
    return wallet


def get_wallet_summary(session: Session, user_id: int) -> dict[str, Any]:
    """Tổng hợp số liệu ví tháng hiện tại (giờ Việt Nam) và các yêu cầu nạp đang chờ duyệt."""
    wallet = get_wallet_for_user(session, user_id)
    now_local = datetime.now(timezone.utc).astimezone(LOCAL_TZ)
    month_start_local = now_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    if month_start_local.month == 12:
        next_month_local = month_start_local.replace(year=month_start_local.year + 1, month=1)
    else:
        next_month_local = month_start_local.replace(month=month_start_local.month + 1)

    period_start = month_start_local.astimezone(timezone.utc)
    period_end = next_month_local.astimezone(timezone.utc)

    tx_agg = session.execute(
        select(
            func.coalesce(
                func.sum(
                    case((WalletTransaction.type == "TOPUP", WalletTransaction.amount), else_=ZERO)
                ),
                ZERO,
            ).label("topped_up"),
            func.coalesce(
                func.sum(
                    case(
                        (
                            WalletTransaction.type.in_(
                                ("RENTAL_DEPOSIT", "RENTAL_PAYMENT", "COMPENSATION_PAYMENT")
                            ),
                            WalletTransaction.amount,
                        ),
                        else_=ZERO,
                    )
                ),
                ZERO,
            ).label("debits"),
            func.coalesce(
                func.sum(
                    case(
                        (
                            WalletTransaction.type.in_(("RENTAL_REFUND", "COMPENSATION_REFUND")),
                            WalletTransaction.amount,
                        ),
                        else_=ZERO,
                    )
                ),
                ZERO,
            ).label("refunds"),
        ).where(
            WalletTransaction.wallet_id == wallet.id,
            WalletTransaction.status == "SUCCESS",
            WalletTransaction.created_at >= period_start,
            WalletTransaction.created_at < period_end,
        )
    ).mappings().one()

    topped_up = Decimal(tx_agg["topped_up"] or ZERO).quantize(Decimal("0.01"))
    debits = Decimal(tx_agg["debits"] or ZERO)
    refunds = Decimal(tx_agg["refunds"] or ZERO)
    spent = max(ZERO, debits - refunds).quantize(Decimal("0.01"))

    pending_agg = session.execute(
        select(
            func.count().label("pending_count"),
            func.coalesce(func.sum(WalletTopupRequest.amount), ZERO).label("pending_amount"),
        ).where(
            WalletTopupRequest.wallet_id == wallet.id,
            WalletTopupRequest.status == "PENDING",
        )
    ).mappings().one()

    pending_amount = Decimal(pending_agg["pending_amount"] or ZERO).quantize(Decimal("0.01"))
    return {
        "topped_up_this_month": format(topped_up, ".2f"),
        "spent_this_month": format(spent, ".2f"),
        "pending_topup_count": int(pending_agg["pending_count"] or 0),
        "pending_topup_amount": format(pending_amount, ".2f"),
        "period_start": period_start,
        "period_end": period_end,
        "timezone": "Asia/Ho_Chi_Minh",
    }


def create_topup_request(
    session: Session,
    *,
    user_id: int,
    amount: Decimal,
    idempotency_record_id: int | None,
) -> WalletTopupRequest:
    provider = _require_demo_payments_enabled()
    normalized_amount = _validate_positive_amount(amount)
    min_amount = get_settings().wallet_topup_min_amount
    if normalized_amount < min_amount:
        raise ServiceError(
            422,
            "TOPUP_AMOUNT_TOO_LOW",
            f"Số tiền nạp tối thiểu là {_format_vnd_amount(min_amount)} ₫.",
        )
    instruction = provider.prepare_topup(amount=normalized_amount)

    # Thứ tự khóa toàn cục: customer (users) -> wallet.
    user = session.scalar(
        select(User)
        .where(User.id == user_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if user is None:
        raise ServiceError(404, "NOT_FOUND", "Người dùng không tồn tại.")
    if user.role != "CUSTOMER":
        raise ServiceError(403, "FORBIDDEN", "Chỉ khách hàng mới được gửi yêu cầu nạp tiền.")
    if user.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản khách không hoạt động.")

    wallet = session.scalar(
        select(Wallet)
        .where(Wallet.user_id == user_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if wallet is None:
        raise ServiceError(404, "NOT_FOUND", "Ví không tồn tại.")
    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")

    # Đếm PENDING trong cùng khóa user -> wallet (FOR UPDATE ở trên) nên không
    # có race tạo vượt trần pending khi hai request đồng thời.
    pending_count = (
        session.scalar(
            select(func.count())
            .select_from(WalletTopupRequest)
            .where(
                WalletTopupRequest.wallet_id == wallet.id,
                WalletTopupRequest.status == "PENDING",
            )
        )
        or 0
    )
    if pending_count >= get_settings().wallet_topup_max_pending:
        raise ServiceError(
            409,
            "TOPUP_PENDING_LIMIT_EXCEEDED",
            "Bạn đã có quá nhiều yêu cầu nạp tiền đang chờ xử lý. "
            "Vui lòng chờ xử lý xong rồi thử lại.",
        )

    now = _clock(session)
    topup_request = WalletTopupRequest(
        wallet_id=wallet.id,
        requested_by=user.id,
        amount=normalized_amount,
        status="PENDING",
        idempotency_record_id=idempotency_record_id,
        created_at=now,
    )
    session.add(topup_request)
    session.flush()

    session.add(
        AuditLog(
            actor_id=user.id,
            action="WALLET_TOPUP_REQUESTED",
            resource_type="wallet_topup_requests",
            resource_id=str(topup_request.id),
            before_data=None,
            after_data={
                "status": "PENDING",
                "wallet_id": str(wallet.id),
                "requested_by": str(user.id),
                "amount": f"{normalized_amount:.2f}",
                "payment_mode": instruction.payment_mode,
                "payment_provider": instruction.provider_name,
            },
            created_at=now,
        )
    )
    session.flush()
    return topup_request


def list_topup_requests(
    session: Session,
    *,
    wallet_id: int | None = None,
    customer_id: int | None = None,
    status_filter: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[WalletTopupRequest], int]:
    predicates = []
    if wallet_id is not None:
        predicates.append(WalletTopupRequest.wallet_id == wallet_id)
    if customer_id is not None:
        predicates.append(WalletTopupRequest.requested_by == customer_id)
    if status_filter is not None:
        normalized_status = status_filter.upper()
        if normalized_status not in TOPUP_REQUEST_STATUSES:
            raise ServiceError(422, "VALIDATION_ERROR", "Trạng thái yêu cầu nạp tiền không hợp lệ.")
        predicates.append(WalletTopupRequest.status == normalized_status)

    count_query = select(func.count()).select_from(WalletTopupRequest)
    data_query = select(WalletTopupRequest)
    if predicates:
        count_query = count_query.where(*predicates)
        data_query = data_query.where(*predicates)

    rows = session.scalars(
        data_query.order_by(
            WalletTopupRequest.created_at.desc(),
            WalletTopupRequest.id.desc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = session.scalar(count_query) or 0
    return rows, total


def get_topup_request(
    session: Session,
    *,
    request_id: int,
    actor: User,
) -> WalletTopupRequest:
    topup_request = session.get(WalletTopupRequest, request_id)
    if topup_request is None:
        raise ServiceError(404, "NOT_FOUND", "Yêu cầu nạp tiền không tồn tại.")
    if actor.role not in REVIEWER_ROLES and topup_request.requested_by != actor.id:
        raise ServiceError(404, "NOT_FOUND", "Yêu cầu nạp tiền không tồn tại.")
    return topup_request


def _lock_topup_request_context(
    session: Session,
    *,
    request_id: int,
    actor_id: int,
) -> tuple[User, User, Wallet, WalletTopupRequest]:
    actor = session.scalar(
        select(User)
        .where(User.id == actor_id)
        .execution_options(populate_existing=True)
    )
    if actor is None or actor.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản người xử lý không hoạt động.")
    if actor.role not in REVIEWER_ROLES:
        raise ServiceError(403, "FORBIDDEN", "Chỉ STAFF hoặc MANAGER mới được xử lý yêu cầu nạp tiền.")

    preliminary = session.execute(
        select(
            WalletTopupRequest.requested_by,
            WalletTopupRequest.wallet_id,
        ).where(WalletTopupRequest.id == request_id)
    ).one_or_none()
    if preliminary is None:
        raise ServiceError(404, "NOT_FOUND", "Yêu cầu nạp tiền không tồn tại.")

    if preliminary.requested_by == actor.id:
        raise ServiceError(403, "FORBIDDEN", "Không được tự xử lý yêu cầu nạp tiền của chính mình.")

    # Thứ tự khóa toàn cục: customer (users) -> wallet -> wallet_topup_requests.
    customer = session.scalar(
        select(User)
        .where(User.id == preliminary.requested_by)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    wallet = session.scalar(
        select(Wallet)
        .where(Wallet.id == preliminary.wallet_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    topup_request = session.scalar(
        select(WalletTopupRequest)
        .where(WalletTopupRequest.id == request_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if topup_request is None or customer is None or wallet is None:
        raise ServiceError(404, "NOT_FOUND", "Yêu cầu nạp tiền không tồn tại.")
    if (
        topup_request.requested_by != customer.id
        or topup_request.wallet_id != wallet.id
        or wallet.user_id != customer.id
    ):
        raise ServiceError(409, "INVALID_STATE_TRANSITION", "Dữ liệu yêu cầu và ví không khớp.")
    if wallet.user_id == actor.id:
        raise ServiceError(403, "FORBIDDEN", "Không được tự xử lý yêu cầu nạp tiền của chính mình.")
    return actor, customer, wallet, topup_request


def approve_topup_request(
    session: Session,
    *,
    request_id: int,
    actor_id: int,
    idempotency_record_id: int | None,
) -> tuple[WalletTopupRequest, WalletTransaction, Wallet]:
    _require_demo_payments_enabled()
    actor, customer, wallet, topup_request = _lock_topup_request_context(
        session,
        request_id=request_id,
        actor_id=actor_id,
    )

    if topup_request.status != "PENDING" or topup_request.wallet_transaction_id is not None:
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Yêu cầu nạp tiền đang ở trạng thái {topup_request.status}, không thể duyệt.",
        )

    if customer.role != "CUSTOMER" or customer.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản khách không hoạt động.")

    if wallet.status != "ACTIVE":
        raise ServiceError(409, "WALLET_UNAVAILABLE", "Ví không ở trạng thái ACTIVE.")

    amount = _validate_positive_amount(topup_request.amount)
    before = wallet.balance
    if not before.is_finite() or before < ZERO:
        raise ServiceError(409, "INVALID_FINANCIAL_DATA", "Số dư ví hiện tại không hợp lệ.")
    after = before + amount
    if after > MAX_WALLET_MONEY:
        raise ServiceError(
            409,
            "WALLET_LIMIT_EXCEEDED",
            "Số dư ví sau khi nạp vượt giới hạn cho phép.",
        )

    now = _clock(session)
    if now < topup_request.created_at:
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            "Thời điểm xử lý không hợp lệ so với thời điểm tạo yêu cầu.",
        )

    entry = WalletTransaction(
        wallet_id=wallet.id,
        idempotency_record_id=idempotency_record_id,
        amount=amount,
        type="TOPUP",
        balance_before=before,
        balance_after=after,
        status="SUCCESS",
        created_at=now,
    )
    wallet.balance = after
    wallet.updated_at = now
    session.add(entry)
    session.flush()

    topup_request.status = "APPROVED"
    topup_request.reviewed_by = actor.id
    topup_request.reviewed_at = now
    topup_request.rejection_reason = None
    topup_request.wallet_transaction_id = entry.id

    session.add(
        AuditLog(
            actor_id=actor.id,
            action="WALLET_TOPUP_APPROVED",
            resource_type="wallet_topup_requests",
            resource_id=str(topup_request.id),
            before_data={
                "status": "PENDING",
                "wallet_balance": f"{before:.2f}",
            },
            after_data={
                "status": "APPROVED",
                "wallet_id": str(wallet.id),
                "requested_by": str(customer.id),
                "amount": f"{amount:.2f}",
                "wallet_transaction_id": str(entry.id),
                "balance_before": f"{before:.2f}",
                "balance_after": f"{after:.2f}",
            },
            created_at=now,
        )
    )
    session.flush()
    return topup_request, entry, wallet


def reject_topup_request(
    session: Session,
    *,
    request_id: int,
    actor_id: int,
    reason: str,
) -> WalletTopupRequest:
    normalized_reason = reason.strip()
    if not normalized_reason:
        raise ServiceError(422, "VALIDATION_ERROR", "Lý do từ chối không được để trống.")

    # Từ chối không yêu cầu bật DEMO_PAYMENTS_ENABLED và được phép dù ví/tài khoản khách đã bị khóa.
    actor, customer, wallet, topup_request = _lock_topup_request_context(
        session,
        request_id=request_id,
        actor_id=actor_id,
    )

    if topup_request.status != "PENDING" or topup_request.wallet_transaction_id is not None:
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Yêu cầu nạp tiền đang ở trạng thái {topup_request.status}, không thể từ chối.",
        )

    now = _clock(session)
    if now < topup_request.created_at:
        raise ServiceError(
            409,
            "INVALID_STATE_TRANSITION",
            "Thời điểm xử lý không hợp lệ so với thời điểm tạo yêu cầu.",
        )

    topup_request.status = "REJECTED"
    topup_request.reviewed_by = actor.id
    topup_request.reviewed_at = now
    topup_request.rejection_reason = normalized_reason
    topup_request.wallet_transaction_id = None

    session.add(
        AuditLog(
            actor_id=actor.id,
            action="WALLET_TOPUP_REJECTED",
            resource_type="wallet_topup_requests",
            resource_id=str(topup_request.id),
            before_data={"status": "PENDING"},
            after_data={
                "status": "REJECTED",
                "wallet_id": str(wallet.id),
                "requested_by": str(customer.id),
                "amount": f"{topup_request.amount:.2f}",
                "rejection_reason": normalized_reason,
            },
            created_at=now,
        )
    )
    session.flush()
    return topup_request


def update_wallet_status(
    session: Session, wallet_id: int, new_status: str, actor_id: int
) -> Wallet:
    wallet_owner = session.scalar(
        select(Wallet.user_id).where(Wallet.id == wallet_id)
    )
    if wallet_owner is None:
        raise ServiceError(404, "NOT_FOUND", "Ví không tồn tại.")
    session.scalar(
        select(User)
        .where(User.id == wallet_owner)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    wallet = session.scalar(
        select(Wallet)
        .where(Wallet.id == wallet_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if wallet is None:
        raise ServiceError(404, "NOT_FOUND", "Ví không tồn tại.")
    if new_status not in ("ACTIVE", "FROZEN", "LOCKED"):
        raise ServiceError(422, "INVALID_REQUEST", "Trạng thái ví không hợp lệ.")
    if wallet.status != new_status:
        now = _clock(session)
        before = {"status": wallet.status}
        wallet.status = new_status
        wallet.updated_at = now
        session.add(
            AuditLog(
                actor_id=actor_id,
                action="WALLET_STATUS_UPDATED",
                resource_type="wallet",
                resource_id=str(wallet.id),
                before_data=before,
                after_data={"status": new_status},
                created_at=now,
            )
        )
    session.flush()
    return wallet


def create_promotion(
    session: Session, payload: dict, actor_id: int | None = None
) -> Promotion:
    code = payload["code"]
    if session.scalar(
        select(Promotion.id).where(func.upper(Promotion.code) == code)
    ) is not None:
        raise ServiceError(409, "PROMOTION_CODE_EXISTS", "Mã khuyến mãi đã tồn tại.")
    now = _clock(session)
    promotion = Promotion(
        **payload,
        status="ACTIVE",
        used_count=0,
        created_at=now,
    )
    session.add(promotion)
    session.flush()
    if actor_id is not None:
        session.add(
            AuditLog(
                actor_id=actor_id,
                action="PROMOTION_CREATED",
                resource_type="promotions",
                resource_id=str(promotion.id),
                before_data=None,
                after_data={
                    "code": promotion.code,
                    "discount_type": promotion.discount_type,
                    "discount_value": f"{promotion.discount_value:.2f}",
                    "usage_limit": promotion.usage_limit,
                    "status": promotion.status,
                },
                created_at=now,
            )
        )
        session.flush()
    return promotion


def update_promotion_status(
    session: Session,
    promotion_id: int,
    new_status: str,
    actor_id: int | None = None,
) -> Promotion:
    promotion = session.scalar(
        select(Promotion)
        .where(Promotion.id == promotion_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if promotion is None:
        raise ServiceError(404, "NOT_FOUND", "Mã khuyến mãi không tồn tại.")
    if new_status not in ("ACTIVE", "DISABLED"):
        raise ServiceError(422, "INVALID_REQUEST", "Trạng thái khuyến mãi không hợp lệ.")
    if promotion.status != new_status:
        before = {"status": promotion.status}
        promotion.status = new_status
        if actor_id is not None:
            now = _clock(session)
            session.add(
                AuditLog(
                    actor_id=actor_id,
                    action="PROMOTION_STATUS_UPDATED",
                    resource_type="promotions",
                    resource_id=str(promotion.id),
                    before_data=before,
                    after_data={"status": new_status},
                    created_at=now,
                )
            )
    session.flush()
    return promotion


def claim_promotion(
    session: Session, *, user_id: int, promotion_id: int
) -> tuple[UserPromotion, Promotion, bool]:
    user = session.scalar(
        select(User)
        .where(User.id == user_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if user is None:
        raise ServiceError(404, "NOT_FOUND", "Người dùng không tồn tại.")
    if user.status != "ACTIVE":
        raise ServiceError(403, "ACCOUNT_DISABLED", "Tài khoản khách không hoạt động.")
    promotion = session.scalar(
        select(Promotion)
        .where(Promotion.id == promotion_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if promotion is None:
        raise ServiceError(404, "NOT_FOUND", "Mã khuyến mãi không tồn tại.")
    now = _clock(session)
    if (
        promotion.status != "ACTIVE"
        or promotion.start_date > now
        or promotion.end_date <= now
    ):
        raise ServiceError(409, "PROMOTION_INVALID", "Mã khuyến mãi không còn hiệu lực.")
    if promotion.usage_limit is not None and promotion.used_count >= promotion.usage_limit:
        raise ServiceError(409, "PROMOTION_EXHAUSTED", "Mã khuyến mãi đã hết lượt.")
    existing = session.scalar(
        select(UserPromotion)
        .where(
            UserPromotion.user_id == user_id,
            UserPromotion.promotion_id == promotion_id,
        )
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if existing is not None:
        return existing, promotion, False
    claim = UserPromotion(user_id=user_id, promotion_id=promotion_id)
    session.add(claim)
    session.flush()
    return claim, promotion, True


def _identity(value: Any) -> Any:
    return value


def _validate_enum_filter(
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


def get_wallet_view(session: Session, user_id: int) -> dict[str, Any]:
    return wallet_out(get_wallet_for_user(session, user_id))


def list_wallet_transactions(
    session: Session,
    *,
    user_id: int,
    type_filter: str | None,
    status_filter: str | None,
    from_time: datetime | None,
    to_time: datetime | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    normalized_type = _validate_enum_filter(type_filter, WALLET_TX_TYPES, "type")
    normalized_status = _validate_enum_filter(
        status_filter, WALLET_TX_STATUSES, "status"
    )
    if from_time is not None and to_time is not None and from_time > to_time:
        raise ServiceError(400, "INVALID_DATE_RANGE", "Khoảng thời gian không hợp lệ.")

    wallet = get_wallet_for_user(session, user_id)
    predicates = [WalletTransaction.wallet_id == wallet.id]
    if normalized_type is not None:
        predicates.append(WalletTransaction.type == normalized_type)
    if normalized_status is not None:
        predicates.append(WalletTransaction.status == normalized_status)
    if from_time is not None:
        predicates.append(WalletTransaction.created_at >= from_time)
    if to_time is not None:
        predicates.append(WalletTransaction.created_at <= to_time)

    count_query = (
        select(func.count()).select_from(WalletTransaction).where(*predicates)
    )
    rows = session.scalars(
        select(WalletTransaction)
        .where(*predicates)
        .order_by(WalletTransaction.created_at.desc(), WalletTransaction.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = session.scalar(count_query) or 0
    return [wallet_transaction_out(row) for row in rows], total


def list_my_topup_requests(
    session: Session,
    actor: User,
    *,
    status_filter: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    wallet = get_wallet_for_user(session, actor.id)
    rows, total = list_topup_requests(
        session,
        wallet_id=wallet.id,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return [topup_request_out(row) for row in rows], total


def list_all_topup_requests(
    session: Session,
    *,
    customer_id: int | None,
    status_filter: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    rows, total = list_topup_requests(
        session,
        customer_id=customer_id,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return [topup_request_out(row) for row in rows], total


def get_topup_request_detail(
    session: Session,
    request_id: int,
    actor: User,
) -> dict[str, Any]:
    return topup_request_out(
        get_topup_request(session, request_id=request_id, actor=actor)
    )


def list_promotions(
    session: Session,
    actor: User,
    *,
    status_filter: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    if actor.role not in ("CUSTOMER", "MANAGER"):
        raise ServiceError(403, "FORBIDDEN", "Không đủ quyền.")

    now = datetime.now(timezone.utc)
    query = select(Promotion)
    count_query = select(func.count()).select_from(Promotion)
    if actor.role == "CUSTOMER":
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
        if normalized_status is not None:
            predicates.append(Promotion.status == normalized_status)
    if predicates:
        query = query.where(*predicates)
        count_query = count_query.where(*predicates)

    rows = session.scalars(
        query.order_by(Promotion.start_date.desc(), Promotion.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = session.scalar(count_query) or 0
    return [promotion_out(row) for row in rows], total


def list_my_promotions(
    session: Session,
    actor: User,
    *,
    is_used: bool | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    predicates = [UserPromotion.user_id == actor.id]
    if is_used is not None:
        predicates.append(UserPromotion.is_used.is_(is_used))
    count_query = select(func.count()).select_from(UserPromotion).where(*predicates)
    rows = session.execute(
        select(UserPromotion, Promotion)
        .join(Promotion, Promotion.id == UserPromotion.promotion_id)
        .where(*predicates)
        .order_by(UserPromotion.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    total = session.scalar(count_query) or 0
    return [user_promotion_out(claim, promotion) for claim, promotion in rows], total


def update_wallet_status_tx(
    db: Session,
    actor: User,
    wallet_id: int,
    body: WalletStatusUpdate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context):
        wallet = update_wallet_status(db, wallet_id, body.status, actor.id)
        db.flush()
        db.refresh(wallet)
        return wallet_out(wallet)

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        idempotent=False,
    )


def create_topup_request_tx(
    db: Session,
    actor: User,
    body: TopUpRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context, record):
        topup_request = create_topup_request(
            db,
            user_id=actor.id,
            amount=body.amount,
            idempotency_record_id=record.id,
        )
        db.flush()
        db.refresh(topup_request)
        return topup_request_out(topup_request)

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        status_code=201,
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path="/api/v1/wallets/me/topups",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        pass_idempotency_record=True,
        integrity_conflicts={
            "uq_wallet_topup_requests_idempotency_record": (
                "IDEMPOTENCY_CONFLICT",
                "Yêu cầu nạp tiền trùng lặp.",
            ),
        },
    )


def approve_topup_request_tx(
    db: Session,
    actor: User,
    request_id: int,
    body: TopUpApproveRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context, record):
        topup_request, entry, wallet = approve_topup_request(
            db,
            request_id=request_id,
            actor_id=actor.id,
            idempotency_record_id=record.id,
        )
        return {
            "topup_request": topup_request_out(topup_request),
            "wallet_transaction": wallet_transaction_out(entry),
            "wallet": wallet_out(wallet),
        }

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/wallet-topup-requests/{request_id}/approve",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        pass_idempotency_record=True,
        retry_deadlock=True,
        integrity_conflicts={
            "uq_wallet_topup_requests_wallet_transaction": (
                "INVALID_STATE_TRANSITION",
                "Yêu cầu nạp tiền đã được xử lý trước đó.",
            ),
            "ck_wallet_topup_requests_state_details": (
                "INVALID_STATE_TRANSITION",
                "Yêu cầu nạp tiền đã được xử lý trước đó.",
            ),
        },
    )


def reject_topup_request_tx(
    db: Session,
    actor: User,
    request_id: int,
    body: TopUpRejectRequest,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context):
        topup_request = reject_topup_request(
            db,
            request_id=request_id,
            actor_id=actor.id,
            reason=body.reason,
        )
        return topup_request_out(topup_request)

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/wallet-topup-requests/{request_id}/reject",
        key=idempotency_key,
        payload=body.model_dump(mode="json"),
        retry_deadlock=True,
        integrity_conflicts={
            "ck_wallet_topup_requests_state_details": (
                "INVALID_STATE_TRANSITION",
                "Yêu cầu nạp tiền đã được xử lý trước đó.",
            ),
        },
    )


def create_promotion_tx(
    db: Session,
    actor: User,
    body: PromotionCreate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context):
        promotion = create_promotion(db, body.model_dump(), actor_id=actor.id)
        db.flush()
        db.refresh(promotion)
        return promotion_out(promotion)

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        status_code=201,
        idempotent=False,
        integrity_conflicts={
            "promotions_code_key": (
                "PROMOTION_CODE_EXISTS",
                "Mã khuyến mãi đã tồn tại.",
            ),
            "uq_promotions_code": (
                "PROMOTION_CODE_EXISTS",
                "Mã khuyến mãi đã tồn tại.",
            ),
        },
    )


def update_promotion_status_tx(
    db: Session,
    actor: User,
    promotion_id: int,
    body: PromotionStatusUpdate,
    *,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context):
        promotion = update_promotion_status(
            db,
            promotion_id,
            body.status,
            actor_id=actor.id,
        )
        db.flush()
        db.refresh(promotion)
        return promotion_out(promotion)

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        idempotent=False,
    )


def claim_promotion_tx(
    db: Session,
    actor: User,
    promotion_id: int,
    *,
    idempotency_key: str | None,
    encode: Callable[[Any], Any] = _identity,
) -> WriteResult:
    def execute(_context):
        return claim_promotion(
            db,
            user_id=actor.id,
            promotion_id=promotion_id,
        )

    return uow.run_write(
        db,
        execute=execute,
        encode=encode,
        status_code=lambda result: 201 if result[2] else 200,
        serialize=lambda result: user_promotion_out(result[0], result[1]),
        idempotent=True,
        actor_id=actor.id,
        method="POST",
        path=f"/api/v1/promotions/{promotion_id}/claim",
        key=idempotency_key,
        payload={},
    )
