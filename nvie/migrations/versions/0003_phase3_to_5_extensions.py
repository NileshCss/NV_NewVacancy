"""Phases 3-5: private employer skills/experience, content verification flags, hiring signal dedupe, and query indexes.

Revision ID: 0003_phase3_to_5_extensions
Revises: 0002_phase2_govt_and_lifecycle
Create Date: 2026-12-28
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0003_phase3_to_5_extensions"
down_revision = "0002_phase2_govt_and_lifecycle"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("jobs", sa.Column("experience_text", sa.String(120), nullable=True))
    op.add_column("jobs", sa.Column("skills", postgresql.JSONB, nullable=False, server_default="[]"))

    op.add_column("articles", sa.Column("verification_flags", postgresql.JSONB, nullable=False, server_default="[]"))
    op.add_column("offers", sa.Column("verification_flags", postgresql.JSONB, nullable=False, server_default="[]"))

    op.add_column("hiring_signals", sa.Column("dedupe_hash", sa.String(64), nullable=True))
    op.execute(
        """
        UPDATE hiring_signals
        SET dedupe_hash = encode(sha256(convert_to(id::text, 'UTF8')), 'hex')
        WHERE dedupe_hash IS NULL
        """
    )
    op.alter_column("hiring_signals", "dedupe_hash", nullable=False)
    op.create_unique_constraint("uq_hiring_signals_dedupe_hash", "hiring_signals", ["dedupe_hash"])
    op.add_column("hiring_signals", sa.Column("verification_flags", postgresql.JSONB, nullable=False, server_default="[]"))
    op.add_column("hiring_signals", sa.Column("status_reason", sa.String(200), nullable=True))

    op.create_index("ix_articles_country_status_kind", "articles", ["country_code", "status", "kind"])
    op.create_index("ix_offers_country_status_label", "offers", ["country_code", "status", "offer_label"])
    op.create_index("ix_offers_expiry_scan", "offers", ["country_code", "status", "expires_at"])
    op.create_index("ix_signals_country_status_company", "hiring_signals", ["country_code", "status", "company_name"])


def downgrade() -> None:
    op.drop_index("ix_signals_country_status_company", table_name="hiring_signals")
    op.drop_index("ix_offers_expiry_scan", table_name="offers")
    op.drop_index("ix_offers_country_status_label", table_name="offers")
    op.drop_index("ix_articles_country_status_kind", table_name="articles")

    op.drop_column("hiring_signals", "status_reason")
    op.drop_column("hiring_signals", "verification_flags")
    op.drop_constraint("uq_hiring_signals_dedupe_hash", "hiring_signals", type_="unique")
    op.drop_column("hiring_signals", "dedupe_hash")

    op.drop_column("offers", "verification_flags")
    op.drop_column("articles", "verification_flags")

    op.drop_column("jobs", "skills")
    op.drop_column("jobs", "experience_text")
