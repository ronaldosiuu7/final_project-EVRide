"""Unit tests và kiểm thử IDOR cho SPEC-05 Đợt A (uow, documents, users, auth, files)."""

from __future__ import annotations

import ast
import json
import re
import secrets
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from sqlalchemy.exc import IntegrityError, OperationalError

from app.core.errors import ServiceError
from app.core.request_context import request_id_var
from app.models import AuditLog, FileAttachment, Rental, StoredFile, SupportTicket, UserDocument
from app.schemas.auth import RegisterRequest
from app.schemas.document import CreateDocumentRequest
from app.services import auth as auth_service
from app.services import documents as documents_service
from app.services import files as files_service
from app.services import uow
from app.services import users as users_service

APP_DIR = Path(__file__).resolve().parents[1] / "app"
R1_DB_PATTERN = re.compile(
    r"select\(|db\.(add|commit|rollback|get|execute|scalar|scalars|flush|delete|refresh)\b|with_for_update"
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


class DocumentsServiceTests(unittest.TestCase):
    def test_get_sensitive_document_blocks_other_customer_with_404(self):
        db = MagicMock()
        doc = SimpleNamespace(
            id=101,
            user_id=10,
            document_type="CCCD",
            document_number="079200011122",
        )
        db.get.return_value = doc
        other_customer = SimpleNamespace(id=20, role="CUSTOMER", status="ACTIVE")

        with self.assertRaises(ServiceError) as ctx:
            documents_service.get_sensitive_document(db, other_customer, 101)

        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")
        db.commit.assert_not_called()
        db.add.assert_not_called()

    def test_get_sensitive_document_allows_staff_and_records_audit(self):
        db = MagicMock()
        doc = SimpleNamespace(
            id=102,
            user_id=10,
            document_type="CCCD",
            document_number="079200099988",
        )
        db.get.return_value = doc
        db.scalars.return_value.all.return_value = [
            SimpleNamespace(purpose="USER_DOCUMENT_FRONT", file_id=501),
            SimpleNamespace(purpose="USER_DOCUMENT_BACK", file_id=502),
        ]
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")

        token = request_id_var.set("req_batch_a_doc1")
        try:
            data = documents_service.get_sensitive_document(db, staff, 102)
        finally:
            request_id_var.reset(token)

        self.assertEqual(data["id"], "102")
        self.assertEqual(data["document_number"], "079200099988")
        self.assertEqual(data["front_download_url"], "/api/v1/files/501/download")
        self.assertEqual(data["back_download_url"], "/api/v1/files/502/download")
        db.commit.assert_called_once()
        audits = [
            call.args[0]
            for call in db.add.call_args_list
            if isinstance(call.args[0], AuditLog)
        ]
        self.assertEqual(len(audits), 1)
        self.assertEqual(audits[0].action, "DOCUMENT_SENSITIVE_VIEWED")
        self.assertNotIn("079200099988", json.dumps(audits[0].after_data))

    def test_create_document_blocks_idor_foreign_file(self):
        db = MagicMock()
        customer_b = SimpleNamespace(id=20, role="CUSTOMER", status="ACTIVE")
        foreign_front = SimpleNamespace(
            id=10, status="READY", uploaded_by=10, content_type="image/png"
        )
        own_back = SimpleNamespace(
            id=11, status="READY", uploaded_by=20, content_type="image/png"
        )
        db.scalars.return_value.all.return_value = [foreign_front, own_back]
        body = CreateDocumentRequest(
            document_type="CCCD",
            document_number="001202000999",
            front_file_id=10,
            back_file_id=11,
        )

        with self.assertRaises(ServiceError) as ctx:
            documents_service.create_document(db, customer_b, body)

        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.code, "VALIDATION_ERROR")
        db.commit.assert_not_called()

    def test_list_my_documents_returns_items_and_total(self):
        db = MagicMock()
        actor = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")
        fake_doc = SimpleNamespace(id=1, user_id=10)
        db.scalar.return_value = 3
        db.scalars.return_value.all.return_value = [fake_doc]

        docs, total = documents_service.list_my_documents(
            db, actor, page=1, page_size=20
        )
        self.assertEqual(total, 3)
        self.assertEqual(docs, [fake_doc])


