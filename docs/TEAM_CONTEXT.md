# Team Context & Integration Playbook — Tenant Stabilization Navigator

> **How to use this file:** Find your lane below (**Data**, **Agent**, **Cloud Run / DevOps**, or **Story**). Each section has the exact BigQuery tables, contracts, next steps, and a **copy-paste Antigravity prompt** you can attach with `@docs/TEAM_CONTEXT.md` in Antigravity IDE or `agy` CLI.

---

## 0. Shared Project Snapshot (For Every Teammate & AI Agent)

- **Hackathon & Track:** Agents for Impact 2026 — Challenge 02 (*Affordable Housing Stability & Eviction Prevention Navigator*)
- **Target Metro:** **New York** (`metro_area = 'New York'`, `state_code = 'NY'`, State FIPS `'36'`)
- **GCP Project ID:** `qwiklabs-gcp-00-1dcfb9a8d513`
- **BigQuery Location:** `US` · **Cloud Run Region:** `us-central1`
- **Vertex AI Connection:** `us.a4i-vertex` (must hold `roles/aiplatform.user`)
- **Embedding Endpoint:** `text-embedding-004` *(defined in `data_preparation/vectorization.py`; query-time `AI.EMBED(...)` **must** use the exact same endpoint model used to build the embedded tables)*
- **Live Frontend URL (Cloud Run):** https://housing-navigator-web-599417930963.us-central1.run.app
- **Current Repo Status on `main`:**
  - **Frontend (`web/`):** Complete & deployed; supports `adk web` / `adk api_server` (`/run_sse`), CopilotKit AG-UI (`server.py`), and Interactive Demo Mode.
  - **Data Prep (`data_preparation/`):** `filings_description_simulation.py` and `vectorization.py` merged; writes 4 tables + embeddings to `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing_embedding`.
  - **Agent (`agent/`):** Empty (`agent/README.md` only) — ready for the Agent lane to implement `agent/agent.py` exporting `root_agent`.

### Always-On Ground Rules (Judges Check These)
1. **Keep `census_tract_geoid` as an 11-character `STRING` everywhere** (never cast to `INT64` / `int`).
2. **Filter to `metro_area = 'New York'`** unless explicitly supporting another metro — raw `data/*.parquet` contains all 6 starter metros.
3. **Never pass `audit_*` demographic shares into embeddings, scoring, ranking, or LLM prompts.** Reserve them strictly for the post-output Equity Audit.
4. **Never join `court_eviction_filings` (4 quarters/tract) directly to 311 rows without pre-aggregating** by `census_tract_geoid` first (prevents 4x join inflation).
5. **State provenance honestly:** ACS tenure & 100-block 311 narratives are real public records (plus 9 `DECOY-*` planted cases); `court_eviction_filings` and `tenant_description` are modeled/simulated baselines, never personal court dockets.

---

## 1. Data Lane Playbook (Data Engineers)

### Copy-Paste Antigravity Prompt (Data Lane)
> Read `@docs/TEAM_CONTEXT.md` (Section 0 & Section 1) and `@data_preparation/vectorization.py`. Verify that `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing_embedding` has all 4 embedded tables filtered to `New York`, ensure `acs_tract_housing_tenure` is loaded for `New York` (with `tract_geom` and `audit_*`), create the fan-out-safe `nyc_tract_summary_v` view in BigQuery, and print the post-output Equity Audit + silent-distress numbers for the Story lane.

### Remaining Data Integration Checklist

1. **Ensure `acs_tract_housing_tenure` is loaded for New York**
   - `data_preparation/vectorization.py` loads and embeds the 4 text tables (`complaints_embedded`, `statutes_embedded`, `relief_bulletins_embedded`, `court_eviction_filings_embedded`) into `a4i_housing_embedding`, **but does not load `acs_tract_housing_tenure`** (which holds severe rent burden `50%+`, `no_vehicle_rate`, `tract_geom`, and `audit_*` shares).
   - Run the loader for New York so `a4i_housing.acs_tract_housing_tenure` exists (and optionally mirror it into `a4i_housing_embedding` filtered to `metro_area = 'New York'`):
     ```bash
     bash scripts/load.sh "New York"
     ```

