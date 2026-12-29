"""F28 Personalized multi-channel alerts engine with sandbox adapters and PII redaction."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.stage_models import AlertDelivery, AlertSubscription


def redact_recipient(channel: str, value: str | None) -> str:
    if not value:
        return "[missing]"
    raw = value.strip()
    if channel == "email" and "@" in raw:
        local, domain = raw.split("@", 1)
        return f"{local[:1]}***@{domain}"
    if channel == "whatsapp":
        digits = "".join(ch for ch in raw if ch.isdigit())
        return f"+{'*' * max(0, len(digits) - 4)}{digits[-4:]}"
    return f"tok_***{raw[-4:]}" if len(raw) >= 4 else "tok_***"


def is_quiet_hours(tz_name: str, quiet_start: int, quiet_end: int, now: datetime) -> bool:
    local_hour = now.astimezone(ZoneInfo(tz_name)).hour
    if quiet_start == quiet_end:
        return False
    if quiet_start < quiet_end:
        return quiet_start <= local_hour < quiet_end
    return local_hour >= quiet_start or local_hour < quiet_end


def subscription_matches_event(sub: AlertSubscription, event: dict[str, Any]) -> bool:
    if not sub.active:
        return False
    if str(event.get("country_code") or "").upper() != sub.country_code.upper():
        return False
    if sub.categories and event.get("category") not in sub.categories:
        return False
    if sub.locations:
        ev_locs = {str(x).lower() for x in (event.get("locations") or [])}
        if not any(loc.lower() in ev_locs for loc in sub.locations):
            return False
    if sub.employers:
        ev_emp = str(event.get("organization") or "").lower()
        if not any(e.lower() in ev_emp for e in sub.employers):
            return False
    return True


class DispatchReport(BaseModel):
    sent: list[dict[str, Any]] = Field(default_factory=list)
    deferred_quiet_hours: int = 0
    skipped_duplicate: int = 0
    skipped_expired: int = 0
    skipped_opt_out: int = 0
    skipped_country_mismatch: int = 0


def unsubscribe_by_token(session: Session, token: str) -> bool:
    sub = session.execute(select(AlertSubscription).where(AlertSubscription.unsubscribe_token == token)).scalar_one_or_none()
    if sub is None:
        return False
    sub.active = False
    sub.email_opt_in = False
    sub.whatsapp_opt_in = False
    sub.push_opt_in = False
    session.commit()
    return True


def dispatch_event_alerts(
    session: Session,
    event: dict[str, Any],
    *,
    now: datetime | None = None,
) -> DispatchReport:
    """Recheck consent, validity, quiet hours, and dedupe per (user, event_revision, channel) in sandbox mode."""
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    report = DispatchReport()

    if event.get("status") != "active":
        report.skipped_expired += 1
        return report
    dl = event.get("deadline_at")
    if dl is not None:
        dl_dt = datetime.fromisoformat(dl.replace("Z", "+00:00")) if isinstance(dl, str) else dl
        if dl_dt.astimezone(timezone.utc) < current:
            report.skipped_expired += 1
            return report

    event_rev = str(event["event_revision"])
    subs = session.execute(select(AlertSubscription)).scalars().all()
    for sub in subs:
        if str(event.get("country_code") or "").upper() != sub.country_code.upper():
            report.skipped_country_mismatch += 1
            continue
        if not sub.active:
            report.skipped_opt_out += 1
            continue
        if not subscription_matches_event(sub, event):
            continue

        if is_quiet_hours(sub.timezone, sub.quiet_start_hour, sub.quiet_end_hour, current):
            report.deferred_quiet_hours += 1
            continue

        channels = [
            ("email", sub.email_opt_in, sub.email_target),
            ("whatsapp", sub.whatsapp_opt_in, sub.whatsapp_target),
            ("push", sub.push_opt_in, sub.push_token),
        ]
        for channel, opted_in, target in channels:
            if not opted_in or not target:
                report.skipped_opt_out += 1
                continue
            dup = session.execute(
                select(AlertDelivery).where(
                    AlertDelivery.user_id == sub.user_id,
                    AlertDelivery.event_revision == event_rev,
                    AlertDelivery.channel == channel,
                )
            ).scalar_one_or_none()
            if dup is not None:
                report.skipped_duplicate += 1
                continue
            redacted = redact_recipient(channel, target)
            delivery = AlertDelivery(
                subscription_id=sub.id,
                user_id=sub.user_id,
                country_code=sub.country_code,
                event_revision=event_rev,
                channel=channel,
                recipient_redacted=redacted,
                status="sandbox_sent",
                reason="correction" if event.get("is_correction") else "verified_match",
                attempts=1,
                created_at=current,
            )
            session.add(delivery)
            report.sent.append({
                "user_id": sub.user_id,
                "channel": channel,
                "recipient": redacted,
                "event_revision": event_rev,
                "mode": "sandbox",
            })
    session.commit()
    return report