class FilesServiceTests(unittest.TestCase):
    def test_resolve_download_blocks_other_customer_with_404(self):
        stored = SimpleNamespace(
            id=50,
            uploaded_by=10,
            object_key="uploads/a.png",
            content_type="image/png",
            original_filename="a.png",
        )
        db = MagicMock()
        db.get.return_value = stored
        db.scalars.return_value.first.return_value = None
        customer_b = SimpleNamespace(id=20, role="CUSTOMER", status="ACTIVE")

        with self.assertRaises(ServiceError) as ctx:
            files_service.resolve_download(db, customer_b, 50)

        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")
        db.commit.assert_not_called()

    def test_resolve_download_blocks_alert_ticket_for_customer_with_404(self):
        stored = SimpleNamespace(
            id=51,
            uploaded_by=99,
            object_key="uploads/alert.png",
            content_type="image/png",
            original_filename="alert.png",
        )
        attachment = SimpleNamespace(
            file_id=51, user_document_id=None, support_ticket_id=77
        )
        alert_ticket = SimpleNamespace(id=77, rental_id=88, check_cycle=1)
        rental = SimpleNamespace(id=88, customer_id=10)

        db = MagicMock()
        db.scalars.return_value.first.return_value = attachment
        db.get.side_effect = lambda model, pk: {
            StoredFile: stored,
            SupportTicket: alert_ticket,
            Rental: rental,
        }.get(model)
        customer = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")

        with self.assertRaises(ServiceError) as ctx:
            files_service.resolve_download(db, customer, 51)

        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")

    def test_resolve_download_blocks_path_traversal_outside_upload_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            backend_dir = Path(tmp)
            upload_dir = backend_dir / "uploads"
            upload_dir.mkdir()
            outside_file = backend_dir / "secret.txt"
            outside_file.write_text("do-not-expose", encoding="utf-8")

            stored = SimpleNamespace(
                id=52,
                uploaded_by=10,
                object_key="secret.txt",
                content_type="image/png",
                original_filename="secret.txt",
            )
            db = MagicMock()
            db.get.return_value = stored
            db.scalars.return_value.first.return_value = None
            uploader = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")

            with (
                patch.object(files_service, "BACKEND_DIR", backend_dir),
                patch.object(files_service, "UPLOAD_DIR", upload_dir),
            ):
                with self.assertRaises(ServiceError) as ctx:
                    files_service.resolve_download(db, uploader, 52)

            self.assertEqual(ctx.exception.status_code, 404)
            self.assertEqual(ctx.exception.code, "NOT_FOUND")

    def test_resolve_download_allows_uploader_and_audits_staff_download(self):
        with tempfile.TemporaryDirectory() as tmp:
            backend_dir = Path(tmp)
            upload_dir = backend_dir / "uploads"
            upload_dir.mkdir()
            img_path = upload_dir / "doc.png"
            img_path.write_bytes(b"\x89PNG\r\n\x1a\n")

            stored = SimpleNamespace(
                id=53,
                uploaded_by=10,
                object_key="uploads/doc.png",
                content_type="image/png",
                original_filename="doc.png",
            )

            # 1. Người upload tải được và không ghi FILE_DOWNLOADED_BY_STAFF
            db_owner = MagicMock()
            db_owner.get.return_value = stored
            db_owner.scalars.return_value.first.return_value = None
            uploader = SimpleNamespace(id=10, role="CUSTOMER", status="ACTIVE")

            # 2. STAFF tải file của khách được và có ghi audit + commit
            db_staff = MagicMock()
            db_staff.get.return_value = stored
            db_staff.scalars.return_value.first.return_value = None
            staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")

            with (
                patch.object(files_service, "BACKEND_DIR", backend_dir),
                patch.object(files_service, "UPLOAD_DIR", upload_dir),
            ):
                owner_target = files_service.resolve_download(db_owner, uploader, 53)
                staff_target = files_service.resolve_download(db_staff, staff, 53)

            self.assertEqual(owner_target.path, img_path.resolve())
            self.assertEqual(owner_target.media_type, "image/png")
            db_owner.commit.assert_not_called()
            db_owner.add.assert_not_called()

            self.assertEqual(staff_target.path, img_path.resolve())
            db_staff.commit.assert_called_once()
            audits = [
                call.args[0]
                for call in db_staff.add.call_args_list
                if isinstance(call.args[0], AuditLog)
            ]
            self.assertEqual(len(audits), 1)
            self.assertEqual(audits[0].action, "FILE_DOWNLOADED_BY_STAFF")


