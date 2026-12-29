from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook
from sqlalchemy import create_engine, inspect

from app.core.config import settings
from app.db.stage_models import StageBase
from app.registry.excel_registry import (
    REGISTRY_COLUMNS,
    WORKSHEET_NAME,
    RegistryRecord,
    export_sources_xlsx,
    import_sources_xlsx,
    normalize_registry_url,
    records_from_csv_files,
    sanitize_cell_text,
)

ROOT = Path(__file__).resolve().parents[1]


def test_integration_flag_defaults_disabled() -> None:
    assert settings.nvie_integration_enabled is False


def test_url_normalization_preserves_significant_params_and_blocks_creds_or_private() -> None:
    u = normalize_registry_url("https://Boards-API.Greenhouse.io/v1/boards/gitlab/jobs/?utm_source=x&board=gitlab&fbclid=123")
    assert u == "https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?board=gitlab"

    with pytest.raises(ValueError, match="credentials"):
        normalize_registry_url("https://user:pass@example.org/jobs")
    with pytest.raises(ValueError, match="Private"):
        normalize_registry_url("http://127.0.0.1:8080/internal")
    with pytest.raises(ValueError, match="Private"):
        normalize_registry_url("https://10.0.0.5/api")
    with pytest.raises(ValueError, match="scheme"):
        normalize_registry_url("javascript:alert(1)")


def test_formula_injection_sanitized_on_export() -> None:
    assert sanitize_cell_text("=CMD|' /C calc'!A0").startswith("'=")
    assert sanitize_cell_text("+1+1").startswith("'+")
    assert sanitize_cell_text("@SUM(A1:A2)").startswith("'@")
    assert sanitize_cell_text("UPSC") == "UPSC"


def test_excel_registry_single_sheet_roundtrip_and_dry_run_diff(tmp_path: Path) -> None:
    recs = records_from_csv_files(ROOT / "data" / "newvacancy-sources.csv", ROOT / "data" / "us-sources.csv")
    assert len(recs) == 181  # 169 IN + 12 US
    assert all(r.enabled is False for r in recs)

    xlsx = tmp_path / "NVIE_Sources.xlsx"
    export_sources_xlsx(recs, xlsx)

    wb = load_workbook(xlsx, read_only=False)
    try:
        assert wb.sheetnames == [WORKSHEET_NAME]
        ws = wb[WORKSHEET_NAME]
        assert ws.freeze_panes == "A2"
        assert ws.auto_filter.ref == "A1:Y182"
        header = tuple(c.value for c in ws[1])
        assert header == REGISTRY_COLUMNS
    finally:
        wb.close()

    # Idempotent re-import matches every record cleanly
    res = import_sources_xlsx(xlsx, existing_records=recs, dry_run=True)
    assert res["total"] == 181
    assert len(res["diff"]["added"]) == 0
    assert len(res["diff"]["updated"]) == 0
    assert len(res["diff"]["removed"]) == 0
    assert len(res["diff"]["unchanged"]) == 181
    assert res["counts"]["by_country"] == {"IN": 169, "US": 12}
    assert res["counts"]["enabled"] == 0
    assert res["counts"]["target_800_gap"] == 800

    # Dry-run diff detects an edited record
    modified = [r.model_copy(update={"owner": "ops"}) if r.source_id == "US_FED_001" else r for r in recs]
    diff_res = import_sources_xlsx(xlsx, existing_records=modified, dry_run=True)
    assert diff_res["diff"]["updated"] == ["US_FED_001"]


def test_excel_import_rejects_multi_sheet_duplicates_and_keeps_unverified_disabled(tmp_path: Path) -> None:
    multi = tmp_path / "multi.xlsx"
    wb = Workbook()
    wb.active.title = WORKSHEET_NAME
    wb.active.append(list(REGISTRY_COLUMNS))
    wb.create_sheet("Extra")
    wb.save(multi)
    with pytest.raises(ValueError, match="exactly 1 worksheet"):
        import_sources_xlsx(multi)

    dup = tmp_path / "dup.xlsx"
    r1 = RegistryRecord(
        source_id="IN_TEST_001", name="Test A", country="IN", category="central_govt",
        official_url="https://example.gov.in", endpoint="https://example.gov.in/feed.xml",
        permission_evidence="pending", verification_status="unverified", enabled=True,
    )
    export_sources_xlsx([r1], dup)
    imported = import_sources_xlsx(dup, dry_run=True)
    # Unverified + pending source MUST be forced disabled on import
    assert imported["records"][0].enabled is False

    # Inject duplicate row directly into workbook
    wb2 = load_workbook(dup)
    wb2[WORKSHEET_NAME].append(r1.to_row())
    wb2.save(dup)
    with pytest.raises(ValueError, match="duplicate Source ID"):
        import_sources_xlsx(dup)


def test_stage1_models_create_and_rollback_in_isolated_sqlite() -> None:
    engine = create_engine("sqlite:///:memory:")
    StageBase.metadata.create_all(engine)
    tables = set(inspect(engine).get_table_names())
    expected = {
        "record_revisions",
        "record_evidence",
        "run_checkpoints",
        "failure_queue",
        "discovered_domains",
        "alert_subscriptions",
        "alert_deliveries",
    }
    assert expected.issubset(tables)

    StageBase.metadata.drop_all(engine)
    assert inspect(engine).get_table_names() == []

    mig_path = ROOT / "migrations" / "versions" / "0004_stage1_registry_and_pipeline.py"
    spec = importlib.util.spec_from_file_location("mig0004", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.down_revision == "0003_phase3_to_5_extensions"
    assert callable(mod.upgrade) and callable(mod.downgrade)
