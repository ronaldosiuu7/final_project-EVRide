"""Unit tests for Group 1 security fixes (documents IDOR, files upload/download, password policy)."""

from __future__ import annotations

import asyncio
import io
import struct
import tempfile
import threading
import unittest
import zlib
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.api.v1 import documents as documents_api
from app.api.v1 import files as files_api
from app.services import files as files_service
from app.core import auth_sessions
from app.core.dependencies import get_current_user
from app.core.rate_limit import endpoint_rate_limiter
from app.core.security import hash_password
from app.database import get_db
from app.main import app
from app.models import FileAttachment, Rental, StoredFile, SupportTicket, UserDocument
from app.schemas.auth import ChangePasswordRequest, RegisterRequest
from app.schemas.document import CreateDocumentRequest, VerifyDocumentRequest
from app.schemas.user import CreateStaffRequest


class FakeUploadFile:
    """Minimal async UploadFile stub that tracks chunked reads."""

    def __init__(self, filename: str, content_type: str, chunks: list[bytes]) -> None:
        self.filename = filename
        self.content_type = content_type
        self._chunks = list(chunks)
        self.read_calls = 0

    async def read(self, size: int = -1) -> bytes:
        self.read_calls += 1
        if not self._chunks:
            return b""
        return self._chunks.pop(0)


class DocumentSecurityTests(unittest.TestCase):
    def _doc_request(self, front_id: int = 10, back_id: int = 11) -> CreateDocumentRequest:
        return CreateDocumentRequest(
            document_type="CCCD",
            document_number="001202000123",
            front_file_id=front_id,
            back_file_id=back_id,
        )

    def test_create_document_rejects_same_front_and_back_file(self):
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")
        with self.assertRaises(HTTPException) as ctx:
            documents_api.create_document(self._doc_request(10, 10), current_user=user, db=db)
        self.assertEqual(ctx.exception.status_code, 422)
        db.scalars.assert_not_called()

    def test_create_document_blocks_idor_foreign_file(self):
        db = MagicMock()
        user = SimpleNamespace(id=2, role="CUSTOMER")
        victim_front = SimpleNamespace(
            id=10, status="READY", uploaded_by=1, content_type="image/jpeg"
        )
        own_back = SimpleNamespace(
            id=11, status="READY", uploaded_by=2, content_type="image/jpeg"
        )
        db.scalars.return_value.all.return_value = [victim_front, own_back]

        with self.assertRaises(HTTPException) as ctx:
            documents_api.create_document(self._doc_request(10, 11), current_user=user, db=db)

        self.assertEqual(ctx.exception.status_code, 422)
        db.commit.assert_not_called()

    def test_create_document_blocks_already_attached_file(self):
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")
        front = SimpleNamespace(id=10, status="READY", uploaded_by=1, content_type="image/png")
        back = SimpleNamespace(id=11, status="READY", uploaded_by=1, content_type="image/png")
        db.scalars.return_value.all.return_value = [front, back]
        db.scalar.return_value = 10

        with self.assertRaises(HTTPException) as ctx:
            documents_api.create_document(self._doc_request(10, 11), current_user=user, db=db)

        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.detail["code"], "FILE_ALREADY_ATTACHED")
        db.commit.assert_not_called()

    def test_create_document_catches_integrity_error_as_409(self):
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")
        front = SimpleNamespace(id=10, status="READY", uploaded_by=1, content_type="image/png")
        back = SimpleNamespace(id=11, status="READY", uploaded_by=1, content_type="image/png")
        db.scalars.return_value.all.return_value = [front, back]
        db.scalar.return_value = None
        db.commit.side_effect = IntegrityError("INSERT", {}, Exception("duplicate key"))

        with self.assertRaises(HTTPException) as ctx:
            documents_api.create_document(self._doc_request(10, 11), current_user=user, db=db)

        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(ctx.exception.detail["code"], "FILE_ALREADY_ATTACHED")
        db.rollback.assert_called_once()

    def test_verify_document_uses_for_update_row_lock(self):
        db = MagicMock()
        db.scalar.return_value = None
        staff = SimpleNamespace(id=9, role="STAFF")
        body = VerifyDocumentRequest(verified_status="REJECTED")

        with self.assertRaises(HTTPException) as ctx:
            documents_api.verify_document(55, body, current_user=staff, db=db)

        self.assertEqual(ctx.exception.status_code, 404)
        db.get.assert_not_called()
        stmt = db.scalar.call_args.args[0]
        self.assertIn("FOR UPDATE", str(stmt).upper())

    def test_get_sensitive_document_uses_ordinary_lookup_without_row_lock(self):
        doc = SimpleNamespace(
            id=55,
            user_id=1,
            document_number="001202000123",
            document_type="CCCD",
        )
        db = MagicMock()
        db.get.return_value = doc
        db.scalars.return_value.all.return_value = []
        owner = SimpleNamespace(id=1, role="CUSTOMER")

        res = documents_api.get_sensitive_document(55, current_user=owner, db=db)

        self.assertEqual(res["data"]["id"], "55")
        db.get.assert_called_once_with(UserDocument, 55)
        db.scalar.assert_not_called()


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _make_real_image(fmt: str, width: int = 8, height: int = 8) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), (20, 140, 210)).save(buf, format=fmt)
    return buf.getvalue()


