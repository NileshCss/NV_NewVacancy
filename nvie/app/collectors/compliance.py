from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
import time
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Iterable
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx

from app.core.config import settings

CAPTCHA_OR_LOGIN_RE = re.compile(
    r"(?:captcha|cf-challenge|recaptcha|hcaptcha|turnstile|verify you are human|sign in to continue|please log in)",
    re.IGNORECASE,
)

REDIRECT_STATUSES = {301, 302, 303, 307, 308}
DEFAULT_MAX_TEXT_BYTES = 5_000_000
DEFAULT_MAX_PDF_BYTES = 15_000_000
MAX_REDIRECT_HOPS = 5
ROBOTS_TTL_SECONDS = 3600.0
ROBOTS_MAX_ORIGINS = 500

_HOST_NEXT_ALLOWED: dict[str, float] = defaultdict(float)
_HOST_LOCKS: dict[str, asyncio.Lock] = {}
_ROBOTS_CACHE: dict[str, tuple[float, str | None]] = {}


class ComplianceError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def is_safe_public_https_url(url: str | None) -> bool:
    if not url or len(url) > 2000:
        return False
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    if parsed.username or parsed.password or parsed.port not in (None, 443):
        return False
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"}:
        return False
    try:
        addr = ipaddress.ip_address(host)
        return addr.is_global
    except ValueError:
        return "." in host


def _validate_resolved_infos(host: str, infos: list[Any]) -> None:
    if not infos:
        raise ComplianceError("DNS_FAILED", f"No addresses resolved for {host}")
    for info in infos:
        ip_str = info[4][0]
        if not ipaddress.ip_address(ip_str).is_global:
            raise ComplianceError("SSRF_BLOCKED", f"Blocked non-public address for host {host}")


def assert_public_global_host(url: str) -> None:
    if not is_safe_public_https_url(url):
        raise ComplianceError("INVALID_URL", "Only public HTTPS URLs without credentials are allowed.")
    host = (urlparse(url).hostname or "").lower()
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ComplianceError("DNS_FAILED", f"DNS lookup failed for {host}") from exc
    _validate_resolved_infos(host, infos)


async def assert_public_global_host_async(url: str) -> None:
    if not is_safe_public_https_url(url):
        raise ComplianceError("INVALID_URL", "Only public HTTPS URLs without credentials are allowed.")
    host = (urlparse(url).hostname or "").lower()
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ComplianceError("DNS_FAILED", f"DNS lookup failed for {host}") from exc
    _validate_resolved_infos(host, infos)


def assert_allowed_host(url: str, allowed_hosts: Iterable[str] | None) -> None:
    if not allowed_hosts:
        return
    clean_allowed = [h.strip().lower().lstrip(".") for h in allowed_hosts if h and h.strip()]
    if not clean_allowed:
        return
    host = (urlparse(url).hostname or "").lower()
    if any(host == entry or host.endswith(f".{entry}") for entry in clean_allowed):
        return
    raise ComplianceError("HOST_NOT_ALLOWED", f"Host '{host}' is not in source allowed_hosts")


@dataclass(frozen=True)
class FetchResult:
    url: str
    status_code: int
    content_type: str
    text: str


@dataclass(frozen=True)
class FetchBytesResult:
    url: str
    status_code: int
    content_type: str
    data: bytes


async def _respect_rate_limit(host: str, rpm: int) -> None:
    lock = _HOST_LOCKS.setdefault(host, asyncio.Lock())
    async with lock:
        min_gap = 60.0 / max(1, rpm)
        now = time.monotonic()
        wait_for = _HOST_NEXT_ALLOWED[host] - now
        if wait_for > 0:
            await asyncio.sleep(min(wait_for, 30.0))
        _HOST_NEXT_ALLOWED[host] = time.monotonic() + min_gap


def is_robots_allowed(robots_txt: str, target_url: str, user_agent: str | None = None) -> tuple[bool, float | None]:
    rp = RobotFileParser()
    rp.parse(robots_txt.splitlines())
    ua = user_agent or settings.nvie_user_agent
    allowed = rp.can_fetch(ua, target_url)
    delay = rp.crawl_delay(ua)
    return allowed, float(delay) if delay is not None else None


