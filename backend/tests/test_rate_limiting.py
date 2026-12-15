"""Unit tests cho PT-05: Atomic Redis Rate Limiter, LoginGuard hardening & Endpoint rate limits."""

from __future__ import annotations

import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError
from redis.exceptions import ConnectionError as RedisConnectionError

from app.core.login_guard import (
    LoginGuard,
    RedisLoginRateLimiter,
    build_login_guard_from_env,
)
from app.core.rate_limit import (
    ATOMIC_INCR_EXPIRE_LUA,
    EndpointRateLimiter,
    InMemoryRateLimiter,
    client_ip,
    enforce_user_rate_limit,
    make_ip_rate_limit_dependency,
)
from app.schemas.auth import ChangePasswordRequest, LoginRequest
from tests.test_login_guard import BrokenRedis, FakeRedis


class FakeRedisWithLua(FakeRedis):
    """FakeRedis hỗ trợ lệnh EVAL để xác minh đường chạy Lua nguyên tử."""

    def __init__(self) -> None:
        super().__init__()
        self.eval_calls: list[tuple[str, int, tuple]] = []

    def eval(self, script: str, numkeys: int, *keys_and_args):
        self.eval_calls.append((script, numkeys, keys_and_args))
        assert script == ATOMIC_INCR_EXPIRE_LUA
        assert numkeys == 1
        key = str(keys_and_args[0])
        window = int(keys_and_args[1])
        count = self.incr(key)
        ttl = self.ttl(key)
        if count == 1 or ttl < 0:
            self.expire(key, window)
            ttl = window
        return [count, ttl]


class FlakyAddRedis(FakeRedis):
    """Giả lập Redis lỗi đúng lúc thêm email mới (register_email) rồi phục hồi."""

    def __init__(self) -> None:
        super().__init__()
        self.fail_setbit = False

    def setbit(self, key: str, offset: int, value: int) -> int:
        if self.fail_setbit:
            raise RedisConnectionError("Transient Redis write failure")
        return super().setbit(key, offset, value)


class FakeRequest:
    def __init__(self, ip: str = "203.0.113.10", headers: dict | None = None) -> None:
        self.client = SimpleNamespace(host=ip)
        self.headers = headers or {}


