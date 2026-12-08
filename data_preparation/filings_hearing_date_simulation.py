#!/usr/bin/env python3
"""
filings_hearing_date_simulation.py

Simulates realistic upcoming court hearing dates ('hearing_date', YYYY-MM-DD)
for every record in BigQuery `court_eviction_filings` (and `court_eviction_filings_embedded`
if present), while syncing local Parquet and fallback JSON copies.

Uses deterministic per-`filing_record_id` hashing so BigQuery and local files always
receive identical hearing dates regardless of scan order, and uses additive
ALTER TABLE + MERGE so existing embeddings and rows are never truncated or lost.
"""

import argparse
import datetime
import hashlib
import json
import random
import re
from pathlib import Path
from typing import Dict, Optional

import pandas as pd
from google.cloud import bigquery
from google.api_core.exceptions import NotFound


DEFAULT_PROJECT_ID = "qwiklabs-gcp-00-1dcfb9a8d513"
DEFAULT_DATASET = "a4i_housing_embedding"
DEFAULT_LOCATION = "US"
RAW_TABLE = "court_eviction_filings"
EMBEDDED_TABLE = "court_eviction_filings_embedded"
BASE_DATE = datetime.date(2026, 12, 8)
COURT_HOLIDAYS = {
    datetime.date(2026, 12, 25),
    datetime.date(2027, 1, 1),
    datetime.date(2027, 1, 18),
}

_VALID_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_VALID_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_VALID_BQ_IDENT_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def simulate_hearing_date_for_record(
    filing_record_id: str,
    default_judgments_count: int = 0,
    nonpayment_filings_count: int = 0,
    base_date: datetime.date = BASE_DATE,
    seed: int = 42,
) -> str:
    """
    Deterministically simulates a court business-day hearing_date (YYYY-MM-DD)
    keyed by `filing_record_id` so BigQuery and Parquet stay identical.
    """
    digest = hashlib.sha256(f"{seed}:{filing_record_id}".encode("utf-8")).hexdigest()[:16]
    rng = random.Random(int(digest, 16))
    roll = rng.random()

    # Keep nonpayment_filings_count subtly factored into near-term docket pressure
    high_volume_nonpayment = nonpayment_filings_count >= 25

    if (default_judgments_count >= 4 and roll < 0.35) or roll < 0.20:
        # Urgent window (<= 96h from base_date -> 2026-12-09..2026-12-11)
        days_ahead = rng.randint(1, 3)
    elif roll < 0.55 or (high_volume_nonpayment and roll < 0.65):
        # Near-term (1-2 weeks)
        days_ahead = rng.randint(6, 15)
    elif roll < 0.85:
        # Medium-term (2-4 weeks)
        days_ahead = rng.randint(16, 30)
    else:
        # Standard docket (4-6 weeks)
        days_ahead = rng.randint(31, 45)

    target_date = base_date + datetime.timedelta(days=days_ahead)
    while target_date.weekday() >= 5 or target_date in COURT_HOLIDAYS:
        target_date += datetime.timedelta(days=1)

    return target_date.isoformat()


def _validate_identifier(value: str, label: str) -> str:
    if not _VALID_BQ_IDENT_RE.match(value):
        raise ValueError(f"Invalid BigQuery {label}: {value!r}")
    return value


def _build_merge_sql(
    project_id: str,
    dataset_id: str,
    table_name: str,
    updates: Dict[str, str],
) -> str:
    struct_literals = []
    for fid, hdate in updates.items():
        if not _VALID_ID_RE.match(fid):
            raise ValueError(f"Unexpected filing_record_id format: {fid!r}")
        if not _VALID_DATE_RE.match(hdate):
            raise ValueError(f"Unexpected hearing_date format: {hdate!r}")
        struct_literals.append(f"STRUCT('{fid}' AS filing_record_id, '{hdate}' AS hearing_date)")

    unnest_expr = ",\n      ".join(struct_literals)
    return f"""
    MERGE `{project_id}.{dataset_id}.{table_name}` AS T
    USING UNNEST([
      {unnest_expr}
    ]) AS S
    ON T.filing_record_id = S.filing_record_id
    WHEN MATCHED THEN
      UPDATE SET T.hearing_date = S.hearing_date
    """