def detect_access_gate(status_code: int, body_text: str) -> str | None:
    if status_code in (401, 403):
        return f"HTTP_{status_code}_ACCESS_RESTRICTED"
    if status_code == 429:
        return "HTTP_429_RATE_LIMITED"
    if body_text and len(body_text) < 25000 and CAPTCHA_OR_LOGIN_RE.search(body_text):
        return "CAPTCHA_OR_LOGIN_GATE"
    return None


def _prune_robots_cache(now: float) -> None:
    expired = [k for k, (ts, _) in _ROBOTS_CACHE.items() if now - ts >= ROBOTS_TTL_SECONDS]
    for k in expired:
        _ROBOTS_CACHE.pop(k, None)
    if len(_ROBOTS_CACHE) > ROBOTS_MAX_ORIGINS:
        for k in list(_ROBOTS_CACHE.keys())[: len(_ROBOTS_CACHE) - ROBOTS_MAX_ORIGINS]:
            _ROBOTS_CACHE.pop(k, None)


def clear_robots_cache() -> None:
    _ROBOTS_CACHE.clear()


async def ensure_robots_allowed(
    url: str,
    *,
    client: httpx.AsyncClient,
    user_agent: str | None = None,
    verify_dns: bool = True,
) -> None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    origin = f"{parsed.scheme}://{host}"
    ua = user_agent or settings.nvie_user_agent
    now = time.monotonic()

    cached = _ROBOTS_CACHE.get(origin)
    robots_txt: str | None
    if cached is not None and (now - cached[0]) < ROBOTS_TTL_SECONDS:
        robots_txt = cached[1]
    else:
        robots_url = f"{origin}/robots.txt"
        robots_txt = None
        try:
            r_res = await client.get(robots_url, headers={"User-Agent": ua}, follow_redirects=False, timeout=8.0)
            if r_res.status_code in (401, 403, 429):
                raise ComplianceError(
                    "ROBOTS_ACCESS_RESTRICTED",
                    f"robots.txt returned HTTP {r_res.status_code} on {host}; failing closed",
                )
            if r_res.status_code == 200:
                robots_txt = r_res.text[:250_000]
            elif r_res.status_code in REDIRECT_STATUSES and r_res.headers.get("location"):
                redir = urljoin(robots_url, r_res.headers["location"])
                if is_safe_public_https_url(redir):
                    if verify_dns:
                        await assert_public_global_host_async(redir)
                    r2 = await client.get(redir, headers={"User-Agent": ua}, follow_redirects=False, timeout=8.0)
                    if r2.status_code in (401, 403, 429):
                        raise ComplianceError(
                            "ROBOTS_ACCESS_RESTRICTED",
                            f"Redirected robots.txt returned HTTP {r2.status_code}; failing closed",
                        )
                    if r2.status_code == 200:
                        robots_txt = r2.text[:250_000]
        except ComplianceError:
            raise
        except httpx.HTTPError:
            robots_txt = None

        if len(_ROBOTS_CACHE) >= ROBOTS_MAX_ORIGINS:
            _prune_robots_cache(now)
        _ROBOTS_CACHE[origin] = (now, robots_txt)

    if robots_txt is not None:
        allowed, crawl_delay = is_robots_allowed(robots_txt, url, ua)
        if not allowed:
            raise ComplianceError("ROBOTS_DISALLOWED", f"robots.txt disallows {url}")
        if crawl_delay and crawl_delay > 0:
            await asyncio.sleep(min(crawl_delay, 30.0))


async def _read_bounded_stream(response: httpx.Response, max_bytes: int) -> bytes:
    cl_header = response.headers.get("content-length")
    if cl_header and cl_header.isdigit() and int(cl_header) > max_bytes:
        raise ComplianceError("RESPONSE_TOO_LARGE", f"Content-Length exceeds limit of {max_bytes} bytes")
    buf = bytearray()
    async for chunk in response.aiter_bytes():
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise ComplianceError("RESPONSE_TOO_LARGE", f"Response body exceeded limit of {max_bytes} bytes")
    return bytes(buf)


def _decode_response_bytes(data: bytes, response: httpx.Response) -> str:
    enc = response.encoding or "utf-8"
    try:
        return data.decode(enc, errors="replace")
    except LookupError:
        return data.decode("utf-8", errors="replace")