def _make_valid_png(width: int = 8, height: int = 8) -> bytes:
    return _make_real_image("PNG", width, height)


def _make_valid_jpeg(width: int = 8, height: int = 8) -> bytes:
    return _make_real_image("JPEG", width, height)


def _make_valid_webp(width: int = 8, height: int = 8) -> bytes:
    return _make_real_image("WEBP", width, height)


def _make_animated_image(fmt: str) -> bytes:
    buf = io.BytesIO()
    frame1 = Image.new("RGB", (8, 8), (20, 140, 210))
    frame2 = Image.new("RGB", (8, 8), (210, 40, 40))
    frame1.save(buf, format=fmt, save_all=True, append_images=[frame2], duration=100, loop=0)
    return buf.getvalue()


def _make_corrupt_header_valid_jpeg() -> bytes:
    # Hợp lệ các marker SOI/SOF0/SOS/EOI nhưng dữ liệu nén không giải mã được
    sof0_payload = struct.pack(">BHHB", 8, 2, 2, 1) + b"\x01\x11\x00"
    sof0 = b"\xff\xc0" + struct.pack(">H", len(sof0_payload) + 2) + sof0_payload
    sos_payload = b"\x01\x01\x00\x00\x3f\x00"
    sos = b"\xff\xda" + struct.pack(">H", len(sos_payload) + 2) + sos_payload
    return b"\xff\xd8" + sof0 + sos + b"\x00\x7f" + b"\xff\xd9"


def _make_corrupt_header_valid_webp() -> bytes:
    # Header RIFF/WEBP/VP8L hợp lệ nhưng chỉ có 1 byte rác sau header VP8L
    vp8l_payload = b"\x2f\x00\x00\x00\x00\x00"
    vp8l_chunk = b"VP8L" + struct.pack("<I", len(vp8l_payload)) + vp8l_payload
    body = b"WEBP" + vp8l_chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _make_fake_request(ip: str = "127.0.0.1"):
    return SimpleNamespace(client=SimpleNamespace(host=ip), headers={})