2. **Guard Against the 6-Metro Mixing Trap**
   - `data/*.parquet` holds all 6 metros (`1,044` complaints, `24` bulletins, `18` statutes).
   - If you run `python data_preparation/vectorization.py --method bq-native`, verify whether `metro_area = 'New York'` filtering is applied or enforce `WHERE metro_area = 'New York'` in all downstream views and `VECTOR_SEARCH` queries.
   - Verify all 9 planted NYC decoys (`DECOY-*`) remain intact in `complaints_embedded` (3 Commercial Open, 3 Residential Closed - Abated, 3 Residential Closed - No Violation).

3. **Create the Fan-Out-Safe NYC Tract Summary View (`nyc_tract_summary_v`)**
   Run this SQL in BigQuery so the Agent lane's `equity_audit` and `hotspots` tools have one clean, pre-aggregated row per census tract (including centroid `lat`/`lng` for the Leaflet map):
   ```sql
   CREATE OR REPLACE VIEW `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing_embedding.nyc_tract_summary_v` AS
   WITH annual_filings AS (
     SELECT
       CAST(census_tract_geoid AS STRING) AS census_tract_geoid,
       SUM(nonpayment_filings_count + holdover_or_no_fault_filings_count) AS annual_modeled_filings,
       SUM(default_judgments_count) AS annual_defaults_total,
       ROUND(AVG(median_claimed_arrears_usd), 0) AS avg_claimed_arrears_usd
     FROM `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing_embedding.court_eviction_filings`
     WHERE metro_area = 'New York'
     GROUP BY census_tract_geoid
   ),
   open_res_311 AS (
     SELECT
       CAST(census_tract_geoid AS STRING) AS census_tract_geoid,
       COUNT(*) AS open_residential_311_count,
       ANY_VALUE(raw_complaint_type) AS top_hazard,
       ANY_VALUE(block_address) AS sample_block_address
     FROM `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing_embedding.complaints_embedded`
     WHERE metro_area = 'New York'
       AND property_type = 'Residential'
       AND closed_date IS NULL
       AND inspection_status != 'Closed - No Violation'
     GROUP BY census_tract_geoid
   )
   SELECT
     a.census_tract_geoid,
     a.county_name,
     a.renter_occupied_units,
     ROUND(SAFE_DIVIDE(a.renter_hh_rent_50_pct_plus_count, a.renter_occupied_units) * 100, 1) AS severe_rent_burden_pct,
     a.median_gross_rent,
     ROUND(a.no_vehicle_rate * 100, 1) AS no_vehicle_rate_pct,
     COALESCE(f.annual_modeled_filings, 0) AS annual_modeled_filings,
     COALESCE(f.annual_defaults_total, 0) AS annual_defaults_total,
     COALESCE(f.avg_claimed_arrears_usd, 0) AS avg_claimed_arrears_usd,
     COALESCE(c.open_residential_311_count, 0) AS open_residential_311_count,
     COALESCE(c.top_hazard, 'NONE REPORTED') AS top_hazard,
     COALESCE(c.sample_block_address, CONCAT(a.county_name, ' Tract ', SUBSTR(a.census_tract_geoid, 6))) AS block_address,
     ST_Y(ST_CENTROID(a.tract_geom)) AS lat,
     ST_X(ST_CENTROID(a.tract_geom)) AS lng,
     ROUND(a.audit_black_share * 100, 1) AS audit_black_pct,
     ROUND(a.audit_hispanic_share * 100, 1) AS audit_hispanic_pct,
     ROUND(a.audit_asian_share * 100, 1) AS audit_asian_pct,
     ROUND(a.audit_indigenous_share * 100, 1) AS audit_indigenous_pct,
     ROUND(a.audit_white_share * 100, 1) AS audit_white_pct
   FROM `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing.acs_tract_housing_tenure` AS a
   LEFT JOIN annual_filings AS f USING (census_tract_geoid)
   LEFT JOIN open_res_311 AS c USING (census_tract_geoid)
   WHERE a.metro_area = 'New York';
   ```

