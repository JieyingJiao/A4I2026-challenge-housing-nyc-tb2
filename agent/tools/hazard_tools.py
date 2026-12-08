"""Agent 2 (Tenant Status) custom tools: find_hazards and match_statutes.

Tool names and return shapes strictly match docs/tool-contract.md and web/lib/types.ts
so inline Generative UI cards render automatically in the Next.js + CopilotKit frontend.
"""

from __future__ import annotations

import re
from typing import Any, Optional

from google.adk.tools import ToolContext
from google.cloud import bigquery

from agent.tools.bq_client import (
    fq_table,
    get_bq_client,
    get_bq_connection,
    get_embedding_endpoint,
    get_metro,
)

EVIDENTIARY_BOUNDARY = (
    "100-block municipal 311 records corroborate building- and block-level conditions, "
    "not an individual apartment lease or unit-level interior inspection. "
    "Pair these records with tenant photos, lease documents, and an attorney review."
)


def _pad_geoid(geoid: Optional[str]) -> str:
    """Preserve 11-character leading-zero census tract GEOIDs as strings."""
    if not geoid:
        return ""
    digits = re.sub(r"\D", "", str(geoid).strip())
    return digits.zfill(11) if digits else ""


def _classify_exclusion(property_type: str, inspection_status: str, closed_date: Any) -> Optional[str]:
    """Apply hard relational eligibility predicates after VECTOR_SEARCH.

    Returns an exclusion reason string if the record is ineligible (catching all
    Commercial, Closed - Abated, and Closed - No Violation decoys organically),
    or None if the record is a valid open residential habitability complaint.
    """
    prop = (property_type or "").strip()
    status = (inspection_status or "").strip()
    status_lower = status.lower()

    if prop.lower() != "residential":
        return f"{prop or 'Non-residential'} property (non-residential)"
    if "no violation" in status_lower:
        return f"{status} (no habitability defect documented)"
    if closed_date is not None or status_lower.startswith("closed"):
        return f"{status or 'Closed'} (closed / already abated)"
    return None


