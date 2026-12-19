"""Cấu hình tập trung (Single Source of Truth) cho EVRide Backend."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from functools import lru_cache
import os
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, MultiFernet
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BACKEND_DIR / ".env")

_TRUTHY_VALUES = frozenset({"1", "true", "yes"})
_VALID_APP_ENVS = frozenset({"development", "test", "production"})
_VALID_LOG_LEVELS = frozenset({"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"})
_WEAK_JWT_SECRETS = frozenset({
    "your-super-secret-key-change-in-production",
    "dev-secret-change-me",
})


def _source(env: Mapping[str, str] | None) -> Mapping[str, str]:
    return os.environ if env is None else env


def env_str(
    name: str,
    default: str = "",
    *,
    env: Mapping[str, str] | None = None,
) -> str:
    raw = _source(env).get(name)
    if raw is None:
        return default
    return raw


def env_int(
    name: str,
    default: int,
    *,
    minimum: int = 1,
    env: Mapping[str, str] | None = None,
) -> int:
    raw = _source(env).get(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value < minimum:
        raise RuntimeError(f"Biến môi trường {name} phải >= {minimum}")
    return value


def env_float(
    name: str,
    default: float,
    *,
    env: Mapping[str, str] | None = None,
) -> float:
    raw = _source(env).get(name)
    if raw is None or not raw.strip():
        return default
    value = float(raw)
    if not (0.0 < value < 1.0):
        raise RuntimeError(f"Biến môi trường {name} phải nằm trong khoảng (0, 1)")
    return value


def env_bool(
    name: str,
    default: bool = False,
    *,
    env: Mapping[str, str] | None = None,
) -> bool:
    raw = _source(env).get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in _TRUTHY_VALUES


def env_decimal(
    name: str,
    default: Decimal,
    *,
    minimum: Decimal = Decimal("0.01"),
    env: Mapping[str, str] | None = None,
) -> Decimal:
    raw = _source(env).get(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = Decimal(raw.strip())
    except InvalidOperation as exc:
        raise RuntimeError(f"Biến môi trường {name} không phải số hợp lệ") from exc
    if not value.is_finite() or value < minimum:
        raise RuntimeError(f"Biến môi trường {name} phải >= {minimum}")
    return value


def parse_allowed_hosts(
    raw_hosts: str | None,
    *,
    app_env: str,
    origins: tuple[str, ...],
) -> tuple[str, ...]:
    """Chuẩn hóa danh sách Host được phép cho TrustedHostMiddleware."""
    configured = [h.strip() for h in (raw_hosts or "").split(",") if h.strip()]
    if configured:
        validated: list[str] = []
        for host in configured:
            if any(ch in host for ch in ("/", "?", "#", "@", " ", "\t", "\r", "\n")):
                raise RuntimeError("ALLOWED_HOSTS chứa giá trị không hợp lệ")
            if app_env == "production" and host == "*":
                raise RuntimeError("Production không được dùng wildcard '*' cho ALLOWED_HOSTS")
            if host not in validated:
                validated.append(host)
        return tuple(validated)

    if app_env == "production":
        raise RuntimeError("Production bắt buộc cấu hình ALLOWED_HOSTS")

    defaults: list[str] = ["localhost", "127.0.0.1", "[::1]", "testserver"]
    for origin in origins:
        hostname = urlsplit(origin).hostname
        if not hostname:
            continue
        if hostname not in defaults:
            defaults.append(hostname)
        if app_env == "test" and "." in hostname and not hostname.startswith("api."):
            api_host = f"api.{hostname}"
            if api_host not in defaults:
                defaults.append(api_host)
    return tuple(defaults)


@dataclass(frozen=True, slots=True)
class RateLimitSettings:
    """Cấu hình riêng cho Login Guard và Rate Limiter (đọc động khi build/test)."""

    app_env: str
    redis_url: str
    allow_in_memory_rate_limit: bool
    login_bloom_capacity: int
    login_bloom_error_rate: float
    login_rate_limit_max_attempts: int
    login_ip_rate_limit_max_attempts: int
    login_email_rate_limit_max_attempts: int
    login_rate_limit_window_seconds: int


@dataclass(frozen=True, slots=True)
class Settings:
    """Toàn bộ cấu hình ứng dụng Backend, ánh xạ đủ các khóa trong .env.example."""

    app_name: str
    app_env: str
    log_level: str

    # Database
    db_host: str
    db_port: int
    db_name: str
    db_user: str
    db_password: str

    # JWT & Session
    jwt_secret_key: str
    jwt_issuer: str
    jwt_audience: str
    refresh_replay_keys: tuple[str, ...]
    refresh_grace_seconds: int

    # CORS, Trusted Host & Cookie
    auth_origins: tuple[str, ...]
    allowed_hosts: tuple[str, ...]
    auth_cookie_secure: bool

    # Redis & Rate Limit
    redis_url: str
    login_bloom_capacity: int
    login_bloom_error_rate: float
    login_rate_limit_max_attempts: int
    login_ip_rate_limit_max_attempts: int
    login_email_rate_limit_max_attempts: int
    login_rate_limit_window_seconds: int
    allow_in_memory_rate_limit: bool
    register_rate_limit_max_attempts: int
    refresh_rate_limit_max_attempts: int
    change_password_rate_limit_max_attempts: int
    upload_rate_limit_max_attempts: int
    analytics_rate_limit_max_attempts: int
    chatbot_rate_limit_max_attempts: int
    register_rate_limit_window_seconds: int = 60
    refresh_rate_limit_window_seconds: int = 60
    change_password_rate_limit_window_seconds: int = 60
    upload_rate_limit_window_seconds: int = 60
    analytics_rate_limit_window_seconds: int = 60
    chatbot_rate_limit_window_seconds: int = 60
    wallet_topup_rate_limit_max_attempts: int = 10
    wallet_topup_rate_limit_window_seconds: int = 60
    wallet_topup_max_pending: int = 5
    wallet_topup_min_amount: Decimal = Decimal("10000")

    # Payment & Demo flags
    payment_provider: str = "demo"
    demo_payments_enabled: bool = False
    demo_gps_enabled: bool = False

    def build_replay_cipher(self) -> MultiFernet:
        return MultiFernet([Fernet(k.encode()) for k in self.refresh_replay_keys])


def load_rate_limit_settings(env: Mapping[str, str] | None = None) -> RateLimitSettings:
    src = _source(env)
    return RateLimitSettings(
        app_env=env_str("APP_ENV", "development", env=src).strip().lower(),
        redis_url=env_str("REDIS_URL", "", env=src).strip(),
        allow_in_memory_rate_limit=env_bool("ALLOW_IN_MEMORY_RATE_LIMIT", False, env=src),
        login_bloom_capacity=env_int("LOGIN_BLOOM_CAPACITY", 1_000_000, minimum=64, env=src),
        login_bloom_error_rate=env_float("LOGIN_BLOOM_ERROR_RATE", 0.01, env=src),
        login_rate_limit_max_attempts=env_int("LOGIN_RATE_LIMIT_MAX_ATTEMPTS", 5, minimum=1, env=src),
        login_ip_rate_limit_max_attempts=env_int("LOGIN_IP_RATE_LIMIT_MAX_ATTEMPTS", 20, minimum=1, env=src),
        login_email_rate_limit_max_attempts=env_int("LOGIN_EMAIL_RATE_LIMIT_MAX_ATTEMPTS", 15, minimum=1, env=src),
        login_rate_limit_window_seconds=env_int("LOGIN_RATE_LIMIT_WINDOW_SECONDS", 60, minimum=1, env=src),
    )


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Đọc, ép kiểu và kiểm tra hợp lệ toàn bộ cấu hình Backend."""
    src = _source(env)

    app_name = env_str("APP_NAME", "EVRide", env=src)
    app_env = env_str("APP_ENV", "development", env=src)
    if app_env not in _VALID_APP_ENVS:
        raise RuntimeError("APP_ENV không hợp lệ")

    log_level = env_str("LOG_LEVEL", "INFO", env=src).strip().upper() or "INFO"
    if log_level not in _VALID_LOG_LEVELS:
        raise RuntimeError("LOG_LEVEL không hợp lệ")

    # Database
    required_db_names = ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD")
    missing_db = [name for name in required_db_names if not src.get(name)]
    if missing_db:
        missing_text = ", ".join(missing_db)
        raise RuntimeError(f"Thieu bien moi truong: {missing_text}")

    db_host = src["DB_HOST"]
    db_port = int(src["DB_PORT"])
    db_name = src["DB_NAME"]
    db_user = src["DB_USER"]
    db_password = src["DB_PASSWORD"]

    # JWT & Session
    jwt_secret_key = src.get("JWT_SECRET_KEY", "")
    if len(jwt_secret_key.encode()) < 32 or jwt_secret_key in _WEAK_JWT_SECRETS:
        raise RuntimeError("Phải cấu hình JWT_SECRET_KEY ngẫu nhiên riêng")

    jwt_issuer = env_str("JWT_ISSUER", "evride-api", env=src)
    jwt_audience = env_str("JWT_AUDIENCE", "evride-web", env=src)

    refresh_grace_seconds = int(env_str("REFRESH_GRACE_SECONDS", "15", env=src))
    if not 1 <= refresh_grace_seconds <= 60:
        raise RuntimeError("Grace phải trong 1..60 giây")

    keys = tuple(k.strip() for k in env_str("REFRESH_REPLAY_KEYS", "", env=src).split(",") if k.strip())
    if not keys:
        raise RuntimeError("Thiếu REFRESH_REPLAY_KEYS")
    # Kiểm tra định dạng khóa Fernet ngay khi load settings.
    MultiFernet([Fernet(k.encode()) for k in keys])

    # CORS & Cookie
    origins = tuple(o.strip() for o in env_str("AUTH_ORIGINS", "", env=src).split(",") if o.strip())
    if not origins:
        raise RuntimeError("Thiếu AUTH_ORIGINS")
    for origin in origins:
        parsed = urlsplit(origin)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise RuntimeError("Origin không hợp lệ")
        if parsed.path or parsed.query or parsed.fragment or "*" in origin:
            raise RuntimeError("Origin phải chính xác, không path/wildcard")
        if app_env == "production" and parsed.scheme != "https":
            raise RuntimeError("Production cần HTTPS origin")

    secure_raw = env_str("AUTH_COOKIE_SECURE", "true", env=src).lower()
    if secure_raw not in {"true", "false"}:
        raise RuntimeError("AUTH_COOKIE_SECURE phải true hoặc false")
    auth_cookie_secure = secure_raw == "true"
    if app_env == "production" and not auth_cookie_secure:
        raise RuntimeError("Production bắt buộc cookie Secure")

    allowed_hosts = parse_allowed_hosts(
        src.get("ALLOWED_HOSTS"),
        app_env=app_env,
        origins=origins,
    )

    # Redis & Rate Limit
    rl = load_rate_limit_settings(src)
    if app_env == "production" and not rl.redis_url and not rl.allow_in_memory_rate_limit:
        raise RuntimeError(
            "Production bắt buộc cấu hình REDIS_URL cho Rate Limiter "
            "(hoặc đặt ALLOW_IN_MEMORY_RATE_LIMIT=true cho triển khai 1 worker)."
        )

    # Payment & Demo flags
    payment_provider = env_str("PAYMENT_PROVIDER", "demo", env=src).strip().lower() or "demo"
    demo_payments = env_bool("DEMO_PAYMENTS_ENABLED", False, env=src)
    demo_gps = env_bool("DEMO_GPS_ENABLED", False, env=src)

    if app_env == "production":
        if demo_payments:
            raise RuntimeError("Production không được phép bật DEMO_PAYMENTS_ENABLED")
        if demo_gps:
            raise RuntimeError("Production không được phép bật DEMO_GPS_ENABLED")

    return Settings(
        app_name=app_name,
        app_env=app_env,
        log_level=log_level,
        db_host=db_host,
        db_port=db_port,
        db_name=db_name,
        db_user=db_user,
        db_password=db_password,
        jwt_secret_key=jwt_secret_key,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
        refresh_replay_keys=keys,
        refresh_grace_seconds=refresh_grace_seconds,
        auth_origins=origins,
        allowed_hosts=allowed_hosts,
        auth_cookie_secure=auth_cookie_secure,
        redis_url=rl.redis_url,
        login_bloom_capacity=rl.login_bloom_capacity,
        login_bloom_error_rate=rl.login_bloom_error_rate,
        login_rate_limit_max_attempts=rl.login_rate_limit_max_attempts,
        login_ip_rate_limit_max_attempts=rl.login_ip_rate_limit_max_attempts,
        login_email_rate_limit_max_attempts=rl.login_email_rate_limit_max_attempts,
        login_rate_limit_window_seconds=rl.login_rate_limit_window_seconds,
        allow_in_memory_rate_limit=rl.allow_in_memory_rate_limit,
        register_rate_limit_max_attempts=env_int("REGISTER_RATE_LIMIT_MAX_ATTEMPTS", 10, env=src),
        refresh_rate_limit_max_attempts=env_int("REFRESH_RATE_LIMIT_MAX_ATTEMPTS", 30, env=src),
        change_password_rate_limit_max_attempts=env_int("CHANGE_PASSWORD_RATE_LIMIT_MAX_ATTEMPTS", 5, env=src),
        upload_rate_limit_max_attempts=env_int("UPLOAD_RATE_LIMIT_MAX_ATTEMPTS", 20, env=src),
        analytics_rate_limit_max_attempts=env_int("ANALYTICS_RATE_LIMIT_MAX_ATTEMPTS", 30, env=src),
        chatbot_rate_limit_max_attempts=env_int("CHATBOT_RATE_LIMIT_MAX_ATTEMPTS", 30, env=src),
        register_rate_limit_window_seconds=env_int("REGISTER_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        refresh_rate_limit_window_seconds=env_int("REFRESH_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        change_password_rate_limit_window_seconds=env_int("CHANGE_PASSWORD_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        upload_rate_limit_window_seconds=env_int("UPLOAD_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        analytics_rate_limit_window_seconds=env_int("ANALYTICS_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        chatbot_rate_limit_window_seconds=env_int("CHATBOT_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        wallet_topup_rate_limit_max_attempts=env_int("WALLET_TOPUP_RATE_LIMIT_MAX_ATTEMPTS", 10, env=src),
        wallet_topup_rate_limit_window_seconds=env_int("WALLET_TOPUP_RATE_LIMIT_WINDOW_SECONDS", 60, env=src),
        wallet_topup_max_pending=env_int("WALLET_TOPUP_MAX_PENDING", 5, env=src),
        wallet_topup_min_amount=env_decimal("WALLET_TOPUP_MIN_AMOUNT", Decimal("10000"), env=src),
        payment_provider=payment_provider,
        demo_payments_enabled=demo_payments,
        demo_gps_enabled=demo_gps,
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Trả về singleton Settings đã validate (dùng get_settings.cache_clear() trong test nếu cần)."""
    return load_settings()


def demo_payments_enabled(env: Mapping[str, str] | None = None) -> bool:
    """Nguồn duy nhất kiểm tra bật thanh toán demo; luôn tắt ở production."""
    src = _source(env)
    app_env = env_str("APP_ENV", "development", env=src).strip().lower()
    if app_env == "production":
        return False
    return env_bool("DEMO_PAYMENTS_ENABLED", False, env=src)


def demo_gps_enabled(env: Mapping[str, str] | None = None) -> bool:
    """Nguồn duy nhất kiểm tra bật GPS demo; chỉ cho phép ở development/test."""
    src = _source(env)
    app_env = env_str("APP_ENV", "development", env=src).strip().lower()
    if app_env not in {"development", "test"}:
        return False
    return env_bool("DEMO_GPS_ENABLED", False, env=src)


def payment_provider_name(env: Mapping[str, str] | None = None) -> str:
    """Trả tên nhà cung cấp thanh toán cấu hình qua PAYMENT_PROVIDER."""
    src = _source(env)
    return env_str("PAYMENT_PROVIDER", "demo", env=src).strip().lower()
