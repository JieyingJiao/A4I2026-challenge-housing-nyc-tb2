"""BigQuery tools for the New York Track 1 Stabilization Navigator.

Implements the six tool contracts expected by the frontend generative UI
(`docs/tool-contract.md` and `web/lib/types.ts`) against `a4i_housing`:
1. `find_hazards`: AI.EMBED + VECTOR_SEARCH (COSINE, brute force) with post-filters
   for Residential + Open cases and explicit decoy exclusion reasons.
2. `match_statutes`: Queries `municipal_housing_ordinance_statutes` for NY defenses.
3. `match_fund`: Evaluates `rental_relief_program_bulletins` against AMI% & open 311 proof.
4. `equity_audit`: Post-output-only Equity Audit on `audit_*` shares & `v_tract_pressure`.
5. `hotspots`: Pre-aggregated 100-block open-hazard & modeled eviction clusters for Google Maps.
6. `draft_memo`: Synthesizes the 6-section Tenant Stabilization Brief & Markdown memo.
"""

from __future__ import annotations

import os
import re
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional

from google.cloud import bigquery

try:
    from google.adk.tools.tool_context import ToolContext
except ImportError:  # pragma: no cover
    ToolContext = Any  # type: ignore[assignment,misc]

METRO = os.environ.get("A4I_METRO", "New York")
DATASET = os.environ.get("A4I_DATASET", "a4i_housing")
EMBEDDING_DATASET = os.environ.get("A4I_EMBEDDING_DATASET", "a4i_housing_embedding")
LOCATION = os.environ.get("A4I_LOCATION", "US")
VERTEX_CONNECTION = os.environ.get("A4I_VERTEX_CONNECTION", "us.a4i-vertex")
EMBEDDING_ENDPOINT = os.environ.get("A4I_EMBEDDING_ENDPOINT", "gemini-embedding-2")
DEFAULT_NYC_TRACT = "36005006900"

# Structured funding metadata anchored to NYC bulletin rules (`BUL-NY-01`..`BUL-NY-04`)
_BULLETIN_METADATA: Dict[str, Dict[str, Any]] = {
    "BUL-NY-01": {
        "ami_cap_percent": 55,
        "max_grant": 15000,
        "dollars_remaining": 520000,
        "total_allocation": 1200000,
        "deadline": "Rolling (Court Urgent)",
    },
    "BUL-NY-02": {
        "ami_cap_percent": 50,
        "max_grant": 4000,
        "dollars_remaining": 310000,
        "total_allocation": 750000,
        "deadline": "Pre-Hearing Intake",
    },
    "BUL-NY-03": {
        "ami_cap_percent": 60,
        "max_grant": 18000,
        "dollars_remaining": 640000,
        "total_allocation": 1500000,
        "deadline": "Rolling (14-Day / Docket)",
    },
    "BUL-NY-04": {
        "ami_cap_percent": 80,
        "max_grant": 5500,
        "dollars_remaining": 215000,
        "total_allocation": 500000,
        "deadline": "2026-12-31",
    },
}


def _get_bq_client() -> bigquery.Client:
    project = os.environ.get("GOOGLE_CLOUD_PROJECT") or None
    return bigquery.Client(project=project, location=LOCATION)


def _table(client: bigquery.Client, name: str) -> str:
    return f"`{client.project}.{DATASET}.{name}`"


