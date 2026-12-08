# Tenant Stabilization Navigator — Frontend UI & Integration Guide

A **Right-to-Counsel working intake workspace** built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **CopilotKit**, **Recharts**, **Google Maps Platform**, and **`@react-pdf/renderer`**. Designed to connect seamlessly to both **`adk web` / `adk api_server`** (`/run_sse`) and **CopilotKit AG-UI** (`server.py`).

---

## 1. Live Demo & Quick Start

- **Live Public Cloud Run UI:** https://housing-navigator-web-599417930963.us-central1.run.app
- **Run Locally:**

```bash
cd web
npm install --legacy-peer-deps
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Without a live backend running on `:8000`, the UI runs in **Interactive Demo Mode** so you can browse every card, edit case fields, switch templates, and export PDFs immediately.

---

## 2. Browsing the UI — Feature Tour

### Top Header Bar
- **Hearing Countdown Chip:** Automatically calculates hours/days remaining until the tenant's court date (`hearing_date`) and highlights urgent hearings (`<= 96h`) in rose.
- **Backend Connector (`Backend: Demo / adk web / AG-UI`):** Opens a drawer to switch protocol modes (`adk web /run_sse`, `CopilotKit AG-UI`, or `Interactive Demo`), customize the backend URL / ADK app name, run **Auto-Detect & Connect**, or launch the built-in **`adk web`** dev UI (`/dev-ui/`).
- **UI Templates Switcher (`UI Templates (4)`):** Live, zero-reload theme switcher with 4 accessible, projector-friendly visual templates:
  1. **Civic Legal Aid** *(Default · Projector Ready)* — Crisp ivory, navy & emerald built for sunlit courtrooms and overhead projectors.
  2. **Midnight Triage Ops** — High-contrast dark slate command deck with cyan & amber vector-search telemetry.
  3. **Warm Neighborhood Clinic** — Humanist warm parchment, terracotta & forest green for low eye strain.
  4. **NYC Municipal Grid** — Architectural monochrome with cobalt legal accents.

### Left Pane — Live Case File & Smart Uploader (`components/CaseFilePanel.tsx` & `components/CaseIntakeUploader.tsx`)
Synced bidirectionally to `state["case"]` (`useCoAgent` in AG-UI mode; `state_delta` & session state in `adk web` mode):
- **Zero-Typing Smart Upload (`/api/intake-upload`):** Drag-and-drop **Excel/CSV** sheets (morning court dockets or itemized rent ledgers), **PDF** court notices/leases, **unit evidence photos** (cold-radiator thermometers, leaks, mold), or JSON/TXT notes. Automatically extracts case fields, coarsens exact street/unit numbers to the **100-block**, anonymizes names, strips photo EXIF metadata, and stores exhibits in the **Evidence Vault**.
- **Excel Docket Queue & Template:** Download a ready-to-fill 2-sheet `.xlsx` template (`Tenant_Intake_Template.xlsx`), or load a multi-household morning court docket spreadsheet and switch between households in 1 click.
- **Intake Alias (No PII)**, **100-Block Corridor Address**, **11-char Census Tract GEOID** (preserved as a string so leading zeros never drop), and **Hearing Date**.
- **Financial & AMI Eligibility:** Household Size, Annual Income ($), Monthly Rent ($), Arrears Claimed ($), calculated Rent-to-Income Burden % (flags `>= 50%` severe burden), and live **AMI%** badge.
- **Live Reactivity:** Uploading files or editing income/household size immediately recalculates `AMI%`, triggers a toast (`Case updated, re-checking fund eligibility…`), and re-evaluates emergency relief fund eligibility.
- **Reported Habitability Hazards:** Add/remove hazard tags and toggle the **311 Corroborated** status flag.

### Center Pane — Working Intake Conversation (`components/ConversationWorkspace.tsx` & `components/ToolCards.tsx`)
Not a static dashboard or raw chat log—every ADK tool call streams inline as a skeleton loader that resolves into a structured card:
- **3 Quick Intake Prompt Chips**, **Voice Instructions (`Mic` · `gemini-3.8-live`)**, & **Chat File Attach (`Paperclip`):**
  - **Voice (`Mic`):** Streams 16kHz PCM audio to **`gemini-3.8-live`** (`BidiGenerateContent` WebSocket via `/api/voice-live`) to transcribe speech, scrub unit/name PII, auto-update spoken Case File fields, and compile targeted instructions for the ADK agent (plus 3 mic-free simulation presets).
  - **Attach (`Paperclip`):** Attach Excel, PDF, or unit photos directly in the conversation bar to auto-fill the Case File and trigger corroboration + fund checks in one turn.
- **`find_hazards` Card:** Shows corroborated open residential 311 complaints (complaint ID, amber `Open` status badge, complaint type, 2-line narrative, distance in meters, and `AI.EMBED + VECTOR_SEARCH` similarity %), a prominent collapsible **Filtered Out Near-Miss Decoys** drawer (`DECOY-*` Commercial / Closed-Abated / No-Violation traps), and an amber evidentiary boundary callout.
- **`match_statutes` Card:** Displays matched municipal habitability, heating minimum, rent-stay, and anti-retaliation citations (`code_citation`, plain-language summary, covered hazards).
- **`match_fund` Card:** Compares emergency stabilization programs with green `Eligible` / gray `Not eligible` badges, one-line eligibility reasoning, AMI cap vs. household AMI%, open-habitability requirement flag, deadline, portal link, and a **Recharts** horizontal bar chart of remaining funding pool ($k).
- **`equity_audit` Card:** Post-output corridor Equity Audit (`audit_*` columns kept strictly out of retrieval/ranking; 4-quarter modeled eviction filings pre-aggregated per `census_tract_geoid` to avoid 4x join inflation) with a **Recharts** corridor vs. metro demographic chart and silent-distress note.
- **`hotspots` Card:** Client-only (`ssr: false`) **Google Maps Platform** 100-block cluster map with MTA Transit Layer toggle, clickable markers showing tract GEOID, open 311 counts, modeled annual filings, severe rent burden %, and 1-click Housing Court transit routing.
- **`draft_memo` Card:** Editable Markdown legal-aid intake memo preview with inline PDF download.

### Right Pane — Stabilization Brief Checklist & PDF Export (`components/BriefChecklistPanel.tsx` & `components/BriefPdfButton.tsx`)
- **Deliverable Progress (`0/6`):** Automatically checks off **Corroborated 100-Block Hazards**, **Matching Habitability Statute**, **Emergency Stabilization Fund Fit**, **Corridor Equity Audit**, **Evidentiary Gaps Disclosed**, and **Legal-Aid Intake Memo → PDF** (with quick **Run** buttons for any pending step).
- **Always-Visible Amber Callout:** *"What the Public Record Can't Prove"* — keeps the 100-block vs. unit-level evidentiary boundary visible at all times.
- **Download Brief (PDF):** Powered by `@react-pdf/renderer`, unlocks once `draft_memo` completes and includes paralegal edits plus **Section 7: Attached Unit-Level Evidence Exhibits** (including photo thumbnails).

---

## 3. How Teammates Plug In the Backend (`Agent` & `Data` Lanes)

First, pull `main` to get `web/`, `server.py`, `Dockerfile`, and `docs/tool-contract.md`:

```bash
git fetch origin
git checkout main
git pull origin main
```

### Option A — Connect Locally via `adk web` or `adk api_server` (Fastest)
1. Place your ADK agent package in `agent/` at the repo root (exporting `root_agent`).
2. Start ADK from the repo root:
   ```bash
   adk web --port 8000
   # or headless: adk api_server --port 8000
   ```
3. Start the frontend in a second terminal:
   ```bash
   cd web && npm install --legacy-peer-deps && npm run dev
   ```
   The UI automatically probes `http://localhost:8000/list-apps`, switches to **`Connected: adk web`**, syncs `state["case"]`, and streams `/run_sse`.

