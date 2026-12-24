"""Unit tests and boundary guards for SPEC-05 Batch B service extraction."""

from __future__ import annotations

import ast
import re
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from sqlalchemy.exc import IntegrityError

from app.core.errors import ServiceError
from app.services import fleet as fleet_service
from app.services import uow as uow_service
from app.services import wallets as wallet_service

APP_DIR = Path(__file__).resolve().parents[1] / "app"
R1_DB_PATTERN = re.compile(
    r"select\(|(?:db|session)\.(add|commit|rollback|get|execute|scalar|scalars|flush|delete|refresh)\b|with_for_update"
)


class _FakePgError(Exception):
    def __init__(self, constraint_name: str) -> None:
        super().__init__("integrity conflict")
        self.diag = SimpleNamespace(constraint_name=constraint_name)
        self.sqlstate = "23505"


def _integrity_error(constraint_name: str) -> IntegrityError:
    return IntegrityError("INSERT", {}, _FakePgError(constraint_name))


class WalletsServiceBatchBTests(unittest.TestCase):
    def test_topup_detail_hides_another_customers_request(self):
        db = MagicMock()
        db.get.return_value = SimpleNamespace(requested_by=10)
        actor = SimpleNamespace(id=20, role="CUSTOMER")

        with self.assertRaises(ServiceError) as ctx:
            wallet_service.get_topup_request_detail(db, 99, actor)

        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")

    def test_staff_cannot_list_promotions(self):
        actor = SimpleNamespace(id=7, role="STAFF")
        with self.assertRaises(ServiceError) as ctx:
            wallet_service.list_promotions(
                MagicMock(), actor, status_filter=None, page=1, page_size=20
            )
        self.assertEqual(ctx.exception.status_code, 403)
        self.assertEqual(ctx.exception.code, "FORBIDDEN")

    def test_my_promotions_query_is_scoped_to_actor(self):
        db = MagicMock()
        db.execute.return_value.all.return_value = []
        db.scalar.return_value = 0
        actor = SimpleNamespace(id=20, role="CUSTOMER")

        rows, total = wallet_service.list_my_promotions(
            db, actor, is_used=None, page=1, page_size=20
        )

        self.assertEqual((rows, total), ([], 0))
        statement = db.execute.call_args.args[0]
        self.assertIn(20, statement.compile().params.values())

    def test_wallet_write_integrity_conflicts_map_to_service_errors(self):
        actor = SimpleNamespace(id=7)
        record = SimpleNamespace(id=11)
        request_body = SimpleNamespace(
            amount=25000,
            model_dump=MagicMock(return_value={"amount": "25000.00"}),
        )
        approve_body = SimpleNamespace(model_dump=MagicMock(return_value={}))
        promotion_body = SimpleNamespace(
            model_dump=MagicMock(return_value={"code": "SPRING10"})
        )
        cases = (
            (
                "create_topup_request",
                "uq_wallet_topup_requests_idempotency_record",
                "IDEMPOTENCY_CONFLICT",
                lambda db: wallet_service.create_topup_request_tx(
                    db,
                    actor,
                    request_body,
                    idempotency_key="idem-topup-case",
                ),
            ),
            (
                "approve_topup_request",
                "ck_wallet_topup_requests_state_details",
                "INVALID_STATE_TRANSITION",
                lambda db: wallet_service.approve_topup_request_tx(
                    db,
                    actor,
                    99,
                    approve_body,
                    idempotency_key="idem-approve-case",
                ),
            ),
            (
                "create_promotion",
                "promotions_code_key",
                "PROMOTION_CODE_EXISTS",
                lambda db: wallet_service.create_promotion_tx(
                    db, actor, promotion_body
                ),
            ),
        )

        for function_name, constraint, expected_code, call in cases:
            with self.subTest(function=function_name):
                db = MagicMock()
                with (
                    patch.object(
                        uow_service,
                        "begin_idempotent_request",
                        return_value=(record, None),
                    ),
                    patch.object(
                        wallet_service,
                        function_name,
                        side_effect=_integrity_error(constraint),
                    ),
                ):
                    with self.assertRaises(ServiceError) as ctx:
                        call(db)
                self.assertEqual(ctx.exception.status_code, 409)
                self.assertEqual(ctx.exception.code, expected_code)
                db.rollback.assert_called_once()

    def test_claim_promotion_status_is_201_for_new_and_200_for_replay(self):
        actor = SimpleNamespace(id=3)
        claim = SimpleNamespace(id=8)
        promotion = SimpleNamespace(id=9)
        record = SimpleNamespace(id=11)

        for created, expected_status in ((True, 201), (False, 200)):
            with self.subTest(created=created):
                db = MagicMock()
                with (
                    patch.object(
                        uow_service,
                        "begin_idempotent_request",
                        return_value=(record, None),
                    ),
                    patch.object(
                        uow_service, "complete_idempotent_request"
                    ) as complete,
                    patch.object(
                        wallet_service,
                        "claim_promotion",
                        return_value=(claim, promotion, created),
                    ),
                    patch.object(
                        wallet_service,
                        "user_promotion_out",
                        return_value={"claim_id": str(claim.id)},
                    ),
                ):
                    result = wallet_service.claim_promotion_tx(
                        db,
                        actor,
                        promotion.id,
                        idempotency_key="idem-claim-case",
                    )

                self.assertEqual(result.status_code, expected_status)
                self.assertEqual(result.body["data"], {"claim_id": str(claim.id)})
                complete.assert_called_once_with(
                    record,
                    status_code=expected_status,
                    response_body=result.body,
                )
                db.commit.assert_called_once()


