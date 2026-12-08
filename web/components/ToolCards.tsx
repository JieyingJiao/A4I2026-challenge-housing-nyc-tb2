"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  DollarSign,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Flame,
  MapPin,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CaseState,
  DecoyRecord,
  DraftMemoResult,
  EquityAuditResult,
  FindHazardsResult,
  HazardRecord,
  HotspotsResult,
  MatchFundResult,
  MatchStatutesResult,
} from "@/lib/types";
import { DownloadBriefButton } from "./BriefPdfButton";
import { FormattedMarkdown } from "./FormattedMarkdown";
import { getHousingCourtTransitUrl } from "@/lib/transit";

const HotspotMap = dynamic(() => import("./HotspotMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-72 w-full animate-pulse rounded-xl bg-[var(--surface-muted)] flex items-center justify-center text-xs text-[var(--text-muted)]">
      Loading Google Maps corridor &amp; transit overlay...
    </div>
  ),
});

function formatNarrative(raw: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const letters = trimmed.replace(/[^a-zA-Z]/g, "");
  const upperCount = (trimmed.match(/[A-Z]/g) || []).length;
  // Convert ALL-CAPS HPD narratives into readable sentence case
  if (letters.length > 20 && upperCount / letters.length > 0.7) {
    let lower = trimmed.toLowerCase();
    lower = lower.replace(/\bhmc\b/g, "HMC");
    lower = lower.replace(/\badm code\b/g, "Adm. Code");
    lower = lower.replace(/\bhpd\b/g, "HPD");
    lower = lower.replace(/\bnyc\b/g, "NYC");
    lower = lower.replace(/\bsq\.?\s?ft\.?/g, "sq ft");
    lower = lower.replace(/(^|[.!?]\s+|:\s+)([a-z])/g, (_, p1: string, p2: string) => p1 + p2.toUpperCase());
    return lower;
  }
  return trimmed;
}

function extractHazardMeta(h: HazardRecord): {
  classLabel: string;
  classTone: "rose" | "amber" | "slate";
  categoryLabel: string;
} {
  const typeUpper = `${h.raw_complaint_type} ${h.complaint_narrative}`.toUpperCase();

  let classLabel = "Open 311";
  let classTone: "rose" | "amber" | "slate" = "slate";
  if (typeUpper.includes("CLASS C")) {
    classLabel = "Class C · 24h";
    classTone = "rose";
  } else if (typeUpper.includes("CLASS B")) {
    classLabel = "Class B · 30d";
    classTone = "amber";
  } else if (typeUpper.includes("CLASS A")) {
    classLabel = "Class A";
    classTone = "slate";
  }

  let categoryLabel = "Habitability";
  if (typeUpper.includes("MOLD")) categoryLabel = "Mold";
  else if (typeUpper.includes("WATER LEAK") || typeUpper.includes("LEAK")) categoryLabel = "Water Leak";
  else if (typeUpper.includes("HEAT") || typeUpper.includes("BOILER") || typeUpper.includes("RADIATOR")) {
    categoryLabel = "Heat / Boiler";
  } else if (typeUpper.includes("PLASTER") || typeUpper.includes("PAINT")) {
    categoryLabel = "Surface / Plaster";
  } else if (typeUpper.includes("ROACH") || typeUpper.includes("MICE") || typeUpper.includes("RODENT")) {
    categoryLabel = "Pests";
  } else if (typeUpper.includes("ELECTRIC") || typeUpper.includes("BREAKER")) {
    categoryLabel = "Electrical";
  }

  return { classLabel, classTone, categoryLabel };
}

function classifyDecoyBucket(d: DecoyRecord): "commercial" | "abated" | "noviol" {
  const reason = `${d.exclusion_reason} ${d.inspection_status} ${d.property_type}`.toLowerCase();
  if (reason.includes("commercial") || d.property_type.toLowerCase() !== "residential") {
    return "commercial";
  }
  if (reason.includes("no violation")) {
    return "noviol";
  }
  return "abated";
}

