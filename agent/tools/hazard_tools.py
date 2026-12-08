"""Tenant Status tools: BigQuery Vector Search hazard corroboration and statute matching.

Implements `find_hazards` (with decoy exclusion and `EVF-...` court filing lookup)
and `match_statutes`, updating both `state["case"]` and `state["tenant_status"]`.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional

from google.cloud import bigquery

from agent.tools.bq_client import (
    DEFAULT_NYC_TRACT,
    ToolContext,
    _get_case_state,
    _row_to_dict,
    fq_embedding_table,
    fq_table,
    get_bq_client,
    get_bq_connection,
    get_embedding_endpoint,
    get_metro,
    normalize_geoid,
)

logger = logging.getLogger(__name__)

EVIDENTIARY_BOUNDARY = (
    "100-block municipal 311 records corroborate building/block conditions, "
    "not individual apartment unit leases or interior inspections. Attach "
    "tenant lease, rent ledger, and dated unit photos before the hearing."
)

_EVF_RE = re.compile(r"\b(EVF-\d{11}-20\d{2}Q[1-4])\b", re.IGNORECASE)

_ADDR_STOPWORDS = {
    "block",
    "street",
    "avenue",
    "boulevard",
    "road",
    "place",
    "drive",
    "court",
    "lane",
    "way",
    "york",
    "bronx",
    "brooklyn",
    "manhattan",
    "queens",
    "staten",
    "island",
}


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
    try:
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
        FROM `{fq_embedding_table('court_eviction_filings', client)}`
        WHERE UPPER(filing_record_id) = @fid
        LIMIT 1
        """
        cfg = bigquery.QueryJobConfig(
            query_parameters=[bigquery.ScalarQueryParameter("fid", "STRING", fid)]
        )
        rows = [_row_to_dict(r) for r in client.query(sql, job_config=cfg).result()]
        return rows[0] if rows else None
    except Exception as exc:  # noqa: BLE001
        logger.warning("Filing lookup skipped for %s: %s", fid, exc)
        return None


