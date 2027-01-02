"""Tests cho SPEC-04: X-Request-ID, structured JSON logging, redact() và AuditLog đầy đủ."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import io
import json
import logging
import os
import secrets
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.api.v1 import auth as auth_api
from app.api.v1 import documents as documents_api
from app.api.v1 import files as files_api
from app.api.v1 import users as users_api
from app.services import auth as auth_service
from app.services import files as files_service
from app.services import users as users_service
from app.core import audit as audit_mod
from app.core import auth_sessions as auth_sessions_mod
from app.core.auth_config import ORIGINS
from app.core.auth_http import cookie_name
from app.core.logging import JsonFormatter, REDACTED, configure_logging, redact
from app.core.login_guard import LoginGuard
from app.core.request_context import request_id_var
from app.core.security import hash_password
from app.database import get_db
from app.main import create_app
from app.models import (
    AuditLog,
    Base,
    FileAttachment,
    StoredFile,
    User,
    UserDocument,
    _populate_audit_log_request_id,
)
from app.schemas.auth import RegisterRequest
from app.schemas.document import VerifyDocumentRequest
from app.schemas.user import CreateStaffRequest


class _ListHandler(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.records: list[str] = []
        self.setFormatter(JsonFormatter())

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(self.format(record))


class RequestIdAndLoggingTests(unittest.TestCase):
    def _build(self):
        app = create_app(app_env="test")

        @app.get("/_test/ok")
        def _ok():
            from app.core.responses import make_response
            return make_response({"ok": True})

        @app.get("/_test/crash")
        def _crash():
            raise RuntimeError("boom")

        return app, TestClient(app, raise_server_exceptions=False)

    def test_valid_request_id_echoed_and_matches_meta_and_access_log(self):
        _, client = self._build()
        handler = _ListHandler()
        access_logger = logging.getLogger("app.access")
        access_logger.addHandler(handler)
        try:
            resp = client.get(
                "/_test/ok?token=should-not-appear",
                headers={"X-Request-ID": "req_trace_123456"},
            )
        finally:
            access_logger.removeHandler(handler)

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("x-request-id"), "req_trace_123456")
        self.assertEqual(resp.json()["meta"]["request_id"], "req_trace_123456")

        self.assertTrue(handler.records)
        parsed = json.loads(handler.records[-1])
        self.assertEqual(parsed["request_id"], "req_trace_123456")
        self.assertEqual(parsed["method"], "GET")
        self.assertEqual(parsed["path"], "/_test/ok")
        self.assertNotIn("should-not-appear", handler.records[-1])
        self.assertEqual(parsed["status"], 200)
        self.assertIn("duration_ms", parsed)
        self.assertIn("ts", parsed)

    def test_request_id_generated_when_missing_or_invalid(self):
        _, client = self._build()

        resp_missing = client.get("/_test/ok")
        gen_id = resp_missing.headers.get("x-request-id", "")
        self.assertTrue(gen_id.startswith("req_"))
        self.assertEqual(resp_missing.json()["meta"]["request_id"], gen_id)

        resp_invalid = client.get("/_test/ok", headers={"X-Request-ID": "bad id!@"})
        replaced_id = resp_invalid.headers.get("x-request-id", "")
        self.assertNotEqual(replaced_id, "bad id!@")
        self.assertTrue(replaced_id.startswith("req_"))
        self.assertEqual(resp_invalid.json()["meta"]["request_id"], replaced_id)

    def test_request_id_propagates_to_413_422_and_500(self):
        _, client = self._build()

        # 422 từ NullByteGuardMiddleware
        r422 = client.get("/api/v1/health?q=%00", headers={"X-Request-ID": "trace-nul-4220"})
        self.assertEqual(r422.status_code, 422)
        self.assertEqual(r422.headers.get("x-request-id"), "trace-nul-4220")
        self.assertEqual(r422.json()["meta"]["request_id"], "trace-nul-4220")

        # 413 từ UploadSizeLimitMiddleware
        r413 = client.post(
            "/api/v1/files/upload",
            headers={
                "X-Request-ID": "trace-big-4130",
                "Content-Length": str(files_api.MAX_UPLOAD_REQUEST_BYTES + 10),
            },
            content=b"x",
        )
        self.assertEqual(r413.status_code, 413)
        self.assertEqual(r413.headers.get("x-request-id"), "trace-big-4130")
        self.assertEqual(r413.json()["meta"]["request_id"], "trace-big-4130")

        # 500 từ global exception handler
        r500 = client.get("/_test/crash", headers={"X-Request-ID": "trace-err-5000"})
        self.assertEqual(r500.status_code, 500)
        self.assertEqual(r500.headers.get("x-request-id"), "trace-err-5000")
        self.assertEqual(r500.json()["meta"]["request_id"], "trace-err-5000")

    def test_redact_masks_secrets_and_pii_but_keeps_masked_doc(self):
        sample_pw = f"pw-{secrets.token_hex(4)}"
        sample_tok = f"tok-{secrets.token_hex(6)}"
        payload = {
            "password": sample_pw,
            "current_password": sample_pw,
            "new_password": sample_pw,
            "token": sample_tok,
            "refresh_token": sample_tok,
            "Authorization": f"Bearer {sample_tok}",
            "cookie": f"evr_rt={sample_tok}",
            "document_number": "079200012345",
            "document_number_masked": "********2345",
            "nested": {
                "note": f"connect redis://:{sample_pw}@redis:6379/0 with Bearer {sample_tok}",
                "inline": f"password={sample_pw}&ok=1",
            },
        }
        cleaned = redact(payload)
        serialized = json.dumps(cleaned)
        self.assertNotIn(sample_pw, serialized)
        self.assertNotIn(sample_tok, serialized)
        self.assertNotIn("079200012345", serialized)
        self.assertEqual(cleaned["document_number_masked"], "********2345")
        self.assertEqual(cleaned["password"], REDACTED)
        self.assertEqual(cleaned["document_number"], REDACTED)
        self.assertIn(f"redis://{REDACTED}@redis:6379/0", cleaned["nested"]["note"])
        self.assertIn(f"Bearer {REDACTED}", cleaned["nested"]["note"])

    def test_audit_before_insert_listener_respects_context_and_explicit_value(self):
        # H3: ngoài ngữ cảnh request -> NULL
        tok = request_id_var.set(None)
        try:
            entry_no_ctx = AuditLog(action="TEST", resource_type="USER")
            _populate_audit_log_request_id(None, None, entry_no_ctx)
            self.assertIsNone(entry_no_ctx.request_id)
        finally:
            request_id_var.reset(tok)

        # Trong ngữ cảnh request -> tự điền
        tok = request_id_var.set("req_ctx_112233")
        try:
            entry_ctx = AuditLog(action="TEST", resource_type="USER")
            _populate_audit_log_request_id(None, None, entry_ctx)
            self.assertEqual(entry_ctx.request_id, "req_ctx_112233")

            # H4: giá trị gán tay không bị ghi đè
            entry_manual = AuditLog(action="TEST", resource_type="USER", request_id="manual-id-99")
            _populate_audit_log_request_id(None, None, entry_manual)
            self.assertEqual(entry_manual.request_id, "manual-id-99")
        finally:
            request_id_var.reset(tok)

    def test_standalone_audit_swallows_db_failure_with_warning(self):
        configure_logging("INFO")
        broken_session = MagicMock()
        broken_session.commit.side_effect = RuntimeError("db down")
        with self.assertLogs("app.core.audit", level="WARNING") as logs:
            audit_mod.record_standalone_audit(
                actor_id=None,
                action="AUTH_LOGIN_FAILED",
                resource_type="USER",
                after_data={"email_hash": "abc"},
                session_factory=lambda: broken_session,
            )
        self.assertTrue(any("AUTH_LOGIN_FAILED" in line for line in logs.output))
        broken_session.rollback.assert_called_once()
        broken_session.close.assert_called_once()

    def test_router_audit_events_in_unit_mode_never_leak_document_number(self):
        tok = request_id_var.set("req_unit_audit1")
        def _populate_refreshed(obj):
            if getattr(obj, "id", None) is None:
                obj.id = 101
            if getattr(obj, "created_at", None) is None:
                obj.created_at = datetime.now(timezone.utc)
            if hasattr(obj, "updated_at") and getattr(obj, "updated_at", None) is None:
                obj.updated_at = datetime.now(timezone.utc)

        try:
            # 1. AUTH_REGISTER
            db = MagicMock()
            db.scalars.return_value.first.return_value = None
            db.refresh.side_effect = _populate_refreshed
            reg_body = RegisterRequest(
                name="Unit User",
                email="unit-reg@example.com",
                password=f"Valid-{secrets.token_hex(4)}",
            )
            with patch.object(auth_service.login_guard, "register_email"):
                auth_api.register(reg_body, db=db)
            added = [call.args[0] for call in db.add.call_args_list if isinstance(call.args[0], AuditLog)]
            self.assertTrue(any(e.action == "AUTH_REGISTER" and e.request_id == "req_unit_audit1" for e in added))

            # 2. USER_STAFF_CREATED
            db2 = MagicMock()
            db2.scalars.return_value.first.return_value = None
            db2.refresh.side_effect = _populate_refreshed
            manager = SimpleNamespace(id=1, role="MANAGER", status="ACTIVE")
            staff_body = CreateStaffRequest(
                name="Staff Audit",
                email="staff-audit@example.com",
                password=f"Valid-{secrets.token_hex(4)}",
                role="STAFF",
            )
            with patch.object(users_service.login_guard, "register_email"):
                users_api.create_staff(staff_body, current_user=manager, db=db2)
            added2 = [call.args[0] for call in db2.add.call_args_list if isinstance(call.args[0], AuditLog)]
            self.assertTrue(any(e.action == "USER_STAFF_CREATED" and e.request_id == "req_unit_audit1" for e in added2))

            # 3. DOCUMENT_SENSITIVE_VIEWED (không chứa document_number)
            db3 = MagicMock()
            doc = SimpleNamespace(
                id=77,
                user_id=20,
                document_type="CCCD",
                document_number="079200099988",
                verified_status="PENDING",
                verified_birth_date=None,
                expires_on=None,
                verified_by=None,
                verified_at=None,
                created_at=datetime.now(timezone.utc),
            )
            db3.get.return_value = doc
            db3.scalars.return_value.all.return_value = []
            staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
            documents_api.get_sensitive_document(77, current_user=staff, db=db3)
            added3 = [call.args[0] for call in db3.add.call_args_list if isinstance(call.args[0], AuditLog)]
            self.assertEqual(len(added3), 1)
            self.assertEqual(added3[0].action, "DOCUMENT_SENSITIVE_VIEWED")
            self.assertEqual(added3[0].request_id, "req_unit_audit1")
            self.assertNotIn("079200099988", json.dumps(added3[0].after_data))

            # 4. DOCUMENT_VERIFIED & DOCUMENT_REJECTED
            for target_status, expected_action in (
                ("VERIFIED", "DOCUMENT_VERIFIED"),
                ("REJECTED", "DOCUMENT_REJECTED"),
            ):
                db_v = MagicMock()
                doc_v = SimpleNamespace(
                    id=78,
                    user_id=20,
                    document_type="CCCD",
                    document_number="079200099988",
                    verified_status="PENDING",
                    verified_birth_date=None,
                    expires_on=None,
                    verified_by=None,
                    verified_at=None,
                    revoked_at=None,
                    created_at=datetime.now(timezone.utc),
                )
                db_v.scalar.return_value = doc_v
                req = VerifyDocumentRequest(
                    verified_status=target_status,
                    verified_birth_date=date(1998, 5, 10) if target_status == "VERIFIED" else None,
                    expires_on=date(2035, 5, 10) if target_status == "VERIFIED" else None,
                )
                documents_api.verify_document(78, req, current_user=staff, db=db_v)
                aud = [c.args[0] for c in db_v.add.call_args_list if isinstance(c.args[0], AuditLog)]
                self.assertEqual(len(aud), 1)
                self.assertEqual(aud[0].action, expected_action)
                self.assertEqual(aud[0].request_id, "req_unit_audit1")
                self.assertNotIn("079200099988", json.dumps(aud[0].after_data))
        finally:
            request_id_var.reset(tok)


# ── DB integration tests cho tất cả AuditLog actions của R6 (skip nếu thiếu TEST_DATABASE_URL) ──

@pytest.fixture
def audit_db_env(monkeypatch, tmp_path):
    test_db_url = os.getenv("TEST_DATABASE_URL")
    if not test_db_url:
        pytest.skip("Cần TEST_DATABASE_URL để chạy integration test AuditLog")
    url = make_url(test_db_url)
    if not (url.database or "").endswith("_test"):
        pytest.skip("TEST_DATABASE_URL phải trỏ database *_test")

    engine = create_engine(test_db_url, pool_pre_ping=True)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    monkeypatch.setattr(auth_sessions_mod, "SessionLocal", SessionFactory)
    monkeypatch.setattr(audit_mod, "SessionLocal", SessionFactory)

    app = create_app(app_env="test")

    def _override_db():
        s = SessionFactory()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app, base_url="https://testserver")
    yield SessionFactory, client, tmp_path
    app.dependency_overrides.clear()
    engine.dispose()


def test_r6_audit_actions_persisted_with_request_id(audit_db_env, monkeypatch):
    SessionFactory, client, tmp_path = audit_db_env
    web_headers = {"Origin": ORIGINS[0], "X-EVRide-CSRF": "1"}
    pw1 = f"Alpha-{secrets.token_hex(4)}"
    pw2 = f"Beta-{secrets.token_hex(4)}"
    staff_pw = f"Staff-{secrets.token_hex(4)}"

    # Seed 1 MANAGER
    with SessionFactory.begin() as db:
        mgr = User(
            name="Mgr",
            email="mgr-obs@example.com",
            password=hash_password(pw1),
            role="MANAGER",
            status="ACTIVE",
        )
        db.add(mgr)
        db.flush()
        mgr_id = mgr.id

    # 1. AUTH_REGISTER
    r_reg = client.post(
        "/api/v1/auth/register",
        json={"name": "Cust Obs", "email": "cust-obs@example.com", "password": pw1},
        headers={"X-Request-ID": "req_r6_register"},
    )
    assert r_reg.status_code == 201

    # 2. AUTH_LOGIN_FAILED (sai mật khẩu)
    r_fail = client.post(
        "/api/v1/auth/login",
        json={"email": "cust-obs@example.com", "password": "wrong-pass-value"},
        headers={**web_headers, "X-Request-ID": "req_r6_login_fail"},
    )
    assert r_fail.status_code == 401

    # 3. AUTH_LOGIN_LOCKED (bật guard tạm với max_attempts=1)
    strict_guard = LoginGuard(None, max_attempts=1, ip_max_attempts=10, email_max_attempts=10, enable_fallback=True)
    strict_guard.record_failed_login("cust-obs@example.com", "testclient")
    monkeypatch.setattr(auth_sessions_mod, "login_guard", strict_guard)
    r_lock = client.post(
        "/api/v1/auth/login",
        json={"email": "cust-obs@example.com", "password": pw1},
        headers={**web_headers, "X-Request-ID": "req_r6_login_lock"},
    )
    assert r_lock.status_code == 429
    monkeypatch.setattr(auth_sessions_mod, "login_guard", LoginGuard(None, enable_fallback=False))

    # 4. AUTH_LOGIN_SUCCESS (customer)
    r_login = client.post(
        "/api/v1/auth/login",
        json={"email": "cust-obs@example.com", "password": pw1},
        headers={**web_headers, "X-Request-ID": "req_r6_login_ok"},
    )
    assert r_login.status_code == 200
    cust_data = r_login.json()["data"]
    cust_sid = cust_data["session_id"]
    cust_token = cust_data["access_token"]
    rt_gen0 = r_login.cookies.get(cookie_name(uuid4().__class__(cust_sid), 0))

    # 5. AUTH_REFRESH_REUSE (xoay vòng rồi dùng lại gen 0 sau grace)
    r_ref = client.post(
        "/api/v1/auth/refresh",
        json={},
        headers={**web_headers, "X-Session-ID": cust_sid, "X-Request-ID": "req_r6_ref1"},
    )
    assert r_ref.status_code == 200
    future = datetime.now(timezone.utc) + timedelta(seconds=60)
    monkeypatch.setattr(auth_sessions_mod, "now", lambda: future)
    client.cookies.clear()
    client.cookies.set(cookie_name(uuid4().__class__(cust_sid), 0), rt_gen0)
    r_reuse = client.post(
        "/api/v1/auth/refresh",
        json={},
        headers={**web_headers, "X-Session-ID": cust_sid, "X-Request-ID": "req_r6_reuse"},
    )
    assert r_reuse.status_code == 401
    assert r_reuse.json()["error"]["code"] == "REFRESH_REUSED"
    monkeypatch.setattr(auth_sessions_mod, "now", lambda: datetime.now(timezone.utc))

    # 6. AUTH_LOGOUT & AUTH_PASSWORD_CHANGED
    client.cookies.clear()
    r_l2 = client.post(
        "/api/v1/auth/login",
        json={"email": "cust-obs@example.com", "password": pw1},
        headers={**web_headers, "X-Request-ID": "req_r6_login_ok2"},
    )
    assert r_l2.status_code == 200
    sid2 = r_l2.json()["data"]["session_id"]
    r_out = client.post(
        "/api/v1/auth/logout",
        json={},
        headers={**web_headers, "X-Session-ID": sid2, "X-Request-ID": "req_r6_logout"},
    )
    assert r_out.status_code == 200

    client.cookies.clear()
    r_l3 = client.post(
        "/api/v1/auth/login",
        json={"email": "cust-obs@example.com", "password": pw1},
        headers={**web_headers, "X-Request-ID": "req_r6_login_ok3"},
    )
    tok3 = r_l3.json()["data"]["access_token"]
    r_cpw = client.post(
        "/api/v1/users/me/change-password",
        json={"current_password": pw1, "new_password": pw2},
        headers={**web_headers, "Authorization": f"Bearer {tok3}", "X-Request-ID": "req_r6_chpw"},
    )
    assert r_cpw.status_code == 200

    # 7. Manager login -> USER_STAFF_CREATED & USER_UPDATED
    client.cookies.clear()
    r_ml = client.post(
        "/api/v1/auth/login",
        json={"email": "mgr-obs@example.com", "password": pw1},
        headers={**web_headers, "X-Request-ID": "req_r6_mgr_login"},
    )
    mgr_tok = r_ml.json()["data"]["access_token"]
    r_staff = client.post(
        "/api/v1/users",
        json={"name": "Staff Obs", "email": "staff-obs@example.com", "password": staff_pw, "role": "STAFF"},
        headers={"Authorization": f"Bearer {mgr_tok}", "X-Request-ID": "req_r6_staff_create"},
    )
    assert r_staff.status_code == 201
    staff_id = r_staff.json()["data"]["id"]

    r_upd = client.patch(
        f"/api/v1/users/{staff_id}",
        json={"status": "INACTIVE"},
        headers={"Authorization": f"Bearer {mgr_tok}", "X-Request-ID": "req_r6_user_upd"},
    )
    assert r_upd.status_code == 200

    # 8. Documents & File download by staff
    fake_file_path = tmp_path / "sample.png"
    fake_file_path.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16)
    monkeypatch.setattr(files_service, "BACKEND_DIR", tmp_path)
    monkeypatch.setattr(files_service, "UPLOAD_DIR", tmp_path)

    with SessionFactory.begin() as db:
        cust_id = db.scalar(select(User.id).where(User.email == "cust-obs@example.com"))
        sf = StoredFile(
            uploaded_by=cust_id,
            original_filename="sample.png",
            content_type="image/png",
            size_bytes=24,
            sha256="a" * 64,
            object_key="sample.png",
            status="READY",
        )
        db.add(sf)
        db.flush()
        doc1 = UserDocument(
            user_id=cust_id,
            document_type="CCCD",
            document_number="079200011122",
            verified_status="PENDING",
        )
        doc2 = UserDocument(
            user_id=cust_id,
            document_type="DRIVER_LICENSE",
            document_number="DL99887766",
            verified_status="PENDING",
        )
        db.add_all([doc1, doc2])
        db.flush()
        sf_id, doc1_id, doc2_id = sf.id, doc1.id, doc2.id

    r_sens = client.get(
        f"/api/v1/user-documents/{doc1_id}/sensitive",
        headers={"Authorization": f"Bearer {mgr_tok}", "X-Request-ID": "req_r6_doc_sens"},
    )
    assert r_sens.status_code == 200

    r_ver = client.patch(
        f"/api/v1/user-documents/{doc1_id}/verification",
        json={"verified_status": "VERIFIED", "verified_birth_date": "1998-01-01", "expires_on": "2035-01-01"},
        headers={"Authorization": f"Bearer {mgr_tok}", "X-Request-ID": "req_r6_doc_ver"},
    )
    assert r_ver.status_code == 200

    r_rej = client.patch(
        f"/api/v1/user-documents/{doc2_id}/verification",
        json={"verified_status": "REJECTED"},
        headers={"Authorization": f"Bearer {mgr_tok}", "X-Request-ID": "req_r6_doc_rej"},
    )
    assert r_rej.status_code == 200

    r_dl = client.get(
        f"/api/v1/files/{sf_id}/download",
        headers={"Authorization": f"Bearer {mgr_tok}", "X-Request-ID": "req_r6_file_dl"},
    )
    assert r_dl.status_code == 200

    # Kiểm tra toàn bộ 13 action trong bảng audit_logs
    with SessionFactory() as db:
        rows = db.scalars(select(AuditLog)).all()

    by_action: dict[str, list[AuditLog]] = {}
    for row in rows:
        by_action.setdefault(row.action, []).append(row)

    expected = {
        "AUTH_REGISTER": "req_r6_register",
        "AUTH_LOGIN_FAILED": "req_r6_login_fail",
        "AUTH_LOGIN_LOCKED": "req_r6_login_lock",
        "AUTH_LOGIN_SUCCESS": "req_r6_login_ok",
        "AUTH_REFRESH_REUSE": "req_r6_reuse",
        "AUTH_LOGOUT": "req_r6_logout",
        "AUTH_PASSWORD_CHANGED": "req_r6_chpw",
        "USER_STAFF_CREATED": "req_r6_staff_create",
        "USER_UPDATED": "req_r6_user_upd",
        "DOCUMENT_SENSITIVE_VIEWED": "req_r6_doc_sens",
        "DOCUMENT_VERIFIED": "req_r6_doc_ver",
        "DOCUMENT_REJECTED": "req_r6_doc_rej",
        "FILE_DOWNLOADED_BY_STAFF": "req_r6_file_dl",
    }
    for action, req_id in expected.items():
        matching = [r for r in by_action.get(action, []) if r.request_id == req_id]
        assert matching, f"Thiếu AuditLog cho action={action} với request_id={req_id}"

    # Xác nhận AUTH_LOGIN_FAILED không lưu actor_id và không lưu email thô
    fail_row = next(r for r in by_action["AUTH_LOGIN_FAILED"] if r.request_id == "req_r6_login_fail")
    assert fail_row.actor_id is None
    assert "cust-obs@example.com" not in json.dumps(fail_row.after_data)
    assert len(fail_row.after_data["email_hash"]) == 24

    # Xác nhận không bản ghi audit nào lộ document_number
    for row in rows:
        dumped = json.dumps({"b": row.before_data, "a": row.after_data})
        assert "079200011122" not in dumped
        assert "DL99887766" not in dumped
