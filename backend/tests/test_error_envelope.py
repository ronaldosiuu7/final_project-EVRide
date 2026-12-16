"""Regression tests cho quy ước lỗi thống nhất ServiceError và JSON envelope (SPEC-03)."""

from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.auth_config import ORIGINS
from app.core.dependencies import get_current_user
from app.core.errors import BEARER_CHALLENGE, ServiceError as CoreServiceError
from app.core.security import create_access_token
from app.database import get_db
from app.main import create_app
from app.services.errors import ServiceError as ServicesServiceError


class ErrorEnvelopeTests(unittest.TestCase):
    def _build_client(self):
        app = create_app(app_env="test")

        @app.get("/_test/conflict")
        def _conflict():
            raise CoreServiceError(409, "COMPENSATION_NOT_APPROVED", "Nghĩa vụ bồi thường chưa được ghi nhận hợp lệ.")

        @app.get("/_test/rate-limited")
        def _rate_limited():
            raise CoreServiceError(
                429,
                "RATE_LIMITED",
                "Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau.",
                headers={"Retry-After": "42"},
            )

        @app.get("/_test/not-found")
        def _not_found():
            raise CoreServiceError(404, "NOT_FOUND", "Không tìm thấy tài nguyên.")

        @app.get("/_test/boom")
        def _boom():
            raise RuntimeError("sensitive internal detail must never leak")

        return app, TestClient(app, raise_server_exceptions=False)

    def test_service_error_hierarchy_and_reexport(self):
        self.assertIs(CoreServiceError, ServicesServiceError)
        err = CoreServiceError(401, "UNAUTHENTICATED", "Thiếu token.", headers=BEARER_CHALLENGE)
        self.assertIsInstance(err, HTTPException)
        self.assertEqual(err.status_code, 401)
        self.assertEqual(err.code, "UNAUTHENTICATED")
        self.assertEqual(err.message, "Thiếu token.")
        self.assertEqual(err.detail, {"code": "UNAUTHENTICATED", "message": "Thiếu token."})
        self.assertEqual(err.headers, {"WWW-Authenticate": "Bearer"})

    def test_401_missing_token_returns_bearer_header(self):
        _, client = self._build_client()
        resp = client.get("/api/v1/users/me")
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.headers.get("www-authenticate"), "Bearer")
        self.assertIn("no-store", resp.headers.get("cache-control", ""))
        body = resp.json()
        self.assertEqual(body["error"]["code"], "UNAUTHENTICATED")
        self.assertIn("request_id", body["meta"])

    def test_401_session_invalid_returns_bearer_header(self):
        app, client = self._build_client()
        fake_db = MagicMock()
        fake_db.execute.return_value.first.return_value = None
        app.dependency_overrides[get_db] = lambda: fake_db
        try:
            token, _ = create_access_token(999, uuid4(), datetime.now(timezone.utc))
            resp = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
        finally:
            app.dependency_overrides.clear()

        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.headers.get("www-authenticate"), "Bearer")
        self.assertEqual(resp.json()["error"]["code"], "SESSION_INVALID")

    def test_403_wrong_role(self):
        app, client = self._build_client()
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
            id=10, role="CUSTOMER", status="ACTIVE"
        )
        try:
            resp = client.get("/api/v1/users")
        finally:
            app.dependency_overrides.clear()

        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.json()["error"]["code"], "FORBIDDEN")

    def test_404_not_found_envelope(self):
        _, client = self._build_client()
        resp = client.get("/_test/not-found")
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(resp.json()["error"], {
            "code": "NOT_FOUND",
            "message": "Không tìm thấy tài nguyên.",
        })

    def test_409_incident_conflict_envelope(self):
        _, client = self._build_client()
        resp = client.get("/_test/conflict")
        self.assertEqual(resp.status_code, 409)
        self.assertEqual(resp.json()["error"]["code"], "COMPENSATION_NOT_APPROVED")
        self.assertIn("no-store", resp.headers.get("cache-control", ""))

    def test_422_validation_envelope(self):
        _, client = self._build_client()
        resp = client.post(
            "/api/v1/auth/login",
            json={},
            headers={"Origin": ORIGINS[0], "X-EVRide-CSRF": "1"},
        )
        self.assertEqual(resp.status_code, 422)
        body = resp.json()
        self.assertEqual(body["error"]["code"], "VALIDATION_ERROR")
        self.assertIn("fields", body["error"]["details"])

    def test_429_rate_limited_preserves_retry_after(self):
        _, client = self._build_client()
        resp = client.get("/_test/rate-limited")
        self.assertEqual(resp.status_code, 429)
        self.assertEqual(resp.headers.get("retry-after"), "42")
        self.assertEqual(resp.json()["error"]["code"], "RATE_LIMITED")

    def test_500_unhandled_does_not_leak_traceback(self):
        _, client = self._build_client()
        resp = client.get("/_test/boom")
        self.assertEqual(resp.status_code, 500)
        body = resp.json()
        self.assertEqual(body["error"]["code"], "INTERNAL_ERROR")
        self.assertNotIn("sensitive internal detail", resp.text)
        self.assertNotIn("Traceback", resp.text)
