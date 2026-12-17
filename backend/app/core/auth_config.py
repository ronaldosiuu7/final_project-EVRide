"""Tầng tương thích cấu hình Auth đọc từ app.core.settings (Single Source of Truth)."""

from __future__ import annotations

from app.core.settings import (
    get_settings,
    parse_allowed_hosts as _parse_allowed_hosts,
)

_settings = get_settings()

APP_ENV = _settings.app_env
JWT_SECRET = _settings.jwt_secret_key
JWT_ISSUER = _settings.jwt_issuer
JWT_AUDIENCE = _settings.jwt_audience
ACCESS_SECONDS = 1800
REFRESH_DAYS = 30
GRACE_SECONDS = _settings.refresh_grace_seconds
REPLAY_CIPHER = _settings.build_replay_cipher()
ORIGINS = _settings.auth_origins
COOKIE_SECURE = _settings.auth_cookie_secure
COOKIE_PATH = "/api/v1/auth"
COOKIE_SAMESITE = "lax"
ALLOWED_HOSTS = _settings.allowed_hosts


def parse_allowed_hosts(
    raw_hosts: str | None,
    *,
    app_env: str = APP_ENV,
    origins: tuple[str, ...] = ORIGINS,
) -> tuple[str, ...]:
    """Chuẩn hóa danh sách Host được phép cho TrustedHostMiddleware."""
    return _parse_allowed_hosts(raw_hosts, app_env=app_env, origins=origins)
