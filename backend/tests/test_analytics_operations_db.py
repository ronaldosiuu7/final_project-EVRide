"""DB integration tests for operations analytics report (runs when TEST_DATABASE_URL is set)."""

from __future__ import annotations

import os
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.models import Base, Rental, Station, User, Vehicle
from app.services.analytics import operations_report
from app.services.errors import ServiceError


TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "")


@pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="TEST_DATABASE_URL is not configured for PostgreSQL integration tests.",
)
def test_operations_report_aggregates_and_validates_dates():
    engine = create_engine(TEST_DATABASE_URL)
    Base.metadata.create_all(engine)
    now = datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc)

    with Session(engine) as session:
        user = User(
            name="Ops Test User",
            email=f"ops-{now.timestamp()}@example.com",
            password="hash",
            role="CUSTOMER",
            status="ACTIVE",
        )
        s1 = Station(
            name="Ops Station A",
            address="1 Test St",
            latitude=Decimal("21.028500"),
            longitude=Decimal("105.854200"),
            capacity=5,
            status="ACTIVE",
        )
        s2 = Station(
            name="Ops Station B",
            address="2 Test St",
            latitude=Decimal("21.030000"),
            longitude=Decimal("105.850000"),
            capacity=5,
            status="ACTIVE",
        )
        session.add_all([user, s1, s2])
        session.flush()

        v1 = Vehicle(
            current_station_id=s1.id,
            name=f"EV-OPS-{int(now.timestamp())}",
            model="VinFast Feliz S",
            battery_percent=85,
            status="AVAILABLE",
            first_30_minutes_price=Decimal("10000.00"),
            extra_minute_price=Decimal("350.00"),
            deposit_amount=Decimal("100000.00"),
        )
        session.add(v1)
        session.flush()

        rental = Rental(
            customer_id=user.id,
            vehicle_id=v1.id,
            pickup_station_id=s1.id,
            actual_return_station_id=s2.id,
            expires_at=now - timedelta(hours=1),
            actual_start_time=now - timedelta(hours=2),
            actual_end_time=now - timedelta(hours=1),
            return_initiated_at=now - timedelta(hours=1),
            settled_at=now - timedelta(minutes=55),
            status="COMPLETED",
            deposit_held=Decimal("0.00"),
            total_price=Decimal("20500.00"),
        )
        session.add(rental)
        session.flush()

        result = operations_report(
            session,
            from_date=date(2026, 12, 10),
            to_date=date(2026, 12, 10),
        )
        assert result["summary"]["trip_count"] >= 1
        assert result["summary"]["completed_trip_count"] >= 1
        assert len(result["peak_hours"]) == 24
        assert len(result["current"]["vehicles_by_status"]) == 7

        with pytest.raises(ServiceError) as exc_info:
            operations_report(
                session,
                from_date=date(2026, 12, 12),
                to_date=date(2026, 12, 10),
            )
        assert exc_info.value.code == "INVALID_DATE_RANGE"
        session.rollback()
    engine.dispose()
