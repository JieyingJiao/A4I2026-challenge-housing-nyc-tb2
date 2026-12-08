![Tenant Stabilization Navigator](docs/banner.png)

# Tenant Stabilization Navigator — Affordable Housing & Eviction Prevention

**Google Cloud · Agents for Impact 2026 · Challenge 02 (New York City Corridor)**

> **Live Web App (Cloud Run):** https://housing-navigator-web-599417930963.us-central1.run.app  
> **Backend Agent Service (Cloud Run):** https://housing-navigator-agent-599417930963.us-central1.run.app/  
> **Deep-Dive Docs:** [`web/README.md`](web/README.md) (UI & Local Setup) · [`docs/TEAM_CONTEXT.md`](docs/TEAM_CONTEXT.md) (Role Playbook) · [`docs/tool-contract.md`](docs/tool-contract.md) (Frontend/Backend Contract)

> **Pitch Deck:** https://docs.google.com/presentation/d/115qzj0-9P8HSDaBI6KKbvBYso7NXHA7b41sqswhSE44/edit?usp=sharing

---

## 1. The Problem & Real-World Impact

Across New York City, severely rent-burdened families hauled into housing court for nonpayment frequently live in buildings the city *already knows* have no heat, electrical water leaks, raw sewage backups, or toxic mold. Under New York housing law (e.g., **NY Real Property Law § 235-b**, **NYC HMC § 27-2029**, **RPAPL § 755**), active residential habitability hazards unlock affirmative rent-abatement defenses, court-ordered repair stays, and habitability-contingent emergency stabilization grants.

Yet right-to-counsel legal-aid paralegals face a **triage and corroboration bottleneck under a tight hearing clock**: manually cross-referencing noisy 311 free-text narratives, filtering out closed/commercial records, matching statutes, verifying Area Median Income (AMI) fund caps, and assembling an attorney-ready intake memo before a Monday 9:00 AM hearing.

### Impact Created
- **Minutes, Not Hours, Before Housing Court:** Turns a messy tenant crisis or court docket row into a corroborated **Tenant Stabilization Brief (PDF)** in a single guided conversation.
- **Zero Decoy Contamination:** Combines **BigQuery `AI.EMBED` + `VECTOR_SEARCH`** with strict relational guardrails (`property_type = 'Residential' AND closed_date IS NULL`) to catch and *explain* planted near-miss decoys (`DECOY-*` Commercial warehouses, Closed/Abated repairs, and No-Violation inspections).
- **Hands-Free & Zero-Typing Intake:** Paralegals can select live court filings, attach unit evidence photos/PDFs/Excel ledgers (with automatic 100-block PII scrubbing & EXIF stripping), or speak instructions via **Gemini 3.8 Live**.
- **Responsible AI & Equity Honesty:** Excludes `audit_*` demographic columns from scoring/retrieval, avoids 4× quarterly eviction join inflation, flags "silent distress" tracts where tenants fear retaliation for calling 311, and always displays *"What the Public Record Can't Prove Alone"*.

---

## 2. High-Level Architecture

```mermaid
flowchart LR
    subgraph User["Legal-Aid Paralegal / Housing Counselor"]
        U1["Court Docket Selection"]
        U2["Voice Command (16kHz PCM)"]
        U3["Unit Photos / PDF / Excel Upload"]
    end

    subgraph Frontend["Next.js 16 + CopilotKit Frontend (Cloud Run: housing-navigator-web)"]
        UI["3-Pane Workspace\n(Docket Queue · Working Chat · Brief PDF)"]
        API_F["/api/filings\n(BigQuery Docket Loader)"]
        API_V["/api/voice-live\n(Gemini 3.8 Live Bidi WebSocket)"]
        API_U["/api/intake-upload\n(PII-Scrubbed Excel/PDF/Photo Parser)"]
        API_A["/api/adk & /api/copilotkit\n(ADK SSE + AG-UI Bridge)"]
    end

    subgraph VoiceAI["Vertex AI / Gemini Live API"]
        G38["gemini-3.8-live\n(Speech -> Agent Instructions & Case Patch)"]
    end

    subgraph Backend["Google ADK Multi-Agent Backend (Cloud Run: housing-navigator-agent)"]
        ROOT["root_agent ('navigator')\nGemini 2.5 Flash"]
        SUB1["tenant_status_agent\n(find_hazards · match_statutes)"]
        TOOLS["Custom Python Tools + BigQuery MCP\n(Decoy Split · Eligibility · Brief)"]
    end

    subgraph Data["BigQuery (a4i_housing & a4i_housing_embedding)"]
        BQ1["complaints_embedded\n(AI.EMBED + VECTOR_SEARCH)"]
        BQ2["statutes_embedded &\nrelief_bulletins_embedded"]
        BQ3["court_eviction_filings\n(Pre-aggregated 4 Qtrs)"]
        BQ4["acs_tract_housing_tenure\n(Post-output Equity Audit & GEOGRAPHY)"]
    end

    U1 --> UI
    U2 --> API_V --> G38 --> UI
    U3 --> API_U --> UI
    UI --> API_F --> BQ3
    UI --> API_A --> ROOT
    ROOT --> SUB1 --> TOOLS
    TOOLS --> BQ1
    TOOLS --> BQ2
    TOOLS --> BQ3
    TOOLS --> BQ4
```

