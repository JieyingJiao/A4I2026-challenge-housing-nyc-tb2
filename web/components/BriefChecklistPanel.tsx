"use client";

import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Sparkles,
} from "lucide-react";
import { BriefChecklistState, CaseState } from "@/lib/types";
import { DownloadBriefButton } from "./BriefPdfButton";

export function BriefChecklistPanel({
  brief,
  caseState,
  editedMarkdown,
  onTriggerStep,
}: {
  brief: BriefChecklistState;
  caseState: CaseState;
  editedMarkdown: string;
  onTriggerStep: (prompt: string) => void;
}) {
  const items = [
    {
      key: "hazards",
      label: "Corroborated 100-Block Hazards",
      done: Boolean(brief.hazards),
      detail: brief.hazards
        ? `${brief.hazards.corroborated.length} open residential · ${brief.hazards.filtered_decoys.length} decoys filtered`
        : "Pending AI.EMBED + VECTOR_SEARCH",
      prompt: `Tenant has a Monday nonpayment hearing and a cold, moldy apartment at ${caseState.address}`,
    },
    {
      key: "statutes",
      label: "Matching Habitability Statute",
      done: Boolean(brief.statutes),
      detail: brief.statutes
        ? brief.statutes.statutes.map((s) => s.code_citation.split("&")[0]).join(" · ")
        : "Pending municipal ordinance lookup",
      prompt: "Which local statute covers withholding rent or habitability defense for heat and electrical hazards?",
    },
    {
      key: "funds",
      label: "Emergency Stabilization Fund Fit",
      done: Boolean(brief.funds),
      detail: brief.funds
        ? `${brief.funds.funds.filter((f) => f.eligible).length} eligible at ${caseState.ami_percent}% AMI`
        : "Pending AMI% & open-311 rule check",
      prompt: "Which emergency fund fits this household?",
    },
    {
      key: "equity",
      label: "Corridor Equity Audit",
      done: Boolean(brief.equity),
      detail: brief.equity
        ? `${brief.equity.severe_rent_burden_pct}% severe burden · ${brief.equity.annual_modeled_eviction_filings} modeled filings`
        : "Pending post-output tract audit",
      prompt: "Run the post-output Equity Audit and rent-burden context for this corridor.",
    },
    {
      key: "gaps",
      label: "Evidentiary Gaps Disclosed",
      done: brief.gapsConfirmed || Boolean(brief.hazards?.evidentiary_boundary),
      detail:
        (caseState.evidence_files?.length || 0) > 0
          ? `${caseState.evidence_files?.length} unit exhibit(s) attached + 100-block caveat noted`
          : brief.gapsConfirmed || brief.hazards?.evidentiary_boundary
          ? "100-block 311 vs. unit-level proof noted"
          : "What public records cannot prove alone",
      prompt: "What can public 311 and modeled eviction records NOT prove for Monday's hearing?",
    },
    {
      key: "memo",
      label: "Legal-Aid Intake Memo → PDF",
      done: Boolean(brief.memo),
      detail: brief.memo
        ? "Ready for attorney review & PDF export"
        : "Synthesize full Stabilization Brief",
      prompt: "Draft the intake corroboration memo and relief referral packet so the attorney can review it tonight.",
    },
  ];

  const completedCount = items.filter((i) => i.done).length;

  return (
    <aside
      aria-label="Tenant Stabilization Brief Checklist"
      className="flex flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-sm overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            Deliverable Progress
          </span>
          <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <ClipboardCheck className="h-4 w-4 text-[var(--accent-primary)]" />
            Stabilization Brief
          </h2>
        </div>
        <span className="rounded-full bg-[var(--surface-muted)] px-2.5 py-1 font-mono text-xs font-bold text-[var(--text-primary)]">
          {completedCount}/6
        </span>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full bg-[var(--surface-muted)]">
        <div
          className="h-full bg-[var(--accent-primary)] transition-all duration-500"
          style={{ width: `${(completedCount / 6) * 100}%` }}
        />
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
        {items.map((item) => (
          <div
            key={item.key}
            className={`rounded-xl border p-3 transition ${
              item.done
                ? "border-emerald-500/35 bg-emerald-500/5"
                : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                {item.done ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                )}
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)] leading-snug">
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {item.detail}
                  </p>
                </div>
              </div>
              {!item.done && (
                <button
                  type="button"
                  onClick={() => onTriggerStep(item.prompt)}
                  className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-primary)] hover:opacity-90"
                >
                  <Sparkles className="h-3 w-3" />
                  Run
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Always-Visible Amber Evidentiary Callout per AGENTS.md §5.4 */}
        <div
          role="note"
          className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-bold text-amber-800 dark:text-amber-300">
                What the Public Record Can&apos;t Prove
              </p>
              <p className="mt-1 leading-relaxed">
                100-block 311 logs corroborate building/block conditions, and tract eviction filings
                are modeled quarterly baselines—neither proves unit-level lease privity or interior
                defects alone. Attach tenant lease, ledger, and unit photos.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
        <DownloadBriefButton
          memo={brief.memo}
          caseState={caseState}
          editedMarkdown={editedMarkdown}
        />
      </div>
    </aside>
  );
}
