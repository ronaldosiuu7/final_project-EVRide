"""Unit regression tests for fleet, wallet/promotion, and rental settlement fixes."""

from __future__ import annotations

import hashlib
import os
import unittest
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from sqlalchemy.exc import OperationalError

from app.api.v1.rentals import _idempotency_error_response
from app.models import AuditLog, Invoice, Transaction, WalletTransaction
from app.schemas.rental import rental_out
from app.services import fleet as fleet_service
from app.services import idempotency as idempotency_service
from app.services import payment_provider as payment_provider_service
from app.services import rentals as rental_service
from app.services import tx_retry
from app.services import wallets as wallet_service
from app.services.errors import ServiceError

NOW = datetime(2026, 11, 25, 10, 0, tzinfo=timezone.utc)


class FleetGuardTests(unittest.TestCase):
    def test_set_vehicle_battery_rejects_rented_and_return_pending(self):
        for status, station_id in (
            ("RENTED", None),
            ("RETURN_PENDING", 1),
            ("STOLEN", None),
            ("SUSPECTED_STOLEN", None),
            ("AVAILABLE", None),
        ):
            with self.subTest(status=status, station_id=station_id):
                session = MagicMock()
                session.scalar.return_value = SimpleNamespace(
                    id=10,
                    status=status,
                    current_station_id=station_id,
                    battery_percent=50,
                )
                with self.assertRaises(ServiceError) as exc:
                    fleet_service.set_vehicle_battery(
                        session, 10, 80, "Sạc pin", actor_id=1
                    )
                self.assertEqual(exc.exception.code, "INVALID_VEHICLE_STATE")

    def test_set_vehicle_status_rejects_non_normal_source_states(self):
        for status in ("RESERVED", "RENTED", "RETURN_PENDING", "STOLEN", "SUSPECTED_STOLEN"):
            with self.subTest(status=status):
                session = MagicMock()
                session.scalar.return_value = SimpleNamespace(
                    id=10,
                    status=status,
                    current_station_id=1,
                )
                with self.assertRaises(ServiceError) as exc:
                    fleet_service.set_vehicle_status(
                        session, 10, "AVAILABLE", "Mở lại", actor_id=1
                    )
                self.assertEqual(exc.exception.code, "INVALID_VEHICLE_STATE")

    def test_station_counts_map_handles_empty_input(self):
        session = MagicMock()
        self.assertEqual(fleet_service.station_counts_map(session, []), {})
        session.execute.assert_not_called()


class RentalLazyExpirationAndResponseTests(unittest.TestCase):
    def test_expire_locked_reservations_flushes_and_sets_flag(self):
        session = MagicMock()
        session.info = {}
        session.scalar.return_value = None  # no other rental / maintenance
        vehicle = SimpleNamespace(id=5, status="RESERVED")
        expired_rental = SimpleNamespace(
            id=1,
            vehicle_id=5,
            status="RESERVED",
            expires_at=NOW - timedelta(minutes=1),
        )
        changed = rental_service._expire_locked_reservations(
            session,
            vehicles={5: vehicle},
            rentals=[expired_rental],
            now=NOW,
        )
        self.assertTrue(changed)
        self.assertEqual(expired_rental.status, "EXPIRED")
        self.assertEqual(vehicle.status, "AVAILABLE")
        self.assertTrue(session.info[rental_service.LAZY_EXPIRATION_FLAG])
        session.flush.assert_called_once()

    def test_idempotency_error_response_commits_on_lazy_expiration_flag_even_if_dirty_empty(self):
        session = MagicMock()
        session.dirty = set()
        session.info = {rental_service.LAZY_EXPIRATION_FLAG: True}
        record = SimpleNamespace(
            state="PROCESSING",
            response_status=None,
            response_body=None,
            completed_at=None,
        )
        response = _idempotency_error_response(
            session,
            record,
            ServiceError(409, "RESERVATION_EXPIRED", "Hết hạn"),
        )
        self.assertEqual(response.status_code, 409)
        session.commit.assert_called_once()
        session.rollback.assert_not_called()
        self.assertEqual(record.state, "COMPLETED")
        self.assertNotIn(rental_service.LAZY_EXPIRATION_FLAG, session.info)

    def test_idempotency_error_response_rolls_back_without_lazy_expiration(self):
        session = MagicMock()
        session.dirty = set()
        session.info = {}
        record = SimpleNamespace(state="PROCESSING")
        with self.assertRaises(HTTPException) as exc:
            _idempotency_error_response(
                session,
                record,
                ServiceError(409, "INSUFFICIENT_BALANCE", "Thiếu tiền"),
            )
        self.assertEqual(exc.exception.status_code, 409)
        session.rollback.assert_called_once()
        session.commit.assert_not_called()

    def test_rental_out_elapsed_seconds_zero_before_pickup_and_includes_next_check_at(self):
        rental = SimpleNamespace(
            id=10,
            customer_id=2,
            vehicle_id=3,
            pickup_station_id=1,
            actual_return_station_id=None,
            created_at=NOW,
            expires_at=NOW + timedelta(minutes=30),
            actual_start_time=None,
            actual_end_time=None,
            return_initiated_at=None,
            settled_at=None,
            next_check_at=None,
            cancelled_at=None,
            cancellation_reason=None,
            cancellation_limit_exempt=False,
            deposit_held=Decimal("0.00"),
            status="RESERVED",
            total_price=None,
        )
        payload = rental_out(rental, now=NOW)
        self.assertEqual(payload["elapsed_seconds"], 0)
        self.assertIn("next_check_at", payload)
        self.assertIsNone(payload["next_check_at"])


