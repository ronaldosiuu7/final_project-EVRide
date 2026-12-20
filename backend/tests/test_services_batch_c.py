"""Unit tests, IDOR và guard ranh giới cho SPEC-05 Đợt C (incidents, operations, rentals)."""

from __future__ import annotations

import ast
import re
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from sqlalchemy.exc import IntegrityError, OperationalError

from app.core.errors import ServiceError
from app.schemas.rental import RentalCreate, ReturnRequest
from app.services import incident_completion as completion_service
from app.services import incident_finance as finance_service
from app.services import incidents as incidents_service
from app.services import operations as ops_service
from app.services import rentals as rentals_service

APP_DIR = Path(__file__).resolve().parents[1] / "app"
R1_EXTENDED_DB_PATTERN = re.compile(
    r"select\(|(?:db|session)\.(add|commit|rollback|get|execute|scalar|scalars|flush|delete|refresh)\b|with_for_update"
)


class _FakePgError(Exception):
    def __init__(
        self,
        message: str,
        *,
        sqlstate: str | None = None,
        constraint_name: str | None = None,
    ) -> None:
        super().__init__(message)
        self.sqlstate = sqlstate
        self.diag = (
            SimpleNamespace(constraint_name=constraint_name)
            if constraint_name is not None
            else None
        )


