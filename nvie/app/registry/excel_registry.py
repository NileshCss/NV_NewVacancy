from __future__ import annotations

import ipaddress
import re
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pydantic import BaseModel

from app.core.countries import get_country_registry
from app.registry.csv_importer import parse_sources_csv

WORKSHEET_NAME = "NVIE_Sources"

REGISTRY_COLUMNS: tuple[str, ...] = (
    "Source ID",
    "Name",
    "Organization",
    "Country",
    "State/UT",
    "District or Scope",
    "Category",
    "Subcategory",
    "Official URL",
    "Endpoint",
    "Collection Method",
    "Permission Evidence",
    "Connector",
    "Interval",
    "Timezone",
    "Enabled",
    "Verification Status",
    "Last Checked",
    "Last Success",
    "Next Run",
    "Health",
    "Consecutive Failures",
    "Last Error",
    "Owner",
    "Notes",
)

SIGNIFICANT_QUERY_PARAMS = frozenset({
    "board",
    "department",
    "category",
    "state",
    "page",
    "id",
    "resultsperpage",
    "keyword",
    "location",
    "country",
    "lang",
    "feed",
    "type",
})

TRACKING_PARAM_PREFIXES = ("utm_", "mc_")
TRACKING_PARAMS = frozenset({"fbclid", "gclid", "msclkid", "ref", "source", "_ga"})
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def sanitize_cell_text(value: Any) -> str:
    """Neutralize spreadsheet formula injection when exporting untrusted strings."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in FORMULA_PREFIXES:
        return "'" + text
    return text


def unsanitize_cell_text(value: Any) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if text.startswith("'") and len(text) > 1 and text[1] in FORMULA_PREFIXES:
        return text[1:].strip()
    return text


def _is_private_or_local_host(host: str) -> bool:
    low = host.strip().lower().strip("[]")
    if not low or low in {"localhost"} or low.endswith((".local", ".internal")):
        return True
    try:
        ip = ipaddress.ip_address(low)
        return not ip.is_global
    except ValueError:
        return False


def normalize_registry_url(raw_url: str | None) -> str | None:
    """Normalize HTTP(S) URLs, reject embedded credentials and private targets, keep significant query params."""
    text = unsanitize_cell_text(raw_url)
    if not text:
        return None
    parsed = urlparse(text)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError(f"Unsupported URL scheme: {parsed.scheme}")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("URL must not contain embedded credentials")
    if not parsed.hostname or _is_private_or_local_host(parsed.hostname):
        raise ValueError(f"Private or invalid host rejected: {parsed.hostname}")

    kept_params = []
    for k, v in parse_qsl(parsed.query, keep_blank_values=True):
        kl = k.lower()
        if re.sub(r"[^a-z0-9]", "", kl) in {
            "token", "key", "apikey", "password", "secret", "authorization",
            "accesstoken", "clientsecret", "signature", "xamzsignature", "xamzcredential", "sig",
        }:
            raise ValueError("URL must not contain credentials in query parameters")
        if kl in TRACKING_PARAMS or kl.startswith(TRACKING_PARAM_PREFIXES):
            continue
        kept_params.append((k, v))
    kept_params.sort(key=lambda pair: (pair[0].lower(), pair[1]))
    query = urlencode(kept_params)
    path = re.sub(r"/{2,}", "/", parsed.path or "")
    if path != "/" and path.endswith("/"):
        path = path.rstrip("/")
    netloc = parsed.hostname.lower()
    if parsed.port and not ((parsed.scheme == "https" and parsed.port == 443) or (parsed.scheme == "http" and parsed.port == 80)):
        netloc = f"{netloc}:{parsed.port}"
    return urlunparse((parsed.scheme.lower(), netloc, path, "", query, ""))


class RegistryRecord(BaseModel):
    source_id: str
    name: str
    organization: str = ""
    country: str
    state_ut: str = ""
    district_or_scope: str = ""
    category: str
    subcategory: str = ""
    official_url: str | None = None
    endpoint: str | None = None
    collection_method: str = "html"
    permission_evidence: str = "pending"
    connector: str = "html"
    interval: str = "6h"
    timezone: str = "Asia/Kolkata"
    enabled: bool = False
    verification_status: str = "unverified"
    last_checked: str = ""
    last_success: str = ""
    next_run: str = ""
    health: str = "unknown"
    consecutive_failures: int = 0
    last_error: str = ""
    owner: str = "unassigned"
    notes: str = ""

    def to_row(self) -> list[Any]:
        return [
            sanitize_cell_text(self.source_id),
            sanitize_cell_text(self.name),
            sanitize_cell_text(self.organization),
            sanitize_cell_text(self.country),
            sanitize_cell_text(self.state_ut),
            sanitize_cell_text(self.district_or_scope),
            sanitize_cell_text(self.category),
            sanitize_cell_text(self.subcategory),
            sanitize_cell_text(self.official_url or ""),
            sanitize_cell_text(self.endpoint or ""),
            sanitize_cell_text(self.collection_method),
            sanitize_cell_text(self.permission_evidence),
            sanitize_cell_text(self.connector),
            sanitize_cell_text(self.interval),
            sanitize_cell_text(self.timezone),
            "true" if self.enabled else "false",
            sanitize_cell_text(self.verification_status),
            sanitize_cell_text(self.last_checked),
            sanitize_cell_text(self.last_success),
            sanitize_cell_text(self.next_run),
            sanitize_cell_text(self.health),
            int(self.consecutive_failures),
            sanitize_cell_text(self.last_error),
            sanitize_cell_text(self.owner),
            sanitize_cell_text(self.notes),
        ]


def _collection_method_for(connector: str) -> str:
    if connector in {"greenhouse", "lever", "ashby", "smartrecruiters", "adzuna", "jooble", "usajobs"}:
        return "official_api"
    if connector == "rss":
        return "rss_feed"
    if connector == "pdf":
        return "pdf_notification"
    return "html_page"


def records_from_csv_files(in_csv: str | Path, us_csv: str | Path | None = None) -> list[RegistryRecord]:
    reg = get_country_registry()
    records: list[RegistryRecord] = []
    seen_ids: set[str] = set()

    pairs: list[tuple[str | Path, str]] = [(in_csv, "IN")]
    if us_csv and Path(us_csv).exists():
        pairs.append((us_csv, "US"))

    for path, country in pairs:
        cc = reg.get(country)
        for row in parse_sources_csv(path, default_country=country):
            if row.source_code in seen_ids:
                raise ValueError(f"Duplicate Source ID across CSVs: {row.source_code}")
            seen_ids.add(row.source_code)
            norm_url = normalize_registry_url(row.url)
            norm_ep = normalize_registry_url(row.feed_url)
            # Retain unresolved leads in the input CSV, never in coverage totals.
            if not (norm_url or norm_ep) or is_placeholder(row.name):
                continue
            records.append(
                RegistryRecord(
                    source_id=row.source_code,
                    name=row.name,
                    organization=row.name,
                    country=country,
                    state_ut=row.region_code or "",
                    district_or_scope="national" if row.category in {"central_govt", "psu", "us_federal"} else "regional_or_employer",
                    category=row.category,
                    subcategory=row.adapter_type,
                    official_url=norm_url,
                    endpoint=norm_ep,
                    collection_method=_collection_method_for(row.adapter_type),
                    permission_evidence=row.terms_review,
                    connector=row.adapter_type,
                    interval="6h" if row.adapter_type in {"html", "pdf"} else "1h",
                    timezone=cc.timezone,
                    enabled=False,  # Always disabled until verified & approved
                    verification_status="discovered",
                    health="unknown",
                    consecutive_failures=0,
                    owner="unassigned",
                )
            )
    records.sort(key=lambda r: (r.country, r.source_id))
    return records


def is_placeholder(name: str) -> bool:
    return bool(re.search(r"\b(?:placeholder|sample board)\b", name, re.I))


def export_sources_xlsx(records: list[RegistryRecord], output_path: str | Path) -> Path:
    """Export canonical registry to exactly ONE filterable worksheet with frozen header row."""
    seen_ids: set[str] = set()
    destinations = set()
    for rec in records:
        url = normalize_registry_url(rec.official_url)
        dest = normalize_registry_url(rec.endpoint) or url
        if not dest or not rec.name.strip() or is_placeholder(rec.name):
            raise ValueError("Expected a named, non-placeholder source with a URL")
        if (rec.country, dest) in destinations:
            raise ValueError("Duplicate source destination")
        destinations.add((rec.country, dest))
        if rec.source_id in seen_ids:
            raise ValueError(f"Duplicate Source ID in export: {rec.source_id}")
        seen_ids.add(rec.source_id)

    wb = Workbook()
    ws = wb.active
    ws.title = WORKSHEET_NAME
    ws.append(list(REGISTRY_COLUMNS))

    header_fill = PatternFill(start_color="123B34", end_color="123B34", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for col_idx in range(1, len(REGISTRY_COLUMNS) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font

    for rec in sorted(records, key=lambda r: (r.country, r.source_id)):
        ws.append(rec.to_row())

    ws.freeze_panes = "B2"
    ws.sheet_view.showGridLines = False
    ws.row_dimensions[1].height = 26
    last_col = get_column_letter(len(REGISTRY_COLUMNS))
    ws.auto_filter.ref = f"A1:{last_col}{max(1, len(records) + 1)}"

    for col_idx, name in enumerate(REGISTRY_COLUMNS, start=1):
        cells = ws[get_column_letter(col_idx)]
        width = min(60, max(16, len(name) + 6, max(len(str(c.value or "")) for c in cells) + 3))
        ws.column_dimensions[get_column_letter(col_idx)].width = width
        for cell in cells:
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            if cell.row > 1:
                ws.row_dimensions[cell.row].height = 42
                if cell.row % 2 == 0:
                    cell.fill = PatternFill("solid", fgColor="EFF7F5")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out)
    return out


def import_sources_xlsx(
    xlsx_path: str | Path,
    *,
    existing_records: list[RegistryRecord] | None = None,
    dry_run: bool = True,
) -> dict[str, Any]:
    """Validate and import single-sheet NVIE_Sources.xlsx with duplicate rejection and dry-run diff."""
    wb = load_workbook(xlsx_path, read_only=True, data_only=False)
    try:
        if len(wb.sheetnames) != 1:
            raise ValueError(f"Expected exactly 1 worksheet, found {len(wb.sheetnames)}: {wb.sheetnames}")
        ws = wb[wb.sheetnames[0]]
        rows = []
        for row in ws.iter_rows():
            if any(cell.data_type == "f" for cell in row):
                raise ValueError("Registry formulas are not permitted")
            rows.append([cell.value for cell in row])
    finally:
        wb.close()

    if not rows:
        raise ValueError("Workbook is empty")
    header = tuple(str(h or "").strip() for h in rows[0])
    if header != REGISTRY_COLUMNS:
        raise ValueError(f"Header mismatch. Expected {REGISTRY_COLUMNS}, got {header}")

    reg = get_country_registry()
    parsed: list[RegistryRecord] = []
    seen_ids: set[str] = set()
    seen_endpoints: set[tuple[str, str]] = set()
    errors: list[str] = []

    for row_num, raw in enumerate(rows[1:], start=2):
        if not raw or not any(v not in (None, "") for v in raw):
            continue
        data = {col: raw[i] if i < len(raw) else None for i, col in enumerate(REGISTRY_COLUMNS)}
        source_id = unsanitize_cell_text(data["Source ID"])
        country = unsanitize_cell_text(data["Country"]).upper()
        category = unsanitize_cell_text(data["Category"])
        if not source_id:
            errors.append(f"Row {row_num}: missing Source ID")
            continue
        if source_id in seen_ids:
            errors.append(f"Row {row_num}: duplicate Source ID '{source_id}'")
            continue
        seen_ids.add(source_id)

        try:
            cc = reg.get(country)
        except KeyError:
            errors.append(f"Row {row_num}: unknown country '{country}'")
            continue
        if not cc.is_valid_category(category):
            errors.append(f"Row {row_num}: invalid category '{category}' for {country}")
            continue

        try:
            norm_url = normalize_registry_url(data["Official URL"])
            norm_ep = normalize_registry_url(data["Endpoint"])
        except ValueError as exc:
            errors.append(f"Row {row_num} ({source_id}): {exc}")
            continue

        name = unsanitize_cell_text(data["Name"])
        if not name or is_placeholder(name) or not (norm_ep or norm_url):
            errors.append(f"Row {row_num}: missing or placeholder source")
            continue
        if norm_ep or norm_url:
            ep_key = (country, norm_ep or norm_url)
            if ep_key in seen_endpoints:
                errors.append(f"Row {row_num}: duplicate endpoint for {country}")
                continue
            seen_endpoints.add(ep_key)

        perm = unsanitize_cell_text(data["Permission Evidence"]).lower() or "pending"
        ver = unsanitize_cell_text(data["Verification Status"]).lower() or "unverified"
        want_enabled = str(data["Enabled"] or "").strip().lower() in {"true", "1", "yes"}
        # Unverified or unapproved sources MUST stay disabled on import.
        enabled = bool(want_enabled and perm == "approved" and ver in {"verified", "live_verified"})

        parsed.append(
            RegistryRecord(
                source_id=source_id,
                name=unsanitize_cell_text(data["Name"]),
                organization=unsanitize_cell_text(data["Organization"]),
                country=country,
                state_ut=unsanitize_cell_text(data["State/UT"]),
                district_or_scope=unsanitize_cell_text(data["District or Scope"]),
                category=category,
                subcategory=unsanitize_cell_text(data["Subcategory"]),
                official_url=norm_url,
                endpoint=norm_ep,
                collection_method=unsanitize_cell_text(data["Collection Method"]) or "html_page",
                permission_evidence=perm,
                connector=unsanitize_cell_text(data["Connector"]) or "html",
                interval=unsanitize_cell_text(data["Interval"]) or "6h",
                timezone=unsanitize_cell_text(data["Timezone"]) or cc.timezone,
                enabled=enabled,
                verification_status=ver,
                last_checked=unsanitize_cell_text(data["Last Checked"]),
                last_success=unsanitize_cell_text(data["Last Success"]),
                next_run=unsanitize_cell_text(data["Next Run"]),
                health=unsanitize_cell_text(data["Health"]) or "unknown",
                consecutive_failures=int(data["Consecutive Failures"] or 0),
                last_error=unsanitize_cell_text(data["Last Error"]),
                owner=unsanitize_cell_text(data["Owner"]) or "unassigned",
                notes=unsanitize_cell_text(data["Notes"]),
            )
        )

    if errors:
        raise ValueError("Validation failed:\n" + "\n".join(errors))

    existing_map = {r.source_id: r for r in (existing_records or [])}
    added, updated, unchanged = [], [], []
    for rec in parsed:
        prev = existing_map.get(rec.source_id)
        if prev is None:
            added.append(rec.source_id)
        elif prev.model_dump() != rec.model_dump():
            updated.append(rec.source_id)
        else:
            unchanged.append(rec.source_id)
    removed = sorted(set(existing_map.keys()) - {r.source_id for r in parsed})

    return {
        "dry_run": dry_run,
        "total": len(parsed),
        "records": parsed,
        "diff": {
            "added": added,
            "updated": updated,
            "unchanged": unchanged,
            "removed": removed,
        },
        "counts": summarize_registry_counts(parsed),
    }


def summarize_registry_counts(records: list[RegistryRecord]) -> dict[str, Any]:
    by_country: dict[str, int] = {}
    for r in records:
        by_country[r.country] = by_country.get(r.country, 0) + 1
    return {
        "discovered": len(records),
        "with_url_or_endpoint": sum(1 for r in records if r.official_url or r.endpoint),
        "missing_url": sum(1 for r in records if not r.official_url and not r.endpoint),
        "permission_cleared": sum(1 for r in records if r.permission_evidence == "approved"),
        "fetched": sum(1 for r in records if r.last_success),
        "parsed": sum(1 for r in records if r.verification_status in {"parsed", "verified", "live_verified"}),
        "healthy": sum(1 for r in records if r.health == "healthy"),
        "enabled": sum(1 for r in records if r.enabled),
        "target_800_gap": max(0, 800 - sum(1 for r in records if r.health == "healthy")),
        "by_country": by_country,
    }
