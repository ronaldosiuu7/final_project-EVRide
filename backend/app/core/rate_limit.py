"""Bộ giới hạn tần suất (Rate Limiter) dùng chung cho các endpoint nhạy cảm của EVRide.

Thiết kế:
1. Ưu tiên Redis với Lua script nguyên tử (INCR + EXPIRE trong một thao tác duy nhất),
   tránh race condition mất TTL khi tiến trình sập giữa hai lệnh.
2. Fallback tự động sang bộ đếm trong RAM (InMemoryRateLimiter có giới hạn số key tối đa
   và thread-safe) khi Redis tạm gián đoạn hoặc chưa cấu hình (ở chế độ không phải test),
   bảo đảm không bao giờ tắt trắng lớp chống brute-force / spam.
3. Trả về HTTP 429 RATE_LIMITED kèm header Retry-After theo đúng hợp đồng API.
"""

from __future__ import annotations

import hashlib
import logging
import math
import os
import threading
import time
from collections.abc import Callable

from fastapi import HTTPException, Request

try:
    from redis.exceptions import RedisError
except ImportError:  # pragma: no cover - fallback nếu chưa cài gói redis
    class RedisError(Exception):
        pass


logger = logging.getLogger(__name__)

# Lua script nguyên tử: tăng bộ đếm và đặt EXPIRE nếu key mới tạo hoặc chưa có TTL.
ATOMIC_INCR_EXPIRE_LUA = """
local count = redis.call("INCR", KEYS[1])
local ttl = redis.call("TTL", KEYS[1])
if count == 1 or ttl < 0 then
    redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
    ttl = tonumber(ARGV[1])
end
return {count, ttl}
"""


def hash_rate_limit_subject(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:24]


def client_ip(request: Request) -> str:
    # Chỉ tin X-Forwarded-For khi triển khai đặt TRUST_PROXY_HEADERS=true
    # (sau reverse proxy tin cậy đã ghi đè header này — xem deploy/README.md).
    # Mặc định tắt: dùng socket host như trước, không bao giờ tin XFF mù quáng.
    if os.getenv("TRUST_PROXY_HEADERS", "").strip().lower() == "true":
        headers = getattr(request, "headers", None)
        forwarded = headers.get("x-forwarded-for") if headers else None
        if forwarded:
            first = forwarded.split(",")[0].strip()
            if first:
                return first
    if request.client and request.client.host:
        return request.client.host.strip()
    return "unknown"


