FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STORAGE_ROOT=/storage
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && mkdir /storage \
    && chown 10001:10001 /storage
COPY app/ app/
COPY migrations/ migrations/
USER 10001:10001
EXPOSE 8000
CMD ["/bin/sh", "-c", "python -m app.migrate && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --no-access-log"]
