"""Unit tests for Group 3 security fixes (Mass Assignment, BIGINT/page bounds, NUL byte guard, race condition, GET /users filters, CCCD dates)."""

from __future__ import annotations

import io
import unittest
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.api.v1 import auth as auth_api
from app.api.v1 import documents as documents_api
from app.api.v1 import users as users_api
from app.core.dependencies import get_current_user
from app.core.validation import MAX_BIGINT, MAX_PAGE
from app.database import get_db
from app.main import app, create_app
from app.schemas.auth import RegisterRequest
from app.schemas.document import CreateDocumentRequest, VerifyDocumentRequest
from app.schemas.fleet import VehicleCreate
from app.schemas.rental import RentalCreate
from app.schemas.user import CreateStaffRequest, UpdateProfileRequest, UpdateUserRequest

LOCAL_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


class MassAssignmentSchemaTests(unittest.TestCase):
    def test_all_six_hardened_schemas_forbid_extra_fields(self):
        with self.assertRaises(ValidationError):
            RegisterRequest(
                name="Alice",
                email="alice@example.com",
                password="Strong-Password-2026",
                role="MANAGER",
            )

        with self.assertRaises(ValidationError):
            UpdateProfileRequest(name="Alice", status="ACTIVE", role="MANAGER")

        with self.assertRaises(ValidationError):
            CreateStaffRequest(
                name="Bob",
                email="bob@example.com",
                password="Strong-Password-2026",
                role="STAFF",
                is_superuser=True,
            )

        with self.assertRaises(ValidationError):
            UpdateUserRequest(name="Bob", password="hacked-password-123")

        with self.assertRaises(ValidationError):
            CreateDocumentRequest(
                document_type="CCCD",
                document_number="001202000123",
                front_file_id=10,
                back_file_id=11,
                verified_status="VERIFIED",
            )

        with self.assertRaises(ValidationError):
            VerifyDocumentRequest(
                verified_status="VERIFIED",
                verified_by=99,
            )

    def test_body_id_fields_reject_bigint_overflow(self):
        overflow = MAX_BIGINT + 1
        with self.assertRaises(ValidationError):
            CreateDocumentRequest(
                document_type="CCCD",
                document_number="001202000123",
                front_file_id=overflow,
                back_file_id=11,
            )
        with self.assertRaises(ValidationError):
            VehicleCreate(
                current_station_id=str(overflow),
                name="EV 01",
                model="Klara S",
                battery_percent=80,
                first_30_minutes_price="10000.00",
                extra_minute_price="350.00",
                deposit_amount="100000.00",
            )
        with self.assertRaises(ValidationError):
            RentalCreate(vehicle_id=str(overflow), pickup_station_id="1")


