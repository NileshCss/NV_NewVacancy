from __future__ import annotations

import hashlib
import hmac
import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass
from typing import Any, Iterable

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.models import ApiClient
from app.db.session import get_db

_MEM_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_MEM_MAX_BUCKETS = 1000
_REDIS_CLIENT: Any = None

# Atomic sliding-window rate limiter: only records the request when below limit_rpm.
_RATE_LIMIT_LUA = """
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local ttl_sec = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', key, 0, now_ms - window_ms)
local count = redis.call('ZCARD', key)
if count >= limit then
  return 0
end
redis.call('ZADD', key, now_ms, member)
redis.call('EXPIRE', key, ttl_sec)
return 1
"""


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def get_rate_limit_redis() -> Any:
    global _REDIS_CLIENT
    if _REDIS_CLIENT is None:
        import redis.asyncio as aioredis  # type: ignore

        _REDIS_CLIENT = aioredis.from_url(
            settings.redis_url,
            socket_connect_timeout=0.3,
            socket_timeout=0.3,
            health_check_interval=30,
        )
    return _REDIS_CLIENT


async def close_rate_limit_redis() -> None:
    global _REDIS_CLIENT
    if _REDIS_CLIENT is not None:
        client = _REDIS_CLIENT
        _REDIS_CLIENT = None
        try:
            await client.aclose()
        except Exception:
            pass


@dataclass(frozen=True)
class AuthContext:
    client_name: str
    allowed_countries: tuple[str, ...]
    scopes: tuple[str, ...]
    rate_limit_rpm: int
    is_admin: bool

    def can_access_country(self, country_code: str) -> bool:
        return "*" in self.allowed_countries or country_code.upper() in self.allowed_countries


def _bootstrap_client(raw_key: str) -> AuthContext | None:
    """Allow env-configured bootstrap API keys (each website gets its own key)."""
    candidates = [
        (settings.nvie_admin_api_key, "bootstrap-admin", ("*",), ("read", "admin", "cv"), 120, True),
        (settings.nvie_india_api_key, "newvacancy-in", ("IN",), ("read", "cv"), 120, False),
        (settings.nvie_usa_api_key, "newvacancy-us", ("US",), ("read", "cv"), 120, False),
    ]
    for expected, name, countries, scopes, rpm, is_admin in candidates:
        if expected and hmac.compare_digest(raw_key, expected):
            return AuthContext(name, countries, scopes, rpm, is_admin)
    return None


def _prune_mem_buckets(cutoff: float) -> None:
    stale_keys = [k for k, dq in _MEM_BUCKETS.items() if not dq or dq[-1] < cutoff]
    for k in stale_keys:
        _MEM_BUCKETS.pop(k, None)
    if len(_MEM_BUCKETS) > _MEM_MAX_BUCKETS:
        # Evict oldest buckets if still oversized under synthetic churn.
        for k in list(_MEM_BUCKETS.keys())[: len(_MEM_BUCKETS) - _MEM_MAX_BUCKETS]:
            _MEM_BUCKETS.pop(k, None)


def _check_rate_limit_in_memory(bucket_key: str, limit_rpm: int) -> None:
    now = time.monotonic()
    cutoff = now - 60.0
    if len(_MEM_BUCKETS) > _MEM_MAX_BUCKETS:
        _prune_mem_buckets(cutoff)
    window = _MEM_BUCKETS[bucket_key]
    while window and window[0] < cutoff:
        window.popleft()
    if len(window) >= limit_rpm:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded",
        )
    window.append(now)


async def enforce_rate_limit(client: AuthContext, request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    key = f"nvie:rl:{client.client_name}:{ip}"
    try:
        r = get_rate_limit_redis()
        now_ms = int(time.time() * 1000)
        member = f"{now_ms}:{uuid.uuid4().hex[:8]}"
        allowed = await r.eval(_RATE_LIMIT_LUA, 1, key, now_ms, 60_000, client.rate_limit_rpm, member, 65)
        if not allowed:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Rate limit exceeded")
        return
    except HTTPException:
        raise
    except Exception:
        _check_rate_limit_in_memory(key, client.rate_limit_rpm)


async def get_api_client(
    request: Request,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: AsyncSession = Depends(get_db),
) -> AuthContext:
    if not x_api_key or len(x_api_key) < 8:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing or invalid X-API-Key")

    auth = _bootstrap_client(x_api_key)
    if auth is None:
        key_digest = hash_api_key(x_api_key)
        row = (
            await db.execute(select(ApiClient).where(ApiClient.key_hash == key_digest, ApiClient.active.is_(True)))
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")
        auth = AuthContext(
            client_name=row.name,
            allowed_countries=tuple(c.upper() for c in (row.allowed_countries or [])),
            scopes=tuple(row.scopes or []),
            rate_limit_rpm=row.rate_limit_rpm,
            is_admin=bool(row.is_admin),
        )

    await enforce_rate_limit(auth, request)
    return auth


async def require_admin(client: AuthContext = Depends(get_api_client)) -> AuthContext:
    if not client.is_admin and "admin" not in client.scopes:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin scope required")
    return client


def require_country_access(client: AuthContext, country_code: str) -> None:
    if not client.can_access_country(country_code):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"API key is not authorized for country '{country_code}'",
        )


def filter_allowed_countries(client: AuthContext, requested: Iterable[str]) -> list[str]:
    return [c.upper() for c in requested if client.can_access_country(c)]