def update_bigquery_hearing_dates(
    project_id: str = DEFAULT_PROJECT_ID,
    dataset_id: str = DEFAULT_DATASET,
    location: str = DEFAULT_LOCATION,
    base_date: datetime.date = BASE_DATE,
    seed: int = 42,
) -> Dict[str, str]:
    """
    Reads filing IDs from BigQuery `court_eviction_filings`, simulates deterministic
    hearing_dates, and updates both `court_eviction_filings` and
    `court_eviction_filings_embedded` (if present) via ALTER TABLE + MERGE.
    """
    _validate_identifier(project_id, "project_id")
    _validate_identifier(dataset_id, "dataset_id")

    bq_client = bigquery.Client(project=project_id, location=location)
    job_config = bigquery.QueryJobConfig(labels={"datacloud": "antigravity"})

    select_sql = f"""
    SELECT
      filing_record_id,
      COALESCE(default_judgments_count, 0) AS default_judgments_count,
      COALESCE(nonpayment_filings_count, 0) AS nonpayment_filings_count
    FROM `{project_id}.{dataset_id}.{RAW_TABLE}`
    """
    print(f"[BigQuery] Reading filings from `{project_id}.{dataset_id}.{RAW_TABLE}`...")
    rows = list(bq_client.query(select_sql, job_config=job_config).result())
    print(f"[BigQuery] Retrieved {len(rows):,} filing records.")

    updates: Dict[str, str] = {}
    for row in rows:
        fid = str(row["filing_record_id"])
        updates[fid] = simulate_hearing_date_for_record(
            filing_record_id=fid,
            default_judgments_count=int(row["default_judgments_count"] or 0),
            nonpayment_filings_count=int(row["nonpayment_filings_count"] or 0),
            base_date=base_date,
            seed=seed,
        )

    for table_name in (RAW_TABLE, EMBEDDED_TABLE):
        full_table = f"{project_id}.{dataset_id}.{table_name}"
        try:
            bq_client.get_table(full_table)
        except NotFound:
            print(f"[BigQuery] Skipping missing optional table `{full_table}`.")
            continue

        alter_sql = f"""
        ALTER TABLE `{full_table}`
        ADD COLUMN IF NOT EXISTS hearing_date STRING
        """
        print(f"[BigQuery] Ensuring `hearing_date` column exists on `{full_table}`...")
        bq_client.query(alter_sql, job_config=job_config).result()

        merge_sql = _build_merge_sql(project_id, dataset_id, table_name, updates)
        print(f"[BigQuery] Merging {len(updates):,} simulated hearing dates into `{full_table}`...")
        merge_job = bq_client.query(merge_sql, job_config=job_config)
        merge_job.result()
        print(
            f"[BigQuery] Updated `{full_table}` (num_dml_affected_rows={merge_job.num_dml_affected_rows})."
        )

    return updates


def sync_local_files(
    parquet_path: Path,
    json_fallback_path: Optional[Path] = None,
    bq_updates: Optional[Dict[str, str]] = None,
    base_date: datetime.date = BASE_DATE,
    seed: int = 42,
) -> pd.DataFrame:
    """
    Syncs local Parquet (preserving 11-char string GEOID) and optional JSON fallback.
    """
    print(f"[Local] Reading Parquet from {parquet_path}...")
    df = pd.read_parquet(parquet_path)
    df["census_tract_geoid"] = df["census_tract_geoid"].astype(str).str.zfill(11)

    hearing_dates = []
    for _, row in df.iterrows():
        fid = str(row["filing_record_id"])
        if bq_updates and fid in bq_updates:
            hearing_dates.append(bq_updates[fid])
        else:
            hearing_dates.append(
                simulate_hearing_date_for_record(
                    filing_record_id=fid,
                    default_judgments_count=int(row.get("default_judgments_count", 0) or 0),
                    nonpayment_filings_count=int(row.get("nonpayment_filings_count", 0) or 0),
                    base_date=base_date,
                    seed=seed,
                )
            )

    df["hearing_date"] = hearing_dates
    df.to_parquet(parquet_path, index=False)
    print(f"[Local] Saved {len(df):,} rows with `hearing_date` to {parquet_path}")

    if json_fallback_path is not None:
        json_fallback_path.parent.mkdir(parents=True, exist_ok=True)
        records = df.to_dict(orient="records")
        json_fallback_path.write_text(json.dumps(records, indent=2), encoding="utf-8")
        print(f"[Local] Wrote {len(records):,} fallback records to {json_fallback_path}")

    return df


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    default_parquet = repo_root / "data" / "court_eviction_filings.parquet"
    default_json = repo_root / "web" / "lib" / "court_eviction_filings.json"

    parser = argparse.ArgumentParser(
        description="Simulate court hearing_date for BigQuery court_eviction_filings and sync local files."
    )
    parser.add_argument("--project-id", type=str, default=DEFAULT_PROJECT_ID)
    parser.add_argument("--dataset", type=str, default=DEFAULT_DATASET)
    parser.add_argument("--location", type=str, default=DEFAULT_LOCATION)
    parser.add_argument("--parquet", type=Path, default=default_parquet)
    parser.add_argument("--json-fallback", type=Path, default=default_json)
    parser.add_argument("--base-date", type=str, default=BASE_DATE.isoformat())
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument(
        "--local-only",
        action="store_true",
        help="Skip BigQuery update and update local Parquet/JSON files only.",
    )
    args = parser.parse_args()

    base_date = datetime.date.fromisoformat(args.base_date)
    bq_updates: Optional[Dict[str, str]] = None

    if not args.local_only:
        bq_updates = update_bigquery_hearing_dates(
            project_id=args.project_id,
            dataset_id=args.dataset,
            location=args.location,
            base_date=base_date,
            seed=args.seed,
        )

    sync_local_files(
        parquet_path=args.parquet,
        json_fallback_path=args.json_fallback,
        bq_updates=bq_updates,
        base_date=base_date,
        seed=args.seed,
    )


if __name__ == "__main__":
    main()
