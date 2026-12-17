"""Tests cho SPEC-07: serialization theo schema tường minh (Customer vs Staff) và mask_document_number (PT-25)."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.api.v1 import operations as ops_api
from app.core.dependencies import get_current_user
from app.database import get_db
from app.main import create_app
from app.models import (
    AuditLog,
    FileAttachment,
    GPSPoint,
    MaintenanceOrder,
    RentalIncident,
    RentalReview,
    SupportTicket,
    Vehicle,
)
from app.schemas.document import DocumentOut, mask_document_number
from app.schemas.serialization import (
    AuditEventStaffOut,
    FileAttachmentStaffOut,
    GPSPointStaffOut,
    MaintenanceOrderStaffOut,
    RentalIncidentStaffOut,
    RentalReviewStaffOut,
    SupportTicketOut,
    SupportTicketStaffOut,
    VehicleOpsStaffOut,
    serialize_resource,
)


class DocumentMaskingTests(unittest.TestCase):
    def test_mask_document_number_lengths_0_1_4_5_12(self):
        self.assertEqual(mask_document_number(""), "****")
        self.assertEqual(mask_document_number("   "), "****")
        self.assertEqual(mask_document_number("9"), "****")
        self.assertEqual(mask_document_number("1234"), "****")
        self.assertEqual(mask_document_number("12345"), "*2345")
        self.assertEqual(mask_document_number("079200012345"), "********2345")

    def test_document_out_uses_mask_document_number_for_short_numbers(self):
        doc = SimpleNamespace(
            id=1,
            user_id=2,
            document_type="PASSPORT",
            document_number="AB12",
            verified_status="PENDING",
            expires_on=None,
            verified_birth_date=None,
            verified_by=None,
            verified_at=None,
            revoked_at=None,
            created_at=datetime.now(timezone.utc),
        )
        out = DocumentOut.from_model(doc)
        self.assertEqual(out.document_number_masked, "****")


class ExplicitSerializationTests(unittest.TestCase):
    def test_staff_schemas_cover_every_column_of_their_models(self):
        pairs = (
            (SupportTicket, SupportTicketStaffOut),
            (MaintenanceOrder, MaintenanceOrderStaffOut),
            (RentalReview, RentalReviewStaffOut),
            (FileAttachment, FileAttachmentStaffOut),
            (GPSPoint, GPSPointStaffOut),
            (Vehicle, VehicleOpsStaffOut),
            (RentalIncident, RentalIncidentStaffOut),
            (AuditLog, AuditEventStaffOut),
        )
        for model_cls, schema_cls in pairs:
            model_cols = {c.name for c in model_cls.__table__.columns}
            schema_fields = set(schema_cls.model_fields.keys())
            self.assertEqual(
                schema_fields,
                model_cols,
                f"Schema {schema_cls.__name__} lệch cột so với model {model_cls.__name__}",
            )

    def test_unknown_model_raises_type_error_instead_of_reflecting_columns(self):
        with self.assertRaises(TypeError):
            serialize_resource(SimpleNamespace(id=1, secret_col="hidden"), is_staff=False)

    def test_support_ticket_hides_alert_fields_from_customer_and_keeps_them_for_staff(self):
        now = datetime.now(timezone.utc)
        ticket = SupportTicket(
            id=11,
            rental_id=22,
            created_by=33,
            assigned_to=44,
            report_source="CUSTOMER",
            received_at=now,
            title="Xe bị xẹp lốp",
            description="Cần hỗ trợ thay lốp",
            status="OPEN",
            check_cycle=2,
            alert_due_at=now,
            next_check_at=now,
            alert_outcome="CONTINUE_RENTAL",
            alert_resolved_by=44,
            created_at=now,
            resolution_note=None,
            resolved_at=None,
            updated_at=now,
        )

        cust_data = serialize_resource(ticket, is_staff=False)
        for internal_col in (
            "check_cycle",
            "alert_due_at",
            "next_check_at",
            "alert_outcome",
            "alert_resolved_by",
        ):
            self.assertNotIn(internal_col, cust_data)
        self.assertEqual(cust_data["id"], "11")
        self.assertEqual(cust_data["rental_id"], "22")
        self.assertEqual(set(cust_data.keys()), set(SupportTicketOut.model_fields.keys()))

        staff_data = serialize_resource(ticket, is_staff=True)
        self.assertEqual(staff_data["check_cycle"], 2)
        self.assertEqual(staff_data["alert_outcome"], "CONTINUE_RENTAL")
        self.assertEqual(staff_data["alert_resolved_by"], "44")

        # Kiểm qua HTTP route GET /api/v1/support-tickets/{id}
        app = create_app(app_env="test")
        app.dependency_overrides[get_db] = lambda: MagicMock()
        try:
            with patch.object(ops_api.service, "ticket_access", return_value=ticket):
                app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
                    id=33, role="CUSTOMER", status="ACTIVE"
                )
                r_cust = TestClient(app).get("/api/v1/support-tickets/11")
                self.assertEqual(r_cust.status_code, 200)
                self.assertNotIn("check_cycle", r_cust.json()["data"])
                self.assertNotIn("alert_outcome", r_cust.json()["data"])

                app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
                    id=44, role="STAFF", status="ACTIVE"
                )
                r_staff = TestClient(app).get("/api/v1/support-tickets/11")
                self.assertEqual(r_staff.status_code, 200)
                self.assertEqual(r_staff.json()["data"]["check_cycle"], 2)
                self.assertEqual(r_staff.json()["data"]["alert_outcome"], "CONTINUE_RENTAL")
        finally:
            app.dependency_overrides.clear()

    def test_incident_hides_internal_fields_from_customer_and_keeps_all_for_staff(self):
        now = datetime.now(timezone.utc)
        incident = RentalIncident(
            id=50,
            rental_id=60,
            assigned_to=7,
            status="INVESTIGATING",
            verified_outcome="LOSS_THEFT",
            verification_reason="Internal review note",
            verified_by=7,
            verified_at=now,
            agreement_status="PENDING",
            vehicle_value_snapshot=Decimal("18000000.00"),
            valuation_basis="Internal appraisal",
            compensation_assessed_amount=Decimal("1500000.00"),
            created_at=now,
            updated_at=now,
        )

        cust_data = serialize_resource(incident, is_staff=False)
        self.assertNotIn("verification_reason", cust_data)
        self.assertNotIn("valuation_basis", cust_data)
        self.assertNotIn("assigned_to", cust_data)
        self.assertEqual(cust_data["compensation_assessed_amount"], 1500000.0)

        staff_data = serialize_resource(incident, is_staff=True)
        self.assertEqual(staff_data["verification_reason"], "Internal review note")
        self.assertEqual(staff_data["valuation_basis"], "Internal appraisal")
        self.assertEqual(staff_data["vehicle_value_snapshot"], 18000000.0)
        self.assertEqual(staff_data["verified_by"], "7")

    def test_gps_point_and_vehicle_preserve_string_ids_and_float_decimals(self):
        now = datetime.now(timezone.utc)
        point = GPSPoint(
            id=99,
            rental_id=100,
            latitude=Decimal("10.762622"),
            longitude=Decimal("106.660172"),
            recorded_at=now,
        )
        point_data = serialize_resource(point, is_staff=False)
        self.assertEqual(point_data["id"], "99")
        self.assertEqual(point_data["rental_id"], "100")
        self.assertIsInstance(point_data["latitude"], float)
        self.assertAlmostEqual(point_data["latitude"], 10.762622)

        vehicle = Vehicle(
            id=12,
            current_station_id=3,
            name="VF Evo200",
            model="Evo200",
            battery_percent=88,
            status="AVAILABLE",
            first_30_minutes_price=Decimal("15000.00"),
            extra_minute_price=Decimal("500.00"),
            deposit_amount=Decimal("200000.00"),
            created_at=now,
        )
        veh_data = serialize_resource(vehicle, is_staff=True)
        self.assertEqual(veh_data["id"], "12")
        self.assertEqual(veh_data["current_station_id"], "3")
        self.assertEqual(veh_data["first_30_minutes_price"], 15000.0)
        self.assertEqual(veh_data["deposit_amount"], 200000.0)
