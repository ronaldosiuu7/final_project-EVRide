"""Bảo vệ luồng đăng nhập bằng Redis Bloom Filter + Redis Rate Limiter + Dummy bcrypt.

Kiến trúc:
1. Redis Rate Limiter (theo cặp IP+email và theo IP): chặn brute-force / credential stuffing
   với mã lỗi 429 RATE_LIMITED kèm header Retry-After.
2. Redis Bloom Filter (dùng chuẩn Redis Bitmap SETBIT/GETBIT với double hashing SHA-256):
   - Nếu email chắc chắn KHÔNG có trong hệ thống -> chạy dummy bcrypt (chống timing attack
     dò email), tăng bộ đếm thất bại và trả 401 ngay mà không chạm PostgreSQL.
   - Nếu email có thể có -> đi tiếp xuống PostgreSQL + bcrypt xác thực chính xác.
3. Fail-open an toàn: nếu chưa cấu hình REDIS_URL, Redis đang khởi động lại (chưa warm-up),
   hoặc Redis tạm gián đoạn -> tự động fallback về PostgreSQL để không chặn nhầm người dùng.
"""

from __future__ import annotations

import hashlib
import logging
import math
import os
from collections.abc import Iterable
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.core.dependencies import problem
from app.core.rate_limit import (
    InMemoryRateLimiter,
    atomic_redis_incr,
    endpoint_rate_limiter,
)
from app.core.security import hash_password, verify_password
from app.models import User

try:
    import redis
    from redis.exceptions import RedisError
except ImportError:  # pragma: no cover - fallback nếu chưa cài gói redis
    redis = None

    class RedisError(Exception):
        pass


logger = logging.getLogger(__name__)

# Hash bcrypt giả khởi tạo 1 lần để cân bằng thời gian phản hồi khi Bloom Filter loại sớm
# (chống timing attack dò xem email đã tồn tại trong hệ thống hay chưa).
DUMMY_PASSWORD_HASH = hash_password("evride-dummy-timing-guard-password")


def normalize_email(email: str) -> str:
    return email.strip().lower()


def _hash_key_part(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:24]