function formatDistance(meters: number): string {
  if (meters < 500) return `Same Corridor · ${meters}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

function getStatuteLever(codeCitation: string, statuteId: string): {
  metric: string;
  sublabel: string;
  tone: "amber" | "emerald" | "indigo";
} {
  const combined = `${statuteId} ${codeCitation}`.toUpperCase();
  if (combined.includes("STAT-NY-01") || combined.includes("27-2115") || combined.includes("26-1302")) {
    return {
      metric: "24h / 30d",
      sublabel: "Repair Clock + Free Counsel",
      tone: "amber",
    };
  }
  if (combined.includes("STAT-NY-02") || combined.includes("235-B") || combined.includes("711")) {
    return {
      metric: "Rent Abatement",
      sublabel: "Warranty + 14-Day Notice",
      tone: "emerald",
    };
  }
  if (combined.includes("STAT-NY-03") || combined.includes("143-B") || combined.includes("302-A")) {
    return {
      metric: "100% Rent Stay",
      sublabel: "Spiegel Complete Defense",
      tone: "indigo",
    };
  }
  return {
    metric: "Affirmative Defense",
    sublabel: "Municipal / State Code",
    tone: "indigo",
  };
}

function shortenFundName(programId: string, programName: string): string {
  const idMap: Record<string, string> = {
    "BUL-NY-01": "One Shot Deal",
    "BUL-NY-02": "LL136 Legal",
    "BUL-NY-03": "CityFHEPS",
    "BUL-NY-04": "BronxWorks ERP",
  };
  if (idMap[programId]) return idMap[programId];
  const short = programName.replace(/^NYC\s+/i, "").split(/[:(&-]/)[0].trim();
  return short.length > 16 ? `${short.slice(0, 15)}...` : short;
}

export function ToolSkeletonCard({ toolName }: { toolName: string }) {
  const labels: Record<string, string> = {
    find_hazards: "Running BigQuery AI.EMBED + VECTOR_SEARCH over 100-block 311 narratives...",
    match_statutes: "Cross-referencing municipal habitability & rent-escrow statutes...",
    match_fund: "Evaluating AMI caps & open-habitability rules across 4 emergency funds...",
    equity_audit: "Computing post-output Equity Audit (pre-aggregating 4 quarters)...",
    hotspots: "Mapping corridor open-hazard clusters & modeled eviction pressure...",
    draft_memo: "Synthesizing Tenant Stabilization Brief & Legal-Aid Intake Memo...",
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="my-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm"
    >
      <div className="flex items-center gap-2.5 text-xs font-semibold text-[var(--accent-primary)]">
        <span className="h-2.5 w-2.5 animate-ping rounded-full bg-[var(--accent-primary)]" />
        <span>{labels[toolName] || `Executing ${toolName}...`}</span>
      </div>
      <div className="mt-3 space-y-2">
        <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--surface-muted)]" />
        <div className="h-12 w-full animate-pulse rounded-lg bg-[var(--surface-muted)]" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--surface-muted)]" />
      </div>
    </div>
  );
}

export function HazardsToolCard({ data }: { data: FindHazardsResult }) {
  const [decoysOpen, setDecoysOpen] = useState(false);
  const [showAllCorroborated, setShowAllCorroborated] = useState(false);
  const [expandedNarratives, setExpandedNarratives] = useState<Record<string, boolean>>({});

  const corroborated = data?.corroborated || [];
  const decoys = data?.filtered_decoys || [];

  const commercialCount = decoys.filter((d) => classifyDecoyBucket(d) === "commercial").length;
  const noviolCount = decoys.filter((d) => classifyDecoyBucket(d) === "noviol").length;
  const abatedCount = decoys.length - commercialCount - noviolCount;

  const totalFunnel = Math.max(1, corroborated.length + decoys.length);
  const verifiedPct = Math.round((corroborated.length / totalFunnel) * 100);
  const commercialPct = Math.round((commercialCount / totalFunnel) * 100);
  const closedPct = Math.max(0, 100 - verifiedPct - commercialPct);

  const chartData = [
    ...corroborated.slice(0, 3).map((h) => ({
      id: h.request_id,
      sim: Math.round(h.similarity_score * 100),
      kind: "Verified Open",
      fill: "#10b981",
    })),
    ...decoys.slice(0, 3).map((d) => ({
      id: d.request_id,
      sim: Math.round(d.similarity_score * 100),
      kind: "Rejected Decoy",
      fill: "#f43f5e",
    })),
  ].sort((a, b) => b.sim - a.sim);

  const visibleCorroborated = showAllCorroborated ? corroborated : corroborated.slice(0, 4);

  const toggleNarrative = (id: string) => {
    setExpandedNarratives((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-amber-500/15 p-1.5 text-amber-600 dark:text-amber-400">
            <Flame className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              Corroborated Residential 311 Hazards ({corroborated.length})
            </h4>
            <p className="text-xs text-[var(--text-muted)]">
              BigQuery <code className="font-mono">AI.EMBED + VECTOR_SEARCH</code> over 174 NYC records ·{" "}
              <code className="font-mono">Residential + Open</code>
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          {decoys.length} Near-Miss Decoys Rejected
        </span>
      </div>

      {/* Triage Funnel Bar */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--text-primary)]">
            174 NYC 311 Vector Candidates &rarr; Hard Eligibility Filter
          </span>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {corroborated.length} Verified Open
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              {commercialCount} Commercial
            </span>
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              {abatedCount + noviolCount} Closed / No-Violation
            </span>
          </div>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
          <div style={{ width: `${verifiedPct}%` }} className="bg-emerald-500 transition-all" />
          <div style={{ width: `${commercialPct}%` }} className="bg-rose-500 transition-all" />
          <div style={{ width: `${closedPct}%` }} className="bg-amber-500 transition-all" />
        </div>
      </div>

      {/* Recharts Similarity vs Eligibility Chart */}
      {chartData.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Semantic Similarity vs. Eligibility Gate (Why Post-Filtering Matters)
            </p>
            <div className="flex items-center gap-3 text-[11px] font-medium text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-emerald-500" /> Verified Open
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-rose-500" /> Rejected Decoy
              </span>
            </div>
          </div>
          <div className="h-40 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 6, right: 18, top: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 10 }} unit="%" />
                <YAxis dataKey="id" type="category" width={105} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(val) => [`${val}% cosine similarity`, "Match"]} />
                <Bar dataKey="sim" radius={[0, 5, 5, 0]}>
                  {chartData.map((entry) => (
                    <Cell key={entry.id} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Scannable 2-Column Hazard Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {visibleCorroborated.map((h) => {
          const meta = extractHazardMeta(h);
          const simPct = Math.round(h.similarity_score * 100);
          const isExpanded = Boolean(expandedNarratives[h.request_id]);
          const classBadgeClass =
            meta.classTone === "rose"
              ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
              : meta.classTone === "amber"
              ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
              : "border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-secondary)]";

          return (
            <div
              key={h.request_id}
              onClick={() => toggleNarrative(h.request_id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  toggleNarrative(h.request_id);
                }
              }}
              className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 transition hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                  {h.request_id}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent-primary)]">
                  <Sparkles className="h-3 w-3" />
                  {simPct}%
                </span>
              </div>

              {/* Badges Row */}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${classBadgeClass}`}>
                  {meta.classLabel}
                </span>
                <span className="rounded-md bg-[var(--surface-card)] border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  {meta.categoryLabel}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  Open
                </span>
              </div>

              {/* Similarity Meter Bar */}
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  style={{ width: `${Math.min(100, Math.max(8, simPct))}%` }}
                  className="h-full rounded-full bg-emerald-500"
                />
              </div>

              <p className={`mt-2 text-xs leading-relaxed text-[var(--text-secondary)] ${isExpanded ? "" : "line-clamp-2"}`}>
                {formatNarrative(h.complaint_narrative)}
              </p>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                  <MapPin className="h-3 w-3 shrink-0 text-[var(--accent-primary)]" />
                  {h.block_address.replace(", New York, NY", "")}
                </span>
                <span className="font-mono">{formatDistance(h.distance_meters)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {corroborated.length > 4 && (
        <button
          type="button"
          onClick={() => setShowAllCorroborated((v) => !v)}
          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
        >
          {showAllCorroborated
            ? "Show top 4 records"
            : `Expand all ${corroborated.length} corroborated records`}
        </button>
      )}

      {/* Filtered Out Decoys Collapsible (collapsed by default to keep card compact) */}
      {decoys.length > 0 && (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-muted)]/60">
          <button
            type="button"
            onClick={() => setDecoysOpen((o) => !o)}
            aria-expanded={decoysOpen}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-500" />
              Filtered Out Near-Miss Decoys ({decoys.length})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {commercialCount > 0 && (
                <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                  {commercialCount} Commercial
                </span>
              )}
              {abatedCount > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                  {abatedCount} Closed/Abated
                </span>
              )}
              {noviolCount > 0 && (
                <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]">
                  {noviolCount} No-Violation
                </span>
              )}
              {decoysOpen ? (
                <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
              )}
            </div>
          </button>

          {decoysOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-[var(--border-subtle)] p-3">
              {decoys.map((d) => (
                <div
                  key={d.request_id}
                  className="flex flex-col gap-1 rounded-lg bg-[var(--surface-card)] p-2.5 text-xs border border-rose-500/25"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                      {d.request_id}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      Raw Sim {(d.similarity_score * 100).toFixed(0)}%
                    </span>
                  </div>
                  <span className="self-start rounded bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                    {d.exclusion_reason}
                  </span>
                  <p className="text-[var(--text-secondary)] line-clamp-2 text-[11px]">
                    {d.complaint_narrative}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Mandatory Amber Evidentiary Callout */}
      {data?.evidentiary_boundary && (
        <div
          role="note"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                What the Public Record Can&apos;t Prove Alone
              </p>
              <p className="mt-0.5 leading-relaxed">{data.evidentiary_boundary}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function StatutesToolCard({ data }: { data: MatchStatutesResult }) {
  const statutes = data?.statutes || [];
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  return (
    <div className="my-2.5 space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-indigo-500/15 p-1.5 text-indigo-600 dark:text-indigo-400">
            <Scale className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              Matched Habitability &amp; Anti-Retaliation Statutes ({statutes.length})
            </h4>
            <p className="text-xs text-[var(--text-muted)]">
              Statutory repair deadlines, rent abatement &amp; Spiegel Law defenses
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {statutes.map((s) => {
          const lever = getStatuteLever(s.code_citation, s.statute_section_id);
          const isOpen = Boolean(expanded[s.statute_section_id]);
          const leverBoxClass =
            lever.tone === "amber"
              ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              : lever.tone === "emerald"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
              : "border-indigo-500/35 bg-indigo-500/10 text-indigo-800 dark:text-indigo-300";

          return (
            <div
              key={s.statute_section_id}
              onClick={() =>
                setExpanded((prev) => ({
                  ...prev,
                  [s.statute_section_id]: !prev[s.statute_section_id],
                }))
              }
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setExpanded((prev) => ({
                    ...prev,
                    [s.statute_section_id]: !prev[s.statute_section_id],
                  }));
                }
              }}
              className="flex cursor-pointer flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 transition hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            >
              <div>
                {/* Legal Lever Metric Banner */}
                <div className={`rounded-lg border px-2.5 py-2 mb-2.5 ${leverBoxClass}`}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-sm font-extrabold tracking-tight">{lever.metric}</span>
                    <Clock className="h-3.5 w-3.5 shrink-0 opacity-80" />
                  </div>
                  <p className="text-[11px] font-semibold opacity-90">{lever.sublabel}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[var(--accent-primary)]">
                    <BookOpen className="h-3 w-3 shrink-0" />
                    {s.code_citation}
                  </span>
                </div>
                <p className="mt-1 text-xs font-bold text-[var(--text-primary)] leading-snug">
                  {s.ordinance_title}
                </p>
                <p
                  className={`mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed ${
                    isOpen ? "" : "line-clamp-3"
                  }`}
                >
                  {s.plain_language_summary}
                </p>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-1 pt-2 border-t border-[var(--border-subtle)]">
                {s.covered_hazards.slice(0, 3).map((hz) => (
                  <span
                    key={hz}
                    className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                  >
                    {hz}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FundsToolCard({ data }: { data: MatchFundResult }) {
  const funds = data?.funds || [];
  const chartData = funds.map((f) => ({
    name: shortenFundName(f.program_id, f.program_name),
    remainingK: Math.round(f.dollars_remaining / 1000),
    isEligible: f.eligible,
  }));

  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-emerald-500/15 p-1.5 text-emerald-600 dark:text-emerald-400">
            <DollarSign className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              Emergency Stabilization Fund Comparison ({funds.filter((f) => f.eligible).length} of{" "}
              {funds.length} Eligible)
            </h4>
            <p className="text-xs text-[var(--text-muted)]">
              AMI headroom gauge &amp; open-habitability requirement matrix
            </p>
          </div>
        </div>
      </div>

      {/* 2x2 Visual Fund Gauge Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {funds.map((f) => {
          const amiRatioPct = Math.min(
            100,
            Math.round((f.household_ami_percent / Math.max(1, f.ami_cap_percent)) * 100)
          );
          const amiOver = f.household_ami_percent > f.ami_cap_percent;

          return (
            <div
              key={f.program_id}
              className={`flex flex-col justify-between rounded-xl border p-3 transition ${
                f.eligible
                  ? "border-emerald-500/40 bg-emerald-500/5"
                  : "border-[var(--border-subtle)] bg-[var(--surface-muted)]/40 opacity-85"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h5 className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                      {f.program_name}
                    </h5>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {f.administering_agency}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {f.eligible ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        <CheckCircle2 className="h-3 w-3" />
                        Eligible
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/20 px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                        <XCircle className="h-3 w-3" />
                        Not Eligible
                      </span>
                    )}
                    {f.intake_url && (
                      <a
                        href={f.intake_url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${f.program_name} portal`}
                        className="inline-flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1 text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>

                {/* AMI Headroom Progress Bar */}
                <div className="mt-2.5 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] p-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-[var(--text-muted)]">AMI Headroom</span>
                    <span className="font-mono font-bold text-[var(--text-primary)]">
                      {f.household_ami_percent}% / {f.ami_cap_percent}% Cap
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      style={{ width: `${Math.max(8, amiRatioPct)}%` }}
                      className={`h-full rounded-full transition-all ${
                        amiOver ? "bg-rose-500" : "bg-emerald-500"
                      }`}
                    />
                  </div>
                </div>

                <p className="mt-2 text-xs text-[var(--text-secondary)] line-clamp-2" title={f.reason}>
                  {f.reason}
                </p>
              </div>

              {/* Compact Metadata Pills */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-subtle)] text-[10px] font-semibold">
                <span
                  className={`rounded-md px-2 py-0.5 ${
                    f.requires_open_habitability_case
                      ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                      : "bg-[var(--surface-muted)] text-[var(--text-secondary)]"
                  }`}
                >
                  {f.requires_open_habitability_case ? "Open 311 Req" : "General Arrears"}
                </span>
                <span className="rounded-md bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[var(--text-primary)]">
                  ${Math.round(f.dollars_remaining / 1000)}k left
                </span>
                <span className="rounded-md bg-[var(--surface-muted)] px-2 py-0.5 text-[var(--text-muted)]">
                  Due: {f.deadline}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Recharts Dollars Remaining Bar */}
      {chartData.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <p className="font-semibold text-[var(--text-primary)]">
              Remaining Cycle Pool ($ Thousands USD)
            </p>
            <span className="text-[11px] text-[var(--text-muted)]">
              Teal = Eligible · Slate = Ineligible
            </span>
          </div>
          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 11 }} unit="k" />
                <YAxis dataKey="name" type="category" width={108} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v) => [`$${v}k remaining`, "Pool"]} />
                <Bar dataKey="remainingK" radius={[0, 6, 6, 0]}>
                  {chartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.isEligible ? "#0d9488" : "#94a3b8"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

export function EquityAuditToolCard({ data }: { data: EquityAuditResult }) {
  const isSilentDistress = data.open_residential_311_count <= 1;
  const corridorBurdenWidth = Math.min(100, Math.round(data.severe_rent_burden_pct));
  const metroBurdenWidth = Math.min(100, Math.round(data.metro_baseline_rent_burden_pct));

  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-sky-500/15 p-1.5 text-sky-600 dark:text-sky-400">
            <BarChart3 className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              Post-Output Corridor Equity Audit
            </h4>
            <p className="text-xs text-[var(--text-muted)]">{data.corridor_label}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
              isSilentDistress
                ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
            }`}
          >
            {isSilentDistress
              ? "Silent-Distress Alert (<=1 Open 311)"
              : `${data.open_residential_311_count} Open 311s Active`}
          </span>
          <span className="rounded-md bg-[var(--surface-muted)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)]">
            audit_* Excluded From Ranking
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-[var(--surface-elevated)] p-2.5 border border-[var(--border-subtle)]">
          <p className="text-xs text-[var(--text-muted)]">Severe Rent Burden</p>
          <p className="text-lg font-extrabold text-rose-600 dark:text-rose-400">
            {data.severe_rent_burden_pct}%
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Metro avg {data.metro_baseline_rent_burden_pct}%
          </p>
        </div>
        <div className="rounded-xl bg-[var(--surface-elevated)] p-2.5 border border-[var(--border-subtle)]">
          <p className="text-xs text-[var(--text-muted)]">Modeled Filings / Yr</p>
          <p className="text-lg font-extrabold text-[var(--text-primary)]">
            {data.annual_modeled_eviction_filings}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">4-Qtr Pre-Aggregated</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-elevated)] p-2.5 border border-[var(--border-subtle)]">
          <p className="text-xs text-[var(--text-muted)]">No-Vehicle HH</p>
          <p className="text-lg font-extrabold text-[var(--accent-primary)]">
            {data.no_vehicle_rate_pct}%
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">Transit-dependent</p>
        </div>
      </div>

      {/* Corridor vs Metro Severe Rent Burden Comparison Bar */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-2">
        <p className="text-xs font-semibold text-[var(--text-primary)]">
          Severe Rent Burden (50%+ of Income): Corridor vs. NYC Metro Baseline
        </p>
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="w-24 font-semibold text-[var(--text-secondary)]">Corridor Tract</span>
            <div className="flex-1 h-2 overflow-hidden rounded-full bg-[var(--surface-muted)]">
              <div style={{ width: `${corridorBurdenWidth}%` }} className="h-full rounded-full bg-rose-500" />
            </div>
            <span className="w-11 text-right font-mono font-bold text-rose-600 dark:text-rose-400">
              {data.severe_rent_burden_pct}%
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-24 font-medium text-[var(--text-muted)]">NYC Baseline</span>
            <div className="flex-1 h-2 overflow-hidden rounded-full bg-[var(--surface-muted)]">
              <div style={{ width: `${metroBurdenWidth}%` }} className="h-full rounded-full bg-slate-400" />
            </div>
            <span className="w-11 text-right font-mono font-semibold text-[var(--text-secondary)]">
              {data.metro_baseline_rent_burden_pct}%
            </span>
          </div>
        </div>
      </div>

      <div className="h-48 w-full pt-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data.demographics} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
            <XAxis dataKey="group" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} unit="%" />
            <Tooltip formatter={(val) => `${val}%`} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar name="Corridor Tract %" dataKey="corridor_pct" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
            <Bar name="Metro Baseline %" dataKey="metro_pct" fill="#94a3b8" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <p className="rounded-lg bg-[var(--surface-muted)] p-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        {data.underreporting_note}
      </p>
    </div>
  );
}

export function HotspotsToolCard({ data }: { data: HotspotsResult }) {
  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-rose-500/15 p-1.5 text-rose-600 dark:text-rose-400">
            <MapPin className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              Rent-Burdened Corridor Open-Hazard Hotspots
            </h4>
            <p className="text-xs text-[var(--text-muted)]">
              Google Maps Platform · Click a cluster for tract metrics, MTA transit lines &amp; Housing Court routing
            </p>
          </div>
        </div>
      </div>

      <HotspotMap data={data} />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {data.clusters.slice(0, 4).map((c) => {
          const transit = getHousingCourtTransitUrl(c.lat, c.lng, c.census_tract_geoid);
          return (
            <div
              key={c.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 text-xs space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold text-[var(--text-primary)] leading-snug">
                  {c.block_address.replace(", New York, NY", "")}
                </p>
                <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                  {c.open_311_count} Open 311
                </span>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Severe Rent Burden</span>
                  <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                    {c.severe_rent_burden_pct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                  <div
                    style={{ width: `${Math.min(100, Math.round(c.severe_rent_burden_pct))}%` }}
                    className="h-full rounded-full bg-rose-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="truncate max-w-[140px]">{c.top_hazard}</span>
                <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono font-semibold text-[var(--text-secondary)]">
                  {c.annual_modeled_filings} Filings/yr
                </span>
              </div>

              <div className="pt-1 border-t border-[var(--border-subtle)]">
                <a
                  href={transit.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-primary)] hover:underline"
                >
                  {transit.courtName} Transit <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MemoToolCard({
  data,
  caseState,
  editedMarkdown,
  onChangeMarkdown,
}: {
  data: DraftMemoResult;
  caseState: CaseState;
  editedMarkdown: string;
  onChangeMarkdown: (next: string) => void;
}) {
  const [viewMode, setViewMode] = useState<"visual" | "markdown">("visual");
  const hasCustomEdits = Boolean(editedMarkdown && editedMarkdown !== data.full_markdown);

  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      {/* Header + Mode Switcher + PDF Button */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-[var(--accent-soft)] p-1.5 text-[var(--accent-primary)]">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">{data.memo_title}</h4>
            <p className="text-xs text-[var(--text-muted)]">
              Attorney-ready Tenant Stabilization Brief · Exports directly to PDF
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Memo view mode"
            className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setViewMode("visual")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                viewMode === "visual"
                  ? "bg-[var(--accent-primary)] text-white shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Eye className="h-3 w-3" />
              Visual Brief
            </button>
            <button
              type="button"
              onClick={() => setViewMode("markdown")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                viewMode === "markdown"
                  ? "bg-[var(--accent-primary)] text-white shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Edit3 className="h-3 w-3" />
              Edit Markdown
            </button>
          </div>

          <DownloadBriefButton
            memo={data}
            caseState={caseState}
            editedMarkdown={editedMarkdown}
            variant="compact"
          />
        </div>
      </div>

      {hasCustomEdits && (
        <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-800 dark:text-sky-200">
          Custom paralegal edits active — your edited notes will be included in the downloaded PDF.
        </div>
      )}

      {viewMode === "visual" ? (
        <div className="space-y-3">
          {/* Court Docket Strip */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-xs">
            <span className="font-bold text-[var(--text-primary)]">{caseState.tenant_alias}</span>
            {caseState.filing_record_id && (
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--accent-primary)]">
                {caseState.filing_record_id}
              </span>
            )}
            <span className="text-[var(--text-muted)]">&middot;</span>
            <span className="text-[var(--text-secondary)]">{caseState.address}</span>
            <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
              Tract {caseState.census_tract_geoid}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
              <Calendar className="h-3 w-3" />
              Hearing: {caseState.hearing_date}
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              {caseState.ami_percent}% AMI
            </span>
            <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-primary)]">
              ${caseState.arrears_amount.toLocaleString()} Arrears
            </span>
            {caseState.evidence_files && caseState.evidence_files.length > 0 && (
              <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                {caseState.evidence_files.length} Exhibit(s) Attached
              </span>
            )}
          </div>

          {/* 2x2 Structured Brief Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                1. Household &amp; Docket Snapshot
              </p>
              <FormattedMarkdown content={data.sections.case_overview} compact />
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                2. Corroborated 311s &amp; Excluded Decoys
              </p>
              <FormattedMarkdown content={data.sections.corroborated_hazards} compact />
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                3. Applicable Statutory Defenses
              </p>
              <FormattedMarkdown content={data.sections.statutory_defenses} compact />
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                4. Emergency Relief Fund Fit
              </p>
              <FormattedMarkdown content={data.sections.relief_program_fit} compact />
            </div>
          </div>

          {/* Amber Evidentiary & Equity Callout */}
          <div
            role="note"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-1"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              5. Equity Audit &amp; What the Public Record Cannot Prove Alone
            </div>
            <FormattedMarkdown content={data.sections.equity_and_evidentiary_caveats} compact />
          </div>

          {/* Action Checklist Panel */}
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              6. Recommended Action Plan Before Court
            </div>
            <FormattedMarkdown content={data.sections.recommended_next_steps} compact />
          </div>
        </div>
      ) : (
        <label className="block">
          <span className="sr-only">Editable Legal-Aid Intake Memo</span>
          <textarea
            value={editedMarkdown || data.full_markdown}
            onChange={(e) => onChangeMarkdown(e.target.value)}
            rows={12}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
          />
        </label>
      )}
    </div>
  );
}
