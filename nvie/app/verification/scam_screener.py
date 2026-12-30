from __future__ import annotations

import re
from urllib.parse import urlparse

from pydantic import BaseModel, Field

SHORTENER_HOSTS = frozenset({
    "bit.ly", "tinyurl.com", "t.co", "goo.gl", "cutt.ly", "rb.gy", "is.gd", "shorturl.at",
})
SUSPICIOUS_TLDS = (".tk", ".ml", ".ga", ".cf", ".gq", ".xyz", ".top", ".click", ".buzz", ".loan")
GOVT_LOOKALIKE_RE = re.compile(r"\b(?:upsc|ssc|ibps|rrb|nta|gov|nic|sarkari|usajobs)\b", re.IGNORECASE)
FEE_SCAM_RE = re.compile(
    r"\b(?:registration\s+fee\s+(?:via|to)\s+(?:upi|paytm|gpay|phonepe|crypto)|"
    r"security\s+deposit|refundable\s+deposit|pay\s+(?:rs\.?|inr|₹|\$)\s*\d+\s+(?:for|to)\s+(?:offer|joining|interview|training|kit|laptop)|"
    r"wire\s+transfer|gift\s+card|processing\s+fee\s+before\s+joining)\b",
    re.IGNORECASE,
)
PERSONAL_CONTACT_RE = re.compile(
    r"(?:(?:whatsapp|telegram)\s+(?:only|number|at|@|\+?\d)|t\.me/|[a-z0-9._%+-]+@(?:gmail|yahoo|hotmail|outlook)\.com\s+(?:for|to)\s+(?:apply|send\s+fee|resume))",
    re.IGNORECASE,
)
UNREALISTIC_CLAIM_RE = re.compile(
    r"\b(?:100%\s+job\s+guarantee|guaranteed\s+selection|no\s+interview\s+direct\s+joining|"
    r"earn\s+(?:rs\.?|inr|₹)\s*\d{1,2}\s*lakh\s+per\s+month\s+from\s+home|double\s+your\s+salary\s+overnight)\b",
    re.IGNORECASE,
)


class ScamScreenResult(BaseModel):
    risk_level: str = "low"  # low | medium | high
    flags: list[str] = Field(default_factory=list)
    reasons: list[str] = Field(default_factory=list)


def screen_job_for_scams(
    *,
    title: str,
    text: str,
    apply_url: str | None,
    notification_url: str | None = None,
    is_official: bool = False,
) -> ScamScreenResult:
    flags: list[str] = []
    reasons: list[str] = []
    combined = f"{title}\n{text}"

    for label, raw in (("apply_url", apply_url), ("notification_url", notification_url)):
        if not raw:
            continue
        host = (urlparse(raw).hostname or "").lower()
        if any(host == s or host.endswith("." + s) for s in SHORTENER_HOSTS):
            flags.append("scam_url_shortener")
            reasons.append(f"{label} uses shortened URL host '{host}'")
        if host.endswith(SUSPICIOUS_TLDS):
            flags.append("scam_suspicious_tld")
            reasons.append(f"{label} uses high-risk TLD '{host}'")
        if not is_official and GOVT_LOOKALIKE_RE.search(host) and not host.endswith((".gov.in", ".nic.in", ".gov", ".ac.in")):
            flags.append("scam_lookalike_govt_domain")
            reasons.append(f"Non-official domain '{host}' mimics a government keyword")

    if FEE_SCAM_RE.search(combined):
        flags.append("scam_payment_request")
        reasons.append("Posting asks for deposit, UPI/gift-card, or pre-joining payment")
    if PERSONAL_CONTACT_RE.search(combined):
        flags.append("scam_personal_contact")
        reasons.append("Posting directs applicants to personal email, WhatsApp, or Telegram")
    if UNREALISTIC_CLAIM_RE.search(combined):
        flags.append("scam_unrealistic_claim")
        reasons.append("Posting contains guaranteed-job or unrealistic income claims")

    uniq_flags = list(dict.fromkeys(flags))
    if any(f in {"scam_payment_request", "scam_lookalike_govt_domain", "scam_url_shortener"} for f in uniq_flags) or len(uniq_flags) >= 2:
        level = "high"
    elif uniq_flags:
        level = "medium"
    else:
        level = "low"
    return ScamScreenResult(risk_level=level, flags=uniq_flags, reasons=reasons)
