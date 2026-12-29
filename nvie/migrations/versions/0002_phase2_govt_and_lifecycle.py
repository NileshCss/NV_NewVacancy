"""Phase 2: government notice metadata, source crawl_config, dead-link tracking, and scoped govt notification constraint.

Revision ID: 0002_phase2_govt_and_lifecycle
Revises: 0001_initial_nvie_schema
Create Date: 2026-12-28
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0002_phase2_govt_and_lifecycle"
down_revision = "0001_initial_nvie_schema"
branch_labels = None
depends_on = None

GOVT_CATS = "('central_govt','state_govt','ut_govt','psu','us_federal','us_state_govt')"


def upgrade() -> None:
    op.add_column(
        "sources",
        sa.Column("crawl_config", postgresql.JSONB, nullable=False, server_default="{}"),
    )
    op.add_column(
        "jobs",
        sa.Column("advertisement_no", sa.String(120), nullable=True),
    )
    op.add_column(
        "jobs",
        sa.Column("dead_link_failures", sa.Integer, nullable=False, server_default="0"),
    )

    op.execute("ALTER TABLE jobs DROP CONSTRAINT IF EXISTS ck_jobs_govt_requires_notification_url")
    op.execute(
        f"""
        ALTER TABLE jobs
        ADD CONSTRAINT ck_jobs_govt_requires_notification_url
        CHECK (
            NOT (status = 'active' AND category IN {GOVT_CATS})
            OR (notification_url IS NOT NULL AND length(trim(notification_url)) > 8)
        )
        """
    )

    op.create_index("ix_jobs_expiry_scan", "jobs", ["country_code", "status", "deadline_at"])
    op.create_index("ix_jobs_link_check", "jobs", ["country_code", "status", "last_link_checked_at"])


def downgrade() -> None:
    op.drop_index("ix_jobs_link_check", table_name="jobs")
    op.drop_index("ix_jobs_expiry_scan", table_name="jobs")

    op.drop_column("jobs", "dead_link_failures")
    op.drop_column("jobs", "advertisement_no")
    op.drop_column("sources", "crawl_config")
