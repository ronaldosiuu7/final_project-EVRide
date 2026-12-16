"""Chuẩn hóa response theo contract: {data, meta}."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.core.request_context import get_or_create_request_id


def make_response(data: Any, status_code: int = 200) -> dict:
    """Bọc data trong envelope chuẩn."""
    return {
        "data": data,
        "meta": {
            "request_id": get_or_create_request_id(),
            "server_time": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
    }


def make_list_response(
    data: list, *, page: int, page_size: int, total: int
) -> dict:
    """Bọc danh sách trong envelope có phân trang."""
    return {
        "data": data,
        "meta": {
            "request_id": get_or_create_request_id(),
            "server_time": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "page": page,
            "page_size": page_size,
            "total": total,
        },
    }