### Option B — Connect via FastAPI AG-UI (`server.py`)
1. Install root Python dependencies (`pip install -r requirements.txt`) and run:
   ```bash
   uvicorn server:app --port 8000
   ```
2. The UI probes `/healthz` and routes chat + `useCoAgent` state through `/api/copilotkit`.

### Tool & Session State Contract
- Make sure your backend Python tool function names and return JSON shapes align with [`../docs/tool-contract.md`](../docs/tool-contract.md):
  - `find_hazards`, `match_statutes`, `match_fund`, `equity_audit`, `hotspots`, `draft_memo`
- See [`../docs/backend-requests.md`](../docs/backend-requests.md) for `state["case"]` keys and integration notes.

### Wiring the Live Backend on Cloud Run
Once the backend service is deployed to Cloud Run, point the deployed frontend at it and lock backend CORS:

```bash
gcloud run services update housing-navigator-web \
  --region us-central1 \
  --project qwiklabs-gcp-00-1dcfb9a8d513 \
  --set-env-vars AGENT_URL=<BACKEND_URL>/
```

---

## 4. Frontend File Map

```text
web/
├── app/
│   ├── api/adk/route.ts          # adk web / adk api_server auto-detect + /run_sse proxy
│   ├── api/copilotkit/route.ts   # CopilotKit Runtime -> AG-UI HttpAgent ("navigator")
│   ├── api/intake-upload/route.ts # Multimodal + deterministic Excel/PDF/Photo parser
│   ├── api/voice-live/route.ts   # Gemini 3.8 Live (BidiGenerateContent) speech-to-instruction API
│   ├── globals.css               # CSS variables for all 4 UI theme templates
│   ├── layout.tsx                # Root layout + Sonner toast provider
│   └── page.tsx                  # 3-pane workspace, header countdown, template & backend drawers
├── components/
│   ├── AgUiCopilotChatSurface.tsx # CopilotKit <CopilotChat> + useCoAgent + tool renderers
│   ├── BriefChecklistPanel.tsx   # Right-pane 0/6 Stabilization Brief tracker
│   ├── BriefPdfButton.tsx        # @react-pdf/renderer legal-aid packet exporter
│   ├── CaseFilePanel.tsx         # Left-pane editable shared case state
│   ├── CaseIntakeUploader.tsx    # Drag-and-drop Excel/PDF/Photo uploader & Evidence Vault
│   ├── ConversationWorkspace.tsx # Center-pane chat, suggestion chips & adk web SSE / Demo runner
│   ├── HotspotMapInner.tsx       # Client-only Google Maps 100-block cluster & transit map
│   ├── ToolCards.tsx             # Inline cards + Recharts charts + decoy collapsible
│   └── VoiceInstructionBar.tsx   # Gemini 3.8 Live voice recorder, meter & instruction compiler
├── lib/
│   ├── demo-data.ts              # Realistic NYC demo fixtures & live AMI% recalculation
│   ├── intake-parser.ts          # PII scrubber + Excel/PDF/text extraction
│   ├── themes.ts                 # 4 visual template definitions
│   ├── types.ts                  # TypeScript interfaces matching docs/tool-contract.md
│   ├── upload-client.ts          # EXIF-stripped thumbnails, .xlsx template & sample packet builder
│   └── voice-client.ts           # 16kHz PCM AudioContext recorder & Gemini 3.8 Live client
├── Dockerfile                    # Standalone Next.js Cloud Run container
└── next.config.ts                # output: "standalone"
```
