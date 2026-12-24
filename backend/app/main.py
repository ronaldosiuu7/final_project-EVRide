from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.v1.router import api_router
from app.core.auth_config import ALLOWED_HOSTS, APP_ENV, ORIGINS
from app.core.errors import ServiceError
from app.core.logging import configure_logging
from app.core.login_guard import login_guard
from app.core.middleware import (
    NullByteGuardMiddleware,
    RequestIdMiddleware,
    SecurityHeadersMiddleware,
    UploadSizeLimitMiddleware,
    base_security_headers,
)
from app.core.request_context import get_or_create_request_id
from app.core.responses import make_response
from app.core.settings import get_settings
from app.core.validation import SafeAPIRoute
from app.database import SessionLocal

logger = logging.getLogger(__name__)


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
    settings = get_settings()
    configure_logging(settings.log_level)
    is_production = app_env == "production"
    application = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None if is_production else "/docs",
        redoc_url=None if is_production else "/redoc",
        openapi_url=None if is_production else "/openapi.json",
    )
    application.router.route_class = SafeAPIRoute

    # Thứ tự thực thi khi nhận request (ngoài -> trong):
    # RequestIdMiddleware -> SecurityHeadersMiddleware -> TrustedHostMiddleware -> CORSMiddleware -> UploadSizeLimitMiddleware -> NullByteGuardMiddleware -> Router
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
            "X-Request-ID",
        ],
        expose_headers=["Retry-After", "X-Request-ID"],
    )
    application.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=list(allowed_hosts),
    )
    application.add_middleware(SecurityHeadersMiddleware, app_env=app_env)
    application.add_middleware(RequestIdMiddleware)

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
            headers={**(exc.headers or {}), "Cache-Control": "no-store", "Pragma": "no-cache"},
        )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        fields = []
        for err in exc.errors():
            loc = err.get("loc", ())
            field_name = str(loc[-1]) if loc else "unknown"
            fields.append({"field": field_name, "message": err.get("msg", "")})
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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
        req_id = getattr(request.state, "request_id", None) or get_or_create_request_id()
        meta = make_response(None)["meta"]
        meta["request_id"] = req_id
        logger.exception(
            "Unhandled server error [request_id=%s] %s %s",
            req_id,
            request.method,
            request.url.path,
            extra={"request_id": req_id},
        )
        headers = {
            **base_security_headers(app_env=app_env, path=request.url.path),
            "X-Request-ID": req_id,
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