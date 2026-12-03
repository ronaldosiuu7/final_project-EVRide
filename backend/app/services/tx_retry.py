"""Bounded retry helper for transient PostgreSQL deadlock/serialization errors."""

from __future__ import annotations

import random
import time
from collections.abc import Callable
from typing import TypeVar

from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

T = TypeVar("T")

RETRYABLE_PG_CODES = frozenset({"40P01", "40001"})


def is_retryable_db_error(error: BaseException) -> bool:
    """Return True when the DBAPI error is a PostgreSQL deadlock or serialization failure."""
    if not isinstance(error, DBAPIError):
        return False
    orig = getattr(error, "orig", None)
    sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
    return sqlstate in RETRYABLE_PG_CODES


def run_with_deadlock_retry(
    session: Session,
    operation: Callable[[], T],
    *,
    max_attempts: int = 3,
    base_delay_seconds: float = 0.025,
) -> T:
    """Execute a transactional operation with bounded retry on deadlock (40P01 / 40001).

    Rolls back the session before each retry so row locks and dirty state are cleared.
    """
    if max_attempts < 1:
        raise ValueError("max_attempts must be >= 1")
    for attempt in range(1, max_attempts + 1):
        try:
            return operation()
        except DBAPIError as error:
            if not is_retryable_db_error(error) or attempt >= max_attempts:
                raise
            session.rollback()
            delay = base_delay_seconds * attempt + random.uniform(0.0, base_delay_seconds)
            time.sleep(delay)
    raise RuntimeError("Unreachable deadlock retry loop termination.")
