"""Manage canonical NVIE source registry and single-sheet NVIE_Sources.xlsx."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.registry.excel_registry import (
    export_sources_xlsx,
    import_sources_xlsx,
    records_from_csv_files,
    summarize_registry_counts,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="NVIE Source Registry CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_exp = sub.add_parser("export", help="Export canonical CSVs to single-sheet NVIE_Sources.xlsx")
    p_exp.add_argument("--in-csv", default=str(ROOT / "data" / "newvacancy-sources.csv"))
    p_exp.add_argument("--us-csv", default=str(ROOT / "data" / "us-sources.csv"))
    p_exp.add_argument("--out", default=str(ROOT / "data" / "NVIE_Sources.xlsx"))

    p_imp = sub.add_parser("import", help="Validate/import NVIE_Sources.xlsx")
    p_imp.add_argument("--file", default=str(ROOT / "data" / "NVIE_Sources.xlsx"))
    p_imp.add_argument("--dry-run", action="store_true", default=True)

    p_cov = sub.add_parser("coverage", help="Print registry counts JSON")
    p_cov.add_argument("--file", default=str(ROOT / "data" / "NVIE_Sources.xlsx"))

    args = parser.parse_args()
    if args.cmd == "export":
        recs = records_from_csv_files(args.in_csv, args.us_csv)
        out = export_sources_xlsx(recs, args.out)
        print(json.dumps({"exported": str(out), "counts": summarize_registry_counts(recs)}, indent=2))
    elif args.cmd == "import":
        canonical = records_from_csv_files(ROOT / "data/newvacancy-sources.csv", ROOT / "data/us-sources.csv")
        res = import_sources_xlsx(args.file, existing_records=canonical, dry_run=args.dry_run)
        print(json.dumps({"dry_run": res["dry_run"], "total": res["total"], "diff": {k: len(v) for k, v in res["diff"].items()}, "counts": res["counts"]}, indent=2))
    elif args.cmd == "coverage":
        res = import_sources_xlsx(args.file, dry_run=True)
        print(json.dumps(res["counts"], indent=2))


if __name__ == "__main__":
    main()
