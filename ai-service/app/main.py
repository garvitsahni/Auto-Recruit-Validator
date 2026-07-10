"""
app/main.py
Entry point — matches your Dockerfile's CMD ["uvicorn", "app.main:app", ...].

Run locally:
    uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
"""
import asyncio
import logging
import sys
import time

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.routers import evaluate, jd

logging.basicConfig(
    format="%(message)s",
    stream=sys.stdout,
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
)
structlog.configure(
    processors=[
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.add_log_level,
        structlog.processors.JSONRenderer() if settings.environment == "production"
        else structlog.dev.ConsoleRenderer(),
    ],
)
logger = structlog.get_logger()

app = FastAPI(title="Recruitment AI Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.backend_url, "http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    """Static config echo — does NOT touch the LLM provider. Use /ready for that."""
    return {"status": "healthy", "environment": settings.environment}


class _GoogleProvider:
    """Thin wrapper so /ready can check LLM connectivity without importing
    the genai client at module load time (keeps tests fast and side-effect-free)."""

    def __init__(self, api_key: str):
        from google import genai

        self._client = genai.Client(api_key=api_key)

    async def health_check(self) -> bool:
        try:
            await asyncio.to_thread(lambda: list(self._client.models.list()))
            return True
        except Exception:
            logger.warning("llm_health_check_failed", exc_info=True)
            return False


_provider_instance = None


def get_provider():
    """Returns the configured LLM provider, raising ValueError if it isn't configured.
    Patched wholesale in tests (see tests/unit/test_ready.py) — keep this a plain
    module-level function so `patch("app.main.get_provider", ...)` works."""
    global _provider_instance
    if not settings.google_api_key:
        raise ValueError("GOOGLE_API_KEY is required")
    if _provider_instance is None:
        _provider_instance = _GoogleProvider(settings.google_api_key)
    return _provider_instance


_READY_CACHE_TTL_SECONDS = 30.0
_ready_cache_result = None
_ready_cache_timestamp = 0.0


@app.get("/ready")
async def ready():
    """Reports whether the configured LLM provider is reachable. Cached briefly
    so load balancer health probes don't hammer the LLM provider every few seconds."""
    global _ready_cache_result, _ready_cache_timestamp

    now = time.monotonic()
    if _ready_cache_result is not None and (now - _ready_cache_timestamp) < _READY_CACHE_TTL_SECONDS:
        body, status_code = _ready_cache_result
        return JSONResponse(status_code=status_code, content=body)

    try:
        provider = get_provider()
    except ValueError as exc:
        body = {"status": "not_ready", "reason": "llm_provider_misconfigured", "detail": str(exc)}
        status_code = 503
    else:
        healthy = await provider.health_check()
        if healthy:
            body = {"status": "ready", "llm_provider": settings.llm_provider}
            status_code = 200
        else:
            body = {"status": "not_ready", "reason": "llm_unreachable"}
            status_code = 503

    _ready_cache_result = (body, status_code)
    _ready_cache_timestamp = now
    return JSONResponse(status_code=status_code, content=body)


app.include_router(jd.router, prefix="/api/jd", tags=["jd"])
app.include_router(evaluate.router, prefix="/api/evaluate", tags=["evaluate"])

logger.info("ai_service_started", port=settings.port, environment=settings.environment)
