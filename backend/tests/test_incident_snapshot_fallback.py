"""Regression tests for incident pricing snapshot fallback and seed payload."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.models import RentalPricingSnapshot
from app.services import incident_finance as service
from app.services import rentals as rental_service
from app.services.errors import ServiceError
from database.seeds.seed_demo import build_demo_pricing_policy_snapshot


class _FakeSnapshotDB:
    def __init__(self, now: datetime, snapshot: RentalPricingSnapshot):
        self.now = now
        self.snapshot = snapshot

    def scalar(self, stmt):
        text = str(stmt)
        if "clock_timestamp" in text:
            return self.now
        if "FROM rental_pricing_snapshots" in text:
            return self.snapshot
        return None


def _make_context(now: datetime) -> dict:
    start = now - timedelta(hours=2)
    cutoff = now - timedelta(minutes=30)
    rental = SimpleNamespace(
        id=10,
        customer_id=20,
        vehicle_id=30,
        status="INCIDENT_PENDING",
        actual_start_time=start,
        deposit_held=Decimal("100000.00"),
    )
    incident = SimpleNamespace(
        id=1,
        rental_id=10,
        status="CONFIRMED",
        verified_outcome="ABANDONMENT",
        billing_cutoff_at=cutoff,
        billing_cutoff_reason="RECOVERY",
        rent_settled_at=None,
    )
    return {"rental": rental, "incident": incident}


def _make_snapshot(
    *,
    version: str = rental_service.PRICING_POLICY_VERSION,
    billing_unit: str = rental_service.BILLING_UNIT,
    policy_json: dict | None = None,
) -> RentalPricingSnapshot:
    return RentalPricingSnapshot(
        rental_id=10,
        vehicle_name="EV-007",
        vehicle_model_snapshot="Dat Bike Quantum S2",
        first_30_minutes_price_snapshot=Decimal("10000.00"),
        extra_minute_price_snapshot=Decimal("350.00"),
        pricing_policy_version=version,
        billing_unit=billing_unit,
        pricing_policy_snapshot=policy_json if policy_json is not None else {},
        deposit_amount_snapshot=Decimal("100000.00"),
    )


def test_r2_snapshot_missing_default_keys_succeeds_in_rent_preview():
    now = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    context = _make_context(now)
    snapshot = _make_snapshot(
        policy_json={
            "first_30_minutes_price": "10000.00",
            "extra_minute_price": "350.00",
            "billing_unit": rental_service.BILLING_UNIT,
        }
    )
    db = _FakeSnapshotDB(now, snapshot)

    preview = service.rent_preview(db, context)
    assert preview["status"] == "UNSETTLED"
    assert Decimal(preview["rent_amount"]) > Decimal("0.00")


def test_r2_snapshot_with_wrong_currency_raises_unsupported():
    now = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    context = _make_context(now)
    snapshot = _make_snapshot(
        policy_json={
            "first_block_seconds": 1800,
            "extra_minute_rounding": "CEIL",
            "currency": "USD",
        }
    )
    db = _FakeSnapshotDB(now, snapshot)

    with pytest.raises(ServiceError) as exc_info:
        service.rent_preview(db, context)
    assert exc_info.value.code == "UNSUPPORTED_PRICING_SNAPSHOT"


def test_different_pricing_policy_version_raises_unsupported():
    now = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    context = _make_context(now)
    snapshot = _make_snapshot(
        version="EVRIDE_V2_LEGACY",
        policy_json={
            "first_block_seconds": 1800,
            "extra_minute_rounding": "CEIL",
            "currency": "VND",
        },
    )
    db = _FakeSnapshotDB(now, snapshot)

    with pytest.raises(ServiceError) as exc_info:
        service.rent_preview(db, context)
    assert exc_info.value.code == "UNSUPPORTED_PRICING_SNAPSHOT"


def test_seed_snapshot_payload_satisfies_incident_finance_guard():
    payload = build_demo_pricing_policy_snapshot()
    assert payload["first_block_seconds"] == 1800
    assert payload["extra_minute_rounding"] == "CEIL"
    assert payload["currency"] == "VND"
    assert payload["pricing_policy_version"] == rental_service.PRICING_POLICY_VERSION
    assert payload["billing_unit"] == rental_service.BILLING_UNIT
