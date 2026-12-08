"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  DollarSign,
  ExternalLink,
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
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CaseState,
  DraftMemoResult,
  EquityAuditResult,
  FindHazardsResult,
  HotspotsResult,
  MatchFundResult,
  MatchStatutesResult,
} from "@/lib/types";
import { DownloadBriefButton } from "./BriefPdfButton";

const HotspotMap = dynamic(() => import("./HotspotMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-64 w-full animate-pulse rounded-xl bg-[var(--surface-muted)] flex items-center justify-center text-xs text-[var(--text-muted)]">
      Loading 100-block Leaflet cluster map...
    </div>
  ),
});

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
  const [decoysOpen, setDecoysOpen] = useState(true);
  const corroborated = data?.corroborated || [];
  const decoys = data?.filtered_decoys || [];

  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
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
              BigQuery <code className="font-mono">AI.EMBED + VECTOR_SEARCH</code> · Filtered to{" "}
              <code className="font-mono">Residential + Open</code>
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          {decoys.length} Planted Decoys Rejected
        </span>
      </div>

      {/* Corroborated Hazard Cards */}
      <div className="grid gap-2.5">
        {corroborated.map((h) => (
          <div
            key={h.request_id}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 transition hover:border-[var(--accent-primary)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                  {h.request_id}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300 border border-amber-500/30">
                  ● Status: {h.inspection_status}
                </span>
                <span className="rounded-md bg-[var(--surface-muted)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                  {h.raw_complaint_type}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[var(--text-muted)]">{h.distance_meters}m away</span>
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono font-semibold text-[var(--accent-primary)]">
                  <Sparkles className="h-3 w-3" />
                  Sim {(h.similarity_score * 100).toFixed(0)}%
                </span>
              </div>
            </div>

            <p className="mt-2 line-clamp-2 text-sm text-[var(--text-secondary)]">
              {h.complaint_narrative}
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-between text-xs text-[var(--text-muted)]">
              <span>📍 {h.block_address}</span>
              <span>Logged: {h.created_date}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Filtered Out Decoys Collapsible (Always prominent for demo differentiator) */}
      {decoys.length > 0 && (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-muted)]/60">
          <button
            type="button"
            onClick={() => setDecoysOpen((o) => !o)}
            aria-expanded={decoysOpen}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-500" />
              Filtered Out Near-Miss Decoys ({decoys.length}) — Why Vector Search Alone Fails
            </span>
            {decoysOpen ? (
              <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
            )}
          </button>

          {decoysOpen && (
            <div className="space-y-2 border-t border-[var(--border-subtle)] p-3">
              {decoys.map((d) => (
                <div
                  key={d.request_id}
                  className="flex flex-col gap-1 rounded-lg bg-[var(--surface-card)] p-2.5 text-xs border border-rose-500/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                        {d.request_id}
                      </span>
                      <span className="rounded bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-700 dark:text-rose-300">
                        Excluded: {d.exclusion_reason}
                      </span>
                    </div>
                    <span className="font-mono text-[var(--text-muted)]">
                      Raw Sim {(d.similarity_score * 100).toFixed(0)}%
                    </span>
                  </div>
                  <p className="text-[var(--text-secondary)] line-clamp-2">
                    {d.complaint_narrative}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Mandatory Amber Evidentiary Callout — NEVER HIDDEN */}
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
  return (
    <div className="my-2.5 space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="rounded-lg bg-indigo-500/15 p-1.5 text-indigo-600 dark:text-indigo-400">
          <Scale className="h-4 w-4" />
        </div>
        <div>
          <h4 className="text-sm font-bold text-[var(--text-primary)]">
            Matched Habitability & Anti-Retaliation Statutes ({statutes.length})
          </h4>
          <p className="text-xs text-[var(--text-muted)]">
            Affirmative defenses & statutory repair stays for Monday&apos;s docket
          </p>
        </div>
      </div>

      <div className="grid gap-2.5">
        {statutes.map((s) => (
          <div
            key={s.statute_section_id}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[var(--accent-primary)]">
                <BookOpen className="h-3.5 w-3.5" />
                {s.code_citation}
              </span>
              <span className="text-xs text-[var(--text-muted)]">{s.jurisdiction}</span>
            </div>
            <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              {s.ordinance_title}
            </p>
            <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">
              {s.plain_language_summary}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.covered_hazards.map((hz) => (
                <span
                  key={hz}
                  className="rounded-full bg-[var(--surface-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]"
                >
                  Covers: {hz}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FundsToolCard({ data }: { data: MatchFundResult }) {
  const funds = data?.funds || [];
  const chartData = funds.map((f) => ({
    name: f.program_id.replace(/^NYC-/, ""),
    remainingK: Math.round(f.dollars_remaining / 1000),
    eligible: f.eligible ? "Eligible" : "Ineligible",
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
              Live AMI cap vs. household income & open-habitability requirement
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-2.5">
        {funds.map((f) => (
          <div
            key={f.program_id}
            className={`rounded-xl border p-3 transition ${
              f.eligible
                ? "border-emerald-500/40 bg-emerald-500/5"
                : "border-[var(--border-subtle)] bg-[var(--surface-muted)]/40 opacity-85"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h5 className="text-sm font-bold text-[var(--text-primary)]">{f.program_name}</h5>
                <p className="text-xs text-[var(--text-muted)]">{f.administering_agency}</p>
              </div>
              {f.eligible ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Eligible
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/20 px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)]">
                  <XCircle className="h-3.5 w-3.5" />
                  Not eligible
                </span>
              )}
            </div>

            <p className="mt-1.5 text-sm font-medium text-[var(--text-secondary)]">{f.reason}</p>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span>
                AMI Cap: <strong>{f.ami_cap_percent}%</strong> (Household:{" "}
                <strong>{f.household_ami_percent}%</strong>)
              </span>
              <span>
                Habitability Req:{" "}
                <strong>{f.requires_open_habitability_case ? "Yes (Open 311)" : "No"}</strong>
              </span>
              <span>
                Remaining: <strong>${(f.dollars_remaining / 1000).toFixed(0)}k</strong> · Due{" "}
                {f.deadline}
              </span>
              {f.intake_url && (
                <a
                  href={f.intake_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)] underline"
                >
                  Portal <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Recharts Dollars Remaining Bar */}
      {chartData.length > 0 && (
        <div className="pt-2">
          <p className="mb-1.5 text-xs font-semibold text-[var(--text-muted)]">
            Remaining Cycle Pool ($ Thousands USD)
          </p>
          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 11 }} unit="k" />
                <YAxis dataKey="name" type="category" width={95} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v) => [`$${v}k remaining`, "Pool"]} />
                <Bar dataKey="remainingK" fill="#0d9488" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

export function EquityAuditToolCard({ data }: { data: EquityAuditResult }) {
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
        <span className="rounded-md bg-[var(--surface-muted)] px-2 py-1 font-mono text-xs text-[var(--text-secondary)]">
          audit_* Excluded From Ranking
        </span>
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
              100-block clusters · Click a circle for tract GEOID, open 311s & modeled filings
            </p>
          </div>
        </div>
      </div>

      <HotspotMap data={data} />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {data.clusters.slice(0, 4).map((c) => (
          <div
            key={c.id}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 text-xs"
          >
            <p className="font-bold text-[var(--text-primary)]">{c.block_address}</p>
            <p className="text-[var(--text-muted)]">
              {c.open_311_count} Open 311s · {c.severe_rent_burden_pct}% Severe Burden ·{" "}
              {c.annual_modeled_filings} Modeled Filings
            </p>
          </div>
        ))}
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
  return (
    <div className="my-2.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-[var(--accent-soft)] p-1.5 text-[var(--accent-primary)]">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">{data.memo_title}</h4>
            <p className="text-xs text-[var(--text-muted)]">
              Editable paralegal draft — changes export directly into the court packet PDF
            </p>
          </div>
        </div>
        <DownloadBriefButton
          memo={data}
          caseState={caseState}
          editedMarkdown={editedMarkdown}
          variant="compact"
        />
      </div>

      <label className="block">
        <span className="sr-only">Editable Legal-Aid Intake Memo</span>
        <textarea
          value={editedMarkdown || data.full_markdown}
          onChange={(e) => onChangeMarkdown(e.target.value)}
          rows={11}
          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
        />
      </label>
    </div>
  );
}