---

## 3. Process We Followed (End-to-End Engineering Workflow)

1. **Data Preparation & Vectorization (`data_preparation/`, `notebooks/`, `scripts/`):**
   - Loaded and validated the 5 starter tables (11-character string `census_tract_geoid`, native BigQuery `GEOGRAPHY`, PII-scrubbed 100-block 311 narratives).
   - Enriched modeled court filings with simulated first-person tenant statements (`filings_description_simulation.py`) and hearing dates (`filings_hearing_date_simulation.py`).
   - Materialized BigQuery embeddings (`vectorization.py`, `AI.EMBED` via `us.a4i-vertex`) across 4 tables in `a4i_housing_embedding`: `complaints_embedded`, `statutes_embedded`, `relief_bulletins_embedded`, and `court_eviction_filings_embedded`.
2. **Multi-Agent ADK Backend (`agent/`, `server.py`):**
   - Built `root_agent` (`navigator`) in `agent/agent.py` delegating to specialist sub-agents (`agent/sub_agents/tenant_status_agent.py`) with BigQuery `VECTOR_SEARCH` tools (`agent/tools/hazard_tools.py`, `agent/tools/bq_client.py`).
   - Exposed the agent cleanly over both **`adk web` / `adk api_server`** (`/run_sse`) and **AG-UI FastAPI** (`server.py` via `ag-ui-adk`).
3. **Custom Working-Conversation UI (`web/`):**
   - Built a desktop-first, projector-ready **3-pane Next.js App Router + CopilotKit** workspace where tool results stream inline as rich cards (rather than a static dashboard or plain chat log).
   - Added **4 switchable UI theme templates**, **Gemini 3.8 Live** voice-to-instruction compilation, **Paperclip** multimodal/Excel/PDF/photo attachment with PII scrubbing, and `@react-pdf/renderer` court packet export.
4. **Cloud Run Deployment:**
   - Containerized and deployed both services to Google Cloud Run (`us-central1`, `--min-instances 1`) for zero-cold-start live demos.

---

## 4. Technical Components & Data Provenance

| Layer | Technology & Key Files | Purpose |
|---|---|---|
| **Frontend Workspace** | Next.js 16 (App Router), TypeScript, Tailwind CSS, CopilotKit (`web/app/page.tsx`, `web/components/*`) | 3-pane intake UI, 4 live visual templates, inline Generative UI tool cards |
| **Voice Instructions** | **Gemini 3.8 Live** (`BidiGenerateContent` WebSocket via `ws` in `web/app/api/voice-live/route.ts`, 16kHz PCM recorder in `web/lib/voice-client.ts`) | Transcribes paralegal speech, scrubs PII, updates case details, and compiles targeted agent instructions |
| **File & Evidence Intake** | SheetJS (`xlsx`), pure-Node PDF stream parser, Vertex AI Gemini multimodal (`web/app/api/intake-upload/route.ts`, `web/lib/intake-parser.ts`) | Parses Excel rent ledgers/dockets, PDFs, and unit photos; strips EXIF & coarsens addresses to 100-block |
| **Visualizations & Export** | Recharts (`ToolCards.tsx`), React-Leaflet (`HotspotMapInner.tsx`, `ssr: false`), `@react-pdf/renderer` (`BriefPdfButton.tsx`) | Remaining relief pool bars, post-output Equity Audit chart, 100-block hotspot map, court packet PDF |
| **ADK Multi-Agent Backend** | Python **Google ADK**, `gemini-2.5-flash`, `ag-ui-adk`, FastAPI (`agent/agent.py`, `agent/sub_agents/*`, `agent/tools/*`, `server.py`) | Orchestrates semantic search, decoy filtering, statutory defense matching, and session state |
| **Data Warehouse & Vector Search** | Google BigQuery (`AI.EMBED`, `VECTOR_SEARCH` with `use_brute_force: true`), Vertex AI (`us.a4i-vertex`) | Sub-second cosine search over 311 narratives, statutes, relief bulletins, and pre-aggregated tract filings |

### Data Provenance Transparency
- **Real Public Records:** `acs_tract_housing_tenure` (US Census ACS 5-Year `B25070` / `B19013` + TIGER polygons) and `municipal_311_housing_complaints` (100-block redacted, PII-scrubbed municipal 311 logs).
- **Planted Eligibility Traps:** `9` labeled `DECOY-*` rows per metro (`3` Commercial open, `3` Closed - Abated, `3` Closed - No Violation) explicitly surfaced in the UI's **"Filtered Out Near-Miss Decoys"** drawer.
- **Modeled / Simulated Baselines:** `court_eviction_filings` (4 quarters/tract calibrated to county court baselines, pre-aggregated by `census_tract_geoid` to prevent 4× fan-out) and simulated `tenant_description` / `hearing_date` fields. Never presented as live personal court dockets.

---

## 5. Step-by-Step UI Walkthrough