class RentalsServiceBatchCTests(unittest.TestCase):
    def test_rental_read_endpoints_block_other_customer_with_404(self):
        rental_a = SimpleNamespace(id=10, customer_id=1)
        customer_b = SimpleNamespace(id=2, role="CUSTOMER", status="ACTIVE")

        for name, call in (
            ("detail", lambda db: rentals_service.get_rental_detail(db, 10, customer_b)),
            ("handovers", lambda db: rentals_service.list_rental_handovers(db, 10, customer_b)),
            ("invoice", lambda db: rentals_service.get_rental_invoice(db, 10, customer_b)),
            ("transactions", lambda db: rentals_service.list_rental_transactions(db, 10, customer_b)),
        ):
            with self.subTest(endpoint=name):
                db = MagicMock()
                db.get.return_value = rental_a
                with self.assertRaises(ServiceError) as ctx:
                    call(db)
                self.assertEqual(ctx.exception.status_code, 404)
                self.assertEqual(ctx.exception.code, "NOT_FOUND")

    def test_list_rentals_forces_actor_customer_id_for_customer_role(self):
        db = MagicMock()
        db.scalars.return_value.all.return_value = []
        db.scalar.return_value = 0
        customer_b = SimpleNamespace(id=20, role="CUSTOMER", status="ACTIVE")

        rows, total = rentals_service.list_rentals(
            db,
            customer_b,
            customer_id=10,  # Customer không thể lọc xem chuyến của khách khác
            page=1,
            page_size=20,
        )
        self.assertEqual((rows, total), ([], 0))
        stmt = db.scalars.call_args.args[0]
        compiled = stmt.compile()
        self.assertIn(20, compiled.params.values())
        self.assertNotIn(10, compiled.params.values())

    def test_finalize_idempotent_error_handles_lazy_expiration_and_rollback(self):
        # 1. Có LAZY_EXPIRATION_FLAG -> lưu response lỗi vào record và commit
        db_exp = MagicMock()
        db_exp.info = {rentals_service.LAZY_EXPIRATION_FLAG: True}
        record = SimpleNamespace(
            state="PROCESSING",
            response_status=None,
            response_body=None,
            completed_at=None,
        )
        res = rentals_service.finalize_idempotent_error(
            db_exp,
            record,
            ServiceError(409, "RESERVATION_EXPIRED", "Hết hạn giữ chỗ"),
        )
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.body["error"]["code"], "RESERVATION_EXPIRED")
        self.assertEqual(record.state, "COMPLETED")
        db_exp.commit.assert_called_once()
        db_exp.rollback.assert_not_called()

        # 2. Không có flag -> rollback và raise nguyên chính error đó
        db_err = MagicMock()
        db_err.info = {}
        orig_err = ServiceError(409, "INSUFFICIENT_BALANCE", "Thiếu số dư")
        with self.assertRaises(ServiceError) as ctx:
            rentals_service.finalize_idempotent_error(db_err, record, orig_err)
        self.assertIs(ctx.exception, orig_err)
        db_err.rollback.assert_called_once()
        db_err.commit.assert_not_called()

    def test_create_rental_tx_replays_idempotency_and_rolls_back(self):
        db = MagicMock()
        db.info = {}
        actor = SimpleNamespace(id=5, role="CUSTOMER", status="ACTIVE")
        body = RentalCreate(vehicle_id="10", pickup_station_id="1")
        cached = {"data": {"id": "77"}, "meta": {"request_id": "req_replay1"}}

        with (
            patch.object(
                rentals_service,
                "begin_idempotent_request",
                return_value=(None, (201, cached)),
            ),
            patch.object(rentals_service, "create_rental") as mock_create,
        ):
            res = rentals_service.create_rental_tx(
                db,
                actor,
                body,
                idempotency_key="idem-key-replay-123456",
            )

        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.body, cached)
        mock_create.assert_not_called()
        db.rollback.assert_called_once()
        db.commit.assert_not_called()

    def test_create_rental_tx_deadlock_retry_uses_latest_record_on_lazy_expiration_error(self):
        db = MagicMock()
        db.info = {}
        actor = SimpleNamespace(id=5, role="CUSTOMER", status="ACTIVE")
        body = RentalCreate(vehicle_id="10", pickup_station_id="1")
        rec_attempt_1 = SimpleNamespace(
            id=1, state="PROCESSING", response_status=None, response_body=None, completed_at=None
        )
        rec_attempt_2 = SimpleNamespace(
            id=2, state="PROCESSING", response_status=None, response_body=None, completed_at=None
        )

        deadlock_err = OperationalError(
            "SELECT FOR UPDATE",
            {},
            _FakePgError("deadlock detected", sqlstate="40P01"),
        )
        attempts = {"n": 0}

        def fake_create(session, **_kwargs):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise deadlock_err
            session.info[rentals_service.LAZY_EXPIRATION_FLAG] = True
            raise ServiceError(409, "RESERVATION_EXPIRED", "Hết hạn giữ chỗ")

        with (
            patch.object(
                rentals_service,
                "begin_idempotent_request",
                side_effect=[(rec_attempt_1, None), (rec_attempt_2, None)],
            ),
            patch.object(rentals_service, "create_rental", side_effect=fake_create),
            patch("app.services.tx_retry.time.sleep"),
        ):
            res = rentals_service.create_rental_tx(
                db,
                actor,
                body,
                idempotency_key="idem-key-retry-123456",
            )

        self.assertEqual(res.status_code, 409)
        self.assertEqual(rec_attempt_1.state, "PROCESSING")
        self.assertEqual(rec_attempt_2.state, "COMPLETED")
        self.assertEqual(rec_attempt_2.response_status, 409)
        db.commit.assert_called_once()

    def test_rental_tx_integrity_errors_map_to_409_and_rollback(self):
        actor_cust = SimpleNamespace(id=5, role="CUSTOMER", status="ACTIVE")
        actor_staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")

        for constraint, expected_code in (
            ("uq_active_customer_rental", "ACTIVE_RENTAL_EXISTS"),
            ("uq_active_vehicle_rental", "VEHICLE_UNAVAILABLE"),
        ):
            with self.subTest(constraint=constraint):
                db = MagicMock()
                db.info = {rentals_service.LAZY_EXPIRATION_FLAG: True}
                rec = SimpleNamespace(id=1)
                err = IntegrityError(
                    "INSERT INTO rentals",
                    {},
                    _FakePgError("dup", sqlstate="23505", constraint_name=constraint),
                )
                with (
                    patch.object(
                        rentals_service,
                        "begin_idempotent_request",
                        return_value=(rec, None),
                    ),
                    patch.object(rentals_service, "create_rental", side_effect=err),
                ):
                    with self.assertRaises(ServiceError) as ctx:
                        rentals_service.create_rental_tx(
                            db,
                            actor_cust,
                            RentalCreate(vehicle_id="10", pickup_station_id="1"),
                            idempotency_key="idem-key-integ-123456",
                        )
                self.assertEqual(ctx.exception.status_code, 409)
                self.assertEqual(ctx.exception.code, expected_code)
                self.assertNotIn(rentals_service.LAZY_EXPIRATION_FLAG, db.info)
                db.rollback.assert_called_once()

        # settle_return_tx: invoices_rental_id_key -> 409 INVALID_RENTAL_STATE
        db_ret = MagicMock()
        db_ret.info = {}
        rec_ret = SimpleNamespace(id=9)
        err_ret = IntegrityError(
            "INSERT INTO invoices",
            {},
            _FakePgError("dup", sqlstate="23505", constraint_name="invoices_rental_id_key"),
        )
        with (
            patch.object(
                rentals_service,
                "begin_idempotent_request",
                return_value=(rec_ret, None),
            ),
            patch.object(rentals_service, "settle_return", side_effect=err_ret),
        ):
            with self.assertRaises(ServiceError) as ctx:
                rentals_service.settle_return_tx(
                    db_ret,
                    actor_staff,
                    15,
                    ReturnRequest(quote_token="q" * 36),
                    idempotency_key="idem-key-return-123456",
                )
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.code, "INVALID_RENTAL_STATE")
        db_ret.rollback.assert_called_once()