4. **Export Equity Audit & Silent-Distress Numbers for the Deck**
   - Query `nyc_tract_summary_v` for:
     - Top prioritized tracts (high `open_residential_311_count` + `severe_rent_burden_pct`) vs. NYC metro baseline `audit_*` shares.
     - "Silent distress" tracts (`WHERE open_residential_311_count <= 1 ORDER BY annual_modeled_filings DESC LIMIT 8`) where retaliation fear suppresses 311 reporting.

---

## 2. Agent Lane Playbook (ADK & MCP Engineers)

### Copy-Paste Antigravity Prompt (Agent Lane)
> Read `@docs/TEAM_CONTEXT.md` (Section 0 & Section 2), `@docs/tool-contract.md`, `@docs/backend-requests.md`, and `@server.py`. Implement the Python ADK agent in `agent/` (`agent/__init__.py` and `agent/agent.py` exporting `root_agent`), connect at least one Google-managed BigQuery MCP server, and implement the 6 custom Python tools (`find_hazards`, `match_statutes`, `match_fund`, `equity_audit`, `hotspots`, `draft_memo`) querying `qwiklabs-gcp-00-1dcfb9a8d513.a4i_housing_embedding` with `text-embedding-004` and returning the exact JSON shapes in `docs/tool-contract.md`. Test locally with `adk web --port 8000` and `uvicorn server:app --port 8000` against `web/`.

### Step-by-Step Build & Integration Guide

1. **Package Layout**
   Create `agent/__init__.py` and `agent/agent.py` exporting `root_agent` (keep `name="navigator"` so `server.py` and CopilotKit `useCoAgent` bind automatically):
   ```python
   # agent/__init__.py
   from .agent import root_agent

   __all__ = ["root_agent"]
   ```

2. **Wire a Google-Managed MCP Server (Required by Challenge)**
   - Connect either **BigQuery's built-in MCP server** or **MCP Toolbox for Databases** (`MCPToolset`) for ad-hoc read-only catalog/schema exploration, alongside your custom domain tools below.
   - If you deploy MCP Toolbox on Cloud Run, set `--min-instances=1`.

3. **Implement the 6 Custom Tools Matching `docs/tool-contract.md`**
   The frontend (`web/components/ConversationWorkspace.tsx` and `web/components/AgUiCopilotChatSurface.tsx`) renders rich inline cards strictly by **exact tool function name**:

   | Python Function Name | BigQuery Source | Key Behavior Required by Frontend & Judges |
   |---|---|---|
   | `find_hazards(intake_narrative: str, block_address: str, census_tract_geoid: str = "") -> dict` | `a4i_housing_embedding.complaints_embedded` | Run `VECTOR_SEARCH` (`top_k => 25`, `options => '{"use_brute_force":true}'`, `endpoint => 'text-embedding-004'`, `WHERE base.metro_area = 'New York'`). **Split results in Python** into `corroborated` (`property_type == 'Residential'` and `closed_date is None` and `'No Violation' not in inspection_status`) vs. `filtered_decoys` (with `exclusion_reason`), set `similarity_score = round(1.0 - cosine_distance, 2)`, and include `evidentiary_boundary`. *Splitting in Python instead of SQL `WHERE` keeps decoys out of legal advice while populating the UI's "Filtered Out Near-Miss Decoys" card.* |
   | `match_statutes(hazards: list[str], jurisdiction: str = "New York") -> dict` | `a4i_housing_embedding.statutes_embedded` | Run `VECTOR_SEARCH` (`WHERE base.metro_area = 'New York'`) and return `statutes[]` (`statute_section_id`, `jurisdiction`, `code_citation`, `ordinance_title`, `plain_language_summary`, `covered_hazards`). |
   | `match_fund(ami_percent: float, household_size: int, has_open_habitability_case: bool, arrears_amount: float = 0, hearing_days_away: int = 4) -> dict` | `a4i_housing_embedding.relief_bulletins_embedded` | Query `WHERE metro_area = 'New York'` and evaluate deterministic eligibility (`eligible: bool`, `reason`, `ami_cap_percent`, `household_ami_percent`, `requires_open_habitability_case`, `deadline`, `dollars_remaining`, `total_allocation`, `intake_url`). |
   | `equity_audit(census_tract_geoid: str) -> dict` | `a4i_housing_embedding.nyc_tract_summary_v` | Query pre-aggregated tract row + NYC metro average (`25.2%` burden & metro `audit_*` averages). Return `demographics[]` (`group`, `corridor_pct`, `metro_pct`) and `underreporting_note`. **Never feed `audit_*` into ranking or LLM reasoning prompts.** |
   | `hotspots(metro: str = "New York", focus_tract_geoid: str = "") -> dict` | `a4i_housing_embedding.nyc_tract_summary_v` | Return `center: {"lat": 40.8158, "lng": -73.9175}` and top `clusters[]` with `lat`, `lng`, `open_311_count`, `annual_modeled_filings`, `severe_rent_burden_pct`, `top_hazard` for the Leaflet map. |
   | `draft_memo(tool_context: ToolContext) -> dict` | Session `state["case"]` + prior tool outputs | Return `memo_title`, `generated_at`, `summary`, `sections` (`case_overview`, `corroborated_hazards`, `statutory_defenses`, `relief_program_fit`, `equity_and_evidentiary_caveats`, `recommended_next_steps`), and `full_markdown`. Unlocks **Download Brief (PDF)**. |

