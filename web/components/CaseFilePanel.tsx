"use client";

import React, { useState } from "react";
import {
  Building2,
  CalendarClock,
  DollarSign,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { CaseState, DocketRowOption, EvidenceExhibit } from "@/lib/types";
import { computeAmiFromIncome } from "@/lib/demo-data";
import { CaseIntakeUploader } from "./CaseIntakeUploader";

export function CaseFilePanel({
  caseState,
  docketRows,
  activeDocketId,
  onUpdateCase,
  onUploadExtracted,
  onSelectDocketRow,
  onRemoveExhibit,
}: {
  caseState: CaseState;
  docketRows: DocketRowOption[];
  activeDocketId: string | null;
  onUpdateCase: (next: CaseState, changedFieldLabel: string) => void;
  onUploadExtracted: (
    patch: Partial<CaseState>,
    newExhibits: EvidenceExhibit[],
    docketRows: DocketRowOption[],
    sourceLabel: string
  ) => void;
  onSelectDocketRow: (row: DocketRowOption) => void;
  onRemoveExhibit: (id: string) => void;
}) {
  const [newHazard, setNewHazard] = useState("");

  const handleFieldChange = <K extends keyof CaseState>(
    key: K,
    value: CaseState[K],
    label: string
  ) => {
    const updated: CaseState = { ...caseState, [key]: value };
    if (key === "annual_income" || key === "household_size") {
      updated.ami_percent = computeAmiFromIncome(
        Number(updated.annual_income),
        Number(updated.household_size)
      );
    }
    onUpdateCase(updated, label);
  };

  const addHazard = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newHazard.trim();
    if (!trimmed) return;
    if (!caseState.hazards.includes(trimmed)) {
      handleFieldChange(
        "hazards",
        [...caseState.hazards, trimmed],
        "Reported hazards"
      );
    }
    setNewHazard("");
  };

  const removeHazard = (hz: string) => {
    handleFieldChange(
      "hazards",
      caseState.hazards.filter((item) => item !== hz),
      "Reported hazards"
    );
  };

  const rentBurdenPct =
    caseState.annual_income > 0
      ? Math.round(((caseState.monthly_rent * 12) / caseState.annual_income) * 100)
      : 0;

  return (
    <aside
      aria-label="Live Case File"
      className="flex flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-sm overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            Shared Agent State
          </span>
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            Live Case File
          </h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-primary)]">
          <RefreshCw className="h-3 w-3" />
          Synced
        </span>
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-sm">
        <CaseIntakeUploader
          exhibits={caseState.evidence_files || []}
          docketRows={docketRows}
          activeDocketId={activeDocketId}
          onUploadExtracted={onUploadExtracted}
          onSelectDocketRow={onSelectDocketRow}
          onRemoveExhibit={onRemoveExhibit}
        />

        {/* Tenant Alias */}
        <div>
          <label
            htmlFor="case-tenant"
            className="block text-xs font-semibold text-[var(--text-muted)] mb-1"
          >
            Intake Alias (No PII)
          </label>
          <input
            id="case-tenant"
            type="text"
            value={caseState.tenant_alias}
            onChange={(e) =>
              handleFieldChange("tenant_alias", e.target.value, "Intake alias")
            }
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
          />
        </div>

        {/* 100-Block Address & GEOID */}
        <div className="space-y-2">
          <div>
            <label
              htmlFor="case-address"
              className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)] mb-1"
            >
              <Building2 className="h-3.5 w-3.5" />
              100-Block Corridor Address
            </label>
            <input
              id="case-address"
              type="text"
              value={caseState.address}
              onChange={(e) =>
                handleFieldChange("address", e.target.value, "Block address")
              }
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="case-geoid"
                className="block text-xs font-semibold text-[var(--text-muted)] mb-1"
              >
                Tract GEOID (11-char)
              </label>
              <input
                id="case-geoid"
                type="text"
                value={caseState.census_tract_geoid}
                onChange={(e) =>
                  handleFieldChange(
                    "census_tract_geoid",
                    e.target.value,
                    "Census Tract GEOID"
                  )
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="case-hearing"
                className="flex items-center gap-1 text-xs font-semibold text-[var(--text-muted)] mb-1"
              >
                <CalendarClock className="h-3 w-3" />
                Hearing Date
              </label>
              <input
                id="case-hearing"
                type="date"
                value={caseState.hearing_date}
                onChange={(e) =>
                  handleFieldChange("hearing_date", e.target.value, "Hearing date")
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
              />
            </div>
          </div>
        </div>

        {/* Household & Income / AMI% */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <DollarSign className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Financial & AMI Eligibility
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                caseState.ami_percent <= 50
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : caseState.ami_percent <= 80
                  ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
              }`}
            >
              {caseState.ami_percent}% AMI
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="case-hh"
                className="flex items-center gap-1 text-xs text-[var(--text-muted)] mb-1"
              >
                <Users className="h-3 w-3" />
                Household Size
              </label>
              <input
                id="case-hh"
                type="number"
                min={1}
                max={12}
                value={caseState.household_size}
                onChange={(e) =>
                  handleFieldChange(
                    "household_size",
                    Math.max(1, Number(e.target.value) || 1),
                    "Household size"
                  )
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="case-income"
                className="block text-xs text-[var(--text-muted)] mb-1"
              >
                Annual Income ($)
              </label>
              <input
                id="case-income"
                type="number"
                step={1000}
                min={0}
                value={caseState.annual_income}
                onChange={(e) =>
                  handleFieldChange(
                    "annual_income",
                    Math.max(0, Number(e.target.value) || 0),
                    "Annual income"
                  )
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="case-rent"
                className="block text-xs text-[var(--text-muted)] mb-1"
              >
                Monthly Rent ($)
              </label>
              <input
                id="case-rent"
                type="number"
                step={50}
                min={0}
                value={caseState.monthly_rent}
                onChange={(e) =>
                  handleFieldChange(
                    "monthly_rent",
                    Math.max(0, Number(e.target.value) || 0),
                    "Monthly rent"
                  )
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="case-arrears"
                className="block text-xs text-[var(--text-muted)] mb-1"
              >
                Arrears Claimed ($)
              </label>
              <input
                id="case-arrears"
                type="number"
                step={100}
                min={0}
                value={caseState.arrears_amount}
                onChange={(e) =>
                  handleFieldChange(
                    "arrears_amount",
                    Math.max(0, Number(e.target.value) || 0),
                    "Arrears claimed"
                  )
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1 text-xs text-[var(--text-muted)]">
            <span>Rent-to-Income Burden:</span>
            <span
              className={`font-bold ${
                rentBurdenPct >= 50
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-[var(--text-primary)]"
              }`}
            >
              {rentBurdenPct}% {rentBurdenPct >= 50 ? "(Severe 50%+)" : ""}
            </span>
          </div>
        </div>

        {/* Reported Hazards[] */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-muted)]">
              Reported Habitability Hazards ({caseState.hazards.length})
            </span>
            <button
              type="button"
              onClick={() =>
                handleFieldChange(
                  "open_habitability_corroborated",
                  !caseState.open_habitability_corroborated,
                  "Open 311 corroboration flag"
                )
              }
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold border ${
                caseState.open_habitability_corroborated
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {caseState.open_habitability_corroborated
                ? "311 Corroborated"
                : "Unverified"}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {caseState.hazards.map((hz) => (
              <span
                key={hz}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200"
              >
                {hz}
                <button
                  type="button"
                  aria-label={`Remove hazard ${hz}`}
                  onClick={() => removeHazard(hz)}
                  className="ml-0.5 rounded hover:bg-amber-500/20 p-0.5"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>

          <form onSubmit={addHazard} className="flex gap-1.5">
            <input
              type="text"
              placeholder="Add hazard (e.g. Sewage backup)..."
              value={newHazard}
              onChange={(e) => setNewHazard(e.target.value)}
              className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            />
            <button
              type="submit"
              aria-label="Add hazard"
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--accent-soft)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
