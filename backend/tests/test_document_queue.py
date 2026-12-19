"""Unit & security tests for GET /api/v1/user-documents pending KYC queue."""

from __future__ import annotations

import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

from app.core.dependencies import get_current_user
from app.database import get_db
from app.main import create_app


class DocumentQueueEndpointTests(unittest.TestCase):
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

    def test_customer_forbidden_from_document_queue(self):
        customer = SimpleNamespace(id=1, role="CUSTOMER", status="ACTIVE")
        test_app, client = self._make_client(customer)
        try:
            resp = client.get("/api/v1/user-documents")
            self.assertEqual(resp.status_code, 403)
        finally:
            test_app.dependency_overrides.clear()

    def test_staff_gets_masked_list_with_envelope_and_no_store(self):
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        doc = SimpleNamespace(
            id=11,
            user_id=7,
            document_type="CCCD",
            document_number="001234567890",
            verified_status="PENDING",
            expires_on=None,
            verified_birth_date=None,
            verified_by=None,
            verified_at=None,
            revoked_at=None,
            created_at=datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc),
        )
        fake_db = MagicMock()
        fake_db.scalar.return_value = 1
        fake_db.execute.return_value.all.return_value = [
            (doc, "Nguyen Van Khach", "khach@evride.vn")
        ]

        test_app, client = self._make_client(staff, fake_db)
        try:
            resp = client.get("/api/v1/user-documents?status=PENDING&page=1&page_size=20")
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.headers.get("cache-control"), "private, no-store")
            body = resp.json()
            self.assertEqual(body["meta"]["page"], 1)
            self.assertEqual(body["meta"]["page_size"], 20)
            self.assertEqual(body["meta"]["total"], 1)
            self.assertEqual(len(body["data"]), 1)

            item = body["data"][0]
            self.assertEqual(item["id"], "11")
            self.assertEqual(item["user_id"], "7")
            self.assertEqual(item["customer_name"], "Nguyen Van Khach")
            self.assertEqual(item["customer_email"], "khach@evride.vn")
            self.assertEqual(item["document_number_masked"], "********7890")
            self.assertNotIn("document_number", item)
            self.assertNotIn("birth_date", item)
            self.assertNotIn("front_download_url", item)
            self.assertNotIn("back_download_url", item)
        finally:
            test_app.dependency_overrides.clear()

    def test_invalid_status_or_page_size_rejected_with_422(self):
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        test_app, client = self._make_client(staff)
        try:
            bad_status = client.get("/api/v1/user-documents?status=HACKED")
            self.assertEqual(bad_status.status_code, 422)

            bad_page_size = client.get("/api/v1/user-documents?page_size=101")
            self.assertEqual(bad_page_size.status_code, 422)
        finally:
            test_app.dependency_overrides.clear()

    def test_pending_queue_uses_fifo_order(self):
        staff = SimpleNamespace(id=2, role="STAFF", status="ACTIVE")
        fake_db = MagicMock()
        fake_db.scalar.return_value = 0
        fake_db.execute.return_value.all.return_value = []
        test_app, client = self._make_client(staff, fake_db)
        try:
            resp = client.get("/api/v1/user-documents?status=PENDING")
            self.assertEqual(resp.status_code, 200)
            sql_text = str(fake_db.execute.call_args.args[0])
            self.assertIn("user_documents.created_at ASC", sql_text)
        finally:
            test_app.dependency_overrides.clear()


if __name__ == "__main__":
    unittest.main()