async def _fetch_with_safe_redirects(
    method: str,
    url: str,
    *,
    client: httpx.AsyncClient,
    headers: dict[str, str],
    rate_limit_rpm: int,
    allowed_hosts: Iterable[str] | None = None,
    check_robots: bool = True,
    verify_dns: bool = True,
    max_bytes: int = DEFAULT_MAX_TEXT_BYTES,
    json_body: dict[str, Any] | None = None,
    timeout: float = 15.0,
) -> tuple[str, int, str, bytes, str]:
    current_url = url
    current_method = method.upper()
    ua = headers.get("User-Agent") or settings.nvie_user_agent

    for hop in range(MAX_REDIRECT_HOPS + 1):
        if verify_dns:
            await assert_public_global_host_async(current_url)
        elif not is_safe_public_https_url(current_url):
            raise ComplianceError("INVALID_URL", "Only public HTTPS URLs are allowed.")
        assert_allowed_host(current_url, allowed_hosts)

        if check_robots and current_method in {"GET", "HEAD"}:
            await ensure_robots_allowed(current_url, client=client, user_agent=ua, verify_dns=verify_dns)

        host = (urlparse(current_url).hostname or "").lower()
        await _respect_rate_limit(host, rate_limit_rpm)

        req_kwargs: dict[str, Any] = {
            "headers": headers,
            "follow_redirects": False,
            "timeout": timeout,
        }
        if json_body is not None and current_method == "POST":
            req_kwargs["json"] = json_body

        async with client.stream(current_method, current_url, **req_kwargs) as res:
            status = res.status_code
            location = res.headers.get("location")
            content_type = res.headers.get("content-type", "")

            if status in REDIRECT_STATUSES and location:
                if hop >= MAX_REDIRECT_HOPS:
                    raise ComplianceError("TOO_MANY_REDIRECTS", f"Exceeded {MAX_REDIRECT_HOPS} redirects")
                next_url = urljoin(current_url, location)
                if not is_safe_public_https_url(next_url):
                    raise ComplianceError("UNSAFE_REDIRECT", f"Blocked redirect target: {next_url}")
                current_url = next_url
                if status == 303:
                    current_method = "GET"
                    json_body = None
                continue

            if current_method == "HEAD":
                return current_url, status, content_type, b"", ""

            raw_bytes = await _read_bounded_stream(res, max_bytes)
            enc = res.encoding or "utf-8"
            return current_url, status, content_type, raw_bytes, enc

    raise ComplianceError("TOO_MANY_REDIRECTS", f"Exceeded {MAX_REDIRECT_HOPS} redirects")


async def compliant_get(
    url: str,
    *,
    client: httpx.AsyncClient,
    rate_limit_rpm: int | None = None,
    headers: dict[str, str] | None = None,
    allowed_hosts: Iterable[str] | None = None,
    check_robots: bool = True,
    verify_dns: bool = True,
    max_bytes: int = DEFAULT_MAX_TEXT_BYTES,
) -> FetchResult:
    """Compliant HTTPS GET honoring robots.txt, per-host rate limits, safe redirects, byte caps, and no gate bypass."""
    ua = settings.nvie_user_agent
    req_headers = {"User-Agent": ua, **(headers or {})}
    final_url, status, content_type, raw_bytes, enc = await _fetch_with_safe_redirects(
        "GET",
        url,
        client=client,
        headers=req_headers,
        rate_limit_rpm=rate_limit_rpm or settings.nvie_default_host_rpm,
        allowed_hosts=allowed_hosts,
        check_robots=check_robots,
        verify_dns=verify_dns,
        max_bytes=max_bytes,
    )
    try:
        text = raw_bytes.decode(enc, errors="replace")
    except LookupError:
        text = raw_bytes.decode("utf-8", errors="replace")
    gate = detect_access_gate(status, text)
    if gate:
        host = (urlparse(final_url).hostname or "").lower()
        raise ComplianceError(gate, f"Stopped without bypassing gate ({gate}) on {host}")
    if status >= 400:
        raise ComplianceError(f"HTTP_{status}", f"Source returned HTTP {status}")

    return FetchResult(url=final_url, status_code=status, content_type=content_type, text=text)


