"""Stage 1: Registry metadata columns, revisions, evidence, checkpoints, failure queue, discovery, alerts.

Revision ID: 0004_stage1_registry_and_pipeline
Revises: 0003_phase3_to_5_extensions
Create Date: 2026-12-29
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0004_stage1_registry_and_pipeline"
down_revision = "0003_phase3_to_5_extensions"
branch_labels = None
depends_on = None


_SOURCE_COLUMNS = [
    ("subcategory", sa.String(64)),
    ("district_or_scope", sa.String(120)),
    ("permission_evidence", sa.Text()),
    ("verification_status", sa.String(32)),
    ("next_run_at", sa.DateTime(timezone=True)),
    ("last_error", sa.Text()),
    ("owner", sa.String(120)),
    ("notes", sa.Text()),
]


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "sources" in tables:
        existing_cols = {c["name"] for c in inspector.get_columns("sources")}
        for col_name, col_type in _SOURCE_COLUMNS:
            if col_name not in existing_cols:
                op.add_column("sources", sa.Column(col_name, col_type, nullable=True))

    if "record_revisions" not in tables:
        op.create_table(
            "record_revisions",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("entity_type", sa.String(32), nullable=False),
            sa.Column("entity_id", sa.String(128), nullable=False),
            sa.Column("revision_no", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("content_hash", sa.String(64), nullable=False),
            sa.Column("change_summary", sa.String(240), nullable=True),
            sa.Column("snapshot", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("entity_type", "entity_id", "revision_no", name="uq_record_rev"),
        )

    if "record_evidence" not in tables:
        op.create_table(
            "record_evidence",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("entity_type", sa.String(32), nullable=False),
            sa.Column("entity_id", sa.String(128), nullable=False),
            sa.Column("field_name", sa.String(64), nullable=False),
            sa.Column("quoted_text", sa.Text(), nullable=False),
            sa.Column("source_url", sa.Text(), nullable=False),
            sa.Column("page_number", sa.Integer(), nullable=True),
            sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
        )

    if "run_checkpoints" not in tables:
        op.create_table(
            "run_checkpoints",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("source_code", sa.String(64), nullable=False),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("cursor_key", sa.String(64), nullable=False, server_default="default"),
            sa.Column("cursor_value", sa.Text(), nullable=True),
            sa.Column("etag", sa.String(256), nullable=True),
            sa.Column("last_modified", sa.String(128), nullable=True),
            sa.Column("last_content_hash", sa.String(64), nullable=True),
            sa.Column("last_good_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_outcome", sa.String(32), nullable=False, server_default="pending"),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("source_code", "cursor_key", name="uq_run_checkpoint"),
        )

    if "failure_queue" not in tables:
        op.create_table(
            "failure_queue",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("source_code", sa.String(64), nullable=False),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("stage", sa.String(32), nullable=False),
            sa.Column("error_code", sa.String(64), nullable=False),
            sa.Column("error_message", sa.Text(), nullable=False),
            sa.Column("payload_ref", sa.JSON(), nullable=False),
            sa.Column("attempts", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("status", sa.String(24), nullable=False, server_default="queued"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("replayed_at", sa.DateTime(timezone=True), nullable=True),
        )

    if "discovered_domains" not in tables:
        op.create_table(
            "discovered_domains",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("domain", sa.String(255), nullable=False),
            sa.Column("sample_url", sa.Text(), nullable=False),
            sa.Column("discovered_from_source", sa.String(64), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default="pending_review"),
            sa.Column("review_note", sa.Text(), nullable=True),
            sa.Column("discovered_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint("country_code", "domain", name="uq_discovered_domain"),
        )

    if "alert_subscriptions" not in tables:
        op.create_table(
            "alert_subscriptions",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(128), nullable=False),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("timezone", sa.String(64), nullable=False, server_default="Asia/Kolkata"),
            sa.Column("categories", sa.JSON(), nullable=False),
            sa.Column("locations", sa.JSON(), nullable=False),
            sa.Column("employers", sa.JSON(), nullable=False),
            sa.Column("qualification", sa.String(120), nullable=True),
            sa.Column("experience_level", sa.String(64), nullable=True),
            sa.Column("frequency", sa.String(16), nullable=False, server_default="instant"),
            sa.Column("quiet_start_hour", sa.Integer(), nullable=False, server_default="22"),
            sa.Column("quiet_end_hour", sa.Integer(), nullable=False, server_default="7"),
            sa.Column("email_opt_in", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("whatsapp_opt_in", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("push_opt_in", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("email_target", sa.String(255), nullable=True),
            sa.Column("whatsapp_target", sa.String(32), nullable=True),
            sa.Column("push_token", sa.String(255), nullable=True),
            sa.Column("unsubscribe_token", sa.String(64), nullable=False, unique=True),
            sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )

    if "alert_deliveries" not in tables:
        op.create_table(
            "alert_deliveries",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("subscription_id", sa.String(36), nullable=False),
            sa.Column("user_id", sa.String(128), nullable=False),
            sa.Column("country_code", sa.String(8), nullable=False),
            sa.Column("event_revision", sa.String(128), nullable=False),
            sa.Column("channel", sa.String(16), nullable=False),
            sa.Column("recipient_redacted", sa.String(128), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default="sandbox_sent"),
            sa.Column("reason", sa.String(240), nullable=True),
            sa.Column("attempts", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "event_revision", "channel", name="uq_alert_dedupe"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    for tbl in (
        "alert_deliveries",
        "alert_subscriptions",
        "discovered_domains",
        "failure_queue",
        "run_checkpoints",
        "record_evidence",
        "record_revisions",
    ):
        if tbl in tables:
            op.drop_table(tbl)

    if "sources" in tables:
        existing_cols = {c["name"] for c in inspector.get_columns("sources")}
        for col_name, _ in reversed(_SOURCE_COLUMNS):
            if col_name in existing_cols:
                op.drop_column("sources", col_name)