def _build_exclusion_reason(row: Dict[str, Any]) -> Optional[str]:
    request_id = str(row.get("request_id", ""))
    prop_type = str(row.get("property_type", ""))
    closed_date = row.get("closed_date")
    status = str(row.get("inspection_status", ""))

    if prop_type.lower() != "residential":
        return f"Commercial / non-residential property ({prop_type or 'Non-residential'})"
    if "no violation" in status.lower():
        return "Closed - No Violation found"
    if closed_date is not None:
        return f"{status or 'Closed'} (repaired {closed_date})"
    if status.lower().startswith("closed"):
        return f"Closed inspection status ({status})"
    if request_id.startswith("DECOY-"):
        return "Planted eligibility trap (DECOY-*)"
    return None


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
        geoid = normalize_geoid(str(raw.get("census_tract_geoid", "")))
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
        "evidentiary_boundary": EVIDENTIARY_BOUNDARY,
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
    chat/report case details back into `state["case"]` and `state["tenant_status"]`.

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
    client = get_bq_client()
    metro = get_metro()
    connection_id = get_bq_connection()
    endpoint = get_embedding_endpoint()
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
            if (
                filing_row.get("median_claimed_arrears_usd") is not None
                and extracted_arrears_amount <= 0
            ):
                updated_case["arrears_amount"] = round(
                    float(filing_row["median_claimed_arrears_usd"])
                )
            if filing_row.get("tenant_description"):
                updated_case["tenant_description"] = str(filing_row["tenant_description"])
            updated_case["reporting_quarter"] = str(filing_row.get("reporting_quarter", ""))
            updated_case["nonpayment_filings_count"] = int(
                filing_row.get("nonpayment_filings_count") or 0
            )
            updated_case["holdover_or_no_fault_filings_count"] = int(
                filing_row.get("holdover_or_no_fault_filings_count") or 0
            )
            updated_case["default_judgments_count"] = int(
                filing_row.get("default_judgments_count") or 0
            )
            county_label = str(
                filing_row.get("county_name") or filing_row.get("metro_area") or metro
            )
            if not case.get("tenant_alias") or str(case.get("tenant_alias", "")).startswith(
                "Household #"
            ):
                updated_case["tenant_alias"] = (
                    f"Filing {filing_row['filing_record_id']} ({county_label})"
                )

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
        and _coarsen_to_100_block(block_address).lower()
        != str(case.get("address") or "").strip().lower()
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
        TABLE `{fq_table('complaints_embedded', client)}`,
        'embedding',
        (
          SELECT AI.EMBED(
            @intake_narrative,
            connection_id => '{connection_id}',
            endpoint => '{endpoint}'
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
    LEFT JOIN `{fq_table('municipal_311_housing_complaints', client)}` AS m
      ON h.request_id = m.request_id
    LEFT JOIN `{fq_table('acs_tract_housing_tenure', client)}` AS t
      ON LPAD(CAST(t.census_tract_geoid AS STRING), 11, '0') = @target_geoid
     AND t.metro_area = @metro
    ORDER BY h.cosine_distance ASC
    """

    job_config = bigquery.QueryJobConfig(
        query_parameters=[
            bigquery.ScalarQueryParameter("intake_narrative", "STRING", search_text),
            bigquery.ScalarQueryParameter("metro", "STRING", metro),
            bigquery.ScalarQueryParameter(
                "target_geoid", "STRING", effective_geoid or DEFAULT_NYC_TRACT
            ),
        ]
    )

    rows = [_row_to_dict(r) for r in client.query(sql, job_config=job_config).result()]
    result = classify_311_candidates(
        rows,
        census_tract_geoid=effective_geoid,
        block_address=effective_address,
    )

    top_corroborated = result["corroborated"]
    top_decoys = result["filtered_decoys"]
    is_corroborated = len(top_corroborated) > 0

    if tool_context is not None and getattr(tool_context, "state", None) is not None:
        if not explicit_geoid_provided and top_corroborated:
            top_match = top_corroborated[0]
            if top_match.get("census_tract_geoid"):
                updated_case["census_tract_geoid"] = top_match["census_tract_geoid"]
            if not block_address.strip() and not str(updated_case.get("address") or "").strip():
                updated_case["address"] = str(top_match.get("block_address") or "")
        updated_case["open_habitability_corroborated"] = is_corroborated
        tool_context.state["case"] = updated_case

        existing_status = dict(tool_context.state.get("tenant_status") or {})
        existing_status.update(
            {
                "intake_narrative": effective_narrative,
                "block_address": str(updated_case.get("address") or effective_address),
                "census_tract_geoid": str(
                    updated_case.get("census_tract_geoid") or effective_geoid
                ),
                "filing_record_id": str(updated_case.get("filing_record_id") or ""),
                "open_habitability_corroborated": is_corroborated,
                "corroborated_count": len(top_corroborated),
                "corroborated_request_ids": [r["request_id"] for r in top_corroborated],
                "corroborated_hazard_types": sorted(
                    {
                        r["raw_complaint_type"]
                        for r in top_corroborated
                        if r.get("raw_complaint_type")
                    }
                ),
                "filtered_decoy_count": len(top_decoys),
                "filtered_decoy_ids": [d["request_id"] for d in top_decoys],
                "evidentiary_boundary": EVIDENTIARY_BOUNDARY,
            }
        )
        tool_context.state["tenant_status"] = existing_status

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
    effective_hazards = [
        str(h).strip() for h in (hazards or case.get("hazards") or []) if str(h).strip()
    ]
    if not effective_hazards:
        effective_hazards = ["No heat", "Mold", "Water leak"]

    client = get_bq_client()
    metro = get_metro()
    sql = f"""
    SELECT
      statute_section_id,
      jurisdiction,
      code_citation,
      ordinance_title,
      raw_statute_text
    FROM `{fq_table('municipal_housing_ordinance_statutes', client)}`
    WHERE metro_area = @metro
    ORDER BY statute_section_id
    """
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter("metro", "STRING", metro)]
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
        elif sid == "STAT-NY-03":
            covered = ["Rent-Impairing Violations", "Spiegel Law Nonpayment Defense"]
        else:
            searchable = f"{row.get('ordinance_title', '')} {raw_text}".lower()
            matched = [
                h
                for h in effective_hazards
                if any(
                    tok in searchable
                    for tok in re.findall(r"[a-z]{3,}", h.lower())
                    if tok not in {"the", "and", "near", "from", "with", "for"}
                )
            ]
            covered = matched or effective_hazards[:2]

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

    result = {"statutes": statutes}

    if tool_context is not None and getattr(tool_context, "state", None) is not None:
        existing_status = dict(tool_context.state.get("tenant_status") or {})
        existing_status["matched_statutes"] = [
            {
                "statute_section_id": s["statute_section_id"],
                "code_citation": s["code_citation"],
                "ordinance_title": s["ordinance_title"],
            }
            for s in statutes
        ]
        existing_status["reported_hazards"] = effective_hazards
        tool_context.state["tenant_status"] = existing_status

    return result