async def compliant_get_bytes(
    url: str,
    *,
    client: httpx.AsyncClient,
    rate_limit_rpm: int | None = None,
    headers: dict[str, str] | None = None,
    allowed_hosts: Iterable[str] | None = None,
    check_robots: bool = True,
    verify_dns: bool = True,
    max_bytes: int = DEFAULT_MAX_PDF_BYTES,
) -> FetchBytesResult:
    """Compliant binary HTTPS GET (for PDF notifications) with size cap and access-gate checks."""
    ua = settings.nvie_user_agent
    req_headers = {"User-Agent": ua, **(headers or {})}
    final_url, status, content_type, raw_bytes, _ = await _fetch_with_safe_redirects(
        "GET",
        url,
        client=client,
        headers=req_headers,
        rate_limit_rpm=rate_limit_rpm or settings.nvie_default_host_rpm,
        allowed_hosts=allowed_hosts,
        check_robots=check_robots,
        verify_dns=verify_dns,
        max_bytes=max_bytes,
        timeout=25.0,
    )
    snippet = "" if raw_bytes.startswith(b"%PDF-") else raw_bytes[:25000].decode("utf-8", errors="ignore")
    gate = detect_access_gate(status, snippet)
    if gate:
        host = (urlparse(final_url).hostname or "").lower()
        raise ComplianceError(gate, f"Stopped without bypassing gate ({gate}) on {host}")
    if status >= 400:
        raise ComplianceError(f"HTTP_{status}", f"Source returned HTTP {status}")

    return FetchBytesResult(url=final_url, status_code=status, content_type=content_type, data=raw_bytes)


async def compliant_post(
    url: str,
    *,
    client: httpx.AsyncClient,
    json_body: dict[str, Any],
    rate_limit_rpm: int | None = None,
    headers: dict[str, str] | None = None,
    allowed_hosts: Iterable[str] | None = None,
    verify_dns: bool = True,
    max_bytes: int = DEFAULT_MAX_TEXT_BYTES,
) -> FetchResult:
    """Compliant HTTPS POST (for approved search APIs like Jooble) with SSRF, rate-limit, and byte-cap checks."""
    ua = settings.nvie_user_agent
    req_headers = {"User-Agent": ua, **(headers or {})}
    final_url, status, content_type, raw_bytes, enc = await _fetch_with_safe_redirects(
        "POST",
        url,
        client=client,
        headers=req_headers,
        rate_limit_rpm=rate_limit_rpm or settings.nvie_default_host_rpm,
        allowed_hosts=allowed_hosts,
        check_robots=False,
        verify_dns=verify_dns,
        max_bytes=max_bytes,
        json_body=json_body,
    )
    try:
        text = raw_bytes.decode(enc, errors="replace")
    except LookupError:
        text = raw_bytes.decode("utf-8", errors="replace")
    gate = detect_access_gate(status, text)
    if gate:
        host = (urlparse(final_url).hostname or "").lower()
        raise ComplianceError(gate, f"Stopped without bypassing gate ({gate}) on {host}")
    if status >= 400:
        raise ComplianceError(f"HTTP_{status}", f"Source returned HTTP {status}")

    return FetchResult(url=final_url, status_code=status, content_type=content_type, text=text)


async def compliant_head_check(
    url: str,
    *,
    client: httpx.AsyncClient,
    rate_limit_rpm: int | None = None,
    allowed_hosts: Iterable[str] | None = None,
    verify_dns: bool = True,
) -> tuple[int, str]:
    """Safe link liveness check. Returns (status_code, final_url) without raising on 404/410/403/5xx."""
    req_headers = {"User-Agent": settings.nvie_user_agent}
    rpm = rate_limit_rpm or settings.nvie_default_host_rpm
    final_url, status, _, _, _ = await _fetch_with_safe_redirects(
        "HEAD",
        url,
        client=client,
        headers=req_headers,
        rate_limit_rpm=rpm,
        allowed_hosts=allowed_hosts,
        check_robots=False,
        verify_dns=verify_dns,
        max_bytes=0,
        timeout=10.0,
    )
    if status in (405, 501):
        # Some government servers disallow HEAD; perform a minimal bounded GET probe.
        final_url, status, _, _, _ = await _fetch_with_safe_redirects(
            "GET",
            url,
            client=client,
            headers={**req_headers, "Range": "bytes=0-256"},
            rate_limit_rpm=rpm,
            allowed_hosts=allowed_hosts,
            check_robots=False,
            verify_dns=verify_dns,
            max_bytes=65_536,
            timeout=10.0,
        )
    return status, final_url
