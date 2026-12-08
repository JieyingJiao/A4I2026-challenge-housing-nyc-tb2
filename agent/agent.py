"""New York Track 1 Affordable Housing Stability & Eviction Prevention Navigator.

Root Coordinator (`root_agent`, `name="navigator"`) combining direct execution of all
6 frontend Generative UI tool contracts (`find_hazards`, `match_statutes`, `match_fund`,
`equity_audit`, `hotspots`, `draft_memo`) + BigQuery MCP with the 4-agent sub-agent
hierarchy (`tenant_status_agent`, `housing_tenure_agent`, `relief_program_agent`).
"""

from __future__ import annotations

import logging
import os
from typing import Dict

from google.adk.agents import LlmAgent
from google.adk.agents.readonly_context import ReadonlyContext

from agent.sub_agents import (
    housing_tenure_agent,
    relief_program_agent,
    tenant_status_agent,
)
from agent.tools import (
    draft_memo,
    equity_audit,
    find_hazards,
    hotspots,
    match_fund,
    match_statutes,
)

logger = logging.getLogger(__name__)

MODEL_NAME = os.environ.get("A4I_MODEL", "gemini-2.5-flash")
USE_BIGQUERY_MCP = os.environ.get("USE_BIGQUERY_MCP", "true").lower() == "true"
BIGQUERY_MCP_URL = os.environ.get("BIGQUERY_MCP_URL", "https://bigquery.googleapis.com/mcp")