class OperationsServiceBatchCTests(unittest.TestCase):
    def test_list_tickets_blocks_customer_assigned_to_filter_and_hides_alert_tickets(self):
        customer = SimpleNamespace(id=12, role="CUSTOMER", status="ACTIVE")

        # 1. Customer lọc assigned_to -> 403 FORBIDDEN
        db_forbid = MagicMock()
        with self.assertRaises(ServiceError) as ctx:
            ops_service.list_tickets(db_forbid, customer, assigned_to=3)
        self.assertEqual(ctx.exception.status_code, 403)
        self.assertEqual(ctx.exception.code, "FORBIDDEN")

        # 2. Customer không lọc assigned_to -> query ép customer_id và check_cycle IS NULL
        db_ok = MagicMock()
        captured = {}

        def fake_list_page(_db, query, _page, _page_size, *, is_staff=True):
            captured["sql"] = str(query)
            captured["params"] = query.compile().params
            captured["is_staff"] = is_staff
            return [], 0

        with patch.object(ops_service, "list_page", side_effect=fake_list_page):
            rows, total = ops_service.list_tickets(db_ok, customer)

        self.assertEqual((rows, total), ([], 0))
        self.assertFalse(captured["is_staff"])
        self.assertIn("check_cycle IS NULL", captured["sql"])
        self.assertIn(12, captured["params"].values())

    def test_list_gps_history_rejects_inverted_time_range(self):
        db = MagicMock()
        actor = SimpleNamespace(id=1, role="STAFF", status="ACTIVE")
        now = datetime.now(timezone.utc)

        with patch.object(ops_service, "rental_access", return_value=SimpleNamespace(id=10)):
            with self.assertRaises(ServiceError) as ctx:
                ops_service.list_gps_history(
                    db,
                    10,
                    actor,
                    from_time=now,
                    to_time=now - timedelta(minutes=5),
                )
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.code, "INVALID_TIME_RANGE")

    def test_get_rental_review_missing_returns_none(self):
        db = MagicMock()
        db.scalar.return_value = None
        actor = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")

        with patch.object(ops_service, "rental_access", return_value=SimpleNamespace(id=10)):
            result = ops_service.get_rental_review(db, 10, actor)
        self.assertIsNone(result)


