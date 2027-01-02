"""Unit tests for Group 2 security fixes (production docs, security headers, trusted host, error handler, FAQ sources)."""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.v1 import analytics as analytics_api
from app.services import uow as uow_service, wallets as wallet_service
from app.core.auth_config import parse_allowed_hosts
from app.core.dependencies import get_current_user
from app.database import get_db
from app.main import app, create_app
from app.models import UserDocument, Vehicle
from app.services import faq as faq_service


class ProductionConfigAndDocsTests(unittest.TestCase):
    def test_production_app_disables_swagger_redoc_and_openapi(self):
        prod_app = create_app(
            app_env="production",
            allowed_hosts=("api.thuexedien.me",),
            origins=("https://thuexedien.me",),
        )
        client = TestClient(prod_app, base_url="https://api.thuexedien.me")

        for path in ("/docs", "/redoc", "/openapi.json"):
            with self.subTest(path=path):
                resp = client.get(path)
                self.assertEqual(resp.status_code, 404)
                self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
                self.assertEqual(resp.headers.get("x-frame-options"), "DENY")
                self.assertIn(
                    "max-age=31536000",
                    resp.headers.get("strict-transport-security", ""),
                )

    def test_non_production_app_exposes_openapi_without_hsts(self):
        dev_app = create_app(
            app_env="development",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        client = TestClient(dev_app)

        resp = client.get("/openapi.json")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("paths", resp.json())
        self.assertIsNone(resp.headers.get("strict-transport-security"))

        docs_resp = client.get("/docs")
        self.assertEqual(docs_resp.status_code, 200)
        # Dev /docs phải mở được Swagger UI nên không ép CSP default-src 'none'
        self.assertIsNone(docs_resp.headers.get("content-security-policy"))


class SecurityHeadersAndCachePolicyTests(unittest.TestCase):
    def test_api_responses_include_standard_security_headers(self):
        client = TestClient(app)
        resp = client.get("/api/v1/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(resp.headers.get("x-frame-options"), "DENY")
        self.assertEqual(resp.headers.get("referrer-policy"), "no-referrer")
        self.assertEqual(
            resp.headers.get("content-security-policy"),
            "default-src 'none'; frame-ancestors 'none'",
        )
        self.assertIn("geolocation=()", resp.headers.get("permissions-policy", ""))

    def test_sensitive_pii_and_wallet_endpoints_set_private_no_store(self):
        test_app = create_app(
            app_env="test",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        fake_user = SimpleNamespace(
            id=1,
            name="Nguyen Van A",
            email="a@example.com",
            role="CUSTOMER",
            status="ACTIVE",
            created_at="2026-01-01T00:00:00+00:00",
        )
        fake_doc = SimpleNamespace(
            id=55,
            user_id=1,
            document_number="001202000123",
            document_type="CCCD",
        )
        fake_db = MagicMock()
        fake_db.get.side_effect = lambda model, pk: fake_doc if model is UserDocument else None
        fake_db.scalars.return_value.all.return_value = []

        test_app.dependency_overrides[get_current_user] = lambda: fake_user
        test_app.dependency_overrides[get_db] = lambda: fake_db
        try:
            client = TestClient(test_app)
            me_resp = client.get("/api/v1/users/me")
            self.assertEqual(me_resp.status_code, 200)
            self.assertEqual(me_resp.headers.get("cache-control"), "private, no-store")
            self.assertEqual(me_resp.headers.get("pragma"), "no-cache")

            doc_resp = client.get("/api/v1/user-documents/55/sensitive")
            self.assertEqual(doc_resp.status_code, 200)
            self.assertEqual(doc_resp.headers.get("cache-control"), "private, no-store")
            self.assertEqual(doc_resp.headers.get("pragma"), "no-cache")
            self.assertEqual(doc_resp.headers.get("x-frame-options"), "DENY")
        finally:
            test_app.dependency_overrides.clear()

    def test_maintenance_move_history_promotions_and_analytics_set_private_no_store(self):
        test_app = create_app(
            app_env="test",
            allowed_hosts=("testserver",),
            origins=("http://localhost:5173",),
        )
        staff_user = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        customer_user = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")
        current_actor = {"user": staff_user}

        fake_db = MagicMock()
        fake_db.scalar.return_value = 0
        fake_db.scalars.return_value.all.return_value = []
        fake_db.get.side_effect = (
            lambda model, pk: SimpleNamespace(id=pk) if model is Vehicle else None
        )

        test_app.dependency_overrides[get_current_user] = lambda: current_actor["user"]
        test_app.dependency_overrides[get_db] = lambda: fake_db
        try:
            client = TestClient(test_app)

            # 1. Lệnh bảo trì
            maint_resp = client.get("/api/v1/maintenance-orders")
            self.assertEqual(maint_resp.status_code, 200)
            self.assertEqual(maint_resp.headers.get("cache-control"), "private, no-store")
            self.assertEqual(maint_resp.headers.get("pragma"), "no-cache")

            # 2. Lịch sử điều chuyển xe
            move_resp = client.get("/api/v1/vehicles/10/move-history")
            self.assertEqual(move_resp.status_code, 200)
            self.assertEqual(move_resp.headers.get("cache-control"), "private, no-store")
            self.assertEqual(move_resp.headers.get("pragma"), "no-cache")

            # Đảm bảo API public danh sách xe không bị áp nhầm pattern move-history
            vehicles_resp = client.get("/api/v1/vehicles")
            self.assertEqual(vehicles_resp.status_code, 200)
            self.assertIsNone(vehicles_resp.headers.get("cache-control"))

            # 3. Nhận ưu đãi (POST /promotions/{id}/claim)
            current_actor["user"] = customer_user
            fake_record = SimpleNamespace(id=1)
            fake_claim = SimpleNamespace(
                id=11, user_id=1, promotion_id=5, is_used=False, used_at=None
            )
            fake_promo = SimpleNamespace(
                id=5,
                code="EVRIDE10",
                description="Test",
                discount_type="FIXED_AMOUNT",
                discount_value=10000,
                max_discount_amount=None,
                min_rental_amount=None,
                vehicle_model=None,
                usage_limit=100,
                used_count=0,
                start_date="2026-01-01T00:00:00+00:00",
                end_date="2026-12-31T00:00:00+00:00",
                status="ACTIVE",
                created_at="2026-01-01T00:00:00+00:00",
            )
            with (
                patch.object(
                    uow_service, "begin_idempotent_request", return_value=(fake_record, None)
                ),
                patch.object(
                    wallet_service,
                    "claim_promotion",
                    return_value=(fake_claim, fake_promo, True),
                ),
                patch.object(uow_service, "complete_idempotent_request"),
            ):
                claim_resp = client.post(
                    "/api/v1/promotions/5/claim",
                    headers={"Idempotency-Key": "claim-promo-key-123456"},
                )
            self.assertEqual(claim_resp.status_code, 201)
            self.assertEqual(claim_resp.headers.get("cache-control"), "private, no-store")
            self.assertEqual(claim_resp.headers.get("pragma"), "no-cache")

            # 4. Phân tích tài chính & vận hành (revenue, financial-summary, revenue-details, operations)
            current_actor["user"] = staff_user
            with (
                patch.object(analytics_api.service, "revenue", return_value={"items": []}),
                patch.object(
                    analytics_api.service, "financial_summary", return_value={"rental_count": 0}
                ),
                patch.object(
                    analytics_api.service, "revenue_details", return_value={"items": []}
                ),
                patch.object(
                    analytics_api.service, "operations_report", return_value={"summary": {}}
                ),
            ):
                for path in (
                    "/api/v1/analytics/revenue",
                    "/api/v1/analytics/financial-summary",
                    "/api/v1/analytics/revenue-details",
                    "/api/v1/analytics/operations",
                ):
                    with self.subTest(path=path):
                        resp = client.get(path)
                        self.assertEqual(resp.status_code, 200)
                        self.assertEqual(resp.headers.get("cache-control"), "private, no-store")
                        self.assertEqual(resp.headers.get("pragma"), "no-cache")

            current_actor["user"] = customer_user
            self.assertEqual(client.get("/api/v1/analytics/operations").status_code, 403)
        finally:
            test_app.dependency_overrides.clear()

    def test_security_headers_work_when_app_is_mounted(self):
        outer = FastAPI()
        outer.mount("/evride", app)
        client = TestClient(outer)

        resp = client.get("/evride/api/v1/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(resp.headers.get("x-frame-options"), "DENY")
        self.assertEqual(
            resp.headers.get("content-security-policy"),
            "default-src 'none'; frame-ancestors 'none'",
        )


class TrustedHostTests(unittest.TestCase):
    def test_parse_allowed_hosts_requires_explicit_non_wildcard_in_production(self):
        with self.assertRaises(RuntimeError):
            parse_allowed_hosts("", app_env="production", origins=("https://thuexedien.me",))
        with self.assertRaises(RuntimeError):
            parse_allowed_hosts("*", app_env="production", origins=("https://thuexedien.me",))
        with self.assertRaises(RuntimeError):
            parse_allowed_hosts("https://api.thuexedien.me", app_env="production", origins=("https://thuexedien.me",))

        self.assertEqual(
            parse_allowed_hosts("api.thuexedien.me, thuexedien.me", app_env="production", origins=("https://thuexedien.me",)),
            ("api.thuexedien.me", "thuexedien.me"),
        )

    def test_untrusted_host_header_is_rejected_with_400_and_security_headers(self):
        prod_app = create_app(
            app_env="production",
            allowed_hosts=("api.thuexedien.me",),
            origins=("https://thuexedien.me",),
        )
        client = TestClient(prod_app, base_url="https://api.thuexedien.me")

        evil_resp = client.get("/api/v1/faq", headers={"Host": "evil.example"})
        self.assertEqual(evil_resp.status_code, 400)
        self.assertEqual(evil_resp.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(evil_resp.headers.get("x-frame-options"), "DENY")

        ok_resp = client.get("/api/v1/faq")
        self.assertEqual(ok_resp.status_code, 200)
        for item in ok_resp.json()["data"]:
            for src in item["sources"]:
                self.assertTrue(src["url"].startswith("https://api.thuexedien.me/api/v1/faq/sources/"))


class GlobalExceptionHandlerTests(unittest.TestCase):
    def test_unhandled_exception_returns_safe_json_500_without_leaking_details(self):
        prod_app = create_app(
            app_env="production",
            allowed_hosts=("api.thuexedien.me",),
            origins=("https://thuexedien.me",),
        )

        @prod_app.get("/api/v1/_test-crash")
        def crash_endpoint():
            raise RuntimeError("psycopg OperationalError: password=super_secret_db_pwd at /srv/app/db.py")

        client = TestClient(
            prod_app,
            base_url="https://api.thuexedien.me",
            raise_server_exceptions=False,
        )
        resp = client.get(
            "/api/v1/_test-crash",
            headers={"Origin": "https://thuexedien.me"},
        )

        self.assertEqual(resp.status_code, 500)
        body = resp.json()
        self.assertEqual(body["error"]["code"], "INTERNAL_ERROR")
        self.assertIn("meta", body)
        self.assertTrue(body["meta"]["request_id"].startswith("req_"))

        raw_text = resp.text
        for leaked in ("RuntimeError", "OperationalError", "super_secret_db_pwd", "Traceback", "/srv/app"):
            self.assertNotIn(leaked, raw_text)

        self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(resp.headers.get("x-frame-options"), "DENY")
        self.assertEqual(resp.headers.get("cache-control"), "no-store")
        self.assertIn("max-age=31536000", resp.headers.get("strict-transport-security", ""))
        self.assertEqual(resp.headers.get("access-control-allow-origin"), "https://thuexedien.me")


class PublicFaqSourcesSecurityTests(unittest.TestCase):
    def test_faq_sources_return_public_summaries_not_internal_docs(self):
        client = TestClient(app)

        for source_id in ("decisions", "contract", "overview"):
            with self.subTest(source_id=source_id):
                resp = client.get(f"/api/v1/faq/sources/{source_id}")
                self.assertEqual(resp.status_code, 200)
                text = resp.text
                self.assertTrue(len(text) > 50)
                # Không được lộ đặc tả API nội bộ, tên bảng DB, biến môi trường hay cấu trúc triển khai
                for internal_marker in (
                    "/api/v1/",
                    "JWT_SECRET_KEY",
                    "alembic",
                    "PostgreSQL",
                    "wallet_topup_requests",
                    "FastAPI",
                    "Uvicorn",
                ):
                    self.assertNotIn(internal_marker, text)

        # Kiểm tra không còn tham chiếu đọc file trên ổ đĩa từ PROJECT_ROOT
        self.assertFalse(hasattr(faq_service, "SOURCE_FILES"))

    def test_faq_sources_reject_unknown_and_traversal_ids(self):
        client = TestClient(app)
        for bad_id in ("missing", ".env", "%2e%2e", "..%2f.env", "api-contract.md"):
            with self.subTest(bad_id=bad_id):
                resp = client.get(f"/api/v1/faq/sources/{bad_id}")
                self.assertEqual(resp.status_code, 404)
        for bad_direct in ("..", "../.env", "../../docs/api-contract.md"):
            with self.subTest(bad_direct=bad_direct):
                with self.assertRaises(Exception) as ctx:
                    faq_service.read_source(bad_direct)
                self.assertEqual(getattr(ctx.exception, "status_code", None), 404)


if __name__ == "__main__":
    unittest.main()
