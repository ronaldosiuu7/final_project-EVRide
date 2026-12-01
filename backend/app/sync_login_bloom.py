"""Đồng bộ lại danh sách User.email từ PostgreSQL vào Redis Bloom Filter.

Chạy thủ công sau khi seed dữ liệu mẫu hoặc sau khi khởi động lại Redis:
    python -m app.sync_login_bloom
"""

from __future__ import annotations

import sys

from app.core.login_guard import login_guard
from app.database import SessionLocal


def main() -> int:
    if not login_guard.enabled:
        print("REDIS_URL chưa được cấu hình (hoặc đang ở APP_ENV=test); bỏ qua đồng bộ.")
        return 0
    count = login_guard.sync_from_db(SessionLocal)
    if count is None:
        print("Đồng bộ Redis Bloom Filter thất bại. Kiểm tra kết nối Redis và PostgreSQL.", file=sys.stderr)
        return 1
    print(f"Đã đồng bộ {count} email vào Redis Bloom Filter.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
