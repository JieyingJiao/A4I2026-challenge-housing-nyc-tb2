# Backend Integration Requests

> Created by the Frontend lane per `AGENTS.md` Rule 1 (frontend does not modify backend agent logic, prompts, tools, or SQL).

## 1. Backend Package Missing on `main`

- Currently `agent/` contains only `agent/README.md`.
- Once the Agent lane pushes `root_agent` (e.g., `agent/agent.py`), please ensure:
  1. `root_agent` is exported from `<AGENT_PKG>/agent.py` (or `<AGENT_PKG>/__init__.py`).
  2. Update `server.py` import `from <AGENT_PKG>.agent import root_agent` if the package name differs from `agent`.

## 2. Exact Tool Names & Return Shapes

The frontend generative UI (`web/`) renders inline cards based on the exact tool names documented in `docs/tool-contract.md`:
- `find_hazards` (returning both `corroborated` and `filtered_decoys` + `evidentiary_boundary`)
- `match_statutes`
- `match_fund` (returning eligible/ineligible array with `ami_cap_percent`, `household_ami_percent`, `dollars_remaining`, `deadline`, `reason`)
- `equity_audit` (post-output `audit_*` summary; kept out of scoring/prompts)
- `hotspots` (lat/lng block clusters for Leaflet map)
- `draft_memo` (structured sections + markdown for editable preview & PDF export)

If the backend uses different function names or field keys, please ping Frontend or update `docs/tool-contract.md` so we can alias the renderers in `web/`.

## 3. Shared Session State (`state["case"]`)

- Please bind case intake fields (`address`, `census_tract_geoid`, `hearing_date`, `household_size`, `annual_income`, `ami_percent`, `monthly_rent`, `arrears_amount`, `hazards`, `open_habitability_corroborated`) under `state["case"]` (or top-level ADK session state) so CopilotKit `useCoAgent` / shared state edits from the Case File sidebar trigger re-evaluation of `match_fund`.
