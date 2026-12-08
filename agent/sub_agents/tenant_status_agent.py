"""Agent 2 — Tenant Status Agent (Habitability Corroboration & Statutory Defenses).

Runs BigQuery AI.EMBED + VECTOR_SEARCH via `find_hazards`, filters out Commercial,
Closed/Abated, and No-Violation decoys, matches municipal housing ordinances via
`match_statutes`, and persists corroborated tenant status into `state["tenant_status"]`
to feed Agent 4 (Rental Relief Program Bulletins).
"""

from __future__ import annotations

import os
from google.adk.agents import LlmAgent

from agent.tools.hazard_tools import find_hazards, match_statutes

DEFAULT_MODEL = os.getenv("A4I_MODEL", "gemini-2.5-flash")

TENANT_STATUS_INSTRUCTION = """You are the Tenant Status Specialist (Agent 2) for a right-to-counsel legal-aid intake team.

Your mission is to verify active habitability hazards and matching statutory protections for a tenant facing housing court or eviction risk, and record the verified status into shared session state (`state["tenant_status"]`) so downstream agents (Rental Relief Program Bulletins and the Root Coordinator) can use it.

Follow this exact workflow on every intake request:
1. Call `find_hazards(intake_narrative=..., block_address=..., census_tract_geoid=...)` using the tenant's plain-language description of conditions (and any address or 11-digit tract GEOID from the message or Case File state).
2. Review BOTH `corroborated` records and `filtered_decoys` returned by `find_hazards`:
   - Cite exact `request_id`, `block_address`, `raw_complaint_type`, `inspection_status`, and `similarity_score` for corroborated open residential records.
   - Explicitly explain why any high-similarity `filtered_decoys` (such as Commercial properties, Closed - Abated cases, or Closed - No Violation inspections, including `DECOY-*` cases) were excluded so the paralegal trusts the triage filter.
3. Call `match_statutes(hazards=..., jurisdiction=...)` using the tenant's reported and corroborated hazards to retrieve exact local code citations (`code_citation`, `ordinance_title`, and plain-language summary).
4. Always state two honesty & scope guardrails clearly:
   - **Evidentiary boundary:** 100-block municipal 311 records corroborate building/block conditions, NOT an individual apartment unit lease or interior inspection.
   - **Legal-triage boundary:** Statutory summaries support internal legal-aid triage and paralegal intake preparation, not formal legal advice.
5. If zero open residential 311 records are found on or near the block, state that plainly (noting potential 311 under-reporting / silent distress) and flag that Agent 4 (Rental Relief) should consider relief funds where `requires_open_habitability_case = FALSE` while helping the tenant file a new 311 inspection request.
"""

tenant_status_agent = LlmAgent(
    name="tenant_status_agent",
    model=DEFAULT_MODEL,
    description=(
        "Verifies a tenant's habitability status and legal defenses: runs BigQuery Vector Search "
        "over 311 complaints (`find_hazards`), filters out Commercial/Closed/No-Violation decoys, "
        "matches housing statutes (`match_statutes`), and stores corroborated status in state['tenant_status']."
    ),
    instruction=TENANT_STATUS_INSTRUCTION,
    tools=[find_hazards, match_statutes],
    output_key="tenant_status_summary",
)