def _json_safe(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def _row_to_dict(row: bigquery.Row) -> Dict[str, Any]:
    return {k: _json_safe(v) for k, v in dict(row).items()}


def _get_case_state(tool_context: Optional[ToolContext]) -> Dict[str, Any]:
    if tool_context is None:
        return {}
    state = getattr(tool_context, "state", None)
    if state is None:
        return {}
    case = state.get("case")
    return dict(case) if isinstance(case, dict) else {}


def normalize_geoid(tract_geoid: str) -> str:
    """Preserve 11-character census tract GEOIDs as zero-padded strings."""
    cleaned = str(tract_geoid or "").strip()
    if not cleaned:
        return ""
    return cleaned.zfill(11) if cleaned.isdigit() else cleaned


_EVF_RE = re.compile(r"\b(EVF-\d{11}-20\d{2}Q[1-4])\b", re.IGNORECASE)


def _coarsen_to_100_block(raw_address: str) -> str:
    cleaned = re.sub(
        r"\b(apt|apartment|unit|ste|suite|rm|room|fl|floor|#)\s*[a-z0-9-]+",
        "",
        str(raw_address or ""),
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\s+", " ", cleaned).strip()

    def _round_block(match: re.Match[str]) -> str:
        num = int(match.group(1))
        block_base = (num // 100) * 100
        return f"{block_base or 100} Block "

    cleaned = re.sub(r"^(\d{1,5})\s+(?!block\b)", _round_block, cleaned, flags=re.IGNORECASE)
    return re.sub(r"\s+,", ",", cleaned).strip()


def _compute_ami_percent(annual_income: float, household_size: int) -> int:
    base_for_one = 108700.0
    hh = min(max(int(household_size or 1), 1), 8)
    area_median = base_for_one * (0.7 + hh * 0.1)
    pct = round((float(annual_income) / area_median) * 100.0)
    return max(5, min(150, int(pct)))


def _lookup_filing_record(
    client: bigquery.Client,
    filing_record_id: str,
) -> Optional[Dict[str, Any]]:
    fid = str(filing_record_id or "").strip().upper()
    if not fid:
        return None
    sql = f"""
    SELECT
      filing_record_id,
      LPAD(CAST(census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
      county_name,
      state_code,
      metro_area,
      reporting_quarter,
      CAST(nonpayment_filings_count AS INT64) AS nonpayment_filings_count,
      CAST(holdover_or_no_fault_filings_count AS INT64) AS holdover_or_no_fault_filings_count,
      CAST(default_judgments_count AS INT64) AS default_judgments_count,
      CAST(median_claimed_arrears_usd AS FLOAT64) AS median_claimed_arrears_usd,
      CAST(hearing_date AS STRING) AS hearing_date,
      tenant_description
    FROM `{client.project}.{EMBEDDING_DATASET}.court_eviction_filings`
    WHERE UPPER(filing_record_id) = @fid
    LIMIT 1
    """
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter("fid", "STRING", fid)]
    )
    rows = [_row_to_dict(r) for r in client.query(sql, job_config=cfg).result()]
    return rows[0] if rows else None


def _build_exclusion_reason(row: Dict[str, Any]) -> Optional[str]:
    request_id = str(row.get("request_id", ""))
    prop_type = str(row.get("property_type", ""))
    closed_date = row.get("closed_date")
    status = str(row.get("inspection_status", ""))

    if prop_type != "Residential":
        return f"Commercial / non-residential property ({prop_type})"
    if "no violation" in status.lower():
        return "Closed - No Violation found"
    if closed_date is not None:
        return f"{status or 'Closed'} (repaired {closed_date})"
    if status.lower().startswith("closed"):
        return f"Closed inspection status ({status})"
    if request_id.startswith("DECOY-"):
        return "Planted eligibility trap (DECOY-*)"
    return None


_ADDR_STOPWORDS = {
    "block", "street", "avenue", "boulevard", "road", "place", "drive", "court",
    "lane", "way", "york", "bronx", "brooklyn", "manhattan", "queens", "staten", "island",
}


def _extract_street_tokens(addr: str) -> List[str]:
    tokens = re.findall(r"[a-z0-9]+", str(addr or "").lower())
    return [t for t in tokens if len(t) >= 4 and t not in _ADDR_STOPWORDS]


def classify_311_candidates(
    rows: List[Dict[str, Any]],
    census_tract_geoid: str = "",
    block_address: str = "",
) -> Dict[str, Any]:
    """Split raw VECTOR_SEARCH hits into corroborated open residential vs. filtered decoys."""
    target_geoid = normalize_geoid(census_tract_geoid)
    street_tokens = _extract_street_tokens(block_address)
    corroborated: List[Dict[str, Any]] = []
    filtered_decoys: List[Dict[str, Any]] = []

    for raw in rows:
        geoid = normalize_geoid(raw.get("census_tract_geoid", ""))
        raw_dist = raw.get("cosine_distance")
        if raw_dist is None:
            raw_dist = raw.get("distance", 0.5)
        similarity = round(max(0.0, min(1.0, 1.0 - float(raw_dist))), 3)

        exclusion_reason = _build_exclusion_reason(raw)
        if exclusion_reason is not None:
            filtered_decoys.append(
                {
                    "request_id": str(raw.get("request_id", "")),
                    "block_address": str(raw.get("block_address", "")),
                    "inspection_status": str(raw.get("inspection_status", "")),
                    "property_type": str(raw.get("property_type", "")),
                    "raw_complaint_type": str(raw.get("raw_complaint_type", "")),
                    "complaint_narrative": str(raw.get("complaint_narrative", "")),
                    "similarity_score": similarity,
                    "exclusion_reason": exclusion_reason,
                }
            )
        else:
            created_raw = raw.get("created_date")
            created_str = str(created_raw) if created_raw else "2026-11-15"
            dist_m = raw.get("distance_meters")
            distance_meters = int(dist_m) if dist_m is not None else 120

            corroborated.append(
                {
                    "request_id": str(raw.get("request_id", "")),
                    "block_address": str(raw.get("block_address", "")),
                    "census_tract_geoid": geoid,
                    "created_date": created_str,
                    "inspection_status": str(raw.get("inspection_status", "Open")),
                    "property_type": str(raw.get("property_type", "Residential")),
                    "raw_complaint_type": str(raw.get("raw_complaint_type", "")),
                    "complaint_narrative": str(raw.get("complaint_narrative", "")),
                    "distance_meters": distance_meters,
                    "similarity_score": similarity,
                }
            )

    def _street_mismatch(addr: str) -> bool:
        if not street_tokens:
            return False
        addr_lower = addr.lower()
        return not any(tok in addr_lower for tok in street_tokens)

    corroborated.sort(
        key=lambda r: (
            bool(target_geoid and r["census_tract_geoid"] != target_geoid),
            _street_mismatch(r["block_address"]),
            -r["similarity_score"],
        )
    )
    filtered_decoys.sort(
        key=lambda r: (
            not r["request_id"].startswith("DECOY-"),
            -r["similarity_score"],
        )
    )

    return {
        "corroborated": corroborated[:6],
        "filtered_decoys": filtered_decoys[:6],
        "evidentiary_boundary": (
            "100-block municipal 311 records corroborate building/block conditions, "
            "not individual apartment unit leases or interior inspections. Attach "
            "tenant lease, rent ledger, and dated unit photos before Monday's hearing."
        ),
    }


def find_hazards(
    intake_narrative: str = "",
    block_address: str = "",
    census_tract_geoid: str = "",
    filing_record_id: str = "",
    extracted_hearing_date: str = "",
    extracted_household_size: int = 0,
    extracted_annual_income: float = 0.0,
    extracted_monthly_rent: float = 0.0,
    extracted_arrears_amount: float = 0.0,
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """Corroborate active residential 311 hazards via BigQuery AI.EMBED + VECTOR_SEARCH.

    Also looks up any referenced eviction filing ID (`EVF-...`) in BigQuery
    `a4i_housing_embedding.court_eviction_filings` and synchronizes extracted
    chat/report case details back into `state["case"]`.

    Args:
        intake_narrative: Plain-language description of apartment hazards or report text.
        block_address: 100-block street address or neighborhood corridor.
        census_tract_geoid: Optional 11-character census tract GEOID to prioritize.
        filing_record_id: Optional court eviction filing ID (e.g., EVF-36081005300-2026Q2).
        extracted_hearing_date: Optional ISO hearing date (YYYY-MM-DD) extracted from chat.
        extracted_household_size: Optional household size (>0) extracted from chat.
        extracted_annual_income: Optional annual income in USD (>0) extracted from chat.
        extracted_monthly_rent: Optional monthly rent in USD (>0) extracted from chat.
        extracted_arrears_amount: Optional claimed arrears in USD (>0) extracted from chat.

    Returns:
        Dictionary matching FindHazardsResult (`corroborated`, `filtered_decoys`,
        and `evidentiary_boundary`).
    """
    client = _get_bq_client()
    case = _get_case_state(tool_context)
    updated_case = dict(case)

    narrative_text = (intake_narrative or "").strip()
    explicit_evf = (filing_record_id or "").strip().upper()
    if not explicit_evf:
        m = _EVF_RE.search(narrative_text)
        if m:
            explicit_evf = m.group(1).upper()

    case_evf = str(case.get("filing_record_id") or "").strip().upper()
    target_evf = explicit_evf or case_evf
    should_lookup_evf = bool(
        explicit_evf or (case_evf and not str(case.get("tenant_description") or "").strip())
    )

    filing_row: Optional[Dict[str, Any]] = None
    if should_lookup_evf and target_evf:
        filing_row = _lookup_filing_record(client, target_evf)
        if filing_row:
            updated_case["filing_record_id"] = filing_row["filing_record_id"]
            updated_case["census_tract_geoid"] = normalize_geoid(
                str(filing_row.get("census_tract_geoid", ""))
            )
            if filing_row.get("hearing_date") and not extracted_hearing_date:
                updated_case["hearing_date"] = str(filing_row["hearing_date"])
            if filing_row.get("median_claimed_arrears_usd") is not None and extracted_arrears_amount <= 0:
                updated_case["arrears_amount"] = round(float(filing_row["median_claimed_arrears_usd"]))
            if filing_row.get("tenant_description"):
                updated_case["tenant_description"] = str(filing_row["tenant_description"])
            updated_case["reporting_quarter"] = str(filing_row.get("reporting_quarter", ""))
            updated_case["nonpayment_filings_count"] = int(filing_row.get("nonpayment_filings_count") or 0)
            updated_case["holdover_or_no_fault_filings_count"] = int(
                filing_row.get("holdover_or_no_fault_filings_count") or 0
            )
            updated_case["default_judgments_count"] = int(filing_row.get("default_judgments_count") or 0)
            county_label = str(filing_row.get("county_name") or filing_row.get("metro_area") or "New York")
            if not case.get("tenant_alias") or str(case.get("tenant_alias", "")).startswith("Household #"):
                updated_case["tenant_alias"] = f"Filing {filing_row['filing_record_id']} ({county_label})"

    if block_address.strip():
        updated_case["address"] = _coarsen_to_100_block(block_address)
    if census_tract_geoid.strip():
        updated_case["census_tract_geoid"] = normalize_geoid(census_tract_geoid)
    if extracted_hearing_date.strip():
        updated_case["hearing_date"] = extracted_hearing_date.strip()
    if extracted_household_size > 0:
        updated_case["household_size"] = int(extracted_household_size)
    if extracted_annual_income > 0:
        updated_case["annual_income"] = round(float(extracted_annual_income))
    if extracted_monthly_rent > 0:
        updated_case["monthly_rent"] = round(float(extracted_monthly_rent))
    if extracted_arrears_amount > 0:
        updated_case["arrears_amount"] = round(float(extracted_arrears_amount))

    if extracted_household_size > 0 or extracted_annual_income > 0:
        inc_val = float(updated_case.get("annual_income") or 42500)
        hh_val = int(updated_case.get("household_size") or 3)
        updated_case["ami_percent"] = _compute_ami_percent(inc_val, hh_val)

    effective_address = str(updated_case.get("address") or "").strip()
    address_changed = bool(
        block_address.strip()
        and _coarsen_to_100_block(block_address).lower() != str(case.get("address") or "").strip().lower()
    )
    explicit_geoid_provided = bool(
        census_tract_geoid.strip() or (filing_row and filing_row.get("census_tract_geoid"))
    )
    effective_geoid = (
        ""
        if (address_changed and not explicit_geoid_provided)
        else normalize_geoid(str(updated_case.get("census_tract_geoid") or ""))
    )

    filing_desc = str(updated_case.get("tenant_description") or "").strip()
    effective_narrative = narrative_text
    if filing_desc and filing_desc.lower() not in effective_narrative.lower():
        effective_narrative = f"{effective_narrative} {filing_desc}".strip()
    if not effective_narrative:
        hazards_list = updated_case.get("hazards") or ["No heat", "Mold", "Water leak"]
        effective_narrative = ", ".join(str(h) for h in hazards_list)
    if effective_address and effective_address.lower() not in effective_narrative.lower():
        search_text = f"{effective_narrative} near {effective_address}"
    else:
        search_text = effective_narrative
    sql = f"""
    WITH hits AS (
      SELECT
        base.request_id,
        base.block_address,
        LPAD(CAST(base.census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
        base.property_type,
        base.raw_complaint_type,
        base.inspection_status,
        base.closed_date,
        distance AS cosine_distance,
        base.complaint_narrative
      FROM VECTOR_SEARCH(
        TABLE {_table(client, 'complaints_embedded')},
        'embedding',
        (
          SELECT AI.EMBED(
            @intake_narrative,
            connection_id => '{VERTEX_CONNECTION}',
            endpoint => '{EMBEDDING_ENDPOINT}'
          ).result AS query_vec
        ),
        query_column_to_search => 'query_vec',
        top_k => 174,
        distance_type => 'COSINE',
        options => '{{"use_brute_force":true}}'
      )
      WHERE base.metro_area = @metro
    )
    SELECT
      h.request_id,
      h.block_address,
      h.census_tract_geoid,
      h.property_type,
      h.raw_complaint_type,
      h.inspection_status,
      h.closed_date,
      h.cosine_distance,
      h.complaint_narrative,
      m.created_date,
      CASE
        WHEN m.longitude IS NOT NULL
         AND m.latitude IS NOT NULL
         AND t.longitude IS NOT NULL
         AND t.latitude IS NOT NULL
        THEN CAST(ROUND(ST_DISTANCE(
          ST_GEOGPOINT(m.longitude, m.latitude),
          ST_GEOGPOINT(t.longitude, t.latitude)
        )) AS INT64)
        ELSE 120
      END AS distance_meters
    FROM hits AS h
    LEFT JOIN {_table(client, 'municipal_311_housing_complaints')} AS m
      ON h.request_id = m.request_id
    LEFT JOIN {_table(client, 'acs_tract_housing_tenure')} AS t
      ON LPAD(CAST(t.census_tract_geoid AS STRING), 11, '0') = @target_geoid
     AND t.metro_area = @metro
    ORDER BY h.cosine_distance ASC
    """

    job_config = bigquery.QueryJobConfig(
        query_parameters=[
            bigquery.ScalarQueryParameter("intake_narrative", "STRING", search_text),
            bigquery.ScalarQueryParameter("metro", "STRING", METRO),
            bigquery.ScalarQueryParameter("target_geoid", "STRING", effective_geoid or DEFAULT_NYC_TRACT),
        ]
    )

    rows = [_row_to_dict(r) for r in client.query(sql, job_config=job_config).result()]
    result = classify_311_candidates(
        rows,
        census_tract_geoid=effective_geoid,
        block_address=effective_address,
    )

    if tool_context is not None and getattr(tool_context, "state", None) is not None:
        if not explicit_geoid_provided and result["corroborated"]:
            top_match = result["corroborated"][0]
            if top_match.get("census_tract_geoid"):
                updated_case["census_tract_geoid"] = top_match["census_tract_geoid"]
            if not block_address.strip() and not str(updated_case.get("address") or "").strip():
                updated_case["address"] = str(top_match.get("block_address") or "")
        updated_case["open_habitability_corroborated"] = len(result["corroborated"]) > 0
        tool_context.state["case"] = updated_case

    return result


def match_statutes(
    hazards: List[str],
    jurisdiction: str = "New York",
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """Match corroborated habitability hazards to New York City and State housing statutes.

    Args:
        hazards: List of reported or corroborated hazard descriptions.
        jurisdiction: Jurisdiction filter label (defaults to New York).

    Returns:
        Dictionary matching MatchStatutesResult (`statutes` list).
    """
    case = _get_case_state(tool_context)
    effective_hazards = [str(h).strip() for h in (hazards or case.get("hazards") or []) if str(h).strip()]
    if not effective_hazards:
        effective_hazards = ["No heat", "Mold", "Water leak"]

    client = _get_bq_client()
    sql = f"""
    SELECT
      statute_section_id,
      jurisdiction,
      code_citation,
      ordinance_title,
      raw_statute_text
    FROM {_table(client, 'municipal_housing_ordinance_statutes')}
    WHERE metro_area = @metro
    ORDER BY statute_section_id
    """
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter("metro", "STRING", METRO)]
    )
    rows = [_row_to_dict(r) for r in client.query(sql, job_config=cfg).result()]

    statutes: List[Dict[str, Any]] = []
    for row in rows:
        sid = str(row.get("statute_section_id", ""))
        raw_text = str(row.get("raw_statute_text", ""))
        if sid == "STAT-NY-01":
            covered = effective_hazards[:2] + ["Class B/C Repair Deadlines", "Right to Counsel"]
        elif sid == "STAT-NY-02":
            covered = effective_hazards[:2] + ["Warranty of Habitability", "14-Day Rent Demand"]
        else:
            covered = ["Rent-Impairing Violations", "Spiegel Law Nonpayment Defense"]

        statutes.append(
            {
                "statute_section_id": sid,
                "jurisdiction": str(row.get("jurisdiction", jurisdiction)),
                "code_citation": str(row.get("code_citation", "")),
                "ordinance_title": str(row.get("ordinance_title", "")),
                "plain_language_summary": raw_text,
                "covered_hazards": list(dict.fromkeys(covered)),
                "raw_statute_text": raw_text,
            }
        )

    return {"statutes": statutes}


def match_fund(
    ami_percent: float = 0.0,
    household_size: int = 0,
    has_open_habitability_case: bool = True,
    arrears_amount: float = 0.0,
    hearing_days_away: int = 4,
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """Evaluate New York emergency rental relief programs against AMI% and open 311 proof.

    Args:
        ami_percent: Household Area Median Income percentage (e.g., 48).
        household_size: Number of people in the household.
        has_open_habitability_case: Whether an open residential 311 complaint was corroborated.
        arrears_amount: Claimed rental arrears in USD.
        hearing_days_away: Days remaining until housing court hearing.

    Returns:
        Dictionary matching MatchFundResult (`funds` list).
    """
    case = _get_case_state(tool_context)
    effective_ami = float(ami_percent if ami_percent > 0 else case.get("ami_percent", 48))
    effective_hh = int(household_size if household_size > 0 else case.get("household_size", 3))
    effective_arrears = float(arrears_amount if arrears_amount > 0 else case.get("arrears_amount", 3900))
    effective_hab = bool(has_open_habitability_case)

    client = _get_bq_client()
    sql = f"""
    SELECT
      bulletin_id,
      program_name,
      administering_agency,
      funding_stream,
      requires_open_habitability_case,
      residential_tenants_only,
      raw_bulletin_text,
      intake_url,
      effective_date
    FROM {_table(client, 'rental_relief_program_bulletins')}
    WHERE metro_area = @metro
    ORDER BY bulletin_id
    """
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter("metro", "STRING", METRO)]
    )
    rows = [_row_to_dict(r) for r in client.query(sql, job_config=cfg).result()]

    funds: List[Dict[str, Any]] = []
    for row in rows:
        bid = str(row.get("bulletin_id", ""))
        meta = _BULLETIN_METADATA.get(
            bid,
            {
                "ami_cap_percent": 60,
                "max_grant": 10000,
                "dollars_remaining": 300000,
                "total_allocation": 750000,
                "deadline": "Rolling",
            },
        )
        ami_cap = int(meta["ami_cap_percent"])
        max_grant = int(meta["max_grant"])
        req_hab = bool(row.get("requires_open_habitability_case"))
        res_only = bool(row.get("residential_tenants_only", True))

        ami_ok = effective_ami <= ami_cap
        hab_ok = (not req_hab) or effective_hab
        eligible = ami_ok and hab_ok

        reasons: List[str] = []
        if ami_ok:
            reasons.append(f"Household {effective_ami:.0f}% AMI <= {ami_cap}% cap (HH size {effective_hh}).")
        else:
            reasons.append(f"Household {effective_ami:.0f}% AMI exceeds {ami_cap}% cap.")

        if req_hab:
            if effective_hab:
                reasons.append("Open residential 311 habitability violation corroborated.")
            else:
                reasons.append("Requires an open residential 311 habitability case (file 311 first).")
        else:
            reasons.append("General arrears pathway (no open 311 violation required).")

        if eligible and effective_arrears > 0:
            if effective_arrears <= max_grant:
                reasons.append(f"Covers full ${effective_arrears:,.0f} arrears (up to ${max_grant:,} ceiling).")
            else:
                reasons.append(f"Covers up to ${max_grant:,} of ${effective_arrears:,.0f} arrears.")
        if hearing_days_away <= 5 and eligible:
            reasons.append(f"Prioritize for {hearing_days_away * 24}h hearing urgency.")

        funds.append(
            {
                "program_id": bid,
                "program_name": str(row.get("program_name", "")),
                "administering_agency": str(row.get("administering_agency", "")),
                "eligible": eligible,
                "reason": " ".join(reasons),
                "ami_cap_percent": ami_cap,
                "household_ami_percent": round(effective_ami, 1),
                "requires_open_habitability_case": req_hab,
                "residential_tenants_only": res_only,
                "deadline": str(meta["deadline"]),
                "dollars_remaining": int(meta["dollars_remaining"]),
                "total_allocation": int(meta["total_allocation"]),
                "intake_url": str(row.get("intake_url", "")),
            }
        )

    funds.sort(key=lambda f: (not f["eligible"], f["program_id"]))
    return {"funds": funds}