class FleetServiceBatchBTests(unittest.TestCase):
    def test_customer_cannot_read_inactive_station_or_nonpublic_vehicle(self):
        customer = SimpleNamespace(id=4, role="CUSTOMER")
        station_db = MagicMock()
        station_db.get.return_value = SimpleNamespace(id=10, status="INACTIVE")
        with self.assertRaises(ServiceError) as station_error:
            fleet_service.get_station_detail(station_db, 10, customer)
        self.assertEqual(station_error.exception.status_code, 404)

        vehicle_db = MagicMock()
        vehicle_db.get.return_value = SimpleNamespace(id=20)
        vehicle_db.scalar.return_value = None
        with self.assertRaises(ServiceError) as vehicle_error:
            fleet_service.get_vehicle_detail(vehicle_db, 20, customer)
        self.assertEqual(vehicle_error.exception.status_code, 404)

    def test_list_vehicles_rejects_reversed_battery_range(self):
        actor = SimpleNamespace(id=4, role="STAFF")
        with self.assertRaises(ServiceError) as ctx:
            fleet_service.list_vehicles(
                MagicMock(),
                actor,
                min_battery=80,
                max_battery=20,
            )
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.code, "VALIDATION_ERROR")

    def test_move_vehicle_idempotency_replay_rolls_back_without_moving(self):
        db = MagicMock()
        actor = SimpleNamespace(id=5, role="STAFF")
        body = SimpleNamespace(
            target_station_id=7,
            note="move",
            model_dump=MagicMock(return_value={"target_station_id": 7, "note": "move"}),
        )
        record = SimpleNamespace(id=11)
        replay_body = {"data": {"vehicle_id": "10"}}

        with (
            patch.object(
                uow_service,
                "begin_idempotent_request",
                return_value=(record, (200, replay_body)),
            ),
            patch.object(fleet_service, "move_vehicle") as move,
        ):
            result = fleet_service.move_vehicle_tx(
                db,
                actor,
                10,
                body,
                idempotency_key="idem-move-replay",
            )

        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.body, replay_body)
        move.assert_not_called()
        db.rollback.assert_called_once()
        db.commit.assert_not_called()

    def test_vehicle_status_service_error_rolls_back(self):
        db = MagicMock()
        actor = SimpleNamespace(id=5, role="STAFF")
        body = SimpleNamespace(
            status="MAINTENANCE",
            note="repair",
            model_dump=MagicMock(return_value={"status": "MAINTENANCE", "note": "repair"}),
        )
        expected = ServiceError(409, "INVALID_STATE_TRANSITION", "Invalid status.")
        record = SimpleNamespace(id=11)

        with (
            patch.object(
                uow_service,
                "begin_idempotent_request",
                return_value=(record, None),
            ),
            patch.object(fleet_service, "set_vehicle_status", side_effect=expected),
        ):
            with self.assertRaises(ServiceError) as ctx:
                fleet_service.set_vehicle_status_tx(
                    db,
                    actor,
                    10,
                    body,
                    idempotency_key="idem-status-error",
                )

        self.assertIs(ctx.exception, expected)
        db.rollback.assert_called_once()
        db.commit.assert_not_called()


class BatchBBoundaryGuardTests(unittest.TestCase):
    def test_all_api_routers_and_helpers_have_no_direct_db_operations(self):
        api_dir = APP_DIR / "api"
        targets = sorted((api_dir / "v1").glob("*.py"))
        targets = [path for path in targets if path.name != "__init__.py"]
        targets.append(api_dir / "helpers.py")

        for path in targets:
            with self.subTest(file=path.name):
                content = path.read_text(encoding="utf-8")
                matches = R1_DB_PATTERN.findall(content)
                self.assertEqual(matches, [], f"{path} còn thao tác DB/session: {matches}")

    def test_no_router_translates_service_errors(self):
        for path in sorted((APP_DIR / "api" / "v1").glob("*.py")):
            if path.name == "__init__.py":
                continue
            with self.subTest(file=path.name):
                content = path.read_text(encoding="utf-8")
                self.assertNotIn("_raise_service_error", content)
                self.assertNotIn("except ServiceError", content)

    def test_services_do_not_import_http_frameworks_directly(self):
        for path in sorted((APP_DIR / "services").glob("*.py")):
            with self.subTest(file=path.name):
                tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
                imports: list[str] = []
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        imports.extend(
                            alias.name
                            for alias in node.names
                            if alias.name.split(".")[0] in {"fastapi", "starlette"}
                        )
                    elif isinstance(node, ast.ImportFrom) and node.module:
                        if node.module.split(".")[0] in {"fastapi", "starlette"}:
                            imports.append(node.module)
                self.assertEqual(imports, [], f"{path.name} imports HTTP framework: {imports}")


if __name__ == "__main__":
    unittest.main()
