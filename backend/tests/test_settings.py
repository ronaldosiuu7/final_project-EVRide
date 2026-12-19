"""Unit tests cho cấu hình tập trung app.core.settings (SPEC-02)."""

from __future__ import annotations

from dataclasses import fields
from pathlib import Path
import secrets
import unittest

from cryptography.fernet import Fernet

from app.core.settings import (
    Settings,
    demo_gps_enabled,
    demo_payments_enabled,
    env_bool,
    env_float,
    env_int,
    load_settings,
)


def _base_env(**overrides: str) -> dict[str, str]:
    env = {
        "APP_NAME": "EVRide",
        "APP_ENV": "test",
        "DB_HOST": "localhost",
        "DB_PORT": "5432",
        "DB_NAME": "evride_test",
        "DB_USER": "postgres",
        "DB_PASSWORD": "secret-password",
        "JWT_SECRET_KEY": secrets.token_urlsafe(48),
        "REFRESH_REPLAY_KEYS": Fernet.generate_key().decode(),
        "AUTH_ORIGINS": "http://localhost:5173",
        "AUTH_COOKIE_SECURE": "false",
    }
    env.update(overrides)
    return env


def _production_env(**overrides: str) -> dict[str, str]:
    env = _base_env(
        APP_ENV="production",
        AUTH_ORIGINS="https://thuexedien.me",
        ALLOWED_HOSTS="api.thuexedien.me",
        AUTH_COOKIE_SECURE="true",
        REDIS_URL="redis://:pass@redis:6379/0",
        DEMO_PAYMENTS_ENABLED="false",
        DEMO_GPS_ENABLED="false",
    )
    env.update(overrides)
    return env


