"""Unit tests cho Redis Bloom Filter + Redis Rate Limiter (LoginGuard)."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi import HTTPException
from redis.exceptions import ConnectionError as RedisConnectionError

from app.core.login_guard import LoginGuard, RedisBloomFilter, RedisLoginRateLimiter


class FakePipeline:
    def __init__(self, store: FakeRedis) -> None:
        self._store = store
        self._ops: list[tuple[str, tuple]] = []

    def setbit(self, key: str, offset: int, value: int):
        self._ops.append(("setbit", (key, offset, value)))
        return self

    def getbit(self, key: str, offset: int):
        self._ops.append(("getbit", (key, offset)))
        return self

    def get(self, key: str):
        self._ops.append(("get", (key,)))
        return self

    def set(self, key: str, value):
        self._ops.append(("set", (key, value)))
        return self

    def ttl(self, key: str):
        self._ops.append(("ttl", (key,)))
        return self

    def incr(self, key: str):
        self._ops.append(("incr", (key,)))
        return self

    def expire(self, key: str, seconds: int):
        self._ops.append(("expire", (key, seconds)))
        return self

    def rename(self, src: str, dst: str):
        self._ops.append(("rename", (src, dst)))
        return self

    def execute(self):
        out = []
        for name, args in self._ops:
            out.append(getattr(self._store, name)(*args))
        self._ops.clear()
        return out


class FakeRedis:
    """Mô phỏng các lệnh Redis chuẩn (Bitmap, String, Counter, TTL, Rename) trên RAM."""

    def __init__(self) -> None:
        self.data: dict[str, object] = {}
        self.expires_at: dict[str, float] = {}
        self.now = 1_000_000.0

    def advance(self, seconds: float) -> None:
        self.now += seconds

    def _purge_if_expired(self, key: str) -> None:
        exp = self.expires_at.get(key)
        if exp is not None and self.now >= exp:
            self.data.pop(key, None)
            self.expires_at.pop(key, None)

    def pipeline(self, transaction: bool = True) -> FakePipeline:
        return FakePipeline(self)

    def setbit(self, key: str, offset: int, value: int) -> int:
        self._purge_if_expired(key)
        bits = self.data.setdefault(key, set())
        if not isinstance(bits, set):
            bits = set()
            self.data[key] = bits
        prev = 1 if offset in bits else 0
        if value:
            bits.add(offset)
        else:
            bits.discard(offset)
        return prev

    def getbit(self, key: str, offset: int) -> int:
        self._purge_if_expired(key)
        bits = self.data.get(key)
        if not isinstance(bits, set):
            return 0
        return 1 if offset in bits else 0

    def get(self, key: str):
        self._purge_if_expired(key)
        val = self.data.get(key)
        if isinstance(val, str):
            return val.encode("utf-8")
        if isinstance(val, int):
            return str(val).encode("utf-8")
        return val

    def set(self, key: str, value) -> bool:
        self.data[key] = value
        self.expires_at.pop(key, None)
        return True

    def incr(self, key: str) -> int:
        self._purge_if_expired(key)
        current = int(self.data.get(key, 0)) + 1
        self.data[key] = current
        return current

    def expire(self, key: str, seconds: int) -> bool:
        self._purge_if_expired(key)
        if key not in self.data:
            return False
        self.expires_at[key] = self.now + seconds
        return True

    def ttl(self, key: str) -> int:
        self._purge_if_expired(key)
        if key not in self.data:
            return -2
        exp = self.expires_at.get(key)
        if exp is None:
            return -1
        return max(0, int(exp - self.now))

    def delete(self, key: str) -> int:
        existed = key in self.data
        self.data.pop(key, None)
        self.expires_at.pop(key, None)
        return 1 if existed else 0

    def rename(self, src: str, dst: str) -> bool:
        if src not in self.data:
            raise KeyError(f"no such key: {src}")
        self.data[dst] = self.data.pop(src)
        if src in self.expires_at:
            self.expires_at[dst] = self.expires_at.pop(src)
        else:
            self.expires_at.pop(dst, None)
        return True


class BrokenRedis:
    """Giả lập Redis mất kết nối để kiểm tra chế độ fail-open."""

    def pipeline(self, transaction: bool = True):
        raise RedisConnectionError("Redis unavailable")

    def delete(self, key: str):
        raise RedisConnectionError("Redis unavailable")


class RedisLoginGuardTests(unittest.TestCase):
    def test_bloom_filter_zero_false_negatives_and_atomic_rebuild(self):
        fake = FakeRedis()
        bloom = RedisBloomFilter(fake, capacity=1000, error_rate=0.01)

        # Trước khi rebuild/warm-up -> trả None (chưa sẵn sàng, không được chặn user).
        self.assertIsNone(bloom.might_contain("alice@evride.vn"))

        seeded = [f"user{i}@evride.vn" for i in range(200)]
        count = bloom.rebuild(seeded)
        self.assertEqual(count, 200)

        # 0% false negative: toàn bộ email đã nạp (kể cả khác hoa/thường, khoảng trắng) phải khớp.
        for email in seeded:
            self.assertTrue(bloom.might_contain(f"  {email.upper()}  "))

        # Email lạ phần lớn bị loại ngay (tỷ lệ false positive ~1%).
        unknowns = [f"ghost{i}@unknown.test" for i in range(200)]
        false_positives = sum(1 for e in unknowns if bloom.might_contain(e) is True)
        self.assertLess(false_positives, 15)

        # Thêm email mới sau khi đăng ký -> nhận ngay.
        bloom.add("newbie@evride.vn")
        self.assertTrue(bloom.might_contain("newbie@evride.vn"))

    def test_bloom_rebuild_with_empty_db_marks_ready_safely(self):
        fake = FakeRedis()
        bloom = RedisBloomFilter(fake, capacity=100, error_rate=0.01)
        self.assertEqual(bloom.rebuild([]), 0)
        self.assertFalse(bloom.might_contain("nobody@evride.vn"))

    def test_bloom_keys_are_namespaced_by_dimensions(self):
        fake = FakeRedis()
        small = RedisBloomFilter(fake, capacity=100_000, error_rate=0.01)
        large = RedisBloomFilter(fake, capacity=1_000_000, error_rate=0.01)
        self.assertNotEqual(small.key, large.key)
        self.assertEqual(large.bit_size, 9_585_059)
        self.assertEqual(large.hash_count, 7)

        small.rebuild(["alice@evride.vn"])
        # Instance cấu hình 1M chưa rebuild nên fail-open (None), không đọc nhầm bit của 100k.
        self.assertIsNone(large.might_contain("alice@evride.vn"))

    def test_rate_limiter_blocks_after_max_attempts_and_resets_on_success(self):
        fake = FakeRedis()
        limiter = RedisLoginRateLimiter(
            fake, max_attempts=3, ip_max_attempts=5, window_seconds=60
        )

        for _ in range(3):
            allowed, retry = limiter.check("1.2.3.4", "alice@evride.vn")
            self.assertTrue(allowed)
            self.assertEqual(retry, 0)
            limiter.record_failure("1.2.3.4", "alice@evride.vn")

        allowed, retry = limiter.check("1.2.3.4", "alice@evride.vn")
        self.assertFalse(allowed)
        self.assertGreaterEqual(retry, 1)

        # Hết cửa sổ TTL -> cho phép lại.
        fake.advance(61)
        allowed, _ = limiter.check("1.2.3.4", "alice@evride.vn")
        self.assertTrue(allowed)

        # Reset pair sau đăng nhập thành công.
        limiter.record_failure("1.2.3.4", "alice@evride.vn")
        limiter.record_failure("1.2.3.4", "alice@evride.vn")
        limiter.reset_pair("1.2.3.4", "alice@evride.vn")
        for _ in range(3):
            allowed, _ = limiter.check("1.2.3.4", "alice@evride.vn")
            self.assertTrue(allowed)
            limiter.record_failure("1.2.3.4", "alice@evride.vn")

    def test_login_guard_bloom_miss_runs_dummy_bcrypt_and_counts_towards_rate_limit(self):
        fake = FakeRedis()
        guard = LoginGuard(
            fake, capacity=1000, error_rate=0.01, max_attempts=2, ip_max_attempts=10, window_seconds=60
        )
        guard.bloom.rebuild(["real@evride.vn"])

        # Email thật -> vượt qua bước check_before_db (để đi xuống PostgreSQL).
        guard.check_before_db("real@evride.vn", "secret123", "10.0.0.1")

        # Email rác -> bị Bloom Filter chặn sớm (401), có chạy dummy verify_password.
        with patch("app.core.login_guard.verify_password", return_value=False) as mock_verify:
            for _ in range(2):
                with self.assertRaises(HTTPException) as ctx:
                    guard.check_before_db("definitely-missing-xyz@evride.vn", "wrong", "10.0.0.1")
                self.assertEqual(ctx.exception.status_code, 401)
                self.assertEqual(ctx.exception.detail["code"], "INVALID_CREDENTIALS")
            self.assertEqual(mock_verify.call_count, 2)

        # Lần thứ 3 -> bị Rate Limiter chặn 429 RATE_LIMITED kèm Retry-After.
        with self.assertRaises(HTTPException) as ctx:
            guard.check_before_db("definitely-missing-xyz@evride.vn", "wrong", "10.0.0.1")
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.detail["code"], "RATE_LIMITED")
        self.assertIn("Retry-After", ctx.exception.headers)

    def test_login_guard_fail_open_when_redis_is_down(self):
        guard = LoginGuard(BrokenRedis())
        # Không bao giờ ném 500 hay khóa người dùng khi Redis sập.
        guard.check_before_db("alice@evride.vn", "pw", "127.0.0.1")
        guard.record_failed_login("alice@evride.vn", "127.0.0.1")
        guard.record_successful_login("alice@evride.vn", "127.0.0.1")
        guard.register_email("new@evride.vn")

    def test_login_guard_disabled_when_no_client(self):
        guard = LoginGuard(None)
        self.assertFalse(guard.enabled)
        guard.check_before_db("alice@evride.vn", "pw", "127.0.0.1")
        self.assertIsNone(guard.sync_from_db(lambda: None))


if __name__ == "__main__":
    unittest.main()
