"""Housing Tenure & Equity tools: 100-block hotspot mapping and post-output Equity Audit.

Queries the pre-aggregated `v_tract_pressure` view joined to `acs_tract_housing_tenure`,
keeping `audit_*` demographic shares strictly post-output only.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from google.cloud import bigquery

from agent.tools.bq_client import (
    DEFAULT_NYC_TRACT,
    ToolContext,
    _get_case_state,
    _row_to_dict,
    fq_table,
    get_bq_client,
    get_metro,
    normalize_geoid,
)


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
    requested_geoid = (
        normalize_geoid(census_tract_geoid or str(case.get("census_tract_geoid", "")))
        or DEFAULT_NYC_TRACT
    )

    client = get_bq_client()
    metro = get_metro()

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
          FROM `{fq_table('acs_tract_housing_tenure', client)}`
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
        FROM `{fq_table('v_tract_pressure', client)}` AS v
        JOIN `{fq_table('acs_tract_housing_tenure', client)}` AS a
          ON v.census_tract_geoid = LPAD(CAST(a.census_tract_geoid AS STRING), 11, '0')
         AND a.metro_area = @metro
        CROSS JOIN baseline AS b
        WHERE v.census_tract_geoid = @geoid
        LIMIT 1
        """
        cfg = bigquery.QueryJobConfig(
            query_parameters=[
                bigquery.ScalarQueryParameter("metro", "STRING", metro),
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
    county = str(row.get("county_name", metro))
    geoid_out = str(row.get("census_tract_geoid", requested_geoid))
    tract_suffix = geoid_out[-6:]

    silent_flag = (
        f"Silent-distress alert: only {open_311} open residential 311 complaint(s) logged despite "
        f"{filings} modeled annual filings and {burden}% severe rent burden - tenant fear of "
        "retaliation or language barriers may suppress 311 reporting."
        if open_311 <= 1
        else f"Corridor has {open_311} open residential 311 complaint(s) alongside {filings} modeled annual filings."
    )
    fallback_note = (
        f" (Requested GEOID {requested_geoid} not in NYC sample; showing corridor tract {geoid_out}.)"
        if fallback_used
        else ""
    )

    result = {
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

    if tool_context is not None and getattr(tool_context, "state", None) is not None:
        existing_tenure = dict(tool_context.state.get("housing_tenure") or {})
        existing_tenure.update(
            {
                "census_tract_geoid": geoid_out,
                "corridor_label": result["corridor_label"],
                "severe_rent_burden_pct": burden,
                "annual_modeled_eviction_filings": filings,
                "open_residential_311_count": open_311,
                "silent_distress": open_311 <= 1,
            }
        )
        tool_context.state["housing_tenure"] = existing_tenure

    return result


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
    focus_geoid = (
        normalize_geoid(focus_tract_geoid or str(case.get("census_tract_geoid", "")))
        or DEFAULT_NYC_TRACT
    )
    active_metro = (metro or "").strip() or get_metro()

    client = get_bq_client()
    sql = f"""
    WITH tract_311 AS (
      SELECT
        LPAD(CAST(census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
        ANY_VALUE(block_address) AS block_address,
        ANY_VALUE(raw_complaint_type) AS top_hazard
      FROM `{fq_table('municipal_311_housing_complaints', client)}`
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
      COALESCE(c.block_address, CONCAT(v.county_name, ' - Tract ', SUBSTR(v.census_tract_geoid, 6, 6)))
        AS block_address,
      COALESCE(c.top_hazard, 'No open 311 (Silent-distress candidate)') AS top_hazard
    FROM `{fq_table('v_tract_pressure', client)}` AS v
    JOIN `{fq_table('acs_tract_housing_tenure', client)}` AS a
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
            bigquery.ScalarQueryParameter("metro", "STRING", active_metro),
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

    if tool_context is not None and getattr(tool_context, "state", None) is not None:
        existing_tenure = dict(tool_context.state.get("housing_tenure") or {})
        existing_tenure["hotspot_count"] = len(clusters)
        existing_tenure["focus_tract_geoid"] = focus_geoid
        tool_context.state["housing_tenure"] = existing_tenure

    return {"center": center, "clusters": clusters}