class UsersServiceTests(unittest.TestCase):
    def test_get_user_not_found_raises_404(self):
        db = MagicMock()
        db.get.return_value = None

        with self.assertRaises(ServiceError) as ctx:
            users_service.get_user(db, 999999)

        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")

    def test_list_users_escapes_like_wildcards(self):
        self.assertEqual(
            users_service.escape_like(r"100%_a\b"),
            r"100\%\_a\\b",
        )

        db = MagicMock()
        db.scalar.return_value = 0
        db.scalars.return_value.all.return_value = []

        rows, total = users_service.list_users(
            db,
            role="customer",
            status="active",
            q=r"50%_off\x",
            page=1,
            page_size=20,
        )
        self.assertEqual((rows, total), ([], 0))
        stmt = db.scalars.call_args.args[0]
        compiled = stmt.compile()
        self.assertIn(r"%50\%\_off\\x%", compiled.params.values())


class AuthServiceTests(unittest.TestCase):
    def test_register_customer_duplicate_email_integrity_error_raises_409_and_rolls_back(self):
        db = MagicMock()
        db.scalars.return_value.first.return_value = None
        db.commit.side_effect = IntegrityError(
            "INSERT INTO users",
            {},
            _FakePgError(
                "duplicate key value violates unique constraint",
                sqlstate="23505",
                constraint_name="users_email_key",
            ),
        )
        body = RegisterRequest(
            name="Batch A Customer",
            email="batch-a-dup@example.com",
            password=f"Strong-{secrets.token_hex(6)}!",
        )

        with patch.object(auth_service.login_guard, "register_email") as mock_reg:
            with self.assertRaises(ServiceError) as ctx:
                auth_service.register_customer(db, body)

        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.code, "EMAIL_EXISTS")
        db.rollback.assert_called_once()
        mock_reg.assert_not_called()


