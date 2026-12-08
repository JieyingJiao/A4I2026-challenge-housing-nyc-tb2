import {
  CaseState,
  CourtEvictionFiling,
  DraftMemoResult,
  EquityAuditResult,
  FindHazardsResult,
  HotspotsResult,
  MatchFundResult,
  MatchStatutesResult,
} from "./types";

export const INITIAL_CASE_STATE: CaseState = {
  tenant_alias: "Household #402 (Right-to-Counsel Intake)",
  address: "400 Block E 148th St, Bronx, NY",
  metro: "New York, NY",
  census_tract_geoid: "36005006900",
  hearing_date: getNextMondayISO(),
  household_size: 3,
  annual_income: 42500,
  ami_percent: 48,
  monthly_rent: 1950,
  arrears_amount: 3900,
  hazards: ["No heat / stone-cold radiators", "Ceiling leak near breaker box", "Mold"],
  open_habitability_corroborated: true,
  evidence_files: [],
};

function getNextMondayISO(): string {
  const now = new Date();
  const day = now.getDay();
  const daysUntilMonday = ((8 - day) % 7) || 4;
  const target = new Date(now);
  target.setDate(now.getDate() + Math.min(daysUntilMonday, 4));
  return target.toISOString().split("T")[0];
}

export function computeAmiFromIncome(income: number, householdSize: number): number {
  // NYC approximate 100% AMI baseline for demo scaling
  const baseForOne = 108700;
  const multiplier = 0.7 + Math.min(Math.max(householdSize, 1), 8) * 0.1;
  const areaMedian = baseForOne * multiplier;
  return Math.max(5, Math.min(150, Math.round((income / areaMedian) * 100)));
}

export function extractHazardsFromDescription(desc?: string): string[] {
  if (!desc) return [];
  const lower = desc.toLowerCase();
  const detected: string[] = [];

  if (lower.includes("no heat") || lower.includes("freezing")) {
    detected.push("No heat in freezing temperatures");
  }
  if (lower.includes("water leaking through the ceiling")) {
    detected.push("Ceiling water leak");
  }
  if (lower.includes("black mold")) {
    detected.push("Severe black mold");
  }
  if (lower.includes("rodent and pest")) {
    detected.push("Rodent & pest infestation");
  }
  if (lower.includes("raw sewage") || lower.includes("plumbing backed up")) {
    detected.push("Plumbing & raw sewage backup");
  }
  if (lower.includes("broken windows") || lower.includes("peeling lead paint")) {
    detected.push("Broken windows & peeling lead paint");
  }
  if (lower.includes("hot water outages") || lower.includes("exposed electrical wiring")) {
    detected.push("Hot water outages & exposed wiring");
  }
  if (lower.includes("broken radiator valve") || lower.includes("water damage")) {
    detected.push("Broken radiator valve & water damage");
  }

  return detected;
}

function hashFilingId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function filingToCaseState(filing: CourtEvictionFiling): CaseState {
  const geoid = String(filing.census_tract_geoid || "").padStart(11, "0");
  const arrears = Math.round(Number(filing.median_claimed_arrears_usd) || 2500);
  const monthlyRent = Math.max(950, Math.min(3600, Math.round(arrears / 2.2)));

  const descLower = (filing.tenant_description || "").toLowerCase();
  const h = hashFilingId(filing.filing_record_id || geoid);
  const mentionsFamily =
    descLower.includes("family") ||
    descLower.includes("child") ||
    descLower.includes("spouse");
  const householdSize = mentionsFamily ? 3 + (h % 3) : 2 + (h % 4); // 3-5 or 2-5

  // Target realistic ~28%-75% AMI range deterministically per filing
  const targetAmiPct = 28 + (h % 48); // 28..75
  const baseForOne = 108700;
  const multiplier = 0.7 + Math.min(Math.max(householdSize, 1), 8) * 0.1;
  const areaMedian = baseForOne * multiplier;
  const annualIncome = Math.round(((targetAmiPct / 100) * areaMedian) / 500) * 500;
  const amiPercent = computeAmiFromIncome(annualIncome, householdSize);

  const hazards = extractHazardsFromDescription(filing.tenant_description);
  const countyLabel = filing.county_name || filing.metro_area;
  const address =
    filing.sample_block_address ||
    `100 Block Corridor (Tract ${geoid}), ${countyLabel}, ${filing.state_code}`;

  return {
    tenant_alias: `Filing ${filing.filing_record_id} (${countyLabel})`,
    address,
    metro: `${filing.metro_area}, ${filing.state_code}`,
    census_tract_geoid: geoid,
    hearing_date: filing.hearing_date || getNextMondayISO(),
    household_size: householdSize,
    annual_income: annualIncome,
    ami_percent: amiPercent,
    monthly_rent: monthlyRent,
    arrears_amount: arrears,
    hazards,
    open_habitability_corroborated: hazards.length > 0,
    filing_record_id: filing.filing_record_id,
    tenant_description: filing.tenant_description,
    reporting_quarter: filing.reporting_quarter,
    nonpayment_filings_count: Number(filing.nonpayment_filings_count || 0),
    holdover_or_no_fault_filings_count: Number(
      filing.holdover_or_no_fault_filings_count || 0
    ),
    default_judgments_count: Number(filing.default_judgments_count || 0),
  };
}

