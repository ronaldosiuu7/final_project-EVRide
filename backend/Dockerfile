# syntax=docker/dockerfile:1

FROM python:3.12-slim AS builder

WORKDIR /build
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt


FROM python:3.12-slim AS runtime

WORKDIR /srv/evride/backend
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    UVICORN_WORKERS=1 \
    FORWARDED_ALLOW_IPS=127.0.0.1

COPY --from=builder /opt/venv /opt/venv

RUN groupadd --gid 10001 evride \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin evride

COPY requirements.txt alembic.ini ./
COPY app ./app
COPY database/migrations ./database/migrations

RUN mkdir -p uploads && chown -R evride:evride /srv/evride

USER evride

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-c", "import urllib.request; r = urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3); assert r.status == 200"]

# UVICORN_WORKERS mặc định 1 (khớp .github/workflows/deploy.yml); chỉ tăng khi đã cấu hình REDIS_URL.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers ${UVICORN_WORKERS:-1} --proxy-headers --forwarded-allow-ips ${FORWARDED_ALLOW_IPS:-127.0.0.1} --no-server-header --no-access-log"]