class PickupAndSettlementTests(unittest.TestCase):
    def test_pickup_returns_pickup_station_mismatch(self):
        session = MagicMock()
        session.info = {}
        session.execute.return_value.one_or_none.return_value = SimpleNamespace(
            id=100, customer_id=10, vehicle_id=20
        )
        station = SimpleNamespace(id=2, status="ACTIVE", opens_at=None, closes_at=None)
        customer = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")
        wallet = SimpleNamespace(id=11, user_id=10, balance=Decimal("200000.00"), status="ACTIVE")
        vehicle = SimpleNamespace(id=20, status="RESERVED", current_station_id=1)
        rental = SimpleNamespace(
            id=100,
            customer_id=10,
            vehicle_id=20,
            pickup_station_id=1,
            status="RESERVED",
            expires_at=NOW + timedelta(minutes=10),
        )
        session.scalar.side_effect = [
            station,   # _lock_station
            customer,  # _lock_customer_and_wallet -> User
            wallet,    # _lock_customer_and_wallet -> Wallet
            vehicle,   # Vehicle lock
            rental,    # Rental lock
            NOW,       # _clock
        ]
        with self.assertRaises(ServiceError) as exc:
            rental_service.pickup_rental(
                session,
                rental_id=100,
                station_id=2,
                battery_percent=80,
                note=None,
                staff_id=99,
                idempotency_record_id=1,
            )
        self.assertEqual(exc.exception.code, "PICKUP_STATION_MISMATCH")

    def test_settle_return_saves_promotion_snapshot_and_sets_clock_timestamps(self):
        token = "a" * 40
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        session = MagicMock()
        session.execute.return_value.one_or_none.return_value = SimpleNamespace(
            id=100,
            customer_id=10,
            vehicle_id=20,
            actual_return_station_id=2,
        )
        station = SimpleNamespace(id=2, status="ACTIVE", opens_at=None, closes_at=None)
        customer = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")
        wallet = SimpleNamespace(
            id=11,
            user_id=10,
            balance=Decimal("50000.00"),
            status="ACTIVE",
            updated_at=NOW - timedelta(hours=1),
        )
        vehicle = SimpleNamespace(
            id=20, status="RETURN_PENDING", current_station_id=2
        )
        return_initiated_at = NOW - timedelta(minutes=2)
        rental = SimpleNamespace(
            id=100,
            customer_id=10,
            vehicle_id=20,
            actual_return_station_id=2,
            status="RETURN_PENDING",
            return_initiated_at=return_initiated_at,
            deposit_held=Decimal("100000.00"),
            total_price=None,
            settled_at=None,
        )
        promo_source = {
            "id": "77",
            "code": "SAVE10",
            "discount_type": "PERCENTAGE",
            "discount_value": "10.00",
            "max_discount_amount": "5000.00",
            "min_rental_amount": None,
            "vehicle_model": None,
            "claim_id": "88",
        }
        quote = SimpleNamespace(
            id=50,
            rental_id=100,
            return_station_id=2,
            is_estimate=False,
            return_initiated_at=return_initiated_at,
            quote_expires_at=NOW + timedelta(minutes=8),
            rental_fee=Decimal("20000.00"),
            discount_amount=Decimal("2000.00"),
            total_amount=Decimal("18000.00"),
            deposit_held=Decimal("100000.00"),
            deposit_applied=Decimal("18000.00"),
            additional_payment=Decimal("0.00"),
            deposit_refund=Decimal("82000.00"),
            promotion_code="SAVE10",
            pricing_policy_version="EVRIDE_V1_20261102_R2",
            quote_token_hash=token_hash,
            source_snapshot={
                "pricing_snapshot_id": "33",
                "deposit_held": "100000.00",
                "pricing_policy_version": "EVRIDE_V1_20261102_R2",
                "promotion": promo_source,
            },
        )
        snapshot = SimpleNamespace(
            id=33,
            rental_id=100,
            vehicle_model_snapshot="CITY",
            pricing_policy_version="EVRIDE_V1_20261102_R2",
            promotion_id=None,
            promotion_code=None,
            discount_type=None,
            discount_value=None,
            max_discount_amount=None,
            discount_amount=Decimal("0.00"),
        )
        promotion = SimpleNamespace(
            id=77,
            code="SAVE10",
            discount_type="PERCENTAGE",
            discount_value=Decimal("10.00"),
            max_discount_amount=Decimal("5000.00"),
            min_rental_amount=None,
            vehicle_model=None,
            usage_limit=10,
            used_count=0,
            status="ACTIVE",
            start_date=NOW - timedelta(days=1),
            end_date=NOW + timedelta(days=1),
        )
        claim = SimpleNamespace(id=88, user_id=10, promotion_id=77, is_used=False, used_at=None)
        handover = SimpleNamespace(
            id=60,
            rental_id=100,
            kind="RETURN",
            vehicle_condition="NEEDS_MAINTENANCE",
        )

        added = []
        next_id = [1000]

        def track_add(obj):
            if getattr(obj, "id", None) is None:
                next_id[0] += 1
                obj.id = next_id[0]
            added.append(obj)

        def track_add_all(objs):
            for obj in objs:
                track_add(obj)

        session.add.side_effect = track_add
        session.add_all.side_effect = track_add_all

        session.scalar.side_effect = [
            station,    # _lock_station
            customer,   # _lock_customer_and_wallet -> User
            wallet,     # _lock_customer_and_wallet -> Wallet
            vehicle,    # Vehicle lock
            rental,     # Rental lock
            quote,      # RentalReturnQuote lock
            NOW,        # _clock
            snapshot,   # RentalPricingSnapshot lock
            promotion,  # _promotion_for_quote -> Promotion lock
            claim,      # _promotion_for_quote -> UserPromotion
            handover,   # Handover lock
        ]

        with patch.object(
            rental_service, "consume_promotion", return_value=Decimal("2000.00")
        ) as consume_mock:
            out_rental, out_handover, out_invoice, out_txs, out_wallet = (
                rental_service.settle_return(
                    session,
                    rental_id=100,
                    quote_token=token,
                    staff_id=99,
                    idempotency_record_id=500,
                )
            )

        consume_mock.assert_called_once()
        # Promotion snapshot must be persisted
        self.assertEqual(snapshot.promotion_id, 77)
        self.assertEqual(snapshot.promotion_code, "SAVE10")
        self.assertEqual(snapshot.discount_type, "PERCENTAGE")
        self.assertEqual(snapshot.discount_value, Decimal("10.00"))
        self.assertEqual(snapshot.max_discount_amount, Decimal("5000.00"))
        self.assertEqual(snapshot.discount_amount, Decimal("2000.00"))

        # Vehicle condition NEEDS_MAINTENANCE transitions vehicle to MAINTENANCE
        self.assertEqual(vehicle.status, "MAINTENANCE")
        self.assertEqual(out_rental.status, "COMPLETED")
        self.assertEqual(out_wallet.balance, Decimal("132000.00"))

        # Financial records must carry consistent server clock timestamp
        self.assertIsInstance(out_invoice, Invoice)
        self.assertEqual(out_invoice.created_at, NOW)
        for tx in out_txs:
            self.assertIsInstance(tx, Transaction)
            self.assertEqual(tx.created_at, NOW)
        wallet_txs = [obj for obj in added if isinstance(obj, WalletTransaction)]
        self.assertEqual(len(wallet_txs), 1)
        self.assertEqual(wallet_txs[0].created_at, NOW)

    def test_settle_return_rejects_wallet_overflow(self):
        token = "b" * 40
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        session = MagicMock()
        session.execute.return_value.one_or_none.return_value = SimpleNamespace(
            id=100,
            customer_id=10,
            vehicle_id=20,
            actual_return_station_id=2,
        )
        station = SimpleNamespace(id=2, status="ACTIVE", opens_at=None, closes_at=None)
        customer = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")
        wallet = SimpleNamespace(
            id=11,
            user_id=10,
            balance=Decimal("9999999990.00"),
            status="ACTIVE",
        )
        vehicle = SimpleNamespace(id=20, status="RETURN_PENDING", current_station_id=2)
        return_initiated_at = NOW - timedelta(minutes=2)
        rental = SimpleNamespace(
            id=100,
            customer_id=10,
            vehicle_id=20,
            actual_return_station_id=2,
            status="RETURN_PENDING",
            return_initiated_at=return_initiated_at,
            deposit_held=Decimal("100000.00"),
        )
        quote = SimpleNamespace(
            id=50,
            rental_id=100,
            return_station_id=2,
            is_estimate=False,
            return_initiated_at=return_initiated_at,
            quote_expires_at=NOW + timedelta(minutes=8),
            rental_fee=Decimal("10000.00"),
            discount_amount=Decimal("0.00"),
            total_amount=Decimal("10000.00"),
            deposit_held=Decimal("100000.00"),
            deposit_applied=Decimal("10000.00"),
            additional_payment=Decimal("0.00"),
            deposit_refund=Decimal("90000.00"),
            promotion_code=None,
            pricing_policy_version="EVRIDE_V1_20261102_R2",
            quote_token_hash=token_hash,
            source_snapshot={
                "pricing_snapshot_id": "33",
                "deposit_held": "100000.00",
                "pricing_policy_version": "EVRIDE_V1_20261102_R2",
                "promotion": None,
            },
        )
        snapshot = SimpleNamespace(
            id=33,
            rental_id=100,
            vehicle_model_snapshot="CITY",
            pricing_policy_version="EVRIDE_V1_20261102_R2",
        )
        session.scalar.side_effect = [
            station,
            customer,
            wallet,
            vehicle,
            rental,
            quote,
            NOW,
            snapshot,
        ]
        with self.assertRaises(ServiceError) as exc:
            rental_service.settle_return(
                session,
                rental_id=100,
                quote_token=token,
                staff_id=99,
                idempotency_record_id=500,
            )
        self.assertEqual(exc.exception.code, "WALLET_LIMIT_EXCEEDED")