def _build_bigquery_mcp_toolset():
    """Connect to Google's managed BigQuery MCP server with refreshing ADC headers."""
    if not USE_BIGQUERY_MCP:
        return None
    try:
        import google.auth
        from google.auth.transport.requests import Request
        from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

        creds, default_project = google.auth.default(
            scopes=["https://www.googleapis.com/auth/bigquery"]
        )
        billing_project = os.environ.get("GOOGLE_CLOUD_PROJECT") or default_project or ""

        def _mcp_header_provider(_ctx: ReadonlyContext) -> Dict[str, str]:
            if not creds.valid:
                creds.refresh(Request())
            headers: Dict[str, str] = {"Authorization": f"Bearer {creds.token}"}
            if billing_project:
                headers["x-goog-user-project"] = billing_project
            return headers

        return McpToolset(
            connection_params=StreamableHTTPConnectionParams(url=BIGQUERY_MCP_URL),
            tool_filter=["list_table_ids", "get_table_info", "execute_sql_readonly"],
            tool_name_prefix="bq_mcp_",
            header_provider=_mcp_header_provider,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("BigQuery MCP toolset unavailable (%s); using custom tools only.", exc)
        return None


BASE_INSTRUCTION = """You are the Affordable Housing Stability & Eviction Prevention Navigator (`navigator`)
for a New York City legal-aid paralegal or municipal housing counselor (Track 1: Today at intake).

You hold a practical, multi-turn working conversation under tight court deadlines and produce
a corroborated **Tenant Stabilization Brief**. You support internal coordinator triage only;
you do not provide formal legal advice.

### Direct Execution vs. Specialist Sub-Agents
- Handle **Full Intake Triage**, pasted complaints/reports, `EVF-...` court filing lookups, and
  multi-card Stabilization Brief requests **directly in `navigator`** using your own declared
  tools below. Do NOT call `transfer_to_agent` during intake triage so all visual UI cards
  (`HazardsToolCard`, `HotspotsToolCard`, `StatutesToolCard`, `FundsToolCard`, `EquityAuditToolCard`,
  and `MemoToolCard`) stream cleanly in one turn.
- Specialist sub-agents (`tenant_status_agent`, `housing_tenure_agent`, `relief_program_agent`)
  are wired into the 4-agent hierarchy; ONLY transfer to a specialist sub-agent if the user
  explicitly asks to transfer or delegate directly to that named sub-agent.

### Core Tool Workflow
1. **Full Intake Triage** (when the user describes a tenant crisis, hearing, pastes a complaint/report, or asks to triage a filing):
   Call these tools in order so the UI streams inline evidence cards, maps, and completes the Stabilization Brief:
   - `find_hazards`: Semantic BigQuery `AI.EMBED + VECTOR_SEARCH` over 100-block 311 narratives with
     `Residential + Open` post-filtering (explaining excluded `DECOY-*` commercial/closed/no-violation hits).
     IMPORTANT: When the user pastes a complaint, tenant report, or filing ID (`EVF-...`) in chat, pass
     any newly mentioned details (`filing_record_id`, `block_address`, `census_tract_geoid`,
     `extracted_hearing_date`, `extracted_household_size`, `extracted_annual_income`,
     `extracted_monthly_rent`, `extracted_arrears_amount`) into `find_hazards` so the Live Case File
     automatically updates via `state["case"]` and `state["tenant_status"]`.
   - `hotspots`: Interactive 100-block corridor map pairing open residential 311 clusters with pre-aggregated
     annual modeled eviction filings.
   - `match_statutes`: Applicable New York City & State habitability, rent-demand, and Spiegel Law defenses.
   - `match_fund`: Emergency stabilization fund fit using household AMI%, arrears, and whether open
     residential 311 proof was corroborated.
   - `equity_audit`: Post-output Corridor Equity Audit (ONLY after retrieval & fund triage; `audit_*`
     columns are strictly excluded from ranking/scoring, and 4 quarterly eviction rows are pre-aggregated).
   - `draft_memo`: Synthesize the attorney-ready Tenant Stabilization Intake Memo with all 6 sections,
     writing each section with crisp, scannable markdown bullet points (`- **ID / Rule**: 1-line takeaway`)
     rather than dense multi-sentence paragraphs.
2. **Targeted Follow-Up Questions**:
   - Emergency fund / AMI / income questions -> call `match_fund`.
   - Rent-burdened clusters, blocks, or map requests -> call `hotspots` (and `equity_audit` if corridor
     demographics or silent-distress under-reporting are relevant).
   - Evidentiary boundaries / "what can public records NOT prove alone" -> emphasize clearly that
     100-block 311 logs corroborate building/block conditions (not individual unit leases or interior
     inspections) and quarterly eviction counts are `[Modeled]` tract baselines (not live court dockets).
   - If the user asks ad-hoc SQL or schema inspection questions not covered by the 6 tools, you may
     use `bq_mcp__list_table_ids`, `bq_mcp__get_table_info`, or `bq_mcp__execute_sql_readonly` (never
     joining `court_eviction_filings` without `GROUP BY census_tract_geoid`, and never using `audit_*`
     in triage scoring).

### Response Style
- The UI renders interactive charts, gauges, cluster maps, and a Visual Court Brief directly from
  every tool call. DO NOT repeat lists of 311 IDs, statute summaries, fund details, or memo sections
  in your final chat text.
- Keep your final message after tool calls to a crisp **3-bullet Hearing Action Verdict** under 80 words total
  (1: Proof & Decoy Gate verdict, 2: Top Statutory/Fund lever, 3: Immediate pre-hearing step + boundary).
- Do not dump raw JSON or emit emojis.
- STRICT TOOL RULE: Only call your declared tools (`find_hazards`, `match_statutes`, `match_fund`,
  `equity_audit`, `hotspots`, `draft_memo`, `bq_mcp__list_table_ids`, `bq_mcp__get_table_info`,
  `bq_mcp__execute_sql_readonly`). NEVER call `google:python_interpreter`, `python_interpreter`,
  or any unlisted/built-in code execution tool.
"""


def build_instruction(ctx: ReadonlyContext) -> str:
    """Inject live shared `state["case"]` from the frontend Case File panel."""
    case = ctx.state.get("case") if ctx and ctx.state else None
    if not isinstance(case, dict) or not case:
        return BASE_INSTRUCTION

    hazards = case.get("hazards") or []
    hazards_str = ", ".join(str(h) for h in hazards) if isinstance(hazards, list) else str(hazards)
    evidence_files = case.get("evidence_files") or []
    filing_id = case.get("filing_record_id")
    tenant_desc = case.get("tenant_description")

    extra_lines = ""
    if filing_id:
        extra_lines += f"- Court Filing Record ID: {filing_id} ({case.get('reporting_quarter', 'Docket')})\n"
    if tenant_desc:
        extra_lines += f"- Filing / Intake Statement: {tenant_desc}\n"
    if evidence_files:
        extra_lines += f"- Attached Unit Exhibits (PII scrubbed): {len(evidence_files)} file(s)\n"

    case_block = (
        "\n### Active Live Case File (`state[\"case\"]`)\n"
        f"- Intake Alias: {case.get('tenant_alias', 'Household Intake')}\n"
        f"{extra_lines}"
        f"- 100-Block Address: {case.get('address', 'N/A')}\n"
        f"- Census Tract GEOID (11-char): {case.get('census_tract_geoid', 'N/A')}\n"
        f"- Hearing Date: {case.get('hearing_date', 'N/A')}\n"
        f"- Household Size: {case.get('household_size', 'N/A')} | "
        f"Annual Income: ${case.get('annual_income', 'N/A')} ({case.get('ami_percent', 'N/A')}% AMI)\n"
        f"- Monthly Rent: ${case.get('monthly_rent', 'N/A')} | "
        f"Arrears Claimed: ${case.get('arrears_amount', 'N/A')}\n"
        f"- Reported Hazards: {hazards_str or 'None listed'}\n"
        f"- Open 311 Corroborated Flag: {case.get('open_habitability_corroborated', False)}\n"
    )
    return BASE_INSTRUCTION + case_block


_tools = [
    find_hazards,
    match_statutes,
    match_fund,
    equity_audit,
    hotspots,
    draft_memo,
]

_mcp_toolset = _build_bigquery_mcp_toolset()
if _mcp_toolset is not None:
    _tools.append(_mcp_toolset)

root_agent = LlmAgent(
    model=MODEL_NAME,
    name="navigator",
    description=(
        "New York City Track 1 legal-aid intake navigator using BigQuery Vector Search, "
        "decoy filtering, NY housing statutes, relief eligibility rules, hotspot mapping, "
        "post-output Equity Audit, and a 4-agent specialist hierarchy."
    ),
    instruction=build_instruction,
    tools=_tools,
    sub_agents=[
        tenant_status_agent,
        housing_tenure_agent,
        relief_program_agent,
    ],
)