export function buildDemoHazards(caseState: CaseState): FindHazardsResult {
  return {
    corroborated: [
      {
        request_id: "NYC-311-948210",
        block_address: caseState.address.split(",")[0] || "400 Block E 148th St",
        census_tract_geoid: caseState.census_tract_geoid,
        created_date: "2026-11-24",
        inspection_status: "Open",
        property_type: "Residential",
        raw_complaint_type: "HEAT/HOT WATER",
        complaint_narrative:
          "Inspector log: Building-wide steam risers cold for 11+ days; indoor ambient reading 54°F at [REDACTED UNIT]. Active residential violation open.",
        distance_meters: 42,
        similarity_score: 0.93,
      },
      {
        request_id: "NYC-311-949884",
        block_address: caseState.address.split(",")[0] || "400 Block E 148th St",
        census_tract_geoid: caseState.census_tract_geoid,
        created_date: "2026-11-29",
        inspection_status: "Open",
        property_type: "Residential",
        raw_complaint_type: "ELECTRIC / WATER LEAK",
        complaint_narrative:
          "Water intrusion from upper pipe chasing dripping adjacent to kitchen fuse/breaker box; visible dark mold spores along drywall seam.",
        distance_meters: 68,
        similarity_score: 0.89,
      },
      {
        request_id: "NYC-311-945102",
        block_address: "500 Block E 149th St",
        census_tract_geoid: caseState.census_tract_geoid,
        created_date: "2026-11-18",
        inspection_status: "Open",
        property_type: "Residential",
        raw_complaint_type: "UNSANITARY CONDITION - MOLD",
        complaint_narrative:
          "Chronic dampness and black mold growth in bathroom and bedroom ceiling following recurring roof/plumbing leak.",
        distance_meters: 145,
        similarity_score: 0.85,
      },
    ],
    filtered_decoys: [
      {
        request_id: "DECOY-NYC-01",
        block_address: "400 Block Example Teaching Way [Planted Case]",
        inspection_status: "Open",
        property_type: "Commercial",
        raw_complaint_type: "HEATING",
        complaint_narrative:
          "Commercial warehouse heater shut down on loading dock; zero residential units or sleeping quarters on parcel.",
        similarity_score: 0.95,
        exclusion_reason: "Commercial property (property_type != 'Residential')",
      },
      {
        request_id: "DECOY-NYC-04",
        block_address: "400 Block Example Teaching Way [Planted Case]",
        inspection_status: "Closed - Abated",
        property_type: "Residential",
        raw_complaint_type: "WATER LEAK / MOLD",
        complaint_narrative:
          "Historical ceiling leak near fuse panel fully repaired and re-inspected; landlord abatement verified.",
        similarity_score: 0.91,
        exclusion_reason: "Closed / Abated (closed_date IS NOT NULL)",
      },
      {
        request_id: "DECOY-NYC-07",
        block_address: "400 Block Example Teaching Way [Planted Case]",
        inspection_status: "Closed - No Violation",
        property_type: "Residential",
        raw_complaint_type: "PROACTIVE INSPECTION",
        complaint_narrative:
          "Proactive seasonal sweep: radiators operating at 71°F, no mold, no leaks, zero habitability defects found.",
        similarity_score: 0.87,
        exclusion_reason: "No violation found on inspection",
      },
    ],
    evidentiary_boundary:
      "100-block municipal 311 records corroborate block- and building-corridor conditions (redacted for PII), NOT an individual apartment lease, unit-specific HPD violation, or interior photo log. Pair with tenant lease, rent ledger, and timestamped unit photos before Monday's hearing.",
  };
}