class PaymentProviderAndWalletLedgerTests(unittest.TestCase):
    def test_demo_payment_provider_respects_feature_flag_and_blocks_real_webhooks(self):
        with patch.dict(os.environ, {"DEMO_PAYMENTS_ENABLED": "false", "PAYMENT_PROVIDER": "demo"}):
            provider = payment_provider_service.get_payment_provider()
            self.assertFalse(provider.is_enabled())
            with self.assertRaises(ServiceError) as exc:
                provider.prepare_topup(amount=Decimal("50000.00"))
            self.assertEqual(exc.exception.code, "FEATURE_NOT_ENABLED")

        with patch.dict(os.environ, {"DEMO_PAYMENTS_ENABLED": "true", "PAYMENT_PROVIDER": "demo"}):
            provider = payment_provider_service.get_payment_provider()
            self.assertTrue(provider.is_enabled())
            instruction = provider.prepare_topup(amount=Decimal("50000.00"))
            self.assertEqual(instruction.payment_mode, "DEMO")
            self.assertEqual(instruction.provider_name, "demo")
            self.assertTrue(instruction.requires_manual_approval)
            with self.assertRaises(ServiceError) as exc_wh:
                provider.verify_webhook(b"{}", "sig")
            self.assertEqual(exc_wh.exception.code, "FEATURE_NOT_ENABLED")

        with patch.dict(os.environ, {"PAYMENT_PROVIDER": "vnpay"}):
            with self.assertRaises(ServiceError) as exc_unsupported:
                payment_provider_service.get_payment_provider()
            self.assertEqual(exc_unsupported.exception.code, "FEATURE_NOT_ENABLED")

    def test_collect_rental_deposit_skips_zero_and_records_positive_ledger(self):
        session = MagicMock()
        wallet = SimpleNamespace(
            id=11, user_id=10, balance=Decimal("150000.00"), status="ACTIVE", updated_at=None
        )
        tx0, wtx0 = wallet_service.collect_rental_deposit(
            session,
            wallet=wallet,
            rental_id=100,
            amount=Decimal("0.00"),
            actor_id=99,
            idempotency_record_id=1,
            now=NOW,
        )
        self.assertIsNone(tx0)
        self.assertIsNone(wtx0)
        self.assertEqual(wallet.balance, Decimal("150000.00"))

        added = []
        seq = [10]

        def track_add(obj):
            if getattr(obj, "id", None) is None:
                seq[0] += 1
                obj.id = seq[0]
            added.append(obj)

        session.add.side_effect = track_add
        tx, wtx = wallet_service.collect_rental_deposit(
            session,
            wallet=wallet,
            rental_id=100,
            amount=Decimal("100000.00"),
            actor_id=99,
            idempotency_record_id=1,
            now=NOW,
        )
        self.assertIsNotNone(tx)
        self.assertIsNotNone(wtx)
        self.assertEqual(wallet.balance, Decimal("50000.00"))
        self.assertEqual(wtx.balance_before, Decimal("150000.00"))
        self.assertEqual(wtx.balance_after, Decimal("50000.00"))
        self.assertEqual(wtx.transaction_id, tx.id)

    def test_settle_rental_deposit_and_payment_additional_charge_and_invariants(self):
        session = MagicMock()
        added = []
        seq = [50]

        def track_add(obj):
            if getattr(obj, "id", None) is None:
                seq[0] += 1
                obj.id = seq[0]
            added.append(obj)

        def track_add_all(objs):
            for obj in objs:
                track_add(obj)

        session.add.side_effect = track_add
        session.add_all.side_effect = track_add_all

        wallet = SimpleNamespace(
            id=11, user_id=10, balance=Decimal("50000.00"), status="ACTIVE", updated_at=None
        )
        txs = wallet_service.settle_rental_deposit_and_payment(
            session,
            wallet=wallet,
            rental_id=100,
            invoice_id=200,
            deposit_applied=Decimal("100000.00"),
            additional_payment=Decimal("15000.00"),
            deposit_refund=Decimal("0.00"),
            actor_id=99,
            idempotency_record_id=5,
            now=NOW,
        )
        self.assertEqual(len(txs), 2)
        self.assertEqual(wallet.balance, Decimal("35000.00"))
        wtxs = [obj for obj in added if isinstance(obj, WalletTransaction)]
        self.assertEqual(len(wtxs), 1)
        self.assertEqual(wtxs[0].type, "RENTAL_PAYMENT")
        self.assertEqual(wtxs[0].amount, Decimal("15000.00"))
        self.assertEqual(wtxs[0].balance_before, Decimal("50000.00"))
        self.assertEqual(wtxs[0].balance_after, Decimal("35000.00"))

        # Reject simultaneous additional_payment and deposit_refund
        with self.assertRaises(ServiceError) as exc:
            wallet_service.settle_rental_deposit_and_payment(
                session,
                wallet=wallet,
                rental_id=100,
                invoice_id=200,
                deposit_applied=Decimal("50000.00"),
                additional_payment=Decimal("1000.00"),
                deposit_refund=Decimal("1000.00"),
                actor_id=99,
                idempotency_record_id=5,
                now=NOW,
            )
        self.assertEqual(exc.exception.code, "INVALID_FINANCIAL_DATA")


