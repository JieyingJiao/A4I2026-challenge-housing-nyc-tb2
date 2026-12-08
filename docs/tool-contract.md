# Tool & State Contract — Tenant Stabilization Navigator

> **Status:** Preliminary contract (as of initial clone on `feat/custom-ui`).  
> Currently `agent/` contains only `agent/README.md`; the backend team has not yet pushed `root_agent` to `main`.  
> Once `agent/` is merged, update this file with the exact Python function names, parameter types, and return payloads from `<AGENT_PKG>/agent.py`.

---

## 1. Agent Identity & Shared Session State

- **Agent package:** `<AGENT_PKG>` (expected: `agent`)
- **Export:** `root_agent`
- **CopilotKit registered agent name:** `navigator`
- **AG-UI endpoint:** `/` (via `ag_ui_adk.add_adk_fastapi_endpoint`)

### Expected Session State (`state["case"]`)

| Key | Type | Example (NYC Demo) | Notes |
|---|---|---|---|
| `tenant_name` | `string` (display alias / anonymized) | `"Household A (Intake #402)"` | Avoid PII in logs/analytics |
| `address` | `string` (100-block only) | `"400 Block E 148th St, Bronx, NY"` | Coarsened to 100-block |
| `census_tract_geoid` | `string` (11 chars) | `"36005006900"` | Always keep as string (leading-zero safe) |
| `hearing_date` | `string` (ISO date) | `"2026-12-14"` | Drives countdown chip & urgency weighting |
| `household_size` | `number` | `3` | Used for AMI calculation |
| `annual_income` | `number` | `42500` | Editable in Case File panel |
| `ami_percent` | `number` | `48` | Recomputed / validated against NYC AMI caps |
| `monthly_rent` | `number` | `1950` | Used for rent-burden calculation |
| `arrears_amount` | `number` | `3900` | Used for fund cap fit |
| `hazards` | `string[]` | `["No heat", "Ceiling leak near breaker box", "Mold"]` | Editable tags in Case File |
| `open_habitability_corroborated` | `boolean` | `true` | Unlocks `requires_open_habitability_case = TRUE` funds |
| `evidence_files` | `EvidenceExhibit[]` | `[{ id: "EX-01", fileName: "unit_thermometer_53F.jpg", category: "photo", ... }]` | Uploaded & PII-scrubbed unit exhibits (Excel, PDF, photos) |

---

## 2. Tool Contracts (Frontend Generative UI Renderers)

> **Rule:** The React `useRenderToolCall` / `useCopilotAction` `name` MUST match the Python tool function name on `root_agent` verbatim.

### 2.1 `find_hazards`
Runs `AI.EMBED` + `VECTOR_SEARCH` over `a4i_housing.municipal_311_housing_complaints`, then applies structured post-filters (`property_type = 'Residential' AND closed_date IS NULL`).

- **Arguments:**
  - `intake_narrative: string` — Plain-language description of tenant hazards
  - `block_address: string` — 100-block or neighborhood/corridor
  - `census_tract_geoid?: string`
- **Expected Return Shape:**
  ```json
  {
    "corroborated": [
      {
        "request_id": "NYC-311-948210",
        "block_address": "400 Block E 148th St",
        "census_tract_geoid": "36005006900",
        "created_date": "2026-11-24",
        "inspection_status": "Open",
        "property_type": "Residential",
        "raw_complaint_type": "HEAT/HOT WATER",
        "complaint_narrative": "Radiators cold for 10 days; water leaking down kitchen wall near electrical panel.",
        "distance_meters": 65,
        "similarity_score": 0.91
      }
    ],
    "filtered_decoys": [
      {
        "request_id": "DECOY-COM-02",
        "block_address": "400 Block Example Teaching Way [Planted Case]",
        "inspection_status": "Open",
        "property_type": "Commercial",
        "raw_complaint_type": "HEATING",
        "complaint_narrative": "Commercial warehouse boiler shut off; zero residential units.",
        "similarity_score": 0.94,
        "exclusion_reason": "Commercial property (non-residential)"
      }
    ],
    "evidentiary_boundary": "100-block municipal 311 records corroborate building/block conditions, not individual apartment unit leases or interior inspections."
  }
  ```

### 2.2 `match_statutes`
Matches corroborated hazards to `a4i_housing.municipal_housing_ordinance_statutes`.

- **Arguments:**
  - `hazards: string[]`
  - `jurisdiction?: string` (e.g., `"New York"`)
