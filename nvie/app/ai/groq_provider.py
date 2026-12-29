from __future__ import annotations

import json
from typing import Any

from groq import AsyncGroq

from app.ai.provider import AIGatewayError, AIResponse
from app.core.config import settings


class GroqProvider:
    name = "groq"

    def __init__(self, api_key: str | None = None) -> None:
        self._api_key = api_key if api_key is not None else settings.groq_api_key

    async def complete_json(self, system_prompt: str, data_payload: dict[str, Any], model: str) -> AIResponse:
        if not self._api_key:
            raise AIGatewayError(
                "MISSING_GROQ_API_KEY",
                "GROQ_API_KEY is not configured in environment variables.",
                retryable=False,
            )
        kwargs: dict[str, Any] = {
            "model": model,
            "temperature": 0,
            "max_tokens": 1200,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps(data_payload)},
            ],
        }
        if model.startswith("openai/gpt-oss"):
            kwargs["reasoning_effort"] = "low"
        try:
            async with AsyncGroq(api_key=self._api_key, max_retries=0, timeout=30.0) as client:
                resp = await client.chat.completions.create(**kwargs)
        except Exception as exc:
            status_code = getattr(exc, "status_code", None)
            if isinstance(status_code, int) and status_code in (400, 401, 403, 404, 422):
                raise AIGatewayError(
                    f"GROQ_HTTP_{status_code}",
                    f"Groq rejected request (HTTP {status_code}): {exc}",
                    retryable=False,
                ) from exc
            if isinstance(status_code, int) and (status_code == 429 or status_code >= 500):
                raise AIGatewayError(
                    f"GROQ_HTTP_{status_code}",
                    f"Groq transient error (HTTP {status_code}): {exc}",
                    retryable=True,
                ) from exc
            raise AIGatewayError("GROQ_REQUEST_FAILED", f"Groq request error: {exc}", retryable=True) from exc

        content = resp.choices[0].message.content or "{}"
        tokens = int(getattr(getattr(resp, "usage", None), "total_tokens", 0) or 0)
        return AIResponse(content=content, tokens_used=tokens, model=model)