class DeadlockRetryAndIdempotencyTests(unittest.TestCase):
    def _pg_error(self, sqlstate: str) -> OperationalError:
        orig = SimpleNamespace(sqlstate=sqlstate)
        return OperationalError("SELECT 1", {}, orig)

    def test_deadlock_retry_recovers_on_40P01_and_40001(self):
        session = MagicMock()
        attempts = [0]

        def flaky():
            attempts[0] += 1
            if attempts[0] < 3:
                raise self._pg_error("40P01" if attempts[0] == 1 else "40001")
            return "ok"

        result = tx_retry.run_with_deadlock_retry(
            session, flaky, max_attempts=3, base_delay_seconds=0.0
        )
        self.assertEqual(result, "ok")
        self.assertEqual(attempts[0], 3)
        self.assertEqual(session.rollback.call_count, 2)

    def test_deadlock_retry_does_not_retry_non_deadlock_errors(self):
        session = MagicMock()
        attempts = [0]

        def fail():
            attempts[0] += 1
            raise self._pg_error("23505")

        with self.assertRaises(OperationalError):
            tx_retry.run_with_deadlock_retry(
                session, fail, max_attempts=3, base_delay_seconds=0.0
            )
        self.assertEqual(attempts[0], 1)
        session.rollback.assert_not_called()

    def test_idempotency_key_rejects_whitespace_and_control_chars(self):
        for bad_key in (
            " " + "a" * 20,
            "a" * 20 + " ",
            "a" * 10 + "\n" + "b" * 10,
            "short-key",
        ):
            with self.subTest(bad_key=bad_key):
                with self.assertRaises(ServiceError) as exc:
                    idempotency_service._validate_idempotency_key(bad_key)
                self.assertEqual(exc.exception.code, "IDEMPOTENCY_KEY_REQUIRED")

    def test_rental_out_exposes_promotion_fields_from_snapshot(self):
        rental = SimpleNamespace(
            id=10,
            customer_id=2,
            vehicle_id=3,
            pickup_station_id=1,
            actual_return_station_id=2,
            created_at=NOW - timedelta(hours=2),
            expires_at=NOW - timedelta(hours=1, minutes=30),
            actual_start_time=NOW - timedelta(hours=1),
            actual_end_time=NOW - timedelta(minutes=10),
            return_initiated_at=NOW - timedelta(minutes=10),
            settled_at=NOW,
            next_check_at=None,
            cancelled_at=None,
            cancellation_reason=None,
            cancellation_limit_exempt=False,
            deposit_held=Decimal("0.00"),
            status="COMPLETED",
            total_price=Decimal("18000.00"),
        )
        snapshot = SimpleNamespace(
            first_30_minutes_price_snapshot=Decimal("10000.00"),
            extra_minute_price_snapshot=Decimal("350.00"),
            deposit_amount_snapshot=Decimal("100000.00"),
            vehicle_name="Xe 1",
            vehicle_model_snapshot="CITY",
            pricing_policy_version="EVRIDE_V1_20261102_R2",
            billing_unit="FIRST_1800_SECONDS_THEN_CEIL_MINUTE",
            promotion_code="SAVE10",
            discount_amount=Decimal("2000.00"),
        )
        payload = rental_out(rental, snapshot, now=NOW)
        self.assertEqual(payload["promotion_code"], "SAVE10")
        self.assertEqual(payload["discount_amount"], "2000.00")
        self.assertEqual(payload["elapsed_seconds"], 3000)


if __name__ == "__main__":
    unittest.main()
