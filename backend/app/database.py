from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

from sqlalchemy import URL, create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.settings import get_settings

BACKEND_DIR = Path(__file__).resolve().parents[1]

_settings = get_settings()

database_url = URL.create(
    drivername="postgresql+psycopg",
    username=_settings.db_user,
    password=_settings.db_password,
    host=_settings.db_host,
    port=_settings.db_port,
    database=_settings.db_name,
)

engine = create_engine(database_url, pool_pre_ping=True)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db() -> Generator[Session, None, None]:
    """Mở một DB session cho mỗi request, tự đóng khi xong."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
