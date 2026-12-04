# syntax=docker/dockerfile:1
# Build context: repo root.  docker build -f infra/Dockerfile .
# Multi-arch (linux/arm64 and linux/amd64). Every dependency in
# apps/api/requirements.txt ships a manylinux aarch64 cp312 (or abi3) wheel
# (verified: curl_cffi, pydantic-core, uvloop, httptools, websockets, lxml,
# numpy, pandas, pyyaml, watchfiles, cffi, protobuf), so NO compiler is needed.
# --only-binary=:all: makes pip fall back to an older wheel-bearing release
# instead of silently trying a slow/failing source build on ARM.

# ---- builder: install deps into a venv ----
FROM python:3.12-slim AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY apps/api/requirements.txt /tmp/requirements.txt
RUN pip install --only-binary=:all: -r /tmp/requirements.txt

# ---- runtime ----
FROM python:3.12-slim AS runtime
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONPATH=/app \
    OPENVIEW_DB_PATH=/data/openview.db

# ca-certificates: TLS to Yahoo/SEC/RSS/Binance (python:slim usually has it; be explicit).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --create-home --uid 10001 openview \
 && mkdir -p /data /app \
 && chown -R openview:openview /data /app

COPY --from=builder /opt/venv /opt/venv
COPY --chown=openview:openview apps/api/ /app/

WORKDIR /app
USER openview
# /data is chowned to uid 10001 BEFORE the VOLUME line, so a fresh named volume
# inherits that ownership and SQLite can create openview.db, -wal and -shm there.
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)"

CMD ["uvicorn", "openview.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