export function buildDemoStatutes(): MatchStatutesResult {
  return {
    statutes: [
      {
        statute_section_id: "NY-RPL-235B",
        jurisdiction: "New York State / NYC",
        code_citation: "NY Real Property Law § 235-b & NYC Admin. Code § 27-2115",
        ordinance_title: "Implied Warranty of Habitability & Class C Immediately Hazardous Violations",
        plain_language_summary:
          "Every residential lease warrants premises fit for human habitation and free of conditions dangerous to life, health, or safety. Lack of heat and electrical water intrusion constitute affirmative rent-abatement defenses in nonpayment proceedings.",
        covered_hazards: ["No heat / stone-cold radiators", "Ceiling leak near breaker box", "Mold"],
      },
      {
        statute_section_id: "NYC-HMC-27-2029",
        jurisdiction: "New York City",
        code_citation: "NYC Housing Maintenance Code § 27-2029 & RPAPL § 755",
        ordinance_title: "Statutory Heat Season Minimums & Court-Ordered Rent Stay",
        plain_language_summary:
          "Oct 1 – May 31: landlords must maintain >=68°F (6am–10pm when <55°F outside) and >=62°F overnight. RPAPL § 755 empowers the court to stay eviction proceedings and deposit rent into court until Class C hazards are corrected.",
        covered_hazards: ["No heat / stone-cold radiators", "Ceiling leak near breaker box"],
      },
      {
        statute_section_id: "NY-RPL-223B",
        jurisdiction: "New York State",
        code_citation: "NY Real Property Law § 223-b",
        ordinance_title: "Prohibition on Retaliatory Eviction After Code Complaints",
        plain_language_summary:
          "Creates a rebuttable presumption of unlawful retaliation if a landlord commences summary eviction or raises rent within one year of a good-faith municipal 311/HPD habitability complaint.",
        covered_hazards: ["Anti-retaliation protection"],
      },
    ],
  };
}

export function buildDemoFunds(caseState: CaseState): MatchFundResult {
  const ami = caseState.ami_percent;
  const hasHabitability = caseState.open_habitability_corroborated && caseState.hazards.length > 0;

  return {
    funds: [
      {
        program_id: "NYC-HAB-STAB-01",
        program_name: "NYC Habitability Emergency Stabilization Grant",
        administering_agency: "NYC DSS / HRA Homelessness Prevention",
        eligible: ami <= 50 && hasHabitability,
        reason:
          ami <= 50 && hasHabitability
            ? `Eligible: Household at ${ami}% AMI (<= 50% cap) with corroborated open residential 311 hazard.`
            : ami > 50
            ? `Not eligible: Income ${ami}% AMI exceeds 50% AMI statutory cap.`
            : "Not eligible: Requires open residential habitability complaint.",
        ami_cap_percent: 50,
        household_ami_percent: ami,
        requires_open_habitability_case: true,
        residential_tenants_only: true,
        deadline: "2026-12-18 (Expedited 72h Court Track)",
        dollars_remaining: 418000,
        total_allocation: 750000,
        intake_url: "https://a069-access.nyc.gov/",
      },
      {
        program_id: "NYC-FSD-ONESHOT",
        program_name: "Bronx Right-to-Counsel Arrears Bridge Fund",
        administering_agency: "NYC Human Resources Administration",
        eligible: ami <= 80,
        reason:
          ami <= 80
            ? `Eligible: Household at ${ami}% AMI (<= 80% cap); active nonpayment docket qualifies for arrears bridge.`
            : `Not eligible: Income ${ami}% AMI > 80% AMI cap.`,
        ami_cap_percent: 80,
        household_ami_percent: ami,
        requires_open_habitability_case: false,
        residential_tenants_only: true,
        deadline: "2026-12-30",
        dollars_remaining: 690000,
        total_allocation: 1200000,
        intake_url: "https://a069-access.nyc.gov/",
      },
      {
        program_id: "NYC-CODE-RELOC-03",
        program_name: "Emergency Code-Enforcement Relocation & Repair Escrow",
        administering_agency: "NYC HPD Division of Code Enforcement",
        eligible: ami <= 60 && hasHabitability,
        reason:
          ami <= 60 && hasHabitability
            ? `Eligible: ${ami}% AMI <= 60% cap AND electrical/heat hazard verified on residential block.`
            : ami > 60
            ? `Not eligible: Income ${ami}% AMI > 60% AMI cap.`
            : "Not eligible: Requires active habitability hazard.",
        ami_cap_percent: 60,
        household_ami_percent: ami,
        requires_open_habitability_case: true,
        residential_tenants_only: true,
        deadline: "Rolling (Pre-hearing priority)",
        dollars_remaining: 195000,
        total_allocation: 500000,
        intake_url: "https://www.nyc.gov/site/hpd",
      },
      {
        program_id: "NYC-VLI-SHIELD-04",
        program_name: "Deep-Poverty Rapid Arrears Relief (<=30% AMI)",
        administering_agency: "Municipal Housing Stability Coalition",
        eligible: ami <= 30,
        reason:
          ami <= 30
            ? `Eligible: Extremely low income (${ami}% AMI <= 30% cap).`
            : `Not eligible: Income ${ami}% AMI > 30% AMI deep-poverty cap.`,
        ami_cap_percent: 30,
        household_ami_percent: ami,
        requires_open_habitability_case: false,
        residential_tenants_only: true,
        deadline: "2026-12-22",
        dollars_remaining: 112000,
        total_allocation: 400000,
      },
    ],
  };
}