class PT05RateLimitingTests(unittest.TestCase):
    def test_atomic_lua_script_used_for_login_and_endpoint_rate_limit(self):
        fake = FakeRedisWithLua()
        limiter = RedisLoginRateLimiter(
            fake, max_attempts=3, ip_max_attempts=10, email_max_attempts=10, window_seconds=60
        )
        limiter.record_failure("198.51.100.1", "alice@evride.vn")
        # 3 buckets (pair, ip, email) đều chạy qua Lua nguyên tử
        self.assertEqual(len(fake.eval_calls), 3)
        for key in limiter._keys("198.51.100.1", "alice@evride.vn"):
            self.assertGreater(fake.ttl(key), 0)

        ep_limiter = EndpointRateLimiter(fake, enabled=True)
        for _ in range(2):
            ep_limiter.enforce("auth_register", "ip:198.51.100.1", max_requests=2, window_seconds=60)
        with self.assertRaises(HTTPException) as ctx:
            ep_limiter.enforce("auth_register", "ip:198.51.100.1", max_requests=2, window_seconds=60)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")
        self.assertIn("Retry-After", ctx.exception.headers)

    def test_distributed_brute_force_blocked_by_per_email_limit(self):
        fake = FakeRedisWithLua()
        guard = LoginGuard(
            fake,
            capacity=1000,
            error_rate=0.01,
            max_attempts=5,
            ip_max_attempts=20,
            email_max_attempts=4,
            window_seconds=60,
        )
        guard.bloom.rebuild(["manager@evride.vn"])

        # 4 IP khác nhau thử sai cùng 1 email -> chạm ngưỡng email_max_attempts=4
        for idx in range(4):
            ip = f"10.10.0.{idx + 1}"
            guard.check_before_db("manager@evride.vn", "wrong-pw", ip)
            guard.record_failed_login("manager@evride.vn", ip)

        # IP thứ 5 hoàn toàn mới vẫn bị chặn 429 nhờ bucket theo email độc lập
        with self.assertRaises(HTTPException) as ctx:
            guard.check_before_db("manager@evride.vn", "wrong-pw", "10.10.0.99")
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")
        self.assertIn("Retry-After", ctx.exception.headers)

        # Sau khi đăng nhập thành công (hoặc hết cửa sổ) -> reset bucket email
        guard.record_successful_login("manager@evride.vn", "10.10.0.99")
        guard.check_before_db("manager@evride.vn", "correct-pw", "10.10.0.100")

    def test_register_email_redis_error_fails_safe_without_blocking_new_user(self):
        fake = FlakyAddRedis()
        guard = LoginGuard(fake, capacity=1000, error_rate=0.01, max_attempts=5)
        guard.bloom.rebuild(["existing@evride.vn"])

        # Redis lỗi đúng lúc thêm email mới
        fake.fail_setbit = True
        guard.register_email("brandnew@evride.vn")
        self.assertTrue(guard._bloom_dirty)

        # Redis phục hồi nhưng email chưa nằm trong bitmap -> KHÔNG được trả 401 oan
        fake.fail_setbit = False
        guard.check_before_db("brandnew@evride.vn", "ValidPassword123!", "10.0.0.1")

        # Sau khi sync lại từ DB -> cờ dirty được xóa và Bloom hoạt động lại bình thường
        class _DummySession:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def scalars(self, _stmt):
                return SimpleNamespace(all=lambda: ["existing@evride.vn", "brandnew@evride.vn"])

        count = guard.sync_from_db(_DummySession)
        self.assertEqual(count, 2)
        self.assertFalse(guard._bloom_dirty)
        self.assertTrue(guard.bloom.might_contain("brandnew@evride.vn"))

    def test_login_guard_falls_back_to_in_memory_rate_limiter_when_redis_is_down(self):
        now = [100.0]
        fallback = InMemoryRateLimiter(max_keys=128, clock=lambda: now[0])
        guard = LoginGuard(
            BrokenRedis(),
            max_attempts=2,
            ip_max_attempts=10,
            email_max_attempts=10,
            window_seconds=60,
            fallback_limiter=fallback,
        )

        # Redis sập nhưng vẫn phải chặn sau 2 lần sai bằng RAM fallback!
        for _ in range(2):
            guard.check_before_db("alice@evride.vn", "wrong", "192.0.2.5")
            guard.record_failed_login("alice@evride.vn", "192.0.2.5")

        with self.assertRaises(HTTPException) as ctx:
            guard.check_before_db("alice@evride.vn", "wrong", "192.0.2.5")
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")

        # Hết 60 giây -> mở lại
        now[0] += 61.0
        guard.check_before_db("alice@evride.vn", "wrong", "192.0.2.5")

    def test_in_memory_rate_limiter_respects_max_keys_bound(self):
        now = [10.0]
        mem = InMemoryRateLimiter(max_keys=64, clock=lambda: now[0])
        for i in range(200):
            mem.increment(f"k:{i}", 60)
        self.assertLessEqual(len(mem._entries), 64)

    def test_production_env_requires_redis_unless_explicitly_allowing_memory_fallback(self):
        with patch.dict(
            os.environ,
            {"APP_ENV": "production", "REDIS_URL": "", "ALLOW_IN_MEMORY_RATE_LIMIT": "false"},
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                build_login_guard_from_env()

        with patch.dict(
            os.environ,
            {"APP_ENV": "production", "REDIS_URL": "", "ALLOW_IN_MEMORY_RATE_LIMIT": "true"},
            clear=False,
        ):
            guard = build_login_guard_from_env()
            self.assertFalse(guard.enabled)
            self.assertTrue(guard.rate_limit_enabled)

    def test_ip_and_user_endpoint_rate_limit_dependencies_fallback_on_redis_error(self):
        limiter = EndpointRateLimiter(BrokenRedis(), enabled=True)
        dep = make_ip_rate_limit_dependency(
            scope="auth_register",
            max_requests=2,
            window_seconds=60,
            limiter_getter=lambda: limiter,
        )
        req = FakeRequest("198.51.100.77")
        dep(req)
        dep(req)
        with self.assertRaises(HTTPException) as ctx:
            dep(req)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")

        for _ in range(2):
            enforce_user_rate_limit(
                req, 42, scope="file_upload", max_requests=2, window_seconds=60, limiter=limiter
            )
        with self.assertRaises(HTTPException) as ctx2:
            enforce_user_rate_limit(
                req, 42, scope="file_upload", max_requests=2, window_seconds=60, limiter=limiter
            )
        self.assertEqual(ctx2.exception.status_code, 429)

    def test_multi_dimension_user_bucket_blocks_rotating_ip(self):
        # B-05: cùng user xoay IP vẫn bị bucket "user" chặn ở ngưỡng.
        limiter = EndpointRateLimiter(None, enabled=True)
        kwargs = dict(
            scope="file_upload", max_requests=2, window_seconds=60, limiter=limiter,
            dimensions=("pair", "user", "ip"),
        )
        enforce_user_rate_limit(FakeRequest("198.51.100.1"), 7, **kwargs)
        enforce_user_rate_limit(FakeRequest("198.51.100.2"), 7, **kwargs)
        with self.assertRaises(HTTPException) as ctx:
            enforce_user_rate_limit(FakeRequest("198.51.100.3"), 7, **kwargs)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")
        self.assertIn("Retry-After", ctx.exception.headers)

    def test_multi_dimension_ip_bucket_blocks_other_users(self):
        # B-05: nhiều user sau cùng IP vẫn bị bucket "ip" chặn ở ngưỡng.
        limiter = EndpointRateLimiter(None, enabled=True)
        kwargs = dict(
            scope="analytics", max_requests=2, window_seconds=60, limiter=limiter,
            dimensions=("pair", "user", "ip"),
        )
        enforce_user_rate_limit(FakeRequest("198.51.100.9"), 1, **kwargs)
        enforce_user_rate_limit(FakeRequest("198.51.100.9"), 2, **kwargs)
        with self.assertRaises(HTTPException) as ctx:
            enforce_user_rate_limit(FakeRequest("198.51.100.9"), 3, **kwargs)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")

    def test_client_ip_ignores_forwarded_for_by_default(self):
        # B-06: mặc định (safe OFF) bỏ qua XFF, dùng socket host như trước.
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TRUST_PROXY_HEADERS", None)
            req = FakeRequest("10.0.0.1", headers={"x-forwarded-for": "203.0.113.99"})
            self.assertEqual(client_ip(req), "10.0.0.1")

    def test_client_ip_honors_forwarded_for_only_when_trusted(self):
        # B-06: bật TRUST_PROXY_HEADERS=true -> lấy entry đầu của XFF; vắng mặt -> socket host.
        with patch.dict(os.environ, {"TRUST_PROXY_HEADERS": "true"}, clear=False):
            req = FakeRequest(
                "10.0.0.1", headers={"x-forwarded-for": "203.0.113.99, 70.41.3.18"}
            )
            self.assertEqual(client_ip(req), "203.0.113.99")
            self.assertEqual(client_ip(FakeRequest("10.0.0.2")), "10.0.0.2")

    def test_password_schemas_reject_oversized_input_for_login_and_change_password(self):
        huge_password = "A" * 129
        with self.assertRaises(ValidationError):
            LoginRequest(email="alice@evride.vn", password=huge_password)
        with self.assertRaises(ValidationError):
            LoginRequest(email="alice@evride.vn", password="")
        with self.assertRaises(ValidationError):
            ChangePasswordRequest(current_password=huge_password, new_password="ValidNewPassword123!")
        with self.assertRaises(ValidationError):
            ChangePasswordRequest(current_password="", new_password="ValidNewPassword123!")

        # Độ dài hợp lệ <= 128 ký tự phải qua bình thường
        valid = LoginRequest(email="alice@evride.vn", password="x" * 128)
        self.assertEqual(len(valid.password), 128)


if __name__ == "__main__":
    unittest.main()