class IncidentServicesBatchCTests(unittest.TestCase):
    def test_financial_write_delegates_idempotent_transaction_to_uow(self):
        for with_record in (False, True):
            with self.subTest(with_record=with_record):
                db = MagicMock()
                actor = SimpleNamespace(id=12)
                body = SimpleNamespace(
                    evidence_ticket_id=45,
                    model_dump=MagicMock(return_value={"amount": "12.00"}),
                )
                context = object()
                record = SimpleNamespace(id=78)
                action = MagicMock(return_value={"ok": True})
                result = SimpleNamespace(status_code=200, body={"data": {"ok": True}})

                with (
                    patch.object(finance_service, "lock_context", return_value=context) as mock_lock,
                    patch.object(finance_service.uow, "run_write", return_value=result) as mock_run_write,
                ):
                    returned = finance_service.financial_write(
                        db,
                        actor,
                        body,
                        99,
                        "idem-finance-123456",
                        action,
                        method="POST",
                        path="/api/v1/rental-incidents/99/settle-rent",
                        encode=lambda value: value,
                        with_wallet=True,
                        with_record=with_record,
                    )
                    options = mock_run_write.call_args.kwargs
                    prepared_context = options["prepare"]()

                self.assertIs(returned, result)
                self.assertIs(mock_run_write.call_args.args[0], db)
                self.assertTrue(options["idempotent"])
                self.assertEqual(options["actor_id"], actor.id)
                self.assertEqual(options["method"], "POST")
                self.assertEqual(
                    options["path"], "/api/v1/rental-incidents/99/settle-rent"
                )
                self.assertEqual(options["key"], "idem-finance-123456")
                self.assertEqual(options["payload"], {"amount": "12.00"})
                self.assertEqual(options["pass_idempotency_record"], with_record)

                self.assertIs(prepared_context, context)
                mock_lock.assert_called_once_with(db, 99, 45, with_wallet=True)

                if with_record:
                    self.assertEqual(options["execute"](context, record), {"ok": True})
                    action.assert_called_once_with(db, context, actor, body, record)
                else:
                    self.assertEqual(options["execute"](context), {"ok": True})
                    action.assert_called_once_with(db, context, actor, body)

    def test_finance_summary_blocks_other_customer_with_404_without_lock_or_rollback(self):
        db = MagicMock()
        db.scalar.return_value = 10  # owner_id = customer A
        customer_b = SimpleNamespace(id=20, role="CUSTOMER", status="ACTIVE")

        with patch.object(finance_service, "lock_context") as mock_lock:
            with self.assertRaises(ServiceError) as ctx:
                completion_service.get_finance_summary(db, 99, customer_b)

        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")
        mock_lock.assert_not_called()
        db.rollback.assert_not_called()

    def test_finance_summary_allows_owner_and_always_rolls_back_in_finally(self):
        owner = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")
        fake_ctx = {"incident": SimpleNamespace(id=99)}

        # Thành công -> rollback giải phóng khóa đọc
        db_ok = MagicMock()
        db_ok.scalar.return_value = 10
        with (
            patch.object(finance_service, "lock_context", return_value=fake_ctx) as mock_lock,
            patch.object(completion_service, "get_summary", return_value={"can_close": False}),
        ):
            data = completion_service.get_finance_summary(db_ok, 99, owner)
        self.assertEqual(data, {"can_close": False})
        mock_lock.assert_called_once_with(db_ok, 99, with_wallet=True)
        db_ok.rollback.assert_called_once()

        # Lỗi trong get_summary -> vẫn rollback trong finally
        db_fail = MagicMock()
        db_fail.scalar.return_value = 10
        with (
            patch.object(finance_service, "lock_context", return_value=fake_ctx),
            patch.object(
                completion_service,
                "get_summary",
                side_effect=ServiceError(409, "PENDING_FINANCIAL_TRANSACTION", "Chờ xử lý"),
            ),
        ):
            with self.assertRaises(ServiceError):
                completion_service.get_finance_summary(db_fail, 99, owner)
        db_fail.rollback.assert_called_once()

    def test_get_rent_preview_always_rolls_back_in_finally(self):
        fake_ctx = {"incident": SimpleNamespace(id=5)}

        db_ok = MagicMock()
        with (
            patch.object(finance_service, "lock_context", return_value=fake_ctx),
            patch.object(finance_service, "rent_preview", return_value={"status": "UNSETTLED"}),
        ):
            res = finance_service.get_rent_preview(db_ok, 5)
        self.assertEqual(res, {"status": "UNSETTLED"})
        db_ok.rollback.assert_called_once()

        db_fail = MagicMock()
        with (
            patch.object(finance_service, "lock_context", return_value=fake_ctx),
            patch.object(
                finance_service,
                "rent_preview",
                side_effect=ServiceError(409, "INVALID_INCIDENT_STATE", "Lỗi"),
            ),
        ):
            with self.assertRaises(ServiceError):
                finance_service.get_rent_preview(db_fail, 5)
        db_fail.rollback.assert_called_once()

    def test_incidents_get_and_events_missing_raise_404(self):
        db = MagicMock()
        db.scalar.return_value = None

        with self.assertRaises(ServiceError) as ctx_get:
            incidents_service.get_incident(db, 4040)
        self.assertEqual(ctx_get.exception.status_code, 404)

        with self.assertRaises(ServiceError) as ctx_ev:
            incidents_service.list_incident_events(db, 4040)
        self.assertEqual(ctx_ev.exception.status_code, 404)