export function buildDemoEquityAudit(caseState: CaseState): EquityAuditResult {
  return {
    census_tract_geoid: caseState.census_tract_geoid,
    corridor_label: `Mott Haven / Melrose Corridor (GEOID ${caseState.census_tract_geoid})`,
    severe_rent_burden_pct: 36.4,
    metro_baseline_rent_burden_pct: 25.2,
    annual_modeled_eviction_filings: 418,
    open_residential_311_count: 19,
    no_vehicle_rate_pct: 73.8,
    underreporting_note:
      "Post-output Equity Audit (audit_* columns excluded from retrieval & ranking; quarterly modeled eviction filings pre-aggregated by census_tract_geoid to prevent 4x join inflation). Note: High-rent-burden tracts with immigrant or informal-lease households often under-report to 311 due to retaliation fear—pair NYC-FSD-ONESHOT (requires_open_habitability_case = FALSE) for silent-distress blocks.",
    demographics: [
      { group: "Hispanic", corridor_pct: 64.2, metro_pct: 28.9 },
      { group: "Black", corridor_pct: 29.1, metro_pct: 20.4 },
      { group: "White", corridor_pct: 3.4, metro_pct: 31.2 },
      { group: "Asian", corridor_pct: 2.1, metro_pct: 14.8 },
      { group: "Indigenous", corridor_pct: 1.2, metro_pct: 4.7 },
    ],
  };
}

export function buildDemoHotspots(caseState: CaseState): HotspotsResult {
  return {
    center: { lat: 40.8158, lng: -73.9175 },
    clusters: [
      {
        id: "cluster-bronx-148",
        block_address: caseState.address.split(",")[0] || "400 Block E 148th St",
        census_tract_geoid: caseState.census_tract_geoid,
        lat: 40.8156,
        lng: -73.9182,
        open_311_count: 19,
        annual_modeled_filings: 418,
        severe_rent_burden_pct: 36.4,
        top_hazard: "HEAT/HOT WATER & ELECTRICAL LEAK",
      },
      {
        id: "cluster-bronx-138",
        block_address: "300 Block E 138th St",
        census_tract_geoid: "36005003900",
        lat: 40.8099,
        lng: -73.9228,
        open_311_count: 24,
        annual_modeled_filings: 486,
        severe_rent_burden_pct: 39.1,
        top_hazard: "UNSANITARY MOLD / SEWAGE",
      },
      {
        id: "cluster-bronx-concourse",
        block_address: "700 Block Grand Concourse",
        census_tract_geoid: "36005006500",
        lat: 40.8224,
        lng: -73.9255,
        open_311_count: 16,
        annual_modeled_filings: 372,
        severe_rent_burden_pct: 33.8,
        top_hazard: "HEAT/HOT WATER",
      },
      {
        id: "cluster-harlem-125",
        block_address: "200 Block E 125th St",
        census_tract_geoid: "36061019600",
        lat: 40.8035,
        lng: -73.9362,
        open_311_count: 14,
        annual_modeled_filings: 319,
        severe_rent_burden_pct: 31.5,
        top_hazard: "PLUMBING / WATER LEAK",
      },
    ],
  };
}

