"""Unit & security tests for wallet min top-up, wallet/rental summaries, and review 200+null."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.api.v1 import operations as operations_api
from app.core.dependencies import get_current_user
from app.core.settings import get_settings
from app.database import get_db
from app.main import create_app
from app.services.errors import ServiceError
from app.services.wallets import create_topup_request, get_wallet_summary


class WalletAndHistorySummaryTests(unittest.TestCase):
    def _make_client(self, actor, fake_db=None):
        test_app = create_app(
            app_env="test",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        db = fake_db or MagicMock()
        test_app.dependency_overrides[get_current_user] = lambda: actor
        test_app.dependency_overrides[get_db] = lambda: db
        return test_app, TestClient(test_app)

    def test_create_topup_rejects_amounts_below_minimum(self):
        db = MagicMock()
        provider = MagicMock()
        with patch("app.services.wallets.get_payment_provider", return_value=provider):
            for bad_amount in (Decimal("1000.00"), Decimal("9999.99")):
                with self.subTest(bad_amount=bad_amount):
                    with self.assertRaises(ServiceError) as ctx:
                        create_topup_request(
                            db,
                            user_id=1,
                            amount=bad_amount,
                            idempotency_record_id=1,
                        )
                    self.assertEqual(ctx.exception.status_code, 422)
                    self.assertEqual(ctx.exception.code, "TOPUP_AMOUNT_TOO_LOW")
                    self.assertIn("10.000", ctx.exception.message)

    def test_wallet_summary_role_isolation_and_no_store(self):
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        customer = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")
        fake_db = MagicMock()
        fake_db.scalar.return_value = SimpleNamespace(id=5, user_id=1, balance=Decimal("50000.00"))
        fake_db.execute.return_value.mappings.return_value.one.side_effect = [
            {"topped_up": Decimal("200000.00"), "debits": Decimal("60000.00"), "refunds": Decimal("15000.00")},
            {"pending_count": 2, "pending_amount": Decimal("100000.00")},
        ]

        test_app, client = self._make_client(staff, fake_db)
        try:
            self.assertEqual(client.get("/api/v1/wallets/me/summary").status_code, 403)
        finally:
            test_app.dependency_overrides.clear()

        test_app, client = self._make_client(customer, fake_db)
        try:
            resp = client.get("/api/v1/wallets/me/summary")
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.headers.get("cache-control"), "private, no-store")
            data = resp.json()["data"]
            self.assertEqual(data["topped_up_this_month"], "200000.00")
            self.assertEqual(data["spent_this_month"], "45000.00")
            self.assertEqual(data["pending_topup_count"], 2)
            self.assertEqual(data["pending_topup_amount"], "100000.00")
            self.assertEqual(data["timezone"], "Asia/Ho_Chi_Minh")
        finally:
            test_app.dependency_overrides.clear()

    def test_rental_summary_route_resolves_and_enforces_customer_only(self):
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        customer = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")
        now = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)
        fake_db = MagicMock()
        fake_db.execute.return_value.all.return_value = [
            SimpleNamespace(
                total_price=Decimal("25000.00"),
                actual_start_time=now - timedelta(minutes=45),
                actual_end_time=now,
                actual_return_station_id=2,
                pickup_lat=Decimal("21.028500"),
                pickup_lng=Decimal("105.854200"),
                return_lat=Decimal("21.038500"),
                return_lng=Decimal("105.854200"),
            )
        ]

        test_app, client = self._make_client(staff, fake_db)
        try:
            self.assertEqual(client.get("/api/v1/users/me/rental-summary").status_code, 403)
        finally:
            test_app.dependency_overrides.clear()

        test_app, client = self._make_client(customer, fake_db)
        try:
            resp = client.get("/api/v1/users/me/rental-summary")
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.headers.get("cache-control"), "private, no-store")
            data = resp.json()["data"]
            self.assertEqual(data["completed_count"], 1)
            self.assertEqual(data["total_spent"], "25000.00")
            self.assertEqual(data["total_duration_seconds"], 2700)
            self.assertAlmostEqual(data["total_distance_km"], 1.1, places=1)
            self.assertTrue(data["distance_is_estimate"])
        finally:
            test_app.dependency_overrides.clear()

    def test_get_review_returns_200_null_for_owner_and_404_for_other_customer(self):
        owner = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")
        stranger = SimpleNamespace(id=99, role="CUSTOMER", status="ACTIVE")
        fake_db = MagicMock()
        fake_db.scalar.return_value = None

        test_app, client = self._make_client(owner, fake_db)
        try:
            with patch.object(operations_api.service, "rental_access", return_value=SimpleNamespace(id=10, customer_id=1)):
                resp = client.get("/api/v1/rentals/10/review")
            self.assertEqual(resp.status_code, 200)
            self.assertIsNone(resp.json()["data"])
        finally:
            test_app.dependency_overrides.clear()

        test_app, client = self._make_client(stranger, fake_db)
        try:
            with patch.object(
                operations_api.service,
                "rental_access",
                side_effect=ServiceError(404, "NOT_FOUND", "Chuyến thuê không tồn tại."),
            ):
                resp = client.get("/api/v1/rentals/10/review")
            self.assertEqual(resp.status_code, 404)
        finally:
            test_app.dependency_overrides.clear()


if __name__ == "__main__":
    unittest.main()