def find_hazards(
    intake_narrative: str,
    block_address: str = "",
    census_tract_geoid: str = "",
    tool_context: Optional[ToolContext] = None,
) -> dict[str, Any]:
    """Search 311 habitability complaints via BigQuery AI.EMBED + VECTOR_SEARCH,
    then filter out Commercial, Closed/Abated, and No-Violation decoys.

    Args:
        intake_narrative: Plain-language description of the tenant's reported hazards
            (e.g., 'radiators stone cold for two weeks and water leaking near fuse box').
        block_address: Optional 100-block street or neighborhood context.
        census_tract_geoid: Optional 11-character census tract GEOID string.

    Returns:
        Dictionary matching FindHazardsResult: corroborated open residential records,
        filtered_decoys with explicit exclusion reasons, and evidentiary_boundary.
    """
    client = get_bq_client()
    embedded_table = fq_table("complaints_embedded")
    tenure_table = fq_table("acs_tract_housing_tenure")
    connection_id = get_bq_connection()
    endpoint = get_embedding_endpoint()
    padded_tract = _pad_geoid(census_tract_geoid)

    search_text = intake_narrative.strip()
    if block_address and block_address.strip():
        search_text = f"{search_text} (location context: {block_address.strip()})"

    # Retrieve top_k=15 semantic candidates via exact brute-force VECTOR_SEARCH BEFORE
    # applying relational eligibility filters so we can both exclude and explain decoys.
    sql = f"""
    WITH target_tract AS (
      SELECT ST_CENTROID(tract_geom) AS ref_point
      FROM `{tenure_table}`
      WHERE @tract_geoid != '' AND LPAD(census_tract_geoid, 11, '0') = @tract_geoid
      LIMIT 1
    ),
    candidates AS (
      SELECT
        base.request_id,
        base.block_address,
        LPAD(base.census_tract_geoid, 11, '0') AS census_tract_geoid,
        CAST(base.created_date AS STRING) AS created_date,
        base.inspection_status,
        base.property_type,
        base.raw_complaint_type,
        base.complaint_narrative,
        base.closed_date,
        base.latitude,
        base.longitude,
        distance AS cosine_distance
      FROM VECTOR_SEARCH(
        TABLE `{embedded_table}`,
        'embedding',
        (
          SELECT AI.EMBED(
            @query_text,
            connection_id => '{connection_id}',
            endpoint => '{endpoint}'
          ).result AS query_vec
        ),
        query_column_to_search => 'query_vec',
        top_k => 15,
        options => '{{"use_brute_force":true}}'
      )
    )
    SELECT
      c.request_id,
      c.block_address,
      c.census_tract_geoid,
      c.created_date,
      c.inspection_status,
      c.property_type,
      c.raw_complaint_type,
      c.complaint_narrative,
      CAST(c.closed_date AS STRING) AS closed_date,
      c.cosine_distance,
      CASE
        WHEN t.ref_point IS NOT NULL AND c.latitude IS NOT NULL AND c.longitude IS NOT NULL
        THEN CAST(ROUND(ST_DISTANCE(ST_GEOGPOINT(c.longitude, c.latitude), t.ref_point)) AS INT64)
        ELSE 0
      END AS distance_meters
    FROM candidates AS c
    LEFT JOIN target_tract AS t ON TRUE
    ORDER BY c.cosine_distance ASC
    """

    job_config = bigquery.QueryJobConfig(
        query_parameters=[
            bigquery.ScalarQueryParameter("query_text", "STRING", search_text),
            bigquery.ScalarQueryParameter("tract_geoid", "STRING", padded_tract),
        ]
    )

    rows = list(client.query(sql, job_config=job_config).result())

    corroborated: list[dict[str, Any]] = []
    filtered_decoys: list[dict[str, Any]] = []

    for row in rows:
        similarity = round(max(0.0, min(1.0, 1.0 - float(row.cosine_distance))), 4)
        exclusion = _classify_exclusion(
            row.property_type,
            row.inspection_status,
            row.closed_date,
        )

        if exclusion is None:
            corroborated.append(
                {
                    "request_id": row.request_id,
                    "block_address": row.block_address,
                    "census_tract_geoid": row.census_tract_geoid,
                    "created_date": row.created_date or "",
                    "inspection_status": row.inspection_status,
                    "property_type": row.property_type,
                    "raw_complaint_type": row.raw_complaint_type,
                    "complaint_narrative": row.complaint_narrative,
                    "distance_meters": int(row.distance_meters or 0),
                    "similarity_score": similarity,
                }
            )
        else:
            filtered_decoys.append(
                {
                    "request_id": row.request_id,
                    "block_address": row.block_address,
                    "inspection_status": row.inspection_status,
                    "property_type": row.property_type,
                    "raw_complaint_type": row.raw_complaint_type,
                    "complaint_narrative": row.complaint_narrative,
                    "similarity_score": similarity,
                    "exclusion_reason": exclusion,
                }
            )

    # Sort corroborated hits: prioritize same-tract matches when tract was specified,
    # then highest semantic similarity.
    if padded_tract:
        corroborated.sort(
            key=lambda r: (
                0 if r["census_tract_geoid"] == padded_tract else 1,
                -r["similarity_score"],
            )
        )

    top_corroborated = corroborated[:6]
    top_decoys = filtered_decoys[:6]
    is_corroborated = len(top_corroborated) > 0

    result = {
        "corroborated": top_corroborated,
        "filtered_decoys": top_decoys,
        "evidentiary_boundary": EVIDENTIARY_BOUNDARY,
    }

    # Write corroborated tenant status into shared ADK session state for Agent 4
    # (Rental Relief Program Bulletins) and keep Case File sidebar state in sync.
    if tool_context is not None:
        existing_status = dict(tool_context.state.get("tenant_status") or {})
        existing_status.update(
            {
                "intake_narrative": intake_narrative,
                "block_address": block_address,
                "census_tract_geoid": padded_tract
                or (top_corroborated[0]["census_tract_geoid"] if top_corroborated else ""),
                "open_habitability_corroborated": is_corroborated,
                "corroborated_count": len(top_corroborated),
                "corroborated_request_ids": [r["request_id"] for r in top_corroborated],
                "corroborated_hazard_types": sorted(
                    {r["raw_complaint_type"] for r in top_corroborated if r.get("raw_complaint_type")}
                ),
                "filtered_decoy_count": len(top_decoys),
                "filtered_decoy_ids": [d["request_id"] for d in top_decoys],
                "evidentiary_boundary": EVIDENTIARY_BOUNDARY,
            }
        )
        tool_context.state["tenant_status"] = existing_status

        if isinstance(tool_context.state.get("case"), dict):
            updated_case = dict(tool_context.state["case"])
            updated_case["open_habitability_corroborated"] = is_corroborated
            tool_context.state["case"] = updated_case

    return result


