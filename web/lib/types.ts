export type ThemeTemplateId =
  | "civic-legal"
  | "midnight-ops"
  | "warm-advocate"
  | "swiss-editorial";

export type ConnectionMode = "adk-web" | "ag-ui" | "demo";

export interface CourtEvictionFiling {
  filing_record_id: string;
  census_tract_geoid: string;
  state_code: string;
  metro_area: string;
  county_name: string;
  reporting_quarter: string;
  nonpayment_filings_count: number;
  holdover_or_no_fault_filings_count: number;
  default_judgments_count: number;
  median_claimed_arrears_usd: number;
  data_provenance?: string;
  tenant_description?: string;
  hearing_date: string;
  sample_block_address?: string | null;
  open_311_count?: number;
}

export type EvidenceCategory = "photo" | "pdf" | "spreadsheet" | "document";

export interface EvidenceExhibit {
  id: string;
  fileName: string;
  mimeType: string;
  category: EvidenceCategory;
  sizeBytes: number;
  uploadedAt: string;
  extractedSummary: string;
  detectedHazards: string[];
  previewDataUrl?: string;
  piiScrubbed?: boolean;
}

export interface DocketRowOption {
  id: string;
  label: string;
  summary: string;
  casePatch: Partial<CaseState>;
}

export interface CaseState {
  tenant_alias: string;
  address: string;
  metro: string;
  census_tract_geoid: string;
  hearing_date: string;
  household_size: number;
  annual_income: number;
  ami_percent: number;
  monthly_rent: number;
  arrears_amount: number;
  hazards: string[];
  open_habitability_corroborated: boolean;
  filing_record_id?: string;
  tenant_description?: string;
  reporting_quarter?: string;
  nonpayment_filings_count?: number;
  holdover_or_no_fault_filings_count?: number;
  default_judgments_count?: number;
  evidence_files?: EvidenceExhibit[];
}

export interface HazardRecord {
  request_id: string;
  block_address: string;
  census_tract_geoid: string;
  created_date: string;
  inspection_status: "Open" | "In Progress" | string;
  property_type: "Residential" | string;
  raw_complaint_type: string;
  complaint_narrative: string;
  distance_meters: number;
  similarity_score: number;
}

export interface DecoyRecord {
  request_id: string;
  block_address: string;
  inspection_status: string;
  property_type: string;
  raw_complaint_type: string;
  complaint_narrative: string;
  similarity_score: number;
  exclusion_reason: string;
}

export interface FindHazardsResult {
  corroborated: HazardRecord[];
  filtered_decoys: DecoyRecord[];
  evidentiary_boundary: string;
}

export interface StatuteRecord {
  statute_section_id: string;
  jurisdiction: string;
  code_citation: string;
  ordinance_title: string;
  plain_language_summary: string;
  covered_hazards: string[];
  raw_statute_text?: string;
}

export interface MatchStatutesResult {
  statutes: StatuteRecord[];
}

export interface FundRecord {
  program_id: string;
  program_name: string;
  administering_agency: string;
  eligible: boolean;
  reason: string;
  ami_cap_percent: number;
  household_ami_percent: number;
  requires_open_habitability_case: boolean;
  residential_tenants_only: boolean;
  deadline: string;
  dollars_remaining: number;
  total_allocation: number;
  intake_url?: string;
}

export interface MatchFundResult {
  funds: FundRecord[];
}

export interface DemographicComparison {
  group: string;
  corridor_pct: number;
  metro_pct: number;
}

export interface EquityAuditResult {
  census_tract_geoid: string;
  corridor_label: string;
  severe_rent_burden_pct: number;
  metro_baseline_rent_burden_pct: number;
  annual_modeled_eviction_filings: number;
  open_residential_311_count: number;
  no_vehicle_rate_pct: number;
  underreporting_note: string;
  demographics: DemographicComparison[];
}

export interface HotspotCluster {
  id: string;
  block_address: string;
  census_tract_geoid: string;
  lat: number;
  lng: number;
  open_311_count: number;
  annual_modeled_filings: number;
  severe_rent_burden_pct: number;
  top_hazard: string;
}

export interface HotspotsResult {
  center: { lat: number; lng: number };
  clusters: HotspotCluster[];
}

export interface DraftMemoResult {
  memo_title: string;
  generated_at: string;
  summary: string;
  sections: {
    case_overview: string;
    corroborated_hazards: string;
    statutory_defenses: string;
    relief_program_fit: string;
    equity_and_evidentiary_caveats: string;
    recommended_next_steps: string;
  };
  full_markdown: string;
}

export type ToolName =
  | "find_hazards"
  | "match_statutes"
  | "match_fund"
  | "equity_audit"
  | "hotspots"
  | "draft_memo"
  | string;

export interface ToolCallItem {
  id: string;
  name: ToolName;
  args?: Record<string, unknown>;
  status: "executing" | "complete" | "error";
  result?: unknown;
}

export interface VoiceInstructionMeta {
  transcript: string;
  agentInstruction: string;
  targetTools: string[];
  modelUsed: string;
  casePatchApplied: string[];
  durationSec?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  toolCalls?: ToolCallItem[];
  attachments?: EvidenceExhibit[];
  voiceMeta?: VoiceInstructionMeta;
  isStreaming?: boolean;
}

export interface BriefChecklistState {
  hazards: FindHazardsResult | null;
  statutes: MatchStatutesResult | null;
  funds: MatchFundResult | null;
  equity: EquityAuditResult | null;
  gapsConfirmed: boolean;
  hotspots: HotspotsResult | null;
  memo: DraftMemoResult | null;
}
