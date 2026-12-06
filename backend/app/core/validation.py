"""Ràng buộc đầu vào dùng chung (chống tràn BIGINT, pagination, và chuẩn hóa bộ lọc)."""

from __future__ import annotations

from typing import Annotated

from fastapi import Path, Query

MAX_BIGINT = 9223372036854775807
MAX_PAGE = 2147483647

PathID = Annotated[int, Path(gt=0, le=MAX_BIGINT)]
QueryID = Annotated[int, Query(gt=0, le=MAX_BIGINT)]
OptionalQueryID = Annotated[int | None, Query(gt=0, le=MAX_BIGINT)]
PageQuery = Annotated[int, Query(ge=1, le=MAX_PAGE)]
