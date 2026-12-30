from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.alerts.engine import dispatch_event_alerts, redact_recipient, unsubscribe_by_token
from app.db.stage_models import AlertDelivery, AlertSubscription, StageBase


def _session():
    eng = create_engine("sqlite:///:memory:")
    StageBase.metadata.create_all(eng)
    return sessionmaker(bind=eng, expire_on_commit=False)()


def test_alerts_redaction_dedupe_opt_out_quiet_hours_expired_and_country_isolation() -> None:
    assert redact_recipient("email", "student@example.com") == "s***@example.com"
    assert redact_recipient("whatsapp", "+919876543210").endswith("3210")
    assert "987654" not in redact_recipient("whatsapp", "+919876543210")

    s = _session()
    sub_in = AlertSubscription(
        user_id="u-in", country_code="IN", timezone="Asia/Kolkata",
        categories=["central_govt"], locations=[], employers=[],
        quiet_start_hour=22, quiet_end_hour=7,
        email_opt_in=True, whatsapp_opt_in=False, push_opt_in=True,
        email_target="asha@example.com", push_token="push_token_9988",
        unsubscribe_token="unsub-in-1", active=True,
    )
    sub_us = AlertSubscription(
        user_id="u-us", country_code="US", timezone="America/Chicago",
        categories=["central_govt"], locations=[], employers=[],
        quiet_start_hour=22, quiet_end_hour=7,
        email_opt_in=True, email_target="sam@example.com",
        unsubscribe_token="unsub-us-1", active=True,
    )
    s.add_all([sub_in, sub_us])
    s.commit()

    # 12:00 IST = 06:30 UTC (outside quiet hours)
    day_utc = datetime(2026, 12, 29, 6, 30, tzinfo=timezone.utc)
    event = {
        "country_code": "IN",
        "category": "central_govt",
        "event_revision": "job-1:rev1",
        "status": "active",
        "deadline_at": "2027-02-01T18:29:59+00:00",
    }

    r1 = dispatch_event_alerts(s, event, now=day_utc)
    assert len(r1.sent) == 2  # email + push only; whatsapp opted out
    assert r1.skipped_country_mismatch == 1  # US user isolated
    assert all(x["user_id"] == "u-in" for x in r1.sent)

    # Duplicate blocked
    r_dup = dispatch_event_alerts(s, event, now=day_utc)
    assert len(r_dup.sent) == 0
    assert r_dup.skipped_duplicate == 2

    # Quiet hours deferral (01:00 IST = 19:30 UTC)
    night_utc = datetime(2026, 12, 29, 19, 30, tzinfo=timezone.utc)
    r_quiet = dispatch_event_alerts(s, {**event, "event_revision": "job-2:rev1"}, now=night_utc)
    assert len(r_quiet.sent) == 0
    assert r_quiet.deferred_quiet_hours == 1

    # Expired event blocked
    r_exp = dispatch_event_alerts(s, {**event, "event_revision": "job-3:rev1", "deadline_at": "2026-12-01T00:00:00Z"}, now=day_utc)
    assert len(r_exp.sent) == 0
    assert r_exp.skipped_expired == 1

    # Unsubscribe blocks future deliveries
    assert unsubscribe_by_token(s, "unsub-in-1") is True
    r_after = dispatch_event_alerts(s, {**event, "event_revision": "job-4:rev1"}, now=day_utc)
    assert len(r_after.sent) == 0

    rows = s.execute(select(AlertDelivery)).scalars().all()
    assert len(rows) == 2
    assert all("asha@" not in r.recipient_redacted for r in rows)