def env_int(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value < minimum:
        raise RuntimeError(f"Biến môi trường {name} phải >= {minimum}")
    return value


def atomic_redis_incr(client, key: str, window_seconds: int) -> tuple[int, int]:
    """Tăng bộ đếm Redis nguyên tử kèm TTL (Lua script, fallback pipeline cho client giả lập)."""
    eval_fn = getattr(client, "eval", None)
    if callable(eval_fn):
        result = eval_fn(ATOMIC_INCR_EXPIRE_LUA, 1, key, int(window_seconds))
        count = int(result[0])
        ttl = int(result[1])
        return count, max(1, ttl if ttl > 0 else window_seconds)

    # Fallback cho FakeRedis/client tối giản không cài lệnh EVAL.
    pipe = client.pipeline(transaction=False)
    pipe.incr(key)
    pipe.ttl(key)
    count_raw, ttl_raw = pipe.execute()
    count = int(count_raw)
    ttl = int(ttl_raw) if ttl_raw is not None else -1
    if count == 1 or ttl < 0:
        client.expire(key, int(window_seconds))
        ttl = int(window_seconds)
    return count, max(1, ttl if ttl > 0 else window_seconds)


class InMemoryRateLimiter:
    """Bộ đếm rate-limit trong RAM có giới hạn bộ nhớ (bounded) và an toàn đa luồng."""

    def __init__(
        self,
        *,
        max_keys: int = 10_000,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.max_keys = max(64, int(max_keys))
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        # key -> (count, expires_at_monotonic)
        self._entries: dict[str, tuple[int, float]] = {}

    def _now(self) -> float:
        return float(self._clock())

    def _evict_expired_locked(self, now: float) -> None:
        expired = [k for k, (_, exp) in self._entries.items() if now >= exp]
        for k in expired:
            self._entries.pop(k, None)

    def _ensure_capacity_locked(self, now: float) -> None:
        if len(self._entries) < self.max_keys:
            return
        self._evict_expired_locked(now)
        if len(self._entries) >= self.max_keys:
            # Xóa bớt 10% key sắp hết hạn nhất để giữ trần RAM cố định.
            to_drop = max(1, self.max_keys // 10)
            oldest = sorted(self._entries.items(), key=lambda kv: kv[1][1])[:to_drop]
            for k, _ in oldest:
                self._entries.pop(k, None)

    def check(self, key: str, max_attempts: int) -> tuple[bool, int]:
        now = self._now()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return True, 0
            count, exp = entry
            if now >= exp:
                self._entries.pop(key, None)
                return True, 0
            if count >= max_attempts:
                return False, max(1, math.ceil(exp - now))
            return True, 0

    def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
        now = self._now()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None or now >= entry[1]:
                self._ensure_capacity_locked(now)
                exp = now + window_seconds
                self._entries[key] = (1, exp)
                return 1, max(1, int(window_seconds))
            count = entry[0] + 1
            exp = entry[1]
            self._entries[key] = (count, exp)
            return count, max(1, math.ceil(exp - now))

    def hit(self, key: str, max_requests: int, window_seconds: int) -> tuple[bool, int, int]:
        count, retry_after = self.increment(key, window_seconds)
        return count <= max_requests, retry_after, count

    def reset(self, key: str) -> None:
        with self._lock:
            self._entries.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


class EndpointRateLimiter:
    """Rate limiter dùng chung cho các endpoint (Redis nguyên tử + fallback RAM có giới hạn)."""

    def __init__(
        self,
        redis_client=None,
        *,
        enabled: bool = True,
        prefix: str = "evride:rl:api",
        fallback_limiter: InMemoryRateLimiter | None = None,
    ) -> None:
        self.client = redis_client
        self.enabled = enabled
        self.prefix = prefix
        self.fallback = fallback_limiter or InMemoryRateLimiter()

    def _redis_key(self, scope: str, subject: str) -> str:
        return f"{self.prefix}:{scope}:{hash_rate_limit_subject(subject)}"

    def hit(
        self,
        scope: str,
        subject: str,
        *,
        max_requests: int,
        window_seconds: int,
    ) -> tuple[bool, int, int]:
        if not self.enabled:
            return True, 0, 0

        key = self._redis_key(scope, subject)
        if self.client is not None:
            try:
                count, ttl = atomic_redis_incr(self.client, key, window_seconds)
                if count > max_requests:
                    return False, max(1, ttl), count
                return True, 0, count
            except RedisError as exc:
                logger.warning(
                    "Redis rate limiter lỗi ở phạm vi '%s' (%s), chuyển sang fallback RAM.",
                    scope,
                    type(exc).__name__,
                )

        allowed, retry_after, count = self.fallback.hit(key, max_requests, window_seconds)
        return allowed, (retry_after if not allowed else 0), count

    def check(
        self,
        scope: str,
        subject: str,
        *,
        max_requests: int,
        window_seconds: int,
    ) -> tuple[bool, int]:
        if not self.enabled:
            return True, 0

        key = self._redis_key(scope, subject)
        if self.client is not None:
            try:
                pipe = self.client.pipeline(transaction=False)
                pipe.get(key)
                pipe.ttl(key)
                raw_count, raw_ttl = pipe.execute()
                count = int(raw_count) if raw_count is not None else 0
                if count >= max_requests:
                    ttl = int(raw_ttl) if raw_ttl and int(raw_ttl) > 0 else window_seconds
                    return False, max(1, ttl)
                return True, 0
            except RedisError as exc:
                logger.warning(
                    "Redis rate limiter check lỗi ở phạm vi '%s' (%s), chuyển sang fallback RAM.",
                    scope,
                    type(exc).__name__,
                )

        return self.fallback.check(key, max_requests)

    def record(self, scope: str, subject: str, *, window_seconds: int) -> tuple[int, int]:
        if not self.enabled:
            return 0, 0
        key = self._redis_key(scope, subject)
        if self.client is not None:
            try:
                return atomic_redis_incr(self.client, key, window_seconds)
            except RedisError as exc:
                logger.warning(
                    "Redis rate limiter record lỗi ở phạm vi '%s' (%s), chuyển sang fallback RAM.",
                    scope,
                    type(exc).__name__,
                )
        return self.fallback.increment(key, window_seconds)

    def reset(self, scope: str, subject: str) -> None:
        key = self._redis_key(scope, subject)
        self.fallback.reset(key)
        if self.client is not None:
            try:
                self.client.delete(key)
            except RedisError as exc:
                logger.warning(
                    "Redis rate limiter reset lỗi ở phạm vi '%s' (%s).",
                    scope,
                    type(exc).__name__,
                )

    def enforce(
        self,
        scope: str,
        subject: str,
        *,
        max_requests: int,
        window_seconds: int,
        message: str = "Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau.",
    ) -> None:
        allowed, retry_after, _ = self.hit(
            scope,
            subject,
            max_requests=max_requests,
            window_seconds=window_seconds,
        )
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail={"code": "RATE_LIMITED", "message": message},
                headers={"Retry-After": str(retry_after)},
            )


def build_endpoint_rate_limiter(redis_client=None) -> EndpointRateLimiter:
    app_env = os.getenv("APP_ENV", "development").strip().lower()
    # Tắt mặc định trong APP_ENV=test để không cản trở bộ integration test hiện có;
    # test rate limit bật trực tiếp bằng endpoint_rate_limiter.enabled = True hoặc tạo instance riêng.
    enabled = app_env != "test"
    return EndpointRateLimiter(redis_client=redis_client, enabled=enabled)


def make_ip_rate_limit_dependency(
    *,
    scope: str,
    max_requests: int,
    window_seconds: int,
    message: str = "Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau.",
    limiter_getter: Callable[[], EndpointRateLimiter] | None = None,
):
    """Tạo FastAPI dependency giới hạn tần suất theo IP cho endpoint public/auth."""

    def _dependency(request: Request) -> None:
        limiter = limiter_getter() if limiter_getter is not None else endpoint_rate_limiter
        limiter.enforce(
            scope,
            f"ip:{client_ip(request)}",
            max_requests=max_requests,
            window_seconds=window_seconds,
            message=message,
        )

    return _dependency


def enforce_user_rate_limit(
    request: Request,
    user_id: int,
    *,
    scope: str,
    max_requests: int,
    window_seconds: int,
    message: str = "Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau.",
    limiter: EndpointRateLimiter | None = None,
    dimensions: tuple[str, ...] = ("pair",),
) -> None:
    """Kiểm tra giới hạn tần suất cho endpoint đã đăng nhập.

    Mặc định chỉ bucket cặp (user_id, IP) như trước. Caller truyền thêm
    "user"/"ip" sẽ chặn cả bucket theo user và theo IP độc lập, chống
    kẻ tấn công xoay IP (hoặc nhiều tài khoản cùng IP) thoát giới hạn.
    """
    active = limiter or endpoint_rate_limiter
    ip = client_ip(request)
    subjects = {
        "pair": f"user:{user_id}|ip:{ip}",
        "user": f"user:{user_id}",
        "ip": f"ip:{ip}",
    }
    for dimension in dimensions:
        active.enforce(
            scope,
            subjects[dimension],
            max_requests=max_requests,
            window_seconds=window_seconds,
            message=message,
        )


# Khởi tạo mặc định; sẽ được gắn chung redis_client từ login_guard sau khi import.
endpoint_rate_limiter = build_endpoint_rate_limiter(None)