def match_statutes(
    hazards: list[str],
    jurisdiction: str = "",
    tool_context: Optional[ToolContext] = None,
) -> dict[str, Any]:
    """Match reported/corroborated hazards to state and municipal housing statutes.

    Args:
        hazards: List of tenant-reported or corroborated hazards
            (e.g., ['No heat', 'Ceiling leak near breaker box', 'Mold']).
        jurisdiction: Optional metro or jurisdiction name (defaults to active metro).

    Returns:
        Dictionary matching MatchStatutesResult with statutes array.
    """
    client = get_bq_client()
    statutes_table = fq_table("municipal_housing_ordinance_statutes")
    metro = jurisdiction.strip() if jurisdiction and jurisdiction.strip() else get_metro()

    sql = f"""
    SELECT
      statute_section_id,
      jurisdiction,
      code_citation,
      ordinance_title,
      raw_statute_text,
      data_provenance
    FROM `{statutes_table}`
    WHERE LOWER(metro_area) = LOWER(@metro)
       OR LOWER(jurisdiction) LIKE CONCAT('%', LOWER(@metro), '%')
    ORDER BY statute_section_id
    """

    job_config = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter("metro", "STRING", metro)]
    )
    rows = list(client.query(sql, job_config=job_config).result())

    # Fallback: if the table is already single-metro and jurisdiction string differed
    if not rows:
        rows = list(
            client.query(
                f"""
                SELECT
                  statute_section_id,
                  jurisdiction,
                  code_citation,
                  ordinance_title,
                  raw_statute_text,
                  data_provenance
                FROM `{statutes_table}`
                ORDER BY statute_section_id
                """
            ).result()
        )

    cleaned_hazards = [h.strip() for h in (hazards or []) if h and h.strip()]

    statutes: list[dict[str, Any]] = []
    for row in rows:
        raw_text = (row.raw_statute_text or "").strip()
        searchable = f"{row.ordinance_title or ''} {raw_text}".lower()

        # Identify which user hazards semantically/lexically map to this statute
        covered = [
            h
            for h in cleaned_hazards
            if any(
                token in searchable
                for token in re.findall(r"[a-z]{3,}", h.lower())
                if token not in {"the", "and", "near", "from", "with", "for"}
            )
        ]
        # Habitability / retaliation / escrow statutes in the 3-row metro set apply broadly
        if not covered:
            covered = cleaned_hazards if cleaned_hazards else ["General habitability & tenant protections"]

        # Concise first 1-2 sentences as plain_language_summary for the UI card
        sentences = re.split(r"(?<=[.!?])\s+", raw_text)
        summary = " ".join(sentences[:2]).strip() if sentences else raw_text

        statutes.append(
            {
                "statute_section_id": row.statute_section_id,
                "jurisdiction": row.jurisdiction,
                "code_citation": row.code_citation,
                "ordinance_title": row.ordinance_title,
                "plain_language_summary": summary,
                "covered_hazards": covered,
                "raw_statute_text": raw_text,
            }
        )

    result = {"statutes": statutes}

    # Append matched statutes into state["tenant_status"] so Agent 4 & Root Coordinator
    # can cite exact statutory defenses without re-querying.
    if tool_context is not None:
        existing_status = dict(tool_context.state.get("tenant_status") or {})
        existing_status["matched_statutes"] = [
            {
                "statute_section_id": s["statute_section_id"],
                "code_citation": s["code_citation"],
                "ordinance_title": s["ordinance_title"],
            }
            for s in statutes
        ]
        existing_status["reported_hazards"] = cleaned_hazards
        tool_context.state["tenant_status"] = existing_status

    return result