class SettingsTests(unittest.TestCase):
    def test_parses_types_and_defaults_for_dev_and_test(self):
        cfg = load_settings(_base_env(
            APP_ENV="development",
            LOGIN_BLOOM_CAPACITY="2048",
            LOGIN_BLOOM_ERROR_RATE="0.05",
            LOGIN_RATE_LIMIT_MAX_ATTEMPTS="7",
            REGISTER_RATE_LIMIT_MAX_ATTEMPTS="12",
            WALLET_TOPUP_RATE_LIMIT_MAX_ATTEMPTS="8",
            WALLET_TOPUP_RATE_LIMIT_WINDOW_SECONDS="90",
            WALLET_TOPUP_MAX_PENDING="4",
            DEMO_PAYMENTS_ENABLED="true",
            DEMO_GPS_ENABLED="yes",
        ))
        self.assertIsInstance(cfg, Settings)
        self.assertEqual(cfg.app_name, "EVRide")
        self.assertEqual(cfg.app_env, "development")
        self.assertEqual(cfg.db_port, 5432)
        self.assertIsInstance(cfg.db_port, int)
        self.assertEqual(cfg.login_bloom_capacity, 2048)
        self.assertAlmostEqual(cfg.login_bloom_error_rate, 0.05)
        self.assertEqual(cfg.login_rate_limit_max_attempts, 7)
        self.assertEqual(cfg.register_rate_limit_max_attempts, 12)
        self.assertEqual(cfg.wallet_topup_rate_limit_max_attempts, 8)
        self.assertEqual(cfg.wallet_topup_rate_limit_window_seconds, 90)
        self.assertEqual(cfg.wallet_topup_max_pending, 4)
        self.assertIs(cfg.auth_cookie_secure, False)
        self.assertIs(cfg.demo_payments_enabled, True)
        self.assertIs(cfg.demo_gps_enabled, True)
        self.assertEqual(cfg.auth_origins, ("http://localhost:5173",))
        self.assertIn("localhost", cfg.allowed_hosts)

        # Kiểm tra defaults ở môi trường test
        test_cfg = load_settings(_base_env(APP_ENV="test"))
        self.assertEqual(test_cfg.refresh_grace_seconds, 15)
        self.assertEqual(test_cfg.jwt_issuer, "evride-api")
        self.assertEqual(test_cfg.jwt_audience, "evride-web")
        self.assertEqual(test_cfg.payment_provider, "demo")
        self.assertIs(test_cfg.demo_payments_enabled, False)
        self.assertIs(test_cfg.demo_gps_enabled, False)

    def test_production_valid_config_succeeds(self):
        cfg = load_settings(_production_env())
        self.assertEqual(cfg.app_env, "production")
        self.assertEqual(cfg.allowed_hosts, ("api.thuexedien.me",))
        self.assertIs(cfg.auth_cookie_secure, True)
        self.assertIs(cfg.demo_payments_enabled, False)
        self.assertIs(cfg.demo_gps_enabled, False)

    def test_production_rejects_missing_or_weak_security_settings(self):
        with self.assertRaisesRegex(RuntimeError, "JWT_SECRET_KEY"):
            load_settings(_production_env(JWT_SECRET_KEY="short"))

        with self.assertRaisesRegex(RuntimeError, "JWT_SECRET_KEY"):
            load_settings(_production_env(JWT_SECRET_KEY="dev-secret-change-me"))

        with self.assertRaisesRegex(RuntimeError, "REFRESH_REPLAY_KEYS"):
            load_settings(_production_env(REFRESH_REPLAY_KEYS=""))

        with self.assertRaisesRegex(RuntimeError, "ALLOWED_HOSTS"):
            load_settings(_production_env(ALLOWED_HOSTS=""))

        with self.assertRaisesRegex(RuntimeError, "wildcard"):
            load_settings(_production_env(ALLOWED_HOSTS="*"))

        with self.assertRaisesRegex(RuntimeError, "HTTPS"):
            load_settings(_production_env(AUTH_ORIGINS="http://thuexedien.me"))

        with self.assertRaisesRegex(RuntimeError, "Secure"):
            load_settings(_production_env(AUTH_COOKIE_SECURE="false"))

        with self.assertRaisesRegex(RuntimeError, "REDIS_URL"):
            load_settings(_production_env(REDIS_URL="", ALLOW_IN_MEMORY_RATE_LIMIT="false"))

        # Cho phép in-memory ở production khi khai báo tường minh
        cfg_mem = load_settings(_production_env(REDIS_URL="", ALLOW_IN_MEMORY_RATE_LIMIT="true"))
        self.assertIs(cfg_mem.allow_in_memory_rate_limit, True)

    def test_production_rejects_demo_flags(self):
        with self.assertRaisesRegex(RuntimeError, "DEMO_PAYMENTS_ENABLED"):
            load_settings(_production_env(DEMO_PAYMENTS_ENABLED="true"))

        with self.assertRaisesRegex(RuntimeError, "DEMO_GPS_ENABLED"):
            load_settings(_production_env(DEMO_GPS_ENABLED="true"))

        # Hàm kiểm tra động cũng phải chặn cứng ở production
        self.assertFalse(demo_payments_enabled({"APP_ENV": "production", "DEMO_PAYMENTS_ENABLED": "true"}))
        self.assertFalse(demo_gps_enabled({"APP_ENV": "production", "DEMO_GPS_ENABLED": "true"}))
        self.assertTrue(demo_payments_enabled({"APP_ENV": "development", "DEMO_PAYMENTS_ENABLED": "true"}))
        self.assertTrue(demo_gps_enabled({"APP_ENV": "test", "DEMO_GPS_ENABLED": "1"}))

    def test_env_helpers_validate_bounds(self):
        self.assertEqual(env_int("X", 10, env={}), 10)
        self.assertEqual(env_int("X", 10, env={"X": "25"}), 25)
        with self.assertRaises(RuntimeError):
            env_int("X", 10, minimum=5, env={"X": "4"})

        self.assertAlmostEqual(env_float("F", 0.01, env={}), 0.01)
        with self.assertRaises(RuntimeError):
            env_float("F", 0.01, env={"F": "1.0"})

        self.assertTrue(env_bool("B", False, env={"B": "YES"}))
        self.assertFalse(env_bool("B", True, env={"B": "false"}))

    def test_every_env_example_key_has_settings_field(self):
        env_example = Path(__file__).resolve().parents[1] / ".env.example"
        keys = []
        for raw_line in env_example.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key = line.split("=", 1)[0].strip()
            keys.append(key)

        settings_fields = {f.name for f in fields(Settings)}
        missing = [k for k in keys if k.lower() not in settings_fields]
        self.assertEqual(missing, [], f"Thiếu field trong Settings cho các key .env.example: {missing}")
        self.assertEqual(len(keys), 36)
