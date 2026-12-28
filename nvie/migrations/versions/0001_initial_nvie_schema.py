"""Initial NVIE schema (15 country-scoped, never-delete tables).

Revision ID: 0001_initial_nvie_schema
Revises:
Create Date: 2026-12-28
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0001_initial_nvie_schema"
down_revision = None
branch_labels = None
depends_on = None

LIFECYCLE = "('draft','active','expired','rejected')"
GOVT_CATS = "('central_govt','state_govt','ut_govt','psu','us_federal','us_state_govt')"


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    op.create_table(
        "countries",
        sa.Column("code", sa.String(8), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("currency", sa.String(8), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("languages", postgresql.JSONB, nullable=False, server_default="[]"),
        sa.Column("config", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
    )

    op.create_table(
        "api_clients",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False, unique=True),
        sa.Column("key_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("allowed_countries", postgresql.ARRAY(sa.String(8)), nullable=False),
        sa.Column("scopes", postgresql.ARRAY(sa.String(32)), nullable=False),
        sa.Column("rate_limit_rpm", sa.Integer, nullable=False, server_default="60"),
        sa.Column("is_admin", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "sources",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("source_code", sa.String(64), nullable=False, unique=True),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("category", sa.String(64), nullable=False),
        sa.Column("region_code", sa.String(32)),
        sa.Column("adapter_type", sa.String(32), nullable=False, server_default="html"),
        sa.Column("url", sa.Text),
        sa.Column("feed_url", sa.Text),
        sa.Column("terms_url", sa.Text),
        sa.Column("allowed_hosts", postgresql.ARRAY(sa.Text), nullable=False, server_default="{}"),
        sa.Column("organization", sa.String(160)),
        sa.Column("url_checked", sa.String(16), nullable=False, server_default="no"),
        sa.Column("terms_review", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("robots_allowed", sa.Boolean),
        sa.Column("allow_playwright", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("rate_limit_rpm", sa.Integer, nullable=False, server_default="10"),
        sa.Column("enabled", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("health_status", sa.String(24), nullable=False, server_default="unknown"),
        sa.Column("consecutive_failures", sa.Integer, nullable=False, server_default="0"),
        sa.Column("last_run_at", sa.DateTime(timezone=True)),
        sa.Column("last_success_at", sa.DateTime(timezone=True)),
        sa.Column("last_verified_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("url_checked IN ('no','yes','failed')", name="ck_sources_url_checked"),
        sa.CheckConstraint("terms_review IN ('pending','approved','rejected')", name="ck_sources_terms_review"),
        sa.CheckConstraint(
            "adapter_type IN ('rss','greenhouse','lever','ashby','smartrecruiters','adzuna','jooble','usajobs','html','pdf')",
            name="ck_sources_adapter_type",
        ),
    )
    op.create_index("ix_sources_country_enabled", "sources", ["country_code", "enabled"])

    op.create_table(
        "raw_documents",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id"), nullable=False),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("source_url", sa.Text, nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("content_type", sa.String(64), nullable=False, server_default="application/json"),
        sa.Column("raw_text", sa.Text, nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("processed_at", sa.DateTime(timezone=True)),
    )

    op.create_table(
        "jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id"), nullable=False),
        sa.Column("region_code", sa.String(32)),
        sa.Column("category", sa.String(64), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("organization", sa.String(200), nullable=False),
        sa.Column("department", sa.String(200)),
        sa.Column("locations", postgresql.JSONB, nullable=False, server_default="[]"),
        sa.Column("work_mode", sa.String(24)),
        sa.Column("employment_type", sa.String(32)),
        sa.Column("vacancies_count", sa.Integer),
        sa.Column("salary_text", sa.String(200)),
        sa.Column("eligibility_text", sa.Text),
        sa.Column("summary", sa.Text),
        sa.Column("apply_url", sa.Text, nullable=False),
        sa.Column("notification_url", sa.Text),
        sa.Column("source_url", sa.Text, nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True)),
        sa.Column("deadline_at", sa.DateTime(timezone=True)),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_link_checked_at", sa.DateTime(timezone=True)),
        sa.Column("dedupe_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("confidence_score", sa.Numeric(3, 2), nullable=False, server_default="0.00"),
        sa.Column("verification_flags", postgresql.JSONB, nullable=False, server_default="[]"),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("status_reason", sa.String(200)),
        sa.Column("ai_used", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"status IN {LIFECYCLE}", name="ck_jobs_status"),
        sa.CheckConstraint(
            f"NOT (status = 'active' AND category IN {GOVT_CATS}) OR (notification_url IS NOT NULL AND length(trim(notification_url)) > 8)",
            name="ck_jobs_govt_requires_notification_url",
        ),
        sa.CheckConstraint("confidence_score >= 0 AND confidence_score <= 1", name="ck_jobs_confidence_range"),
    )
    op.create_index("ix_jobs_country_status_cat", "jobs", ["country_code", "status", "category"])
    op.create_index("ix_jobs_region", "jobs", ["country_code", "region_code"])

    op.create_table(
        "articles",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id"), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("original_summary", sa.Text, nullable=False),
        sa.Column("tags", postgresql.ARRAY(sa.Text), nullable=False, server_default="{}"),
        sa.Column("source_name", sa.String(160), nullable=False),
        sa.Column("source_url", sa.Text, nullable=False),
        sa.Column("dedupe_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("published_at", sa.DateTime(timezone=True)),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("confidence_score", sa.Numeric(3, 2), nullable=False, server_default="0.00"),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("status_reason", sa.String(200)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"status IN {LIFECYCLE}", name="ck_articles_status"),
        sa.CheckConstraint("kind IN ('tech_news','ai_launch')", name="ck_articles_kind"),
    )

    op.create_table(
        "offers",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id"), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("provider_name", sa.String(160), nullable=False),
        sa.Column("description", sa.Text, nullable=False),
        sa.Column("offer_label", sa.String(32), nullable=False),
        sa.Column("source_url", sa.Text, nullable=False),
        sa.Column("dedupe_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("published_at", sa.DateTime(timezone=True)),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("confidence_score", sa.Numeric(3, 2), nullable=False, server_default="0.00"),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("status_reason", sa.String(200)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"status IN {LIFECYCLE}", name="ck_offers_status"),
        sa.CheckConstraint(
            "offer_label IN ('free','free_trial','student_only','paid_certificate','limited_time')",
            name="ck_offers_label",
        ),
    )

    op.create_table(
        "hiring_signals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id"), nullable=False),
        sa.Column("company_name", sa.String(200), nullable=False),
        sa.Column("signal_type", sa.String(32), nullable=False),
        sa.Column("summary", sa.Text, nullable=False),
        sa.Column("evidence_url", sa.Text, nullable=False),
        sa.Column("evidence_excerpt", sa.Text, nullable=False),
        sa.Column("evidence_date", sa.Date, nullable=False),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("confidence_score", sa.Numeric(3, 2), nullable=False, server_default="0.00"),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"status IN {LIFECYCLE}", name="ck_signals_status"),
        sa.CheckConstraint(
            "signal_type IN ('hiring_surge','campus_drive','freeze','layoff','trend_report')",
            name="ck_signals_type",
        ),
    )

    op.create_table(
        "ai_settings",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("provider", sa.String(32), nullable=False, server_default="groq"),
        sa.Column("model", sa.String(120), nullable=False, server_default="openai/gpt-oss-120b"),
        sa.Column("daily_call_cap", sa.Integer, nullable=False, server_default="500"),
        sa.Column("daily_token_cap", sa.Integer, nullable=False, server_default="250000"),
        sa.Column("paused", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("auto_approve_threshold", sa.Numeric(3, 2), nullable=False, server_default="0.85"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("id = 1", name="ck_ai_settings_singleton"),
    )

    op.create_table(
        "ai_usage_daily",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("day", sa.Date, nullable=False),
        sa.Column("country_code", sa.String(8), nullable=False, server_default="IN"),
        sa.Column("calls", sa.Integer, nullable=False, server_default="0"),
        sa.Column("tokens", sa.Integer, nullable=False, server_default="0"),
        sa.UniqueConstraint("day", "country_code", name="uq_ai_usage_day_country"),
    )

    op.create_table(
        "ai_cache",
        sa.Column("cache_key", sa.String(64), primary_key=True),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("response_json", postgresql.JSONB, nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "cv_sessions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("country_code", sa.String(8), sa.ForeignKey("countries.code"), nullable=False),
        sa.Column("client_id", sa.String(100), nullable=False),
        sa.Column("ip_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "ingestion_runs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id")),
        sa.Column("country_code", sa.String(8), nullable=False, server_default="IN"),
        sa.Column("task", sa.String(64), nullable=False),
        sa.Column("state", sa.String(24), nullable=False, server_default="queued"),
        sa.Column("stats", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
    )

    op.create_table(
        "ingestion_errors",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("run_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("ingestion_runs.id")),
        sa.Column("source_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("sources.id")),
        sa.Column("country_code", sa.String(8), nullable=False, server_default="IN"),
        sa.Column("error_code", sa.String(64), nullable=False),
        sa.Column("message", sa.Text, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "admin_audit_logs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("actor", sa.String(120), nullable=False),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("entity", sa.String(64), nullable=False),
        sa.Column("entity_id", sa.String(64), nullable=False),
        sa.Column("details", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.execute(
        """
        INSERT INTO ai_settings (id, provider, model, daily_call_cap, daily_token_cap, paused, auto_approve_threshold)
        VALUES (1, 'groq', 'openai/gpt-oss-120b', 500, 250000, TRUE, 0.85)
        ON CONFLICT (id) DO NOTHING
        """
    )


def downgrade() -> None:
    for table in [
        "admin_audit_logs",
        "ingestion_errors",
        "ingestion_runs",
        "cv_sessions",
        "ai_cache",
        "ai_usage_daily",
        "ai_settings",
        "hiring_signals",
        "offers",
        "articles",
        "jobs",
        "raw_documents",
        "sources",
        "api_clients",
        "countries",
    ]:
        op.drop_table(table)
