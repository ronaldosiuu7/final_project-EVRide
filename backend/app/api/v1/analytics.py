from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Query, Request, Response

from app.core.dependencies import DB, Staff
from app.core.rate_limit import enforce_user_rate_limit, env_int
from app.core.responses import make_response
from app.core.validation import SafeAPIRoute
from app.services import analytics as service


router = APIRouter(
    prefix="/analytics",
    tags=["Analytics"],
    route_class=SafeAPIRoute,
)


def report_response(response, data):
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Pragma"] = "no-cache"
    return make_response(data)


def _enforce_analytics_limit(request: Request, actor_id: int) -> None:
    enforce_user_rate_limit(
        request,
        actor_id,
        scope="analytics",
        max_requests=env_int("ANALYTICS_RATE_LIMIT_MAX_ATTEMPTS", 30),
        window_seconds=env_int("ANALYTICS_RATE_LIMIT_WINDOW_SECONDS", 60),
        message="Bạn truy vấn báo cáo quá nhiều lần. Vui lòng thử lại sau.",
        dimensions=("pair", "user", "ip"),
    )


@router.get("/revenue")
def get_revenue(
    request: Request,
    response: Response,
    db: DB,
    actor: Staff,
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
):
    _enforce_analytics_limit(request, actor.id)
    data = service.revenue(
        db,
        from_date=from_date,
        to_date=to_date,
    )

    return report_response(response, data)


@router.get("/financial-summary")
def get_financial_summary(
    request: Request,
    response: Response,
    db: DB,
    actor: Staff,
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
):
    _enforce_analytics_limit(request, actor.id)
    data = service.financial_summary(
        db,
        from_date=from_date,
        to_date=to_date,
    )

    return report_response(response, data)


@router.get("/revenue-details")
def get_revenue_details(
    request: Request,
    response: Response,
    db: DB,
    actor: Staff,
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
    page: int = Query(1, ge=1, le=2147483647),
    page_size: int = Query(20, ge=1, le=100),
):
    _enforce_analytics_limit(request, actor.id)
    data = service.revenue_details(
        db,
        from_date=from_date,
        to_date=to_date,
        page=page,
        page_size=page_size,
    )

    return report_response(response, data)


@router.get("/operations")
def get_operations(
    request: Request,
    response: Response,
    db: DB,
    actor: Staff,
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
):
    _enforce_analytics_limit(request, actor.id)
    data = service.operations_report(
        db,
        from_date=from_date,
        to_date=to_date,
    )

    return report_response(response, data)