def _int_env(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value < minimum:
        raise RuntimeError(f"Biến môi trường {name} phải >= {minimum}")
    return value


def _float_env(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = float(raw)
    if not (0.0 < value < 1.0):
        raise RuntimeError(f"Biến môi trường {name} phải nằm trong khoảng (0, 1)")
    return value


class RedisBloomFilter:
    """Bloom Filter lưu trên Redis Bitmap (chạy được với mọi Redis chuẩn, không cần module ngoài)."""

    def __init__(
        self,
        client,
        *,
        key: str = "evride:bloom:emails",
        capacity: int = 1_000_000,
        error_rate: float = 0.01,
    ) -> None:
        self.client = client
        self.capacity = max(1, int(capacity))
        self.error_rate = float(error_rate)
        # Công thức tối ưu Bloom Filter:
        # m = -n * ln(p) / (ln(2)^2), k = round((m / n) * ln(2))
        ln2 = math.log(2.0)
        self.bit_size = max(
            64,
            math.ceil(-(self.capacity * math.log(self.error_rate)) / (ln2 * ln2)),
        )
        self.hash_count = max(1, round((self.bit_size / self.capacity) * ln2))
        # Gắn bit_size và hash_count vào key để tránh đọc lệch bit khi khác cấu hình.
        self.key = f"{key}:{self.bit_size}:{self.hash_count}"
        self.ready_key = f"{self.key}:ready"

    def bit_offsets(self, item: str) -> list[int]:
        """Sinh k vị trí bit bằng kỹ thuật Kirsch-Mitzenmacher double hashing trên SHA-256."""
        normalized = normalize_email(item)
        digest = hashlib.sha256(normalized.encode("utf-8")).digest()
        h1 = int.from_bytes(digest[:8], "big")
        h2 = int.from_bytes(digest[8:16], "big") | 1  # số lẻ > 0 để tránh chu kỳ thoái hóa
        return [(h1 + i * h2) % self.bit_size for i in range(self.hash_count)]

    def add(self, item: str) -> None:
        offsets = self.bit_offsets(item)
        pipe = self.client.pipeline(transaction=False)
        for offset in offsets:
            pipe.setbit(self.key, offset, 1)
        pipe.execute()

    def might_contain(self, item: str) -> bool | None:
        """Trả về False nếu chắc chắn không tồn tại, True nếu có thể tồn tại, None nếu chưa warm-up."""
        offsets = self.bit_offsets(item)
        pipe = self.client.pipeline(transaction=False)
        pipe.get(self.ready_key)
        for offset in offsets:
            pipe.getbit(self.key, offset)
        results = pipe.execute()
        ready_flag = results[0]
        if ready_flag not in (b"1", "1"):
            return None
        return all(bool(bit) for bit in results[1:])

    def rebuild(self, items: Iterable[str], *, batch_size: int = 500) -> int:
        """Dựng lại toàn bộ Bloom Filter vào key tạm rồi RENAME nguyên tử để không gián đoạn."""
        tmp_key = f"{self.key}:tmp:{uuid4().hex}"
        count = 0
        pipe = self.client.pipeline(transaction=False)
        pending = 0
        try:
            for item in items:
                if not item:
                    continue
                for offset in self.bit_offsets(item):
                    pipe.setbit(tmp_key, offset, 1)
                count += 1
                pending += 1
                if pending >= batch_size:
                    pipe.execute()
                    pipe = self.client.pipeline(transaction=False)
                    pending = 0
            if pending > 0:
                pipe.execute()
            if count == 0:
                # Đảm bảo key tạm tồn tại kể cả khi DB chưa có user nào để RENAME thành công.
                self.client.set(tmp_key, b"\x00")
            swap = self.client.pipeline(transaction=True)
            swap.rename(tmp_key, self.key)
            swap.set(self.ready_key, "1")
            swap.execute()
            return count
        except Exception:
            try:
                self.client.delete(tmp_key)
            except Exception:
                pass
            raise


class RedisLoginRateLimiter:
    """Bộ giới hạn số lần đăng nhập sai theo (IP, email), theo IP và theo email trên Redis."""

    def __init__(
        self,
        client,
        *,
        prefix: str = "evride:rl:login",
        max_attempts: int = 5,
        ip_max_attempts: int = 20,
        email_max_attempts: int = 15,
        window_seconds: int = 60,
    ) -> None:
        self.client = client
        self.prefix = prefix
        self.max_attempts = max(1, int(max_attempts))
        self.ip_max_attempts = max(1, int(ip_max_attempts))
        self.email_max_attempts = max(1, int(email_max_attempts))
        self.window_seconds = max(1, int(window_seconds))

    def _keys(self, ip_address: str | None, email: str) -> tuple[str, str, str]:
        ip = (ip_address or "unknown").strip()
        norm_email = normalize_email(email)
        pair_key = f"{self.prefix}:pair:{_hash_key_part(f'{ip}|{norm_email}')}"
        ip_key = f"{self.prefix}:ip:{_hash_key_part(ip)}"
        email_key = f"{self.prefix}:email:{_hash_key_part(norm_email)}"
        return pair_key, ip_key, email_key

    def check(self, ip_address: str | None, email: str) -> tuple[bool, int]:
        pair_key, ip_key, email_key = self._keys(ip_address, email)
        pipe = self.client.pipeline(transaction=False)
        pipe.get(pair_key)
        pipe.ttl(pair_key)
        pipe.get(ip_key)
        pipe.ttl(ip_key)
        pipe.get(email_key)
        pipe.ttl(email_key)
        pair_raw, pair_ttl, ip_raw, ip_ttl, email_raw, email_ttl = pipe.execute()

        pair_count = int(pair_raw) if pair_raw is not None else 0
        ip_count = int(ip_raw) if ip_raw is not None else 0
        email_count = int(email_raw) if email_raw is not None else 0

        retry_candidates = []
        if pair_count >= self.max_attempts:
            retry_candidates.append(pair_ttl if pair_ttl and pair_ttl > 0 else self.window_seconds)
        if ip_count >= self.ip_max_attempts:
            retry_candidates.append(ip_ttl if ip_ttl and ip_ttl > 0 else self.window_seconds)
        if email_count >= self.email_max_attempts:
            retry_candidates.append(email_ttl if email_ttl and email_ttl > 0 else self.window_seconds)

        if retry_candidates:
            return False, max(1, max(retry_candidates))
        return True, 0

    def record_failure(self, ip_address: str | None, email: str) -> None:
        pair_key, ip_key, email_key = self._keys(ip_address, email)
        atomic_redis_incr(self.client, pair_key, self.window_seconds)
        atomic_redis_incr(self.client, ip_key, self.window_seconds)
        atomic_redis_incr(self.client, email_key, self.window_seconds)

    def reset_pair(self, ip_address: str | None, email: str) -> None:
        pair_key, _, email_key = self._keys(ip_address, email)
        self.client.delete(pair_key)
        self.client.delete(email_key)


class LoginGuard:
    """Điều phối Bloom Filter + Rate Limiter (Redis + fallback RAM) cho luồng login/register."""

    def __init__(
        self,
        redis_client=None,
        *,
        capacity: int = 1_000_000,
        error_rate: float = 0.01,
        max_attempts: int = 5,
        ip_max_attempts: int = 20,
        email_max_attempts: int = 15,
        window_seconds: int = 60,
        enable_fallback: bool | None = None,
        fallback_limiter: InMemoryRateLimiter | None = None,
    ) -> None:
        self.client = redis_client
        self.max_attempts = max(1, int(max_attempts))
        self.ip_max_attempts = max(1, int(ip_max_attempts))
        self.email_max_attempts = max(1, int(email_max_attempts))
        self.window_seconds = max(1, int(window_seconds))
        self._bloom_dirty = False
        self.bloom = (
            RedisBloomFilter(redis_client, capacity=capacity, error_rate=error_rate)
            if redis_client is not None
            else None
        )
        self.rate_limiter = (
            RedisLoginRateLimiter(
                redis_client,
                max_attempts=self.max_attempts,
                ip_max_attempts=self.ip_max_attempts,
                email_max_attempts=self.email_max_attempts,
                window_seconds=self.window_seconds,
            )
            if redis_client is not None
            else None
        )
        use_fallback = (redis_client is not None) if enable_fallback is None else bool(enable_fallback)
        self.fallback_limiter = (
            (fallback_limiter or InMemoryRateLimiter()) if use_fallback else None
        )

    @property
    def enabled(self) -> bool:
        return self.client is not None

    @property
    def rate_limit_enabled(self) -> bool:
        return self.rate_limiter is not None or self.fallback_limiter is not None

    def _fallback_keys(self, ip_address: str | None, email: str) -> tuple[str, str, str]:
        ip = (ip_address or "unknown").strip()
        norm_email = normalize_email(email)
        return (
            f"login:pair:{_hash_key_part(f'{ip}|{norm_email}')}",
            f"login:ip:{_hash_key_part(ip)}",
            f"login:email:{_hash_key_part(norm_email)}",
        )

    def _check_fallback(self, ip_address: str | None, email: str) -> tuple[bool, int]:
        if self.fallback_limiter is None:
            return True, 0
        pair_key, ip_key, email_key = self._fallback_keys(ip_address, email)
        retry_candidates = []
        for key, limit in (
            (pair_key, self.max_attempts),
            (ip_key, self.ip_max_attempts),
            (email_key, self.email_max_attempts),
        ):
            allowed, retry = self.fallback_limiter.check(key, limit)
            if not allowed:
                retry_candidates.append(retry)
        if retry_candidates:
            return False, max(1, max(retry_candidates))
        return True, 0

    def _record_fallback_failure(self, ip_address: str | None, email: str) -> None:
        if self.fallback_limiter is None:
            return
        for key in self._fallback_keys(ip_address, email):
            self.fallback_limiter.increment(key, self.window_seconds)

    def _reset_fallback_pair(self, ip_address: str | None, email: str) -> None:
        if self.fallback_limiter is None:
            return
        pair_key, _, email_key = self._fallback_keys(ip_address, email)
        self.fallback_limiter.reset(pair_key)
        self.fallback_limiter.reset(email_key)

    def check_before_db(
        self, email: str, password: str, ip_address: str | None = None
    ) -> None:
        """Kiểm tra Rate Limit (Redis -> fallback RAM) -> Bloom Filter trước khi truy vấn PostgreSQL."""
        if not self.rate_limit_enabled and self.bloom is None:
            return

        # 1. Rate Limit
        allowed = True
        retry_after = 0
        if self.rate_limiter is not None:
            try:
                allowed, retry_after = self.rate_limiter.check(ip_address, email)
            except RedisError as exc:
                logger.warning(
                    "Redis rate limiter lỗi (%s), chuyển sang fallback RAM.",
                    type(exc).__name__,
                )
                allowed, retry_after = self._check_fallback(ip_address, email)
        elif self.fallback_limiter is not None:
            allowed, retry_after = self._check_fallback(ip_address, email)

        if not allowed:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "RATE_LIMITED",
                    "message": "Bạn đăng nhập sai quá nhiều lần. Vui lòng thử lại sau.",
                },
                headers={"Retry-After": str(retry_after)},
            )

        # 2. Bloom Filter lọc email chắc chắn chưa đăng ký (bỏ qua nếu Bloom chưa đồng bộ sau lỗi ghi)
        if self.bloom is None or self._bloom_dirty:
            return

        try:
            might_exist = self.bloom.might_contain(email)
        except RedisError as exc:
            logger.warning(
                "Redis Bloom Filter lỗi (%s), tạm fallback sang PostgreSQL.",
                type(exc).__name__,
            )
            return

        if might_exist is False:
            # Ghi nhận lần thử thất bại + chạy dummy bcrypt để tránh timing attack dò email.
            self.record_failed_login(email, ip_address)
            try:
                verify_password(password, DUMMY_PASSWORD_HASH)
            except (ValueError, TypeError):
                pass
            raise problem(401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.")

    def record_failed_login(self, email: str, ip_address: str | None = None) -> None:
        if not self.rate_limit_enabled:
            return
        if self.rate_limiter is not None:
            try:
                self.rate_limiter.record_failure(ip_address, email)
                return
            except RedisError as exc:
                logger.warning(
                    "Không ghi được lỗi đăng nhập lên Redis (%s), ghi vào fallback RAM.",
                    type(exc).__name__,
                )
        self._record_fallback_failure(ip_address, email)

    def record_successful_login(self, email: str, ip_address: str | None = None) -> None:
        self._reset_fallback_pair(ip_address, email)
        if not self.enabled:
            return
        try:
            self.rate_limiter.reset_pair(ip_address, email)
            # Tự đồng bộ lại email vào Bloom Filter nếu tài khoản được seed trực tiếp vào DB.
            self.bloom.add(email)
        except RedisError as exc:
            logger.warning(
                "Không cập nhật được trạng thái login thành công trên Redis (%s).",
                type(exc).__name__,
            )

    def register_email(self, email: str) -> None:
        if not self.enabled:
            return
        try:
            self.bloom.add(email)
        except RedisError as exc:
            # Fail-safe: không để Bloom Filter cũ trả False (401 oan) cho email vừa đăng ký.
            self._bloom_dirty = True
            logger.warning(
                "Không thêm được email mới vào Redis Bloom Filter (%s); tạm tắt lọc âm tính tới lần đồng bộ kế tiếp.",
                type(exc).__name__,
            )
            try:
                self.client.delete(self.bloom.ready_key)
            except RedisError:
                pass

    def sync_from_db(self, session_factory) -> int | None:
        """Nạp toàn bộ User.email từ PostgreSQL vào Redis Bloom Filter khi khởi động."""
        if not self.enabled:
            return None
        try:
            with session_factory() as db:
                emails = db.scalars(select(User.email)).all()
            count = self.bloom.rebuild(emails)
            self._bloom_dirty = False
            logger.info("Đã đồng bộ %d email vào Redis Bloom Filter.", count)
            return count
        except Exception as exc:
            logger.warning(
                "Không thể đồng bộ Redis Bloom Filter lúc khởi động (fail-open): %s",
                type(exc).__name__,
            )
            return None


def build_login_guard_from_env() -> LoginGuard:
    app_env = os.getenv("APP_ENV", "development").strip().lower()
    redis_url = os.getenv("REDIS_URL", "").strip()
    max_attempts = _int_env("LOGIN_RATE_LIMIT_MAX_ATTEMPTS", 5, minimum=1)
    ip_max_attempts = _int_env("LOGIN_IP_RATE_LIMIT_MAX_ATTEMPTS", 20, minimum=1)
    email_max_attempts = _int_env("LOGIN_EMAIL_RATE_LIMIT_MAX_ATTEMPTS", 15, minimum=1)
    window_seconds = _int_env("LOGIN_RATE_LIMIT_WINDOW_SECONDS", 60, minimum=1)

    if app_env == "test":
        return LoginGuard(None, enable_fallback=False)

    if not redis_url:
        if app_env == "production":
            allow_memory = os.getenv("ALLOW_IN_MEMORY_RATE_LIMIT", "").strip().lower() in {
                "1", "true", "yes"
            }
            if not allow_memory:
                raise RuntimeError(
                    "Production bắt buộc cấu hình REDIS_URL cho Rate Limiter "
                    "(hoặc đặt ALLOW_IN_MEMORY_RATE_LIMIT=true cho triển khai 1 worker)."
                )
            logger.warning(
                "Production đang chạy Rate Limiter bằng RAM nội bộ (ALLOW_IN_MEMORY_RATE_LIMIT=true)."
            )
        else:
            logger.info("REDIS_URL chưa cấu hình; sử dụng Rate Limiter RAM nội bộ cho môi trường %s.", app_env)
        return LoginGuard(
            None,
            max_attempts=max_attempts,
            ip_max_attempts=ip_max_attempts,
            email_max_attempts=email_max_attempts,
            window_seconds=window_seconds,
            enable_fallback=True,
        )

    if redis is None:
        if app_env == "production":
            raise RuntimeError("REDIS_URL đã cấu hình nhưng thiếu gói 'redis' trong môi trường production.")
        logger.warning("REDIS_URL đã cấu hình nhưng chưa cài gói 'redis'; dùng fallback Rate Limiter RAM.")
        return LoginGuard(
            None,
            max_attempts=max_attempts,
            ip_max_attempts=ip_max_attempts,
            email_max_attempts=email_max_attempts,
            window_seconds=window_seconds,
            enable_fallback=True,
        )

    client = redis.Redis.from_url(
        redis_url,
        socket_connect_timeout=1.0,
        socket_timeout=1.0,
        decode_responses=False,
    )
    endpoint_rate_limiter.client = client
    return LoginGuard(
        client,
        capacity=_int_env("LOGIN_BLOOM_CAPACITY", 1_000_000, minimum=64),
        error_rate=_float_env("LOGIN_BLOOM_ERROR_RATE", 0.01),
        max_attempts=max_attempts,
        ip_max_attempts=ip_max_attempts,
        email_max_attempts=email_max_attempts,
        window_seconds=window_seconds,
        enable_fallback=True,
    )


login_guard = build_login_guard_from_env()
