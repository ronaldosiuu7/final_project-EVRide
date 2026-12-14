from contextlib import asynccontextmanager
import logging
import os
import re
from urllib.parse import unquote_plus

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.routing import get_route_path

from app.api.v1.files import UploadSizeLimitMiddleware
from app.api.v1.router import api_router
from app.core.auth_config import ALLOWED_HOSTS, APP_ENV, ORIGINS
from app.core.login_guard import login_guard
from app.core.responses import make_response
from app.core.validation import SafeAPIRoute
from app.database import SessionLocal
from app.services.errors import ServiceError

logger = logging.getLogger(__name__)

_STRICT_NO_STORE_PREFIXES = (
    "/api/v1/auth/",
)
_STRICT_NO_STORE_EXACT = frozenset({
    "/api/v1/users/me/change-password",
})
_PRIVATE_NO_STORE_PREFIXES = (
    "/api/v1/users",
    "/api/v1/user-documents",
    "/api/v1/wallets",
    "/api/v1/wallet-topup-requests",
    "/api/v1/rentals",
    "/api/v1/rental-incidents",
    "/api/v1/rental-check-ins",
    "/api/v1/support-tickets",
    "/api/v1/maintenance-orders",
    "/api/v1/promotions",
    "/api/v1/files",
    "/api/v1/analytics",
)
_PRIVATE_NO_STORE_PATTERNS = (
    re.compile(r"^/api/v1/vehicles/[^/]+/move-history$"),
)
_DEV_DOCS_PATHS = frozenset({"/docs", "/docs/oauth2-redirect", "/redoc"})


def _matches_prefix(path: str, prefix: str) -> bool:
    return path == prefix or path.startswith(prefix + "/")


def _needs_private_no_store(path: str) -> bool:
    return any(_matches_prefix(path, prefix) for prefix in _PRIVATE_NO_STORE_PREFIXES) or any(
        pattern.match(path) for pattern in _PRIVATE_NO_STORE_PATTERNS
    )


def _base_security_headers(*, app_env: str, path: str) -> dict[str, str]:
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
    }
    if app_env == "production" or path not in _DEV_DOCS_PATHS:
        headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    if app_env == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return headers


class NullByteGuardMiddleware:
    """Pure ASGI middleware từ chối ký tự NUL (\\x00 / %00) trên path và query string mà không đọc body."""

    def __init__(self, app) -> None:
        self.app = app

    async def _send_422(self, scope, receive, send) -> None:
        response = JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Dữ liệu không hợp lệ (không được chứa ký tự NUL).",
                },
                "meta": make_response(None)["meta"],
            },
            headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
        )
        await response(scope, receive, send)

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        raw_path = scope.get("raw_path") or b""
        query_string = scope.get("query_string") or b""

        if (
            "\x00" in path
            or b"\x00" in raw_path
            or b"%00" in raw_path.lower()
            or b"\x00" in query_string
            or "\x00" in unquote_plus(query_string.decode("latin-1"))
        ):
            await self._send_422(scope, receive, send)
            return

        await self.app(scope, receive, send)