class FileSecurityTests(unittest.TestCase):
    def setUp(self) -> None:
        endpoint_rate_limiter.reset("file_upload", "user:1|ip:127.0.0.1")

    def test_detect_image_content_type_decodes_real_and_rejects_corrupt_or_truncated(self):
        valid_png = _make_valid_png()
        valid_jpeg = _make_valid_jpeg()
        valid_webp = _make_valid_webp()

        self.assertEqual(files_api._detect_image_content_type(bytearray(valid_jpeg)), "image/jpeg")
        self.assertEqual(files_api._detect_image_content_type(bytearray(valid_png)), "image/png")
        self.assertEqual(files_api._detect_image_content_type(bytearray(valid_webp)), "image/webp")

        # Valid headers with undecodable pixel payloads must be rejected
        self.assertIsNone(files_api._detect_image_content_type(_make_corrupt_header_valid_jpeg()))
        self.assertIsNone(files_api._detect_image_content_type(_make_corrupt_header_valid_webp()))

        # Truncated / header-only / corrupted images must be rejected
        self.assertIsNone(files_api._detect_image_content_type(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake"))
        self.assertIsNone(files_api._detect_image_content_type(valid_png[:-4]))
        self.assertIsNone(files_api._detect_image_content_type(valid_png[:-10]))
        self.assertIsNone(files_api._detect_image_content_type(valid_png[:-30]))
        self.assertIsNone(files_api._detect_image_content_type(valid_jpeg[:-20]))
        self.assertIsNone(files_api._detect_image_content_type(valid_webp[:-10]))
        self.assertIsNone(files_api._detect_image_content_type(b"<svg onload=alert(1)>"))
        self.assertIsNone(files_api._detect_image_content_type(b"<html><body>xss</body></html>"))

    def test_upload_file_rejects_truncated_png_and_corrupt_jpeg_webp(self):
        cases = [
            ("cut.png", "image/png", _make_valid_png()[:-10]),
            ("corrupt.jpg", "image/jpeg", _make_corrupt_header_valid_jpeg()),
            ("corrupt.webp", "image/webp", _make_corrupt_header_valid_webp()),
        ]
        user = SimpleNamespace(id=1, role="CUSTOMER")
        for filename, content_type, payload in cases:
            with self.subTest(filename=filename):
                upload = FakeUploadFile(filename, content_type, [payload])
                db = MagicMock()
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))
                self.assertEqual(ctx.exception.status_code, 415)
                db.commit.assert_not_called()

    def test_upload_file_decodes_off_event_loop_thread(self):
        png_bytes = _make_valid_png()
        upload = FakeUploadFile("valid.png", "image/png", [png_bytes])
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")
        loop_thread_id = threading.get_ident()
        decode_thread_ids: list[int] = []
        orig_detect = files_api._detect_image_content_type

        def spy_detect(data):
            decode_thread_ids.append(threading.get_ident())
            return orig_detect(data)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with (
                patch.object(files_service, "UPLOAD_DIR", tmp_dir),
                patch.object(files_api, "_detect_image_content_type", side_effect=spy_detect),
            ):
                asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))

        self.assertEqual(len(decode_thread_ids), 1)
        self.assertNotEqual(decode_thread_ids[0], loop_thread_id)

    def test_detect_image_rejects_oversized_webp_png_jpeg_without_initializing_decoder(self):
        # 1) Tiny WebP VP8X claiming 10000x10000 canvas (would allocate ~800 MiB in libwebp if opened)
        w_m1 = (10000 - 1).to_bytes(3, "little")
        h_m1 = (10000 - 1).to_bytes(3, "little")
        vp8x_payload = b"\x00\x00\x00\x00" + w_m1 + h_m1
        vp8l_small = b"\x2f\x00\x00\x00\x00\x00"
        vp8x_body = (
            b"WEBP"
            + b"VP8X" + struct.pack("<I", len(vp8x_payload)) + vp8x_payload
            + b"VP8L" + struct.pack("<I", len(vp8l_small)) + vp8l_small
        )
        oversized_vp8x = b"RIFF" + struct.pack("<I", len(vp8x_body)) + vp8x_body

        # 2) Tiny WebP VP8L claiming 5000x5000 = 25 MP (> 16 MP limit)
        bits_5000 = ((5000 - 1) & 0x3FFF) | (((5000 - 1) & 0x3FFF) << 14)
        vp8l_big_payload = b"\x2f" + struct.pack("<I", bits_5000) + b"\x00"
        vp8l_body = b"WEBP" + b"VP8L" + struct.pack("<I", len(vp8l_big_payload)) + vp8l_big_payload
        oversized_vp8l = b"RIFF" + struct.pack("<I", len(vp8l_body)) + vp8l_body

        # 3) Tiny WebP VP8 lossy claiming 5000x5000 = 25 MP
        vp8_big_payload = b"\x00\x00\x00\x9d\x01\x2a" + struct.pack("<HH", 5000, 5000)
        vp8_body = b"WEBP" + b"VP8 " + struct.pack("<I", len(vp8_big_payload)) + vp8_big_payload
        oversized_vp8 = b"RIFF" + struct.pack("<I", len(vp8_body)) + vp8_body

        # 4) Tiny PNG claiming 10000x10000
        ihdr = struct.pack(">IIBBBBB", 10000, 10000, 8, 2, 0, 0, 0)
        oversized_png = b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", zlib.compress(b"\x00")) + _png_chunk(b"IEND", b"")

        # 5) Tiny JPEG SOF0 claiming 5000x5000 = 25 MP
        sof0_big = struct.pack(">BHHB", 8, 5000, 5000, 1) + b"\x01\x11\x00"
        oversized_jpeg = b"\xff\xd8\xff\xc0" + struct.pack(">H", len(sof0_big) + 2) + sof0_big + b"\xff\xd9"

        cases = [
            ("vp8x.webp", "image/webp", oversized_vp8x),
            ("vp8l.webp", "image/webp", oversized_vp8l),
            ("vp8.webp", "image/webp", oversized_vp8),
            ("bomb.png", "image/png", oversized_png),
            ("bomb.jpg", "image/jpeg", oversized_jpeg),
        ]
        user = SimpleNamespace(id=1, role="CUSTOMER")
        with patch.object(files_api.Image, "open", side_effect=AssertionError("Decoder must not be initialized")) as mock_open:
            for filename, content_type, payload in cases:
                with self.subTest(filename=filename):
                    self.assertIsNone(files_api._detect_image_content_type(payload))
                    upload = FakeUploadFile(filename, content_type, [payload])
                    db = MagicMock()
                    with self.assertRaises(HTTPException) as ctx:
                        asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))
                    self.assertEqual(ctx.exception.status_code, 415)
            mock_open.assert_not_called()

    def test_sanitize_original_filename_truncates_and_strips_traversal(self):
        long_name = "..\\..\\dir/" + ("a" * 300) + ".png"
        sanitized = files_api._sanitize_original_filename(long_name, "fallback.png")
        self.assertLessEqual(len(sanitized), 255)
        self.assertTrue(sanitized.endswith(".png"))
        self.assertNotIn("/", sanitized)
        self.assertNotIn("\\", sanitized)
        self.assertNotIn("..", sanitized)

        ctrl_name = "id\x00\r\ncard.jpg"
        self.assertEqual(
            files_api._sanitize_original_filename(ctrl_name, "fallback.jpg"),
            "idcard.jpg",
        )

    def test_upload_file_stops_reading_when_over_limit(self):
        chunk = b"A" * (files_api.UPLOAD_CHUNK_SIZE)
        # 12 chunks of 1 MiB > 10 MiB limit; should stop on chunk 11 without reading chunk 12.
        upload = FakeUploadFile("huge.jpg", "image/jpeg", [chunk] * 12)
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")

        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))

        self.assertEqual(ctx.exception.status_code, 413)
        self.assertEqual(upload.read_calls, 11)

    def test_upload_file_rejects_spoofed_content_type(self):
        upload = FakeUploadFile("evil.png", "image/png", [b"<script>alert(1)</script>"])
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")

        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))

        self.assertEqual(ctx.exception.status_code, 415)
        db.commit.assert_not_called()

    def test_upload_file_rejects_animated_webp_and_apng(self):
        cases = [
            ("anim.webp", "image/webp", _make_animated_image("WEBP")),
            ("anim.png", "image/png", _make_animated_image("PNG")),
        ]
        user = SimpleNamespace(id=1, role="CUSTOMER")
        for filename, content_type, payload in cases:
            with self.subTest(filename=filename):
                upload = FakeUploadFile(filename, content_type, [payload])
                db = MagicMock()
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))
                self.assertEqual(ctx.exception.status_code, 415)
                db.commit.assert_not_called()

    def test_upload_file_cleans_up_partial_file_on_disk_write_error(self):
        png_bytes = _make_valid_png()
        upload = FakeUploadFile("valid.png", "image/png", [png_bytes])
        db = MagicMock()
        user = SimpleNamespace(id=1, role="CUSTOMER")

        def fail_mid_write(path: Path, data: bytearray) -> None:
            path.write_bytes(bytes(data[:10]))
            raise OSError("No space left on device")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with (
                patch.object(files_service, "UPLOAD_DIR", tmp_dir),
                patch.object(files_service, "_write_bytes_to_path", side_effect=fail_mid_write),
            ):
                with self.assertRaises(OSError):
                    asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))
            self.assertEqual(list(tmp_dir.iterdir()), [])
        db.commit.assert_not_called()
        db.rollback.assert_called_once()

    def test_upload_file_cleans_up_disk_on_db_error(self):
        png_bytes = _make_valid_png()
        upload = FakeUploadFile("valid.png", "image/png", [png_bytes])
        db = MagicMock()
        db.commit.side_effect = RuntimeError("db down")
        user = SimpleNamespace(id=1, role="CUSTOMER")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with patch.object(files_service, "UPLOAD_DIR", tmp_dir):
                with self.assertRaises(RuntimeError):
                    asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))
            self.assertEqual(list(tmp_dir.iterdir()), [])
        db.rollback.assert_called_once()

    def test_upload_file_preserves_disk_file_when_refresh_fails_after_commit(self):
        png_bytes = _make_valid_png()
        upload = FakeUploadFile("valid.png", "image/png", [png_bytes])
        db = MagicMock()
        db.refresh.side_effect = RuntimeError("post-commit read failure")
        user = SimpleNamespace(id=1, role="CUSTOMER")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with patch.object(files_service, "UPLOAD_DIR", tmp_dir):
                with self.assertRaises(RuntimeError):
                    asyncio.run(files_api.upload_file(request=_make_fake_request(), file=upload, current_user=user, db=db))
            remaining = list(tmp_dir.iterdir())
            self.assertEqual(len(remaining), 1)
            self.assertEqual(remaining[0].read_bytes(), png_bytes)
        db.commit.assert_called_once()
        db.rollback.assert_not_called()

    def test_http_upload_rejects_oversized_request_when_app_is_mounted(self):
        outer = FastAPI()
        outer.mount("/evride", app)
        client = TestClient(outer)

        # Oversized Content-Length through mounted prefix must be rejected by middleware (413)
        resp = client.post(
            "/evride/api/v1/files/upload",
            headers={
                "Content-Type": "multipart/form-data; boundary=testboundary",
                "Content-Length": str(files_api.MAX_UPLOAD_REQUEST_BYTES + 1),
            },
            content=b"short-body-never-spooled",
        )
        self.assertEqual(resp.status_code, 413)
        self.assertEqual(resp.json()["error"]["code"], "FILE_TOO_LARGE")

        # Chunked oversized stream through mounted prefix must also be rejected (413)
        def oversized_stream():
            yield b"--bound\r\nContent-Disposition: form-data; name=\"file\"; filename=\"big.png\"\r\nContent-Type: image/png\r\n\r\n"
            block = b"X" * (1024 * 1024)
            for _ in range(12):
                yield block
            yield b"\r\n--bound--\r\n"

        fake_user = SimpleNamespace(id=1, role="CUSTOMER")
        fake_db = MagicMock()
        app.dependency_overrides[get_current_user] = lambda: fake_user
        app.dependency_overrides[get_db] = lambda: fake_db
        try:
            resp_chunked = client.post(
                "/evride/api/v1/files/upload",
                headers={"Content-Type": "multipart/form-data; boundary=bound"},
                content=oversized_stream(),
            )
        finally:
            app.dependency_overrides.pop(get_current_user, None)
            app.dependency_overrides.pop(get_db, None)

        self.assertEqual(resp_chunked.status_code, 413)
        self.assertEqual(resp_chunked.json()["error"]["code"], "FILE_TOO_LARGE")

    def test_http_upload_rejects_oversized_content_length_before_multipart_spool(self):
        client = TestClient(app)
        oversized_len = str(files_api.MAX_UPLOAD_REQUEST_BYTES + 1)
        resp = client.post(
            "/api/v1/files/upload",
            headers={
                "Content-Type": "multipart/form-data; boundary=testboundary",
                "Content-Length": oversized_len,
            },
            content=b"short-body-never-spooled",
        )
        self.assertEqual(resp.status_code, 413)
        self.assertEqual(resp.json()["error"]["code"], "FILE_TOO_LARGE")

    def test_http_upload_rejects_oversized_chunked_stream_during_ingestion(self):
        def oversized_stream():
            yield b"--bound\r\nContent-Disposition: form-data; name=\"file\"; filename=\"big.png\"\r\nContent-Type: image/png\r\n\r\n"
            block = b"X" * (1024 * 1024)
            for _ in range(12):
                yield block
            yield b"\r\n--bound--\r\n"

        fake_user = SimpleNamespace(id=1, role="CUSTOMER")
        fake_db = MagicMock()
        app.dependency_overrides[get_current_user] = lambda: fake_user
        app.dependency_overrides[get_db] = lambda: fake_db
        try:
            client = TestClient(app)
            resp = client.post(
                "/api/v1/files/upload",
                headers={"Content-Type": "multipart/form-data; boundary=bound"},
                content=oversized_stream(),
            )
        finally:
            app.dependency_overrides.pop(get_current_user, None)
            app.dependency_overrides.pop(get_db, None)

        self.assertEqual(resp.status_code, 413)
        self.assertEqual(resp.json()["error"]["code"], "FILE_TOO_LARGE")

    def test_asgi_upload_middleware_stops_reading_chunked_stream_early(self):
        chunks_read = 0
        sent_messages: list[dict] = []

        async def inner_app(scope, receive, send):
            while True:
                msg = await receive()
                if not msg.get("more_body", False):
                    break

        middleware = files_api.UploadSizeLimitMiddleware(inner_app)
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/files/upload",
            "headers": [(b"content-type", b"multipart/form-data; boundary=bound")],
        }

        async def receive():
            nonlocal chunks_read
            chunks_read += 1
            return {
                "type": "http.request",
                "body": b"X" * (1024 * 1024),
                "more_body": chunks_read < 20,
            }

        async def send(message):
            sent_messages.append(message)

        asyncio.run(middleware(scope, receive, send))

        self.assertEqual(chunks_read, 11)
        start_msg = next(m for m in sent_messages if m["type"] == "http.response.start")
        self.assertEqual(start_msg["status"], 413)

    def test_http_upload_rejects_file_just_over_10mib_through_route(self):
        fake_user = SimpleNamespace(id=1, role="CUSTOMER")
        fake_db = MagicMock()
        app.dependency_overrides[get_current_user] = lambda: fake_user
        app.dependency_overrides[get_db] = lambda: fake_db
        try:
            client = TestClient(app)
            payload = b"\x89PNG\r\n\x1a\n" + (b"0" * (files_api.MAX_FILE_SIZE - 7))
            self.assertEqual(len(payload), files_api.MAX_FILE_SIZE + 1)
            resp = client.post(
                "/api/v1/files/upload",
                files={"file": ("too_big.png", payload, "image/png")},
            )
        finally:
            app.dependency_overrides.pop(get_current_user, None)
            app.dependency_overrides.pop(get_db, None)

        self.assertEqual(resp.status_code, 413)
        self.assertEqual(resp.json()["error"]["code"], "FILE_TOO_LARGE")

    def test_download_file_blocks_customer_from_alert_ticket_attachment(self):
        stored = SimpleNamespace(
            id=50,
            uploaded_by=99,  # uploaded by staff
            object_key="uploads/alert.png",
            content_type="image/png",
            original_filename="alert.png",
        )
        attachment = SimpleNamespace(
            file_id=50, user_document_id=None, support_ticket_id=77
        )
        alert_ticket = SimpleNamespace(id=77, rental_id=88, check_cycle=1)
        rental = SimpleNamespace(id=88, customer_id=1)

        db = MagicMock()
        db.scalars.return_value.first.return_value = attachment

        def fake_get(model, pk):
            if model is StoredFile:
                return stored
            if model is SupportTicket:
                return alert_ticket
            if model is Rental:
                return rental
            return None

        db.get.side_effect = fake_get
        customer = SimpleNamespace(id=1, role="CUSTOMER")

        with self.assertRaises(HTTPException) as ctx:
            files_api.download_file(50, current_user=customer, db=db)

        self.assertEqual(ctx.exception.status_code, 404)

    def test_download_file_allows_normal_ticket_and_sets_nosniff_header(self):
        with tempfile.TemporaryDirectory() as tmp:
            backend_dir = Path(tmp)
            upload_dir = backend_dir / "uploads"
            upload_dir.mkdir()
            img_path = upload_dir / "evidence.png"
            img_path.write_bytes(b"\x89PNG\r\n\x1a\n")

            stored = SimpleNamespace(
                id=51,
                uploaded_by=99,
                object_key="uploads/evidence.png",
                content_type="image/png",
                original_filename="evidence.png",
            )
            attachment = SimpleNamespace(
                file_id=51, user_document_id=None, support_ticket_id=78
            )
            normal_ticket = SimpleNamespace(id=78, rental_id=88, check_cycle=None)
            rental = SimpleNamespace(id=88, customer_id=1)

            db = MagicMock()
            db.scalars.return_value.first.return_value = attachment

            def fake_get(model, pk):
                if model is StoredFile:
                    return stored
                if model is SupportTicket:
                    return normal_ticket
                if model is Rental:
                    return rental
                return None

            db.get.side_effect = fake_get
            customer = SimpleNamespace(id=1, role="CUSTOMER")

            with (
                patch.object(files_service, "BACKEND_DIR", backend_dir),
                patch.object(files_service, "UPLOAD_DIR", upload_dir),
            ):
                resp = files_api.download_file(51, current_user=customer, db=db)

            self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(resp.headers.get("cache-control"), "private, no-store")