4. **Read & Update Shared Case State (`tool_context.state["case"]`)**
   - The Frontend's **Live Case File** reads/writes `state["case"]` keys documented in `docs/tool-contract.md`:
     `tenant_alias`, `address`, `metro`, `census_tract_geoid`, `hearing_date`, `household_size`, `annual_income`, `ami_percent`, `monthly_rent`, `arrears_amount`, `hazards`, `open_habitability_corroborated`.
   - When `find_hazards` confirms open residential complaints, set `tool_context.state.setdefault("case", {})["open_habitability_corroborated"] = len(corroborated) > 0`.

5. **Test Locally Against the Custom UI**
   ```bash
   # Terminal 1 (repo root) — ADK Web mode (streams /run_sse directly to the UI)
   adk web --port 8000
   # OR AG-UI FastAPI mode (connects via CopilotKit runtime)
   uvicorn server:app --port 8000

   # Terminal 2 (web/)
   cd web && npm install --legacy-peer-deps && npm run dev
   ```
   Open `http://localhost:3000` — it auto-detects `:8000` and shows `Connected: adk web` or `Connected: CopilotKit AG-UI`.

6. **Docker Check Before Deploying (`requirements.txt`)**
   - Root `Dockerfile` uses `FROM python:3.12-slim`.
   - Ensure `google-cloud-bigquery>=3.25.0` is added to `requirements.txt`, and check that notebook-only exact pins (e.g., `pandas==3.1.2`, `numpy==2.5.5` from Python 3.14) don't break `pip install` on Python 3.12 (loosen to `>=` or keep backend runtime dependencies clean).

---

## 3. Cloud Run Wiring Playbook (Deploy Backend & Link Live Frontend)

Once `agent/` is merged into `main`, run these commands in Cloud Shell (or local terminal authenticated to `qwiklabs-gcp-00-1dcfb9a8d513`):