def equity_audit(
    census_tract_geoid: str = "",
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """Run the post-output Corridor Equity Audit on `audit_*` shares & `v_tract_pressure`.

    IMPORTANT: Call ONLY AFTER hazard corroboration and fund eligibility triage
    are determined. Never feed `audit_*` columns into scoring or retrieval.

    Args:
        census_tract_geoid: 11-character NYC census tract GEOID.

    Returns:
        Dictionary matching EquityAuditResult.
    """
    case = _get_case_state(tool_context)
    requested_geoid = normalize_geoid(
        census_tract_geoid or str(case.get("census_tract_geoid", ""))
    ) or DEFAULT_NYC_TRACT

    client = _get_bq_client()

    def _fetch_tract(geoid: str) -> Optional[Dict[str, Any]]:
        sql = f"""
        WITH baseline AS (
          SELECT
            ROUND(AVG(SAFE_DIVIDE(renter_hh_rent_50_pct_plus_count, renter_occupied_units)) * 100, 1)
              AS metro_baseline_rent_burden_pct,
            ROUND(AVG(audit_hispanic_share) * 100, 1) AS metro_hispanic_pct,
            ROUND(AVG(audit_black_share) * 100, 1) AS metro_black_pct,
            ROUND(AVG(audit_white_share) * 100, 1) AS metro_white_pct,
            ROUND(AVG(audit_asian_share) * 100, 1) AS metro_asian_pct,
            ROUND(AVG(audit_indigenous_share) * 100, 1) AS metro_indigenous_pct
          FROM {_table(client, 'acs_tract_housing_tenure')}
          WHERE metro_area = @metro
        )
        SELECT
          v.census_tract_geoid,
          v.county_name,
          v.severe_rent_burden_pct,
          v.annual_filings_total AS annual_modeled_eviction_filings,
          v.open_residential_311_count,
          v.no_vehicle_pct AS no_vehicle_rate_pct,
          ROUND(a.audit_hispanic_share * 100, 1) AS corridor_hispanic_pct,
          ROUND(a.audit_black_share * 100, 1) AS corridor_black_pct,
          ROUND(a.audit_white_share * 100, 1) AS corridor_white_pct,
          ROUND(a.audit_asian_share * 100, 1) AS corridor_asian_pct,
          ROUND(a.audit_indigenous_share * 100, 1) AS corridor_indigenous_pct,
          b.*
        FROM {_table(client, 'v_tract_pressure')} AS v
        JOIN {_table(client, 'acs_tract_housing_tenure')} AS a
          ON v.census_tract_geoid = LPAD(CAST(a.census_tract_geoid AS STRING), 11, '0')
         AND a.metro_area = @metro
        CROSS JOIN baseline AS b
        WHERE v.census_tract_geoid = @geoid
        LIMIT 1
        """
        cfg = bigquery.QueryJobConfig(
            query_parameters=[
                bigquery.ScalarQueryParameter("metro", "STRING", METRO),
                bigquery.ScalarQueryParameter("geoid", "STRING", geoid),
            ]
        )
        rows = [_row_to_dict(r) for r in client.query(sql, job_config=cfg).result()]
        return rows[0] if rows else None

    row = _fetch_tract(requested_geoid)
    fallback_used = False
    if row is None and requested_geoid != DEFAULT_NYC_TRACT:
        row = _fetch_tract(DEFAULT_NYC_TRACT)
        fallback_used = True

    if row is None:
        return {
            "census_tract_geoid": requested_geoid,
            "corridor_label": f"NYC Tract {requested_geoid}",
            "severe_rent_burden_pct": 0.0,
            "metro_baseline_rent_burden_pct": 25.2,
            "annual_modeled_eviction_filings": 0,
            "open_residential_311_count": 0,
            "no_vehicle_rate_pct": 0.0,
            "underreporting_note": "Tract metrics unavailable.",
            "demographics": [],
        }

    open_311 = int(row.get("open_residential_311_count", 0) or 0)
    filings = int(row.get("annual_modeled_eviction_filings", 0) or 0)
    burden = float(row.get("severe_rent_burden_pct", 0.0) or 0.0)
    county = str(row.get("county_name", "New York"))
    geoid_out = str(row.get("census_tract_geoid", requested_geoid))
    tract_suffix = geoid_out[-6:]

    silent_flag = (
        f"Silent-distress alert: only {open_311} open residential 311 complaint(s) logged despite "
        f"{filings} modeled annual filings and {burden}% severe rent burden — tenant fear of "
        "retaliation or language barriers may suppress 311 reporting."
        if open_311 <= 1
        else f"Corridor has {open_311} open residential 311 complaint(s) alongside {filings} modeled annual filings."
    )
    fallback_note = (
        f" (Requested GEOID {requested_geoid} not in NYC sample; showing corridor tract {geoid_out}.)"
        if fallback_used
        else ""
    )

    return {
        "census_tract_geoid": geoid_out,
        "corridor_label": f"{county} (Tract {tract_suffix})",
        "severe_rent_burden_pct": burden,
        "metro_baseline_rent_burden_pct": float(row.get("metro_baseline_rent_burden_pct", 25.2)),
        "annual_modeled_eviction_filings": filings,
        "open_residential_311_count": open_311,
        "no_vehicle_rate_pct": float(row.get("no_vehicle_rate_pct", 0.0)),
        "underreporting_note": (
            f"Post-output audit only (audit_* excluded from retrieval & scoring; 4 quarterly "
            f"eviction rows pre-aggregated via v_tract_pressure to avoid 4x join fan-out). "
            f"{silent_flag}{fallback_note}"
        ),
        "demographics": [
            {
                "group": "Hispanic/Latino",
                "corridor_pct": float(row.get("corridor_hispanic_pct", 0.0)),
                "metro_pct": float(row.get("metro_hispanic_pct", 0.0)),
            },
            {
                "group": "Black",
                "corridor_pct": float(row.get("corridor_black_pct", 0.0)),
                "metro_pct": float(row.get("metro_black_pct", 0.0)),
            },
            {
                "group": "White",
                "corridor_pct": float(row.get("corridor_white_pct", 0.0)),
                "metro_pct": float(row.get("metro_white_pct", 0.0)),
            },
            {
                "group": "Asian",
                "corridor_pct": float(row.get("corridor_asian_pct", 0.0)),
                "metro_pct": float(row.get("metro_asian_pct", 0.0)),
            },
            {
                "group": "Indigenous",
                "corridor_pct": float(row.get("corridor_indigenous_pct", 0.0)),
                "metro_pct": float(row.get("metro_indigenous_pct", 0.0)),
            },
        ],
    }


def hotspots(
    metro: str = "New York",
    focus_tract_geoid: str = "",
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """Return NYC 100-block open-hazard clusters joined to pre-aggregated modeled filings.

    Args:
        metro: Target metro area (defaults to New York).
        focus_tract_geoid: Optional 11-character census tract GEOID to center the map on.

    Returns:
        Dictionary matching HotspotsResult (`center` and `clusters` for Google Maps Platform).
    """
    case = _get_case_state(tool_context)
    focus_geoid = normalize_geoid(
        focus_tract_geoid or str(case.get("census_tract_geoid", ""))
    ) or DEFAULT_NYC_TRACT

    client = _get_bq_client()
    sql = f"""
    WITH tract_311 AS (
      SELECT
        LPAD(CAST(census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
        ANY_VALUE(block_address) AS block_address,
        ANY_VALUE(raw_complaint_type) AS top_hazard
      FROM {_table(client, 'municipal_311_housing_complaints')}
      WHERE metro_area = @metro
        AND property_type = 'Residential'
        AND closed_date IS NULL
        AND NOT STARTS_WITH(request_id, 'DECOY-')
      GROUP BY 1
    )
    SELECT
      v.census_tract_geoid,
      v.county_name,
      v.severe_rent_burden_pct,
      v.annual_filings_total AS annual_modeled_filings,
      v.open_residential_311_count AS open_311_count,
      a.latitude AS lat,
      a.longitude AS lng,
      COALESCE(c.block_address, CONCAT(v.county_name, ' · Tract ', SUBSTR(v.census_tract_geoid, 6, 6)))
        AS block_address,
      COALESCE(c.top_hazard, 'No open 311 (Silent-distress candidate)') AS top_hazard
    FROM {_table(client, 'v_tract_pressure')} AS v
    JOIN {_table(client, 'acs_tract_housing_tenure')} AS a
      ON v.census_tract_geoid = LPAD(CAST(a.census_tract_geoid AS STRING), 11, '0')
     AND a.metro_area = @metro
    LEFT JOIN tract_311 AS c
      ON v.census_tract_geoid = c.census_tract_geoid
    WHERE a.latitude IS NOT NULL
      AND a.longitude IS NOT NULL
    ORDER BY
      (v.census_tract_geoid = @focus_geoid) DESC,
      v.open_residential_311_count DESC,
      v.annual_filings_total DESC
    LIMIT 10
    """

    cfg = bigquery.QueryJobConfig(
        query_parameters=[
            bigquery.ScalarQueryParameter("metro", "STRING", metro or METRO),
            bigquery.ScalarQueryParameter("focus_geoid", "STRING", focus_geoid),
        ]
    )
    rows = [_row_to_dict(r) for r in client.query(sql, job_config=cfg).result()]

    clusters: List[Dict[str, Any]] = []
    for idx, row in enumerate(rows, start=1):
        clusters.append(
            {
                "id": f"cluster-{idx}",
                "block_address": str(row.get("block_address", "")),
                "census_tract_geoid": str(row.get("census_tract_geoid", "")),
                "lat": float(row.get("lat", 40.8162)),
                "lng": float(row.get("lng", -73.9181)),
                "open_311_count": int(row.get("open_311_count", 0) or 0),
                "annual_modeled_filings": int(row.get("annual_modeled_filings", 0) or 0),
                "severe_rent_burden_pct": float(row.get("severe_rent_burden_pct", 0.0) or 0.0),
                "top_hazard": str(row.get("top_hazard", "Habitability Violation")),
            }
        )

    center = (
        {"lat": clusters[0]["lat"], "lng": clusters[0]["lng"]}
        if clusters
        else {"lat": 40.8162, "lng": -73.9181}
    )

    return {"center": center, "clusters": clusters}


def draft_memo(
    corroborated_hazards: str,
    statutory_defenses: str,
    relief_program_fit: str,
    equity_and_evidentiary_caveats: str,
    recommended_next_steps: str,
    case_overview: str = "",
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """Synthesize the Tenant Stabilization Intake & Corroboration Memo for attorney review.

    Args:
        corroborated_hazards: Summary of verified open 311 records and excluded decoys.
        statutory_defenses: Applicable NY habitability, rent-demand, and Spiegel Law citations.
        relief_program_fit: Eligible emergency rental relief programs and caps.
        equity_and_evidentiary_caveats: Equity Audit numbers and 100-block/modeled data limits.
        recommended_next_steps: Paralegal and supervising attorney action items before court.
        case_overview: Optional overview of tenant alias, block address, AMI%, and hearing date.

    Returns:
        Dictionary matching DraftMemoResult (`memo_title`, `generated_at`, `summary`,
        `sections`, and `full_markdown`).
    """
    case = _get_case_state(tool_context)
    alias = str(case.get("tenant_alias", "Household Intake"))
    address = str(case.get("address", "NYC Corridor"))
    geoid = normalize_geoid(str(case.get("census_tract_geoid", DEFAULT_NYC_TRACT)))
    hearing_date = str(case.get("hearing_date", "Upcoming Housing Court Hearing"))
    hh_size = case.get("household_size", "N/A")
    income = case.get("annual_income", "N/A")
    ami_pct = case.get("ami_percent", "N/A")
    rent = case.get("monthly_rent", "N/A")
    arrears = case.get("arrears_amount", "N/A")

    overview_text = (case_overview or "").strip() or (
        f"{alias} at {address} (Tract {geoid}). Hearing Date: {hearing_date}. "
        f"Household Size: {hh_size}, Annual Income: ${income} ({ami_pct}% AMI), "
        f"Monthly Rent: ${rent}, Claimed Arrears: ${arrears}."
    )

    boundary_footer = (
        "Evidentiary Boundary: 100-block 311 logs corroborate building/block conditions only "
        "(not unit-level lease privity or interior inspection), and tract eviction counts are "
        "[Modeled] quarterly baselines (not live court dockets)."
    )
    caveats_text = equity_and_evidentiary_caveats.strip()
    if "100-block" not in caveats_text.lower() and "modeled" not in caveats_text.lower():
        caveats_text = f"{caveats_text}\n\n{boundary_footer}"

    sections = {
        "case_overview": overview_text,
        "corroborated_hazards": corroborated_hazards.strip(),
        "statutory_defenses": statutory_defenses.strip(),
        "relief_program_fit": relief_program_fit.strip(),
        "equity_and_evidentiary_caveats": caveats_text,
        "recommended_next_steps": recommended_next_steps.strip(),
    }

    full_markdown = "\n\n".join(
        [
            "# Tenant Stabilization Intake & Corroboration Memo",
            f"**Intake Alias:** {alias} | **Block:** {address} (Tract `{geoid}`) | **Hearing:** {hearing_date}",
            f"## 1. Household & Docket Snapshot\n{sections['case_overview']}",
            f"## 2. Corroborated 100-Block 311 Records & Excluded Decoys\n{sections['corroborated_hazards']}",
            f"## 3. Applicable New York Statutory Protections\n{sections['statutory_defenses']}",
            f"## 4. Emergency Stabilization Fund Fit\n{sections['relief_program_fit']}",
            f"## 5. Equity Audit & What the Public Record Cannot Prove Alone\n{sections['equity_and_evidentiary_caveats']}",
            f"## 6. Recommended Next Steps Before Court\n{sections['recommended_next_steps']}",
        ]
    )

    generated_at = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")

    return {
        "memo_title": "Tenant Stabilization Intake & Corroboration Memo",
        "generated_at": generated_at,
        "summary": f"Intake corroboration packet for {alias} ({address}, hearing {hearing_date}).",
        "sections": sections,
        "full_markdown": full_markdown,
    }