class PasswordPolicySecurityTests(unittest.TestCase):
    def test_rejects_passwords_over_72_utf8_bytes(self):
        ascii_73 = "Abcd1234" * 9 + "!"  # 73 bytes
        utf8_74 = "á" * 37  # 37 chars, 74 UTF-8 bytes
        for pwd in (ascii_73, utf8_74):
            with self.assertRaises(ValidationError):
                RegisterRequest(name="Alice", email="alice@example.com", password=pwd)
            with self.assertRaises(ValidationError):
                CreateStaffRequest(
                    name="Staff", email="staff@example.com", password=pwd, role="STAFF"
                )
            with self.assertRaises(ValidationError):
                ChangePasswordRequest(current_password="Old-password-2026", new_password=pwd)

    def test_accepts_valid_72_byte_password_and_hashes_with_bcrypt(self):
        ascii_72 = "Abcd1234" * 9  # exactly 72 bytes
        req = RegisterRequest(name="Alice", email="alice@example.com", password=ascii_72)
        hashed = hash_password(req.password)
        self.assertTrue(hashed.startswith("$2"))

    def test_rejects_weak_and_whitespace_only_passwords(self):
        for weak in ("123456789012", "aaaaaaaaaaaa", "            ", "password1234"):
            with self.assertRaises(ValidationError):
                RegisterRequest(name="Alice", email="alice@example.com", password=weak)

    def test_change_password_schema_rejects_same_password(self):
        with self.assertRaises(ValidationError):
            ChangePasswordRequest(
                current_password="Test-password-2026",
                new_password="Test-password-2026",
            )

    def test_change_session_password_service_rejects_same_password(self):
        sid = uuid4()
        pwd = "Test-password-2026"
        fake_user = SimpleNamespace(id=1, status="ACTIVE", password=hash_password(pwd))
        fake_session = SimpleNamespace(
            id=sid, user_id=1, revoked_at=None, expires_at=auth_sessions.now() + auth_sessions.timedelta(days=1)
        )

        with (
            patch.object(auth_sessions, "transaction", side_effect=lambda op: op(MagicMock())),
            patch.object(auth_sessions, "lock_users", return_value={1: fake_user}),
            patch.object(auth_sessions, "lock_sessions", return_value=[fake_session]),
        ):
            with self.assertRaises(HTTPException) as ctx:
                auth_sessions.change_session_password(1, sid, pwd, pwd)

        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.detail["code"], "VALIDATION_ERROR")


if __name__ == "__main__":
    unittest.main()