class UnitOfWorkTests(unittest.TestCase):
    def test_run_write_idempotency_replay_returns_cached_body_and_rolls_back(self):
        db = MagicMock()
        cached_body = {"data": {"ok": True}, "meta": {"request_id": "req_cached"}}
        execute = MagicMock()

        with patch.object(
            uow,
            "begin_idempotent_request",
            return_value=(None, (201, cached_body)),
        ):
            result = uow.run_write(
                db,
                prepare=lambda: "ctx",
                execute=execute,
                status_code=201,
                idempotent=True,
                actor_id=1,
                method="POST",
                path="/api/v1/test",
                key="idempotency-key-123456",
                payload={"x": 1},
            )

        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.body, cached_body)
        execute.assert_not_called()
        db.rollback.assert_called_once()
        db.commit.assert_not_called()

    def test_run_write_maps_file_already_attached_integrity_error_to_409(self):
        db = MagicMock()
        db.flush.side_effect = IntegrityError(
            "INSERT INTO file_attachments",
            {},
            _FakePgError(
                "duplicate key",
                sqlstate="23505",
                constraint_name="uq_file_attachments_file",
            ),
        )

        with self.assertRaises(ServiceError) as ctx:
            uow.run_write(
                db,
                prepare=lambda: "ctx",
                execute=lambda _ctx: {"attached": True},
            )

        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.code, "FILE_ALREADY_ATTACHED")
        db.rollback.assert_called_once()
        db.commit.assert_not_called()

    def test_run_write_commits_and_completes_idempotency(self):
        db = MagicMock()
        record = SimpleNamespace(response_status=None, response_body=None)

        with (
            patch.object(uow, "begin_idempotent_request", return_value=(record, None)),
            patch.object(uow, "complete_idempotent_request") as mock_complete,
        ):
            result = uow.run_write(
                db,
                prepare=lambda: {"locked": True},
                execute=lambda ctx: {"ok": ctx["locked"]},
                encode=lambda body: {**body, "encoded": True},
                status_code=201,
                idempotent=True,
                actor_id=1,
                method="POST",
                path="/api/v1/test",
                key="idempotency-key-654321",
                payload={"k": "v"},
            )

        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.body["data"], {"ok": True})
        self.assertTrue(result.body["encoded"])
        db.flush.assert_called_once()
        mock_complete.assert_called_once_with(
            record, status_code=201, response_body=result.body
        )
        db.commit.assert_called_once()

    def test_run_write_supports_prepare_none_dynamic_status_and_serialize(self):
        db = MagicMock()
        record = SimpleNamespace(id=7, response_status=None, response_body=None)
        captured = {}

        def fake_execute(context, rec):
            captured["context"] = context
            captured["record"] = rec
            return ("raw-item", True)

        with (
            patch.object(uow, "begin_idempotent_request", return_value=(record, None)),
            patch.object(uow, "complete_idempotent_request") as mock_complete,
        ):
            result = uow.run_write(
                db,
                execute=fake_execute,
                status_code=lambda raw: 201 if raw[1] else 200,
                serialize=lambda raw: {"name": raw[0]},
                idempotent=True,
                actor_id=1,
                method="POST",
                path="/api/v1/claim",
                key="idempotency-key-claim-1",
                payload={},
                pass_idempotency_record=True,
            )

        self.assertIsNone(captured["context"])
        self.assertIs(captured["record"], record)
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.body["data"], {"name": "raw-item"})
        mock_complete.assert_called_once_with(
            record, status_code=201, response_body=result.body
        )
        db.commit.assert_called_once()

    def test_run_write_retries_deadlock_and_merges_integrity_conflicts(self):
        db = MagicMock()
        attempts = {"n": 0}
        rec1 = SimpleNamespace(id=1)
        rec2 = SimpleNamespace(id=2)
        deadlock = OperationalError(
            "SELECT FOR UPDATE",
            {},
            _FakePgError("deadlock detected", sqlstate="40P01"),
        )

        def flaky_execute(_ctx, rec):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise deadlock
            return {"rec_id": rec.id}

        with (
            patch.object(
                uow,
                "begin_idempotent_request",
                side_effect=[(rec1, None), (rec2, None)],
            ),
            patch.object(uow, "complete_idempotent_request") as mock_complete,
            patch("app.services.tx_retry.time.sleep"),
        ):
            res = uow.run_write(
                db,
                execute=flaky_execute,
                idempotent=True,
                actor_id=1,
                method="POST",
                path="/api/v1/retry",
                key="idempotency-key-retry-1",
                payload={},
                pass_idempotency_record=True,
                retry_deadlock=True,
            )

        self.assertEqual(attempts["n"], 2)
        self.assertEqual(res.body["data"], {"rec_id": 2})
        db.rollback.assert_called_once()
        mock_complete.assert_called_once_with(
            rec2, status_code=200, response_body=res.body
        )

        # integrity_conflicts tùy chỉnh được gộp cùng KNOWN_INTEGRITY_CONFLICTS
        db_conflict = MagicMock()
        db_conflict.flush.side_effect = IntegrityError(
            "INSERT",
            {},
            _FakePgError("dup", sqlstate="23505", constraint_name="promotions_code_key"),
        )
        with self.assertRaises(ServiceError) as ctx:
            uow.run_write(
                db_conflict,
                execute=lambda _ctx: {"ok": True},
                integrity_conflicts={
                    "promotions_code_key": ("PROMOTION_CODE_EXISTS", "Mã đã tồn tại."),
                },
            )
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.code, "PROMOTION_CODE_EXISTS")
        db_conflict.rollback.assert_called_once()

        # KNOWN_INTEGRITY_CONFLICTS vẫn có hiệu lực khi truyền map riêng
        db_known = MagicMock()
        db_known.flush.side_effect = IntegrityError(
            "INSERT",
            {},
            _FakePgError("dup", sqlstate="23505", constraint_name="uq_file_attachments_file"),
        )
        with self.assertRaises(ServiceError) as ctx_known:
            uow.run_write(
                db_known,
                execute=lambda _ctx: {"ok": True},
                integrity_conflicts={"other_key": ("OTHER", "Khác.")},
            )
        self.assertEqual(ctx_known.exception.code, "FILE_ALREADY_ATTACHED")
        db_known.rollback.assert_called_once()


class BatchABoundaryGuardTests(unittest.TestCase):
    def test_batch_a_routers_and_helpers_have_no_direct_db_ops(self):
        targets = [
            APP_DIR / "api" / "helpers.py",
            APP_DIR / "api" / "v1" / "documents.py",
            APP_DIR / "api" / "v1" / "users.py",
            APP_DIR / "api" / "v1" / "auth.py",
            APP_DIR / "api" / "v1" / "files.py",
        ]
        for path in targets:
            with self.subTest(file=path.name):
                content = path.read_text(encoding="utf-8")
                matches = R1_DB_PATTERN.findall(content)
                self.assertEqual(matches, [], f"{path} vẫn còn thao tác DB: {matches}")

    def test_services_do_not_import_fastapi_or_starlette_directly(self):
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
