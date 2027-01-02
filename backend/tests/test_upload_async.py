"""Tests cho SPEC-08: async upload_file không gọi DB đồng bộ trên event loop."""

from __future__ import annotations

import asyncio
import io
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi import UploadFile
from fastapi.testclient import TestClient
from PIL import Image
from starlette.datastructures import Headers

from app.api.v1 import files as files_api
from app.services import files as files_service
from app.core.dependencies import get_current_user
from app.database import get_db
from app.main import create_app


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), color=(10, 120, 200)).save(buf, format="PNG")
    return buf.getvalue()


class AsyncUploadThreadpoolTests(unittest.TestCase):
    def _make_upload(self, data: bytes, filename: str = "sample.png", content_type: str = "image/png") -> UploadFile:
        return UploadFile(
            file=io.BytesIO(data),
            filename=filename,
            headers=Headers({"content-type": content_type}),
        )

    def test_upload_success_runs_db_persist_off_event_loop_thread(self):
        png_data = _make_png_bytes()
        actor = SimpleNamespace(id=7, role="CUSTOMER", status="ACTIVE")
        fake_req = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))
        observed_threads: list[int] = []

        db = MagicMock()

        def _commit_side_effect():
            observed_threads.append(threading.get_ident())

        def _refresh_side_effect(obj):
            obj.id = 501

        db.commit.side_effect = _commit_side_effect
        db.refresh.side_effect = _refresh_side_effect

        async def _run():
            loop_tid = threading.get_ident()
            with tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp)
                with (
                    patch.object(files_service, "UPLOAD_DIR", tmp_dir),
                    patch.object(files_api, "enforce_user_rate_limit"),
                ):
                    res = await files_api.upload_file(
                        request=fake_req,
                        file=self._make_upload(png_data),
                        current_user=actor,
                        db=db,
                    )
                files_written = list(tmp_dir.iterdir())
                self.assertEqual(len(files_written), 1)
            return loop_tid, res

        loop_tid, res = asyncio.run(_run())
        self.assertEqual(res["data"]["file_id"], "501")
        self.assertEqual(res["data"]["status"], "READY")
        self.assertEqual(len(observed_threads), 1)
        self.assertNotEqual(
            observed_threads[0],
            loop_tid,
            "db.commit() phải chạy trong worker threadpool, không chạy trên event loop thread",
        )

    def test_upload_commit_failure_rolls_back_and_deletes_written_file(self):
        png_data = _make_png_bytes()
        actor = SimpleNamespace(id=8, role="CUSTOMER", status="ACTIVE")
        fake_req = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))

        db = MagicMock()
        db.commit.side_effect = RuntimeError("db commit failed")

        async def _run():
            with tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp)
                with (
                    patch.object(files_service, "UPLOAD_DIR", tmp_dir),
                    patch.object(files_api, "enforce_user_rate_limit"),
                ):
                    with self.assertRaisesRegex(RuntimeError, "db commit failed"):
                        await files_api.upload_file(
                            request=fake_req,
                            file=self._make_upload(png_data),
                            current_user=actor,
                            db=db,
                        )
                self.assertEqual(list(tmp_dir.iterdir()), [], "File đã ghi phải bị xóa khi commit lỗi")

        asyncio.run(_run())
        db.rollback.assert_called_once()

    def test_upload_oversized_request_still_returns_413(self):
        app = create_app(app_env="test")
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
            id=9, role="CUSTOMER", status="ACTIVE"
        )
        app.dependency_overrides[get_db] = lambda: MagicMock()
        try:
            client = TestClient(app)
            resp = client.post(
                "/api/v1/files/upload",
                headers={"Content-Length": str(files_api.MAX_UPLOAD_REQUEST_BYTES + 1)},
                content=b"x",
            )
            self.assertEqual(resp.status_code, 413)
            self.assertEqual(resp.json()["error"]["code"], "FILE_TOO_LARGE")
        finally:
            app.dependency_overrides.clear()
