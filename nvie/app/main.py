from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.v1.admin import router as admin_router
from app.api.v1.cv import router as cv_router
from app.api.v1.public import router as public_router
from app.api.v1.stage_routes import public_stage_router, router as stage_ops_router
from app.core.security import close_rate_limit_redis
from app.db.session import engine
from app.search.meili import MeiliSearchAdapter


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    await asyncio.to_thread(MeiliSearchAdapter().ensure_index)
    try:
        yield
    finally:
        await close_rate_limit_redis()
        await engine.dispose()


app = FastAPI(
    title="NewVacancy Intelligence Engine (NVIE)",
    version="1.0.0",
    description="Multi-country backend intelligence engine serving NewVacancy India (IN) and USA (US).",
    openapi_url="/api/v1/openapi.json",
    docs_url="/docs",
    lifespan=lifespan,
)

app.include_router(public_router)
app.include_router(cv_router)
app.include_router(admin_router)
app.include_router(stage_ops_router)
app.include_router(public_stage_router)
