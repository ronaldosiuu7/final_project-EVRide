"""Dọn định kỳ các bản ghi idempotency đã hết hạn lưu trữ (>= 24 giờ).

Các bảng sổ cái (transactions, wallet_transactions, vehicle_move_audits,
wallet_topup_requests) đều dùng FK ON DELETE SET NULL nên xóa bản ghi hết hạn
an toàn và không ảnh hưởng dữ liệu tài chính/lịch sử.

Chạy: python -m app.cleanup_idempotency
"""

from __future__ import annotations

from sqlalchemy import delete, func, select

from app.database import SessionLocal
from app.models import IdempotencyRecord

BATCH_SIZE = 500


def cleanup_expired_idempotency_records(*, batch_size: int = BATCH_SIZE) -> int:
    total_deleted = 0
    while True:
        with SessionLocal.begin() as db:
            now = db.scalar(select(func.clock_timestamp()))
            expired_ids = db.scalars(
                select(IdempotencyRecord.id)
                .where(
                    IdempotencyRecord.expires_at <= now,
                    IdempotencyRecord.state == "COMPLETED",
                )
                .order_by(IdempotencyRecord.expires_at, IdempotencyRecord.id)
                .limit(batch_size)
            ).all()
            if not expired_ids:
                break
            result = db.execute(
                delete(IdempotencyRecord).where(IdempotencyRecord.id.in_(expired_ids))
            )
            deleted = int(result.rowcount or 0)
            total_deleted += deleted
            if deleted < batch_size:
                break
    return total_deleted


if __name__ == "__main__":
    print(f"Deleted {cleanup_expired_idempotency_records()} expired idempotency record(s).")