class BigIntAndPaginationBoundsTests(unittest.TestCase):
    def setUp(self):
        self.test_app = create_app(
            app_env="test",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        self.manager = SimpleNamespace(id=1, role="MANAGER", status="ACTIVE")
        self.fake_db = MagicMock()
        self.test_app.dependency_overrides[get_current_user] = lambda: self.manager
        self.test_app.dependency_overrides[get_db] = lambda: self.fake_db
        self.client = TestClient(self.test_app)

    def tearDown(self):
        self.test_app.dependency_overrides.clear()

    def test_path_ids_above_bigint_or_non_positive_return_422(self):
        overflow = MAX_BIGINT + 1
        endpoints = [
            f"/api/v1/users/{overflow}",
            "/api/v1/users/0",
            f"/api/v1/vehicles/{overflow}",
            f"/api/v1/stations/{overflow}",
            f"/api/v1/rentals/{overflow}",
            f"/api/v1/user-documents/{overflow}/sensitive",
            f"/api/v1/files/{overflow}/download",
            f"/api/v1/maintenance-orders/{overflow}",
            f"/api/v1/rental-incidents/{overflow}",
            f"/api/v1/wallet-topup-requests/{overflow}",
        ]
        for path in endpoints:
            with self.subTest(path=path):
                resp = self.client.get(path)
                self.assertEqual(resp.status_code, 422)
                self.assertEqual(resp.json()["error"]["code"], "VALIDATION_ERROR")

    def test_query_ids_and_page_overflow_return_422(self):
        overflow_id = MAX_BIGINT + 1
        overflow_page = MAX_PAGE + 1
        urls = [
            f"/api/v1/users?page={overflow_page}",
            f"/api/v1/stations?page={overflow_page}",
            f"/api/v1/vehicles?station_id={overflow_id}",
            f"/api/v1/rentals?customer_id={overflow_id}&page={overflow_page}",
            f"/api/v1/support-tickets?assigned_to={overflow_id}",
            f"/api/v1/maintenance-orders?vehicle_id={overflow_id}&page={overflow_page}",
            f"/api/v1/rental-incidents?rental_id={overflow_id}",
            f"/api/v1/wallet-topup-requests?customer_id={overflow_id}",
        ]
        for url in urls:
            with self.subTest(url=url):
                resp = self.client.get(url)
                self.assertEqual(resp.status_code, 422)
                self.assertEqual(resp.json()["error"]["code"], "VALIDATION_ERROR")


class NullByteGuardTests(unittest.TestCase):
    def test_rejects_nul_in_query_path_and_json_body(self):
        client = TestClient(app)

        # 1. NUL trong query string (%00)
        q_resp = client.get("/api/v1/stations?q=hoan%00kiem")
        self.assertEqual(q_resp.status_code, 422)
        self.assertEqual(q_resp.json()["error"]["code"], "VALIDATION_ERROR")
        self.assertEqual(q_resp.headers.get("x-content-type-options"), "nosniff")

        # 2. NUL trong path (%00)
        p_resp = client.get("/api/v1/faq/sources/decisions%00")
        self.assertEqual(p_resp.status_code, 422)

        # 3. JSON-escaped \u0000 trong value
        json_escaped = client.post(
            "/api/v1/auth/register",
            headers={"Content-Type": "application/json"},
            content=b'{"name":"Alice\\u0000","email":"alice@example.com","password":"Strong-Password-2026"}',
        )
        self.assertEqual(json_escaped.status_code, 422)
        self.assertEqual(json_escaped.json()["error"]["code"], "VALIDATION_ERROR")

        # 4. Raw 0x00 byte trong JSON body
        raw_nul = client.post(
            "/api/v1/auth/register",
            headers={"Content-Type": "application/json"},
            content=b'{"name":"Alice\x00","email":"alice@example.com","password":"Strong-Password-2026"}',
        )
        self.assertEqual(raw_nul.status_code, 422)

    def test_allows_literal_escaped_backslash_u0000_and_binary_image_upload(self):
        test_app = create_app(
            app_env="test",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        customer = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")
        fake_db = MagicMock()
        test_app.dependency_overrides[get_current_user] = lambda: customer
        test_app.dependency_overrides[get_db] = lambda: fake_db
        try:
            client = TestClient(test_app)

            # Chuỗi literal "\\u0000" (2 dấu backslash -> 6 ký tự text, không có NUL byte) phải qua được guard
            chat_resp = client.post(
                "/api/v1/chatbot/messages",
                headers={"Content-Type": "application/json"},
                content=b'{"message":"test \\\\u0000 literal"}',
            )
            self.assertEqual(chat_resp.status_code, 200)

            # Ảnh PNG thật chứa nhiều byte 0x00 hợp lệ không bị chặn bởi NullByteGuardMiddleware
            buf = io.BytesIO()
            Image.new("RGB", (8, 8), (0, 0, 0)).save(buf, format="PNG")
            png_bytes = buf.getvalue()
            self.assertIn(b"\x00", png_bytes)

            with patch("app.api.v1.files._write_bytes_to_path"):
                fake_db.refresh.side_effect = lambda obj: setattr(obj, "id", 123)
                upload_resp = client.post(
                    "/api/v1/files/upload",
                    files={"file": ("valid.png", png_bytes, "image/png")},
                )
            self.assertEqual(upload_resp.status_code, 201)
        finally:
            test_app.dependency_overrides.clear()


class EmailRaceConditionTests(unittest.TestCase):
    def test_register_converts_integrity_error_to_409_email_exists(self):
        db = MagicMock()
        db.scalars.return_value.first.return_value = None
        db.commit.side_effect = IntegrityError(
            "INSERT INTO users", {}, Exception("duplicate key value violates unique constraint users_email_key")
        )
        body = RegisterRequest(
            name="Alice",
            email="alice@example.com",
            password="Strong-Password-2026",
        )
        with self.assertRaises(HTTPException) as ctx:
            auth_api.register(body, db=db)

        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.detail["code"], "EMAIL_EXISTS")
        db.rollback.assert_called_once()

    def test_create_staff_converts_integrity_error_to_409_email_exists(self):
        db = MagicMock()
        db.scalars.return_value.first.return_value = None
        db.commit.side_effect = IntegrityError(
            "INSERT INTO users", {}, Exception("duplicate key value violates unique constraint users_email_key")
        )
        manager = SimpleNamespace(id=1, role="MANAGER", status="ACTIVE")
        body = CreateStaffRequest(
            name="Staff One",
            email="staff1@example.com",
            password="Strong-Password-2026",
            role="STAFF",
        )
        with self.assertRaises(HTTPException) as ctx:
            users_api.create_staff(body, current_user=manager, db=db)

        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.detail["code"], "EMAIL_EXISTS")
        db.rollback.assert_called_once()


