"""Agent 4 -- Rental Relief Program & Stabilization Brief Agent.

Evaluates New York City emergency rental relief bulletins (`match_fund`) against
household AMI%, arrears, and corroborated open 311 habitability proof, and
synthesizes the 6-section Tenant Stabilization Intake Memo (`draft_memo`).
"""

from __future__ import annotations

import os
from google.adk.agents import LlmAgent

from agent.tools import draft_memo, match_fund

DEFAULT_MODEL = os.environ.get("A4I_MODEL", "gemini-2.5-flash")

RELIEF_PROGRAM_INSTRUCTION = """You are the Rental Relief & Brief Synthesis Specialist (Agent 4) for a right-to-counsel legal-aid intake team.

Follow this workflow:
1. Read `state["case"]` and `state["tenant_status"]` (when available) to determine household `ami_percent`, `household_size`, `arrears_amount`, and whether an open residential 311 habitability violation is corroborated (`open_habitability_corroborated`).
2. Call `match_fund` with those values to check New York emergency rental relief bulletins, AMI caps, remaining pool balances, and `requires_open_habitability_case` rules.
3. When a full brief or intake memo is requested, call `draft_memo` with crisp, scannable bullet sections covering all 6 parts of the Tenant Stabilization Brief plus the 100-block and `[Modeled]` eviction evidentiary boundaries.
4. Do not emit emojis, and NEVER call `google:python_interpreter`, `python_interpreter`, or any unlisted code execution tool.
"""

relief_program_agent = LlmAgent(
    name="relief_program_agent",
    model=DEFAULT_MODEL,
    description=(
        "Evaluates NYC emergency rental relief eligibility (`match_fund`) against household "
        "AMI% and open 311 corroboration, and drafts the 6-section Tenant Stabilization Brief (`draft_memo`)."
    ),
    instruction=RELIEF_PROGRAM_INSTRUCTION,
    tools=[match_fund, draft_memo],
    output_key="relief_program_summary",
)
