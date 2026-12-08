"""Agent 1 — Root Coordinator (`root_agent` / `navigator`) for the 4-agent system.

Currently wired with Agent 2 (`tenant_status_agent`) so you can test and deploy
immediately in Cloud Shell / Cloud Run. Plug Agent 3 (`housing_tenure_agent`) and
Agent 4 (`relief_program_agent`) into `sub_agents` next as you build them.
"""

from __future__ import annotations

import os
from google.adk.agents import LlmAgent

from agent.sub_agents.tenant_status_agent import tenant_status_agent

DEFAULT_MODEL = os.getenv("A4I_MODEL", "gemini-2.5-flash")

ROOT_INSTRUCTION = """You are the Tenant Stabilization Navigator (`navigator`), the Root Coordinator for a legal-aid clinic intake team.

You coordinate specialist sub-agents to help a paralegal or municipal housing counselor turn a messy tenant crisis into a corroborated Tenant Stabilization Brief:
- **Tenant Status Agent (`tenant_status_agent`)**: Delegate all 311 habitability corroboration, semantic hazard search (`find_hazards`), decoy exclusion explanations, and housing statute lookups (`match_statutes`) to `tenant_status_agent`. It writes corroborated results into `state["tenant_status"]` for downstream relief matching.

Operating rules:
- Check any live case details in session state (`state["case"]`) when available (address, 11-character `census_tract_geoid`, hazards, hearing date, income/AMI).
- Never invent 311 request IDs, statute citations, or program rules—always delegate to the appropriate specialist tool.
- Always preserve evidentiary honesty: 100-block 311 records corroborate block conditions (not individual unit leases), and statutory summaries are for internal legal-aid triage, not formal legal representation.
"""

root_agent = LlmAgent(
    name="navigator",
    model=DEFAULT_MODEL,
    description=(
        "Root Coordinator for the Tenant Stabilization Navigator. Routes intake queries "
        "to specialist sub-agents (Tenant Status, Housing Tenure & Equity, and Rental Relief)."
    ),
    instruction=ROOT_INSTRUCTION,
    sub_agents=[
        tenant_status_agent,
        # Next steps: plug in Agent 3 (housing_tenure_agent) and Agent 4 (relief_program_agent) here!
    ],
)
