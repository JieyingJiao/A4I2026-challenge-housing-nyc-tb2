"""Rental Relief & Intake Brief tools: deterministic program matching and brief synthesis.

Evaluates NYC emergency rental relief bulletins (`rental_relief_program_bulletins`)
against household AMI%, arrears, and corroborated open 311 habitability status,
and generates the 6-section Tenant Stabilization Intake & Corroboration Memo.
"""

from __future__ import annotations

from datetime import datetime, timezone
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
    effective_arrears = float(
        arrears_amount if arrears_amount > 0 else case.get("arrears_amount", 3900)
    )
    effective_hab = bool(has_open_habitability_case)

    client = get_bq_client()
    metro = get_metro()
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
    FROM `{fq_table('rental_relief_program_bulletins', client)}`
    WHERE metro_area = @metro
    ORDER BY bulletin_id
    """
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter("metro", "STRING", metro)]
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
            reasons.append(
                f"Household {effective_ami:.0f}% AMI <= {ami_cap}% cap (HH size {effective_hh})."
            )
        else:
            reasons.append(f"Household {effective_ami:.0f}% AMI exceeds {ami_cap}% cap.")

        if req_hab:
            if effective_hab:
                reasons.append("Open residential 311 habitability violation corroborated.")
            else:
                reasons.append(
                    "Requires an open residential 311 habitability case (file 311 first)."
                )
        else:
            reasons.append("General arrears pathway (no open 311 violation required).")

        if eligible and effective_arrears > 0:
            if effective_arrears <= max_grant:
                reasons.append(
                    f"Covers full ${effective_arrears:,.0f} arrears (up to ${max_grant:,} ceiling)."
                )
            else:
                reasons.append(
                    f"Covers up to ${max_grant:,} of ${effective_arrears:,.0f} arrears."
                )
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

    if tool_context is not None and getattr(tool_context, "state", None) is not None:
        tool_context.state["relief_programs"] = {
            "eligible_count": sum(1 for f in funds if f["eligible"]),
            "eligible_ids": [f["program_id"] for f in funds if f["eligible"]],
            "household_ami_percent": round(effective_ami, 1),
        }

    return {"funds": funds}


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