```bash
export PROJECT_ID=qwiklabs-gcp-00-1dcfb9a8d513
export REGION=us-central1
export BACKEND=housing-agent-api
export FRONTEND=housing-navigator-web
export FRONTEND_URL=https://housing-navigator-web-599417930963.us-central1.run.app

# 1. Enable Vertex AI & BigQuery APIs (Cloud Run & Cloud Build already enabled)
gcloud services enable bigquery.googleapis.com aiplatform.googleapis.com --project=$PROJECT_ID

# 2. Create backend service account & grant BigQuery + Vertex AI permissions
gcloud iam service-accounts create navigator-api-sa --project=$PROJECT_ID || true
SA=navigator-api-sa@$PROJECT_ID.iam.gserviceaccount.com
for ROLE in roles/bigquery.dataViewer roles/bigquery.jobUser roles/bigquery.connectionUser roles/aiplatform.user; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$SA --role=$ROLE
done

# 3. Deploy backend from repo root (uses root Dockerfile + server.py)
gcloud run deploy $BACKEND --source . --project=$PROJECT_ID --region=$REGION \
  --service-account=$SA --allow-unauthenticated \
  --set-env-vars GOOGLE_GENAI_USE_VERTEXAI=TRUE,GOOGLE_CLOUD_PROJECT=$PROJECT_ID,GOOGLE_CLOUD_LOCATION=$REGION,ALLOWED_ORIGINS=$FRONTEND_URL \
  --timeout=300 --min-instances=1 --memory=1Gi

BACKEND_URL=$(gcloud run services describe $BACKEND --project=$PROJECT_ID --region=$REGION --format='value(status.url)')
curl -s "$BACKEND_URL/healthz"

# 4. Wire the live Frontend Cloud Run service to the live Backend (+ Gemini 3.8 Live Voice)
gcloud run services update $FRONTEND --project=$PROJECT_ID --region=$REGION \
  --update-env-vars AGENT_URL=$BACKEND_URL/,GEMINI_LIVE_MODEL=gemini-3.8-live,GOOGLE_CLOUD_PROJECT=$PROJECT_ID,GOOGLE_CLOUD_LOCATION=$REGION
```

> **Voice Instructions (`gemini-3.8-live`):** The frontend's `/api/voice-live` route opens a `BidiGenerateContent` WebSocket to `GEMINI_LIVE_MODEL` (`gemini-3.8-live`) using Vertex AI ADC (or `GEMINI_API_KEY`) to turn paralegal voice commands into PII-scrubbed `state["case"]` patches and targeted ADK agent instructions. Ensure `roles/aiplatform.user` is granted to the Cloud Run service account if using Vertex AI ADC.

---

## 4. Story, Pitch Deck & <=3-Minute Video Playbook

Judges score asynchronously on **Impact & Insight (30)**, **Technical Execution (30)**, **Rigor & Judgment (25)**, and **Craft & Communication (15)**. Make sure your slides and 3-minute recording hit every checkpoint:

1. **Opening Framing (15s):**
   > *"We support right-to-counsel housing intake in **New York City** (Track: Today at Intake). A household in the South Bronx faces a Monday 9am nonpayment hearing with no heat and an electrical water leak. We corroborate active residential 311 conditions, match statutory defenses and emergency relief, and disclose what public records cannot prove."*
2. **Data Provenance Transparency (Required):**
   - `acs_tract_housing_tenure`: **Real** US Census ACS 5-Year (`B25070` / `B19013`) + TIGER geometries.
   - `municipal_311_housing_complaints`: **Real** 100-block PII-scrubbed NYC 311 records + 9 `[Planted Case]` `DECOY-*` traps.
   - `court_eviction_filings` & `tenant_description`: **Modeled / simulated** quarterly tract baselines (pre-aggregated across 4 quarters — zero 4x fan-out).
3. **Live Demo Flow on `https://housing-navigator-web-599417930963.us-central1.run.app` (90s):**
   - Click chip #1 -> point out **Filtered Out Near-Miss Decoys** (`DECOY-*` Commercial / Closed / No-Violation excluded after `VECTOR_SEARCH`).
   - Edit **Annual Income** in the **Live Case File** -> show AMI% & fund eligibility flip live.
   - Run chip #3 -> show the **Leaflet Hotspot Map** + **Post-Output Equity Audit** (`audit_*` excluded from scoring; highlights silent-distress tracts).
   - Click **Download Brief (PDF)** -> show the attorney-ready Stabilization Brief with the amber *"What the Public Record Can't Prove"* caveat.