Open **https://housing-navigator-web-599417930963.us-central1.run.app** (or run locally via `cd web && npm install --legacy-peer-deps && npm run dev`):

### Step 1 — Pick a Visual Theme & Check Backend Connection (Top Header)
- View the live **Hearing Countdown Chip** (flags hearings `<= 96h` in urgent rose).
- Click **UI Templates (4)** to switch live between **Civic Legal Aid** *(projector-ready default)*, **Midnight Triage Ops**, **Warm Neighborhood Clinic**, and **NYC Municipal Grid**.
- Click **Backend** to inspect or switch between `adk web /run_sse`, `CopilotKit AG-UI`, and `Interactive Demo` modes.

### Step 2 — Browse & Select a Court Filing (Left Pane)
- Use the **Court Eviction Filings** directory (powered by `/api/filings` from BigQuery) to search by filing ID, tract GEOID, county, or tenant narrative, or filter to **Urgent (`<=96h`)**.
- Click any filing card:
  - Previous case messages and agent session history automatically clear.
  - The **Selected Case Information** banner at the top of the center pane updates immediately with the filing's address, Tract GEOID, hearing date, arrears, rent, household AMI%, court counts, tenant statement, and hazards.
  - The center chat composer pre-populates with a complete enrichment prompt ready to review and send.

### Step 3 — Enrich with Text, Voice (`Gemini 3.8 Live`), or Attached Evidence (Center Pane)
- **One-Click Enrich:** Press **Enter / Send** in the pre-populated composer or click **Enrich with Agent** on the Selected Case card.
- **Voice Instructions (`Mic` / `Voice (Gemini 3.8 Live)`):** Click the microphone button, speak natural-language instructions (or click one of the 3 mic-free **Simulate** presets), and watch `gemini-3.8-live` transcribe, scrub PII, update case fields, and dispatch targeted instructions (`find_hazards`, `match_statutes`, `match_fund`, `equity_audit`, `hotspots`, `draft_memo`).
- **Attach Unit Evidence (`Paperclip`):** Attach unit photos (thermometer readings, leaks, mold), PDF court notices, or Excel rent ledgers—PII is scrubbed to the 100-block, EXIF metadata is stripped, and exhibits attach to the case packet.
- **Inspect Inline Tool Cards:** As the agent runs, skeleton loaders resolve inline into:
  1. **Corroborated 311 Hazards** (with semantic similarity % + collapsible **Filtered Out Near-Miss Decoys**).
  2. **Matched Habitability Statutes** (`NY RPL § 235-b`, `NYC HMC § 27-2029`, `RPAPL § 755`, `NY RPL § 223-b`).
  3. **Emergency Stabilization Fund Comparison** (`Eligible` / `Not eligible` reasons + Recharts remaining pool bar).
  4. **Post-Output Corridor Equity Audit** (Recharts corridor vs. metro demographics + silent-distress note).
  5. **100-Block Hotspot Cluster Map** (interactive Leaflet map).
  6. **Editable Legal-Aid Intake Memo**.

### Step 4 — Review Guardrails & Export the Court Packet PDF (Right Pane)
- Track completion across the **0/6 Stabilization Brief** checklist (use **Run** buttons for any remaining steps).
- Review the always-visible amber **"What the Public Record Can't Prove"** evidentiary boundary callout.
- Click **Download Brief (PDF)** to export the complete attorney-ready **Tenant Stabilization Brief** (including paralegal edits and **Section 7: Attached Unit-Level Evidence Exhibits** with embedded photo thumbnails).

---

## 6. Local Development Quick Start

```bash
# 1. Clone and install frontend dependencies
git clone https://github.com/JieyingJiao/A4I2026-challenge-housing-nyc-tb2.git
cd A4I2026-challenge-housing-nyc-tb2

# Terminal 1 — Start the ADK backend (optional; UI also runs standalone in Demo Mode)
pip install -r requirements.txt
adk web --port 8000
# or AG-UI FastAPI adapter:
# uvicorn server:app --port 8000

# Terminal 2 — Start the Next.js custom UI
cd web
npm install --legacy-peer-deps
npm run dev
# Open http://localhost:3000
```

---

## 7. Repository Structure

```text
├── agent/                        # Google ADK multi-agent backend (root_agent, sub_agents, BigQuery tools)
├── data/                         # Pre-staged 6-metro GeoParquet starter tables
├── data_preparation/             # Tenant description & hearing date simulation + BigQuery vectorization
├── docs/
│   ├── TEAM_CONTEXT.md           # Role-based playbook (Data, Agent, Cloud Run, Story lanes)
│   ├── tool-contract.md          # Frontend/Backend tool names, JSON payloads & state["case"] contract
│   └── backend-requests.md       # Cross-lane integration notes
├── notebooks/                    # BigQuery load, validation & vectorization notebooks
├── scripts/                      # Headless BigQuery loader (load.sh) & embedding setup scripts
├── web/                          # Next.js 16 + CopilotKit + Gemini 3.8 Live frontend (see web/README.md)
├── server.py                     # FastAPI AG-UI adapter exposing root_agent
└── Dockerfile                    # Backend Cloud Run container
```
