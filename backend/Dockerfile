FROM python:3.12-slim

WORKDIR /srv/evride/backend

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin evride

COPY app ./app
COPY alembic.ini ./
COPY database/migrations ./database/migrations

RUN mkdir -p uploads && chown -R evride:evride /srv/evride

USER evride
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log"]