class ListUsersFilterHardeningTests(unittest.TestCase):
    def test_escape_like_escapes_wildcards_and_backslash(self):
        self.assertEqual(users_api._escape_like(r"100%_test\a"), r"100\%\_test\\a")

    def test_list_users_rejects_invalid_role_status_and_long_q(self):
        test_app = create_app(
            app_env="test",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        fake_db = MagicMock()
        fake_db.scalar.return_value = 0
        fake_db.scalars.return_value.all.return_value = []
        test_app.dependency_overrides[get_current_user] = lambda: staff
        test_app.dependency_overrides[get_db] = lambda: fake_db
        try:
            client = TestClient(test_app)

            bad_role = client.get("/api/v1/users?role=SUPERADMIN")
            self.assertEqual(bad_role.status_code, 422)
            self.assertEqual(bad_role.json()["error"]["code"], "VALIDATION_ERROR")

            bad_status = client.get("/api/v1/users?status=DELETED")
            self.assertEqual(bad_status.status_code, 422)
            self.assertEqual(bad_status.json()["error"]["code"], "VALIDATION_ERROR")

            long_q = client.get(f"/api/v1/users?q={'a' * 101}")
            self.assertEqual(long_q.status_code, 422)

            # Kiểm tra query với wildcard %, _ được escape bằng ESCAPE '\'
            ok_resp = client.get("/api/v1/users?role=customer&status=active&q=50%25_user")
            self.assertEqual(ok_resp.status_code, 200)
            compiled = str(fake_db.scalars.call_args.args[0].compile(compile_kwargs={"literal_binds": True}))
            self.assertIn(r"%50\%\_user%", compiled)
            self.assertIn("ESCAPE", compiled.upper())
        finally:
            test_app.dependency_overrides.clear()


class DocumentVerificationDateTests(unittest.TestCase):
    def _pending_cccd(self):
        return SimpleNamespace(
            id=55,
            user_id=10,
            document_type="CCCD",
            document_number="001202000123",
            verified_status="PENDING",
            birth_date=None,
            expires_on=None,
            verified_birth_date=None,
            verified_by=None,
            verified_at=None,
            revoked_at=None,
            created_at=datetime.now(timezone.utc),
        )

    def test_verify_cccd_rejects_expired_document_or_future_birth_date(self):
        today = datetime.now(timezone.utc).astimezone(LOCAL_TZ).date()
        staff = SimpleNamespace(id=9, role="STAFF", status="ACTIVE")

        cases = [
            (
                "expired_cccd",
                VerifyDocumentRequest(
                    verified_status="VERIFIED",
                    verified_birth_date=date(2000, 1, 1),
                    expires_on=today - timedelta(days=1),
                ),
            ),
            (
                "future_birth_date",
                VerifyDocumentRequest(
                    verified_status="VERIFIED",
                    verified_birth_date=today + timedelta(days=1),
                    expires_on=today + timedelta(days=365),
                ),
            ),
            (
                "unrealistic_old_birth_date",
                VerifyDocumentRequest(
                    verified_status="VERIFIED",
                    verified_birth_date=date(1850, 1, 1),
                    expires_on=today + timedelta(days=365),
                ),
            ),
        ]
        for label, body in cases:
            with self.subTest(case=label):
                db = MagicMock()
                db.scalar.return_value = self._pending_cccd()
                with self.assertRaises(HTTPException) as ctx:
                    documents_api.verify_document(55, body, current_user=staff, db=db)
                self.assertEqual(ctx.exception.status_code, 422)
                self.assertEqual(ctx.exception.detail["code"], "VALIDATION_ERROR")
                db.commit.assert_not_called()

    def test_verify_cccd_accepts_valid_dates(self):
        today = datetime.now(timezone.utc).astimezone(LOCAL_TZ).date()
        staff = SimpleNamespace(id=9, role="STAFF", status="ACTIVE")
        doc = self._pending_cccd()
        db = MagicMock()
        db.scalar.return_value = doc

        body = VerifyDocumentRequest(
            verified_status="VERIFIED",
            verified_birth_date=date(2000, 5, 15),
            expires_on=today + timedelta(days=365),
        )
        res = documents_api.verify_document(55, body, current_user=staff, db=db)
        self.assertEqual(res["data"]["verified_status"], "VERIFIED")
        self.assertEqual(doc.verified_birth_date, date(2000, 5, 15))
        self.assertEqual(doc.expires_on, today + timedelta(days=365))
        db.commit.assert_called_once()


if __name__ == "__main__":
    unittest.main()