class BatchCBoundaryGuardTests(unittest.TestCase):
    def test_financial_write_lives_in_service_not_api_helpers(self):
        helper_content = (APP_DIR / "api" / "helpers.py").read_text(encoding="utf-8")
        finance_service_content = (
            APP_DIR / "services" / "incident_finance.py"
        ).read_text(encoding="utf-8")

        self.assertNotIn("def financial_write", helper_content)
        self.assertIn("def financial_write", finance_service_content)
        for filename in ("incident_finance.py", "incident_completion.py"):
            content = (APP_DIR / "api" / "v1" / filename).read_text(encoding="utf-8")
            self.assertNotIn("from app.api.helpers import financial_write", content)

    def test_batch_c_routers_and_helpers_have_no_direct_db_or_session_ops(self):
        targets = [
            APP_DIR / "api" / "helpers.py",
            APP_DIR / "api" / "v1" / "rentals.py",
            APP_DIR / "api" / "v1" / "operations.py",
            APP_DIR / "api" / "v1" / "incidents.py",
            APP_DIR / "api" / "v1" / "incident_finance.py",
            APP_DIR / "api" / "v1" / "incident_completion.py",
            APP_DIR / "api" / "v1" / "incident_recovery.py",
            APP_DIR / "api" / "v1" / "rental_check_ins.py",
        ]
        for path in targets:
            with self.subTest(file=path.name):
                content = path.read_text(encoding="utf-8")
                matches = R1_EXTENDED_DB_PATTERN.findall(content)
                self.assertEqual(matches, [], f"{path} vẫn còn thao tác DB/session: {matches}")

    def test_rentals_router_has_no_redundant_service_error_translators(self):
        content = (APP_DIR / "api" / "v1" / "rentals.py").read_text(encoding="utf-8")
        self.assertNotIn("_raise_service_error", content)
        self.assertNotIn("except ServiceError", content)

    def test_all_services_do_not_import_fastapi_or_starlette_directly(self):
        services_dir = APP_DIR / "services"
        for path in sorted(services_dir.glob("*.py")):
            with self.subTest(file=path.name):
                tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
                forbidden: list[str] = []
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        for alias in node.names:
                            top = alias.name.split(".")[0]
                            if top in {"fastapi", "starlette"}:
                                forbidden.append(alias.name)
                    elif isinstance(node, ast.ImportFrom) and node.module:
                        top = node.module.split(".")[0]
                        if top in {"fastapi", "starlette"}:
                            forbidden.append(node.module)
                self.assertEqual(
                    forbidden,
                    [],
                    f"{path.name} import trực tiếp framework HTTP: {forbidden}",
                )


if __name__ == "__main__":
    unittest.main()
