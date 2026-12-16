FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STORAGE_ROOT=/storage \
    SEARCH_MODEL_DIR=/opt/multilingual-e5-small
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 /storage
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/download_model.py /tmp/download_search_model.py
RUN python /tmp/download_search_model.py && rm /tmp/download_search_model.py
COPY app/ app/
COPY migrations/ migrations/
USER 10001:10001
EXPOSE 8001
CMD ["/bin/sh", "-c", "python -m app.migrate && exec uvicorn app.main:app --host 0.0.0.0 --port 8001 --no-access-log"]
