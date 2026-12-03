FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# System deps kept minimal; psycopg[binary] ships its own libpq.
# Node.js + the `claude` CLI are only needed when Claude runs through a
# subscription login (CLAUDE_CODE_OAUTH_TOKEN). With an ANTHROPIC_API_KEY build
# with --build-arg INSTALL_CLAUDE_CLI=0 for a smaller image.
ARG INSTALL_CLAUDE_CLI=1
ARG CLAUDE_VERSION=2.1.328
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && if [ "$INSTALL_CLAUDE_CLI" = "1" ]; then \
         apt-get install -y --no-install-recommends nodejs npm \
         && npm install -g "@anthropic-ai/claude-code@${CLAUDE_VERSION}" \
         && npm cache clean --force; \
       fi \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY . .

# Run as non-root. /data holds everything that must survive a restart (database,
# diary photos, small state files); a named volume mounted there keeps it.
RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /data \
    && chown -R appuser:appuser /app /data
USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:8000/health || exit 1

CMD ["uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