export function buildDemoMemo(caseState: CaseState): DraftMemoResult {
  const funds = buildDemoFunds(caseState).funds.filter((f) => f.eligible);
  const topFund = funds[0]?.program_name ?? "Bronx Right-to-Counsel Arrears Bridge Fund";
  const exhibits = caseState.evidence_files || [];
  const exhibitSummaryLine =
    exhibits.length > 0
      ? `\n\nATTACHED UNIT-LEVEL EXHIBITS (${exhibits.length}): ` +
        exhibits
          .map((ex) => `${ex.id} [${ex.category.toUpperCase()} — ${ex.fileName}]: ${ex.extractedSummary}`)
          .join(" | ")
      : "";

  const sections = {
    case_overview: `Intake Alias: ${caseState.tenant_alias}\nCorridor: ${caseState.address} (Tract GEOID ${caseState.census_tract_geoid})\nScheduled Nonpayment Hearing: ${caseState.hearing_date}\nHousehold: ${caseState.household_size} members | Annual Income: $${caseState.annual_income.toLocaleString()} (${caseState.ami_percent}% AMI) | Arrears: $${caseState.arrears_amount.toLocaleString()}`,
    corroborated_hazards:
      "BigQuery AI.EMBED + VECTOR_SEARCH matched 3 open residential 311 complaints on/near the 100-block: NYC-311-948210 (Heat/Hot Water, similarity 0.93), NYC-311-949884 (Electric/Water Leak near breaker box, similarity 0.89), and NYC-311-945102 (Mold, similarity 0.85). Post-search relational guardrails excluded 3 planted near-miss decoys (DECOY-NYC-01 Commercial warehouse, DECOY-NYC-04 Closed/Abated, DECOY-NYC-07 Proactive No-Violation).",
    statutory_defenses:
      "1) NY Real Property Law § 235-b (Implied Warranty of Habitability): Raise affirmative defense and counterclaim for rent abatement based on corroborated heat outage and electrical water intrusion.\n2) NYC Admin. Code § 27-2029 & RPAPL § 755: Request court-ordered HPD forthwith inspection and rent-deposit stay pending abatement of Class C hazards.\n3) NY RPL § 223-b: Preserve anti-retaliation defense.",
    relief_program_fit:
      funds.length > 0
        ? `Household qualifies for ${funds.length} program(s), led by ${topFund}. Submit expedited 72-hour court-docket verification packet today to pause warrant issuance.`
        : `At ${caseState.ami_percent}% AMI, household exceeds emergency grant caps; prioritize RPAPL § 755 rent-escrow stay and statutory abatement defense.`,
    equity_and_evidentiary_caveats:
      "EVIDENTIARY BOUNDARY: 100-block 311 complaints corroborate neighborhood/building conditions, NOT unit-level interior defects or lease privity. Quarterly tract eviction counts (418/yr) are modeled from county court & ACS baselines (pre-aggregated across 4 quarters without fan-out) and are NOT individual court dockets. Collect signed lease, rent ledger, indoor thermometer photos, and breaker-box video prior to Monday 9:00 AM." +
      exhibitSummaryLine,
    recommended_next_steps:
      "1. File Answer asserting NY RPL § 235-b breach of warranty of habitability & request HPD court-ordered inspection.\n2. Submit expedited intake referral to " +
      topFund +
      " attaching NYC-311-948210 & NYC-311-949884" +
      (exhibits.length > 0 ? ` plus unit exhibit(s) ${exhibits.map((e) => e.id).join(", ")}.` : ".") +
      "\n3. Have tenant log indoor temperatures twice daily and photograph water intrusion near kitchen fuse box.",
  };

  const full_markdown =
    `# TENANT STABILIZATION BRIEF & LEGAL-AID INTAKE MEMO\n\n## 1. Case Overview\n${sections.case_overview}\n\n## 2. Corroborated 100-Block Habitability Evidence\n${sections.corroborated_hazards}\n\n## 3. Applicable Statutory Protections\n${sections.statutory_defenses}\n\n## 4. Emergency Stabilization Fund Match\n${sections.relief_program_fit}\n\n## 5. Evidentiary Boundary & Data Provenance Caveats\n${sections.equity_and_evidentiary_caveats}\n\n## 6. Pre-Hearing Action Plan\n${sections.recommended_next_steps}` +
    (exhibits.length > 0
      ? `\n\n## 7. Attached Unit-Level Exhibits (${exhibits.length})\n` +
        exhibits.map((e) => `- **${e.id}** (${e.fileName}): ${e.extractedSummary}`).join("\n")
      : "");

  return {
    memo_title: "Tenant Stabilization Intake & Corroboration Memo",
    generated_at: new Date().toISOString(),
    summary:
      "Corroborated 3 active residential 311 hazards (excluding 3 semantic decoys), matched NY RPL § 235-b / RPAPL § 755 defenses, and verified emergency stabilization fund eligibility ahead of Monday's hearing.",
    sections,
    full_markdown,
  };
}
