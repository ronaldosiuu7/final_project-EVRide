import unittest

from pydantic import ValidationError

from app.schemas.fleet import (
    BatteryUpdate,
    PriceCreate,
    StationUpdate,
    VehicleCreate,
    VehicleStatusUpdate,
    VehicleUpdate,
    vehicle_out,
)
from app.schemas.rental import OperationalCancelRequest, ReturnQuoteRequest
from app.schemas.wallet import (
    PromotionCreate,
    TopUpApproveRequest,
    TopUpRejectRequest,
    TopUpRequest,
)


class BusinessSchemaTests(unittest.TestCase):
    def test_money_inputs_require_decimal_strings(self):
        self.assertEqual(TopUpRequest(amount="1000.00").amount, 1000)
        with self.assertRaises(ValidationError):
            TopUpRequest(amount=1000)
        with self.assertRaises(ValidationError):
            PriceCreate(
                vehicle_id="1",
                first_30_minutes_price=10000,
                extra_minute_price="350.00",
                deposit_amount="100000.00",
            )
        with self.assertRaises(ValidationError):
            VehicleCreate(
                current_station_id="1",
                name="Xe",
                model="DEMO-CITY",
                battery_percent=80,
                first_30_minutes_price=10000,
                extra_minute_price="350.00",
                deposit_amount="100000.00",
            )
        vehicle = VehicleCreate(
            current_station_id="1",
            name="Xe",
            model="DEMO-CITY",
            battery_percent=80,
            first_30_minutes_price="10000.00",
            extra_minute_price="350.00",
            deposit_amount="100000.00",
        )
        self.assertEqual(vehicle.model, "DEMO-CITY")
        with self.assertRaises(ValidationError):
            VehicleCreate(
                current_station_id="1",
                name="Xe",
                model="DEMO-CITY",
                type="CITY",
                battery_percent=80,
                first_30_minutes_price="10000.00",
                extra_minute_price="350.00",
                deposit_amount="100000.00",
            )

    def test_vehicle_response_exposes_model_without_type(self):
        from datetime import datetime, timezone
        from decimal import Decimal
        from types import SimpleNamespace

        vehicle = SimpleNamespace(
            id=1,
            current_station_id=2,
            name="Xe demo",
            model="DEMO-CITY",
            battery_percent=80,
            status="AVAILABLE",
            first_30_minutes_price=Decimal("10000.00"),
            extra_minute_price=Decimal("350.00"),
            deposit_amount=Decimal("100000.00"),
            created_at=datetime.now(timezone.utc),
        )
        response = vehicle_out(vehicle)
        self.assertEqual(response["model"], "DEMO-CITY")
        self.assertNotIn("type", response)

    def test_percentage_promotion_requires_integer_value_and_model_only_scope(self):
        valid = PromotionCreate(
            code=" save10 ",
            discount_type="PERCENTAGE",
            discount_value="10",
            usage_limit=2,
            start_date="2026-11-01T00:00:00Z",
            end_date="2026-12-01T00:00:00Z",
            vehicle_model=" CITY ",
        )
        self.assertEqual(valid.code, "SAVE10")
        self.assertEqual(valid.vehicle_model, "CITY")
        with self.assertRaises(ValidationError):
            PromotionCreate(
                code="SAVE",
                discount_type="PERCENTAGE",
                discount_value="10.5",
                usage_limit=2,
                start_date="2026-11-01T00:00:00Z",
                end_date="2026-12-01T00:00:00Z",
            )

    def test_topup_schemas_enforce_strict_money_and_reasons(self):
        for invalid in ("0", "0.00", "-100.00", "NaN", "Infinity", "1e4", "100.123", "10000000000.00", ""):
            with self.assertRaises(ValidationError):
                TopUpRequest(amount=invalid)
        with self.assertRaises(ValidationError):
            TopUpRequest(amount="10000.00", status="APPROVED")
        with self.assertRaises(ValidationError):
            TopUpApproveRequest(amount="10000.00")
        self.assertEqual(TopUpApproveRequest().model_dump(), {})
        with self.assertRaises(ValidationError):
            TopUpRejectRequest(reason="   ")
        with self.assertRaises(ValidationError):
            TopUpRejectRequest(reason="Thiếu xác nhận", status="REJECTED")
        self.assertEqual(TopUpRejectRequest(reason="  Chưa đối soát  ").reason, "Chưa đối soát")

    def test_patch_schemas_reject_null_required_fields_and_half_null_hours(self):
        for payload in (
            {"name": None},
            {"address": None},
            {"latitude": None},
            {"longitude": None},
            {"capacity": None},
            {"status": None},
            {"opens_at": "08:00:00", "closes_at": None},
            {"opens_at": None, "closes_at": "22:00:00"},
        ):
            with self.subTest(station_payload=payload):
                with self.assertRaises(ValidationError):
                    StationUpdate(**payload)
        # Nullable hours pair both null (24/7) must remain valid
        updated_24_7 = StationUpdate(opens_at=None, closes_at=None)
        self.assertIsNone(updated_24_7.opens_at)
        self.assertIsNone(updated_24_7.closes_at)

        for payload in ({"name": None}, {"model": None}):
            with self.subTest(vehicle_payload=payload):
                with self.assertRaises(ValidationError):
                    VehicleUpdate(**payload)

    def test_required_notes_and_strict_money_and_id_strings(self):
        with self.assertRaises(ValidationError):
            BatteryUpdate(battery_percent=50, note="   ")
        with self.assertRaises(ValidationError):
            VehicleStatusUpdate(status="MAINTENANCE", note="   ")
        with self.assertRaises(ValidationError):
            OperationalCancelRequest(reason="VEHICLE_FAULT", note="   ")
        with self.assertRaises(ValidationError):
            ReturnQuoteRequest(return_station_id="1", promotion_code="   ")
        self.assertEqual(
            ReturnQuoteRequest(return_station_id="1", promotion_code=" save10 ").promotion_code,
            "SAVE10",
        )
        for bad_money in ("1e4", "+10000.00", "-1.00", "10.123", "NaN"):
            with self.assertRaises(ValidationError):
                PriceCreate(
                    vehicle_id="1",
                    first_30_minutes_price=bad_money,
                    extra_minute_price="350.00",
                    deposit_amount="100000.00",
                )
        for bad_id in ("0", "-1", "+1", "1_000", "abc"):
            with self.assertRaises(ValidationError):
                PriceCreate(
                    vehicle_id=bad_id,
                    first_30_minutes_price="10000.00",
                    extra_minute_price="350.00",
                    deposit_amount="100000.00",
                )
        with self.assertRaises(ValidationError):
            PromotionCreate(
                code="ZERO_CAP",
                discount_type="PERCENTAGE",
                discount_value="10",
                max_discount_amount="0.00",
                usage_limit=5,
                start_date="2026-11-01T00:00:00Z",
                end_date="2026-12-01T00:00:00Z",
            )


if __name__ == "__main__":
    unittest.main()
