"""Payment provider abstraction for EVRide V1 (demo mode) and future gateways."""

from __future__ import annotations

import os
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol, runtime_checkable

from app.services.errors import ServiceError

_TRUTHY_VALUES = {"1", "true", "yes"}


@dataclass(frozen=True, slots=True)
class TopupInstruction:
    """Result returned by a payment provider when initializing a top-up."""

    payment_mode: str
    provider_name: str
    amount: Decimal
    requires_manual_approval: bool = True


@runtime_checkable
class PaymentProvider(Protocol):
    """Boundary separating payment gateway logic from rental/wallet domain logic.

    V1 ships only DemoPaymentProvider. Real providers (VNPay/MoMo/ZaloPay)
    should implement this protocol with server-side webhook verification and
    reconciliation without changing rental settlement flows.
    """

    @property
    def name(self) -> str: ...

    @property
    def mode(self) -> str: ...

    def is_enabled(self) -> bool: ...

    def ensure_enabled(self) -> None: ...

    def prepare_topup(self, *, amount: Decimal) -> TopupInstruction: ...

    def verify_webhook(self, payload: bytes, signature: str) -> dict: ...


class DemoPaymentProvider:
    """Simulated V1 payment provider gated explicitly by DEMO_PAYMENTS_ENABLED."""

    @property
    def name(self) -> str:
        return "demo"

    @property
    def mode(self) -> str:
        return "DEMO"

    def is_enabled(self) -> bool:
        return os.getenv("DEMO_PAYMENTS_ENABLED", "").strip().lower() in _TRUTHY_VALUES

    def ensure_enabled(self) -> None:
        if not self.is_enabled():
            raise ServiceError(
                503,
                "FEATURE_NOT_ENABLED",
                "Chức năng nạp tiền ví hiện chưa được bật.",
            )

    def prepare_topup(self, *, amount: Decimal) -> TopupInstruction:
        self.ensure_enabled()
        return TopupInstruction(
            payment_mode=self.mode,
            provider_name=self.name,
            amount=amount,
            requires_manual_approval=True,
        )

    def verify_webhook(self, payload: bytes, signature: str) -> dict:
        raise ServiceError(
            503,
            "FEATURE_NOT_ENABLED",
            "Thanh toán thật và webhook chưa được hỗ trợ trong phiên bản demo V1.",
        )


_DEMO_PROVIDER = DemoPaymentProvider()


def get_payment_provider() -> PaymentProvider:
    """Return the configured PaymentProvider instance (V1 only allows demo)."""
    configured = os.getenv("PAYMENT_PROVIDER", "demo").strip().lower()
    if configured in ("", "demo"):
        return _DEMO_PROVIDER
    raise ServiceError(
        503,
        "FEATURE_NOT_ENABLED",
        f"Nhà cung cấp thanh toán '{configured}' chưa được tích hợp trong V1.",
    )
