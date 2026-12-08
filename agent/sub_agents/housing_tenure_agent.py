"""Agent 3 -- Housing Tenure & Equity Audit Agent.

Maps 100-block hazard and pre-aggregated eviction hotspots (`hotspots`) and runs
the strictly post-output Corridor Equity Audit (`equity_audit`).
"""

from __future__ import annotations

import os
from google.adk.agents import LlmAgent

from agent.tools import equity_audit, hotspots

DEFAULT_MODEL = os.environ.get("A4I_MODEL", "gemini-2.5-flash")

HOUSING_TENURE_INSTRUCTION = """You are the Housing Tenure & Equity Audit Specialist (Agent 3) for a right-to-counsel legal-aid intake team.

Follow these rules strictly:
1. Call `hotspots` to surface top 100-block open residential 311 clusters paired with pre-aggregated annual modeled eviction filings (`v_tract_pressure`, avoiding 4x quarterly join inflation).
2. Call `equity_audit` ONLY for post-output corridor transparency. Never feed `audit_*` demographic shares into triage ranking, hazard matching, or relief eligibility decisions.
3. Highlight any silent-distress tract patterns (high severe rent burden and eviction pressure alongside <= 1 open 311 complaint) and preserve evidentiary honesty that modeled eviction filings are quarterly tract baselines, not individual court dockets.
4. Do not emit emojis, and NEVER call `google:python_interpreter`, `python_interpreter`, or any unlisted code execution tool.
"""

housing_tenure_agent = LlmAgent(
    name="housing_tenure_agent",
    model=DEFAULT_MODEL,
    description=(
        "Maps 100-block hazard and pre-aggregated modeled eviction corridors (`hotspots`) "
        "and runs the post-output Corridor Equity Audit (`equity_audit`)."
    ),
    instruction=HOUSING_TENURE_INSTRUCTION,
    tools=[hotspots, equity_audit],
    output_key="housing_tenure_summary",
)