- **Expected Return Shape:**
  ```json
  {
    "statutes": [
      {
        "statute_section_id": "NYC-MDL-78",
        "jurisdiction": "New York",
        "code_citation": "NY Real Property Law § 235-b & NYC Housing Maintenance Code § 27-2029",
        "ordinance_title": "Implied Warranty of Habitability & Statutory Heating Minimums",
        "plain_language_summary": "Landlords must maintain indoor temperatures of at least 68°F during the day and 62°F overnight; active heat/electrical hazards support rent abatement and repair-order defenses.",
        "covered_hazards": ["No heat", "Electrical water intrusion"],
        "raw_statute_text": "..."
      }
    ]
  }
  ```

### 2.3 `match_fund`
Evaluates `a4i_housing.rental_relief_program_bulletins` against household AMI% and open residential habitability proof.

- **Arguments:**
  - `ami_percent: number`
  - `household_size: number`
  - `has_open_habitability_case: boolean`
  - `arrears_amount?: number`
  - `hearing_days_away?: number`
- **Expected Return Shape:**
  ```json
  {
    "funds": [
      {
        "program_id": "NYC-HRA-EPG",
        "program_name": "NYC Habitability Emergency Stabilization Grant",
        "administering_agency": "NYC DSS / HRA",
        "eligible": true,
        "reason": "Income 48% AMI <= 50% cap AND open residential habitability complaint corroborated.",
        "ami_cap_percent": 50,
        "household_ami_percent": 48,
        "requires_open_habitability_case": true,
        "residential_tenants_only": true,
        "deadline": "2026-12-20",
        "dollars_remaining": 420000,
        "total_allocation": 1000000,
        "intake_url": "https://portal.nyc.gov/example-relief"
      }
    ]
  }
  ```

### 2.4 `equity_audit`
Runs the post-output Equity Audit joining `acs_tract_housing_tenure` (`audit_*` shares, severe rent burden) with pre-aggregated `court_eviction_filings` (avoiding 4x quarterly fan-out). Never feeds `audit_*` into scoring or prompts.

- **Arguments:**
  - `census_tract_geoid: string`
- **Expected Return Shape:**
  ```json
  {
    "census_tract_geoid": "36005006900",
    "corridor_label": "Mott Haven / Melrose (Tract 006900)",
    "severe_rent_burden_pct": 34.8,
    "metro_baseline_rent_burden_pct": 25.2,
    "annual_modeled_eviction_filings": 412,
    "open_residential_311_count": 18,
    "no_vehicle_rate_pct": 71.4,
    "underreporting_note": "Modeled quarterly eviction filings aggregated once per tract (no 4x join inflation). High severe rent burden paired with fear-of-retaliation can under-represent silent distress in 311 logs.",
    "demographics": [
      { "group": "Hispanic/Latino", "corridor_pct": 64.2, "metro_pct": 28.9 },
      { "group": "Black", "corridor_pct": 29.1, "metro_pct": 20.4 },
      { "group": "White", "corridor_pct": 3.4, "metro_pct": 31.2 },
      { "group": "Asian", "corridor_pct": 2.1, "metro_pct": 14.8 },
      { "group": "Indigenous/Other", "corridor_pct": 1.2, "metro_pct": 4.7 }
    ]
  }
  ```

### 2.5 `hotspots`
Returns block/tract clusters combining pre-aggregated modeled eviction pressure with open residential 311 clusters.

- **Arguments:**
  - `metro?: string`
  - `focus_tract_geoid?: string`
- **Expected Return Shape:**
  ```json
  {
    "center": { "lat": 40.8165, "lng": -73.9175 },
    "clusters": [
      {
        "id": "cluster-1",
        "block_address": "400 Block E 148th St",
        "census_tract_geoid": "36005006900",
        "lat": 40.8162,
        "lng": -73.9181,
        "open_311_count": 14,
        "annual_modeled_filings": 412,
        "severe_rent_burden_pct": 34.8,
        "top_hazard": "HEAT/HOT WATER"
      }
    ]
  }
  ```

### 2.6 `draft_memo`
Synthesizes the full Tenant Stabilization Brief / legal-aid intake memo.

- **Arguments:**
  - `case_state: object`
- **Expected Return Shape:**
  ```json
  {
    "memo_title": "Tenant Stabilization Intake & Corroboration Memo",
    "generated_at": "2026-12-08T10:15:00-05:00",
    "summary": "...",
    "sections": {
      "case_overview": "...",
      "corroborated_hazards": "...",
      "statutory_defenses": "...",
      "relief_program_fit": "...",
      "equity_and_evidentiary_caveats": "...",
      "recommended_next_steps": "..."
    },
    "full_markdown": "..."
  }
  ```
