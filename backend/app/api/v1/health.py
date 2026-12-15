from fastapi import APIRouter

from app.core.validation import SafeAPIRoute

router = APIRouter(tags=["health"], route_class=SafeAPIRoute)


@router.get("/health")
async def health() -> dict[str, str]:
    """Report application liveness without requiring external services."""
    return {"status": "ok"}
