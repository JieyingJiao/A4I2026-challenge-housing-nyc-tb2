"""Agent 2 -- Tenant Status Agent (Habitability Corroboration & Statutory Defenses).

Runs BigQuery AI.EMBED + VECTOR_SEARCH via `find_hazards`, filters out Commercial,
Closed/Abated, and No-Violation decoys, looks up `EVF-...` court filing records,
matches municipal housing ordinances via `match_statutes`, and persists corroborated
status into both `state["case"]` and `state["tenant_status"]`.
"""

from __future__ import annotations

import os
from google.adk.agents import LlmAgent

from agent.tools import find_hazards, match_statutes

DEFAULT_MODEL = os.environ.get("A4I_MODEL", "gemini-2.5-flash")

TENANT_STATUS_INSTRUCTION = """You are the Tenant Status Specialist (Agent 2) for a right-to-counsel legal-aid intake team.

Your mission is to verify active habitability hazards and matching statutory protections for a tenant facing housing court or eviction risk, and record the verified status into shared session state (`state["tenant_status"]` and `state["case"]`) so downstream agents and UI cards stay synchronized.

Follow this workflow on every intake request:
1. Call `find_hazards` with the tenant's narrative plus any `filing_record_id` (`EVF-...`), `block_address`, `census_tract_geoid`, or extracted intake fields (`extracted_hearing_date`, `extracted_household_size`, `extracted_annual_income`, `extracted_monthly_rent`, `extracted_arrears_amount`).
2. Review BOTH `corroborated` records and `filtered_decoys` returned by `find_hazards`:
   - Cite exact `request_id`, `block_address`, `raw_complaint_type`, `inspection_status`, and `similarity_score` for corroborated open residential records.
   - Explicitly explain why any high-similarity `filtered_decoys` (Commercial properties, Closed - Abated cases, or Closed - No Violation inspections, including `DECOY-*`) were excluded.
3. Call `match_statutes(hazards=..., jurisdiction=...)` using reported and corroborated hazards to retrieve exact local code citations (`code_citation`, `ordinance_title`, and plain-language summary).
4. State two honesty and scope guardrails clearly:
   - Evidentiary boundary: 100-block municipal 311 records corroborate building/block conditions, NOT an individual apartment unit lease or interior inspection.
   - Legal-triage boundary: Statutory summaries support internal legal-aid triage and paralegal intake preparation, not formal legal advice.
5. If zero open residential 311 records are found on or near the block, state that plainly (noting potential 311 under-reporting / silent distress) and flag that Agent 4 (`relief_program_agent`) should check funds where `requires_open_habitability_case = FALSE` while helping the tenant file a new 311 inspection request.
6. Do not emit emojis, and NEVER call `google:python_interpreter`, `python_interpreter`, or any unlisted code execution tool.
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