class SecurityHeadersMiddleware:
    """Pure ASGI middleware gắn HTTP Security Headers và chính sách Cache-Control cho mọi phản hồi."""

    def __init__(self, app, *, app_env: str = APP_ENV) -> None:
        self.app = app
        self.app_env = app_env

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = get_route_path(scope)

        async def send_with_security_headers(message):
            if message.get("type") == "http.response.start":
                raw_headers = list(message.get("headers") or ())
                existing_names = {name.lower() for name, _ in raw_headers}

                def _set_if_missing(name: str, value: str) -> None:
                    key = name.lower().encode("latin-1")
                    if key not in existing_names:
                        raw_headers.append((key, value.encode("latin-1")))
                        existing_names.add(key)

                def _upsert(name: str, value: str) -> None:
                    key = name.lower().encode("latin-1")
                    raw_headers[:] = [(k, v) for k, v in raw_headers if k.lower() != key]
                    raw_headers.append((key, value.encode("latin-1")))
                    existing_names.add(key)

                for header_name, header_value in _base_security_headers(
                    app_env=self.app_env, path=path
                ).items():
                    _set_if_missing(header_name, header_value)

                if path in _STRICT_NO_STORE_EXACT or any(
                    path.startswith(prefix) for prefix in _STRICT_NO_STORE_PREFIXES
                ):
                    _upsert("Cache-Control", "no-store")
                    _upsert("Pragma", "no-cache")
                elif _needs_private_no_store(path):
                    _set_if_missing("Cache-Control", "private, no-store")
                    _set_if_missing("Pragma", "no-cache")

                message = {**message, "headers": raw_headers}
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    login_guard.sync_from_db(SessionLocal)
    yield
    if login_guard.client is not None:
        try:
            login_guard.client.close()
        except Exception:
            pass


def create_app(
    *,
    app_env: str = APP_ENV,
    allowed_hosts: tuple[str, ...] = ALLOWED_HOSTS,
    origins: tuple[str, ...] = ORIGINS,
) -> FastAPI:
    is_production = app_env == "production"
    application = FastAPI(
        title=os.getenv("APP_NAME", "EVRide"),
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None if is_production else "/docs",
        redoc_url=None if is_production else "/redoc",
        openapi_url=None if is_production else "/openapi.json",
    )
    application.router.route_class = SafeAPIRoute

    # Thứ tự thực thi khi nhận request (ngoài -> trong):
    # SecurityHeadersMiddleware -> TrustedHostMiddleware -> CORSMiddleware -> UploadSizeLimitMiddleware -> NullByteGuardMiddleware -> Router
    application.add_middleware(NullByteGuardMiddleware)
    application.add_middleware(UploadSizeLimitMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-EVRide-CSRF",
            "X-Session-ID",
            "Idempotency-Key",
        ],
        expose_headers=["Retry-After"],
    )
    application.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=list(allowed_hosts),
    )
    application.add_middleware(SecurityHeadersMiddleware, app_env=app_env)

    # ── Error handlers ────────────────────────────────────
    @application.exception_handler(ServiceError)
    async def service_error_handler(request: Request, exc: ServiceError):
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                },
                "meta": make_response(None)["meta"],
            },
            headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
        )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        fields = []
        for err in exc.errors():
            loc = err.get("loc", ())
            field_name = str(loc[-1]) if loc else "unknown"
            fields.append({"field": field_name, "message": err.get("msg", "")})
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Dữ liệu không hợp lệ.",
                    "details": {"fields": fields},
                },
                "meta": make_response(None)["meta"],
            },
            headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
        )

    @application.exception_handler(StarletteHTTPException)
    async def http_exception_handler(request: Request, exc: StarletteHTTPException):
        detail = (
            exc.detail
            if isinstance(exc.detail, dict)
            else {"code": "HTTP_ERROR", "message": str(exc.detail)}
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": detail, "meta": make_response(None)["meta"]},
            headers={**(exc.headers or {}), "Cache-Control": "no-store", "Pragma": "no-cache"},
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        meta = make_response(None)["meta"]
        logger.exception(
            "Unhandled server error [request_id=%s] %s %s",
            meta["request_id"],
            request.method,
            request.url.path,
        )
        headers = {
            **_base_security_headers(app_env=app_env, path=request.url.path),
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
        }
        origin = request.headers.get("origin")
        if origin and origin in origins:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
            headers["Vary"] = "Origin"
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "Hệ thống tạm thời gián đoạn. Vui lòng thử lại sau.",
                },
                "meta": meta,
            },
            headers=headers,
        )

    application.include_router(api_router)

    @application.get("/")
    def read_root():
        return {"message": "EVRide API is running"}

    return application


app = create_app()