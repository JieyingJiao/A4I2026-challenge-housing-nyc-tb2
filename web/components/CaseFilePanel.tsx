"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  DollarSign,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import {
  CaseState,
  CourtEvictionFiling,
  DocketRowOption,
  EvidenceExhibit,
} from "@/lib/types";
import { computeAmiFromIncome, filingToCaseState } from "@/lib/demo-data";
import { CaseIntakeUploader } from "./CaseIntakeUploader";

const PAGE_SIZE = 60;

interface FilingsApiResponse {
  ok: boolean;
  source?: "bigquery" | "local-fallback";
  dataset?: string;
  fallbackReason?: string;
  totalOverall?: number;
  filings?: CourtEvictionFiling[];
  error?: string;
}

function getHearingBadgeInfo(hearingDate: string): {
  label: string;
  urgent: boolean;
} {
  if (!hearingDate) return { label: "No date", urgent: false };
  const target = new Date(`${hearingDate}T09:00:00`);
  const diffHours = Math.round((target.getTime() - Date.now()) / 36e5);
  if (diffHours < 0) {
    return { label: `Past · ${hearingDate}`, urgent: true };
  }
  if (diffHours <= 96) {
    return { label: `Urgent · ${diffHours}h · ${hearingDate}`, urgent: true };
  }
  const days = Math.ceil(diffHours / 24);
  return { label: `${days}d · ${hearingDate}`, urgent: false };
}

export function CaseFilePanel({
  caseState,
  docketRows,
  activeDocketId,
  onUpdateCase,
  onSendToChat,
  onUploadExtracted,
  onSelectDocketRow,
  onRemoveExhibit,
}: {
  caseState: CaseState;
  docketRows: DocketRowOption[];
  activeDocketId: string | null;
  onUpdateCase: (next: CaseState, changedFieldLabel: string) => void;
  onSendToChat?: (prompt: string) => void;
  onUploadExtracted?: (
    patch: Partial<CaseState>,
    newExhibits: EvidenceExhibit[],
    docketRows: DocketRowOption[],
    sourceLabel: string
  ) => void;
  onSelectDocketRow?: (row: DocketRowOption) => void;
  onRemoveExhibit?: (id: string) => void;
}) {
  const [filings, setFilings] = useState<CourtEvictionFiling[]>([]);
  const [loadingFilings, setLoadingFilings] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<"bigquery" | "local-fallback" | null>(
    null
  );
  const [datasetRef, setDatasetRef] = useState<string>(
    "a4i_housing_embedding.court_eviction_filings"
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMetro, setSelectedMetro] = useState("New York");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [listExpanded, setListExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [nowMs] = useState(() => Date.now());
  const [filterKey, setFilterKey] = useState("");
  const [newHazard, setNewHazard] = useState("");

  const currentFilterKey = `${searchQuery}|${selectedMetro}|${urgentOnly}|${filings.length}`;
  if (filterKey !== currentFilterKey) {
    setFilterKey(currentFilterKey);
    setVisibleCount(PAGE_SIZE);
  }

  const fetchFilings = useCallback(async (forceRefresh = false) => {
    setLoadingFilings(true);
    setLoadError(null);
    try {
      const url = forceRefresh
        ? "/api/filings?limit=2000&refresh=1"
        : "/api/filings?limit=2000";
      const res = await fetch(url, { cache: "no-store" });
      const data = (await res.json()) as FilingsApiResponse;
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Failed to load filings (${res.status})`);
      }
      setFilings(data.filings || []);
      setDataSource(data.source || "bigquery");
      if (data.dataset) {
        setDatasetRef(data.dataset);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to fetch court filings"
      );
    } finally {
      setLoadingFilings(false);
    }
  }, []);

  useEffect(() => {
    let ignore = false;
    const load = async () => {
      try {
        const res = await fetch("/api/filings?limit=2000", { cache: "no-store" });
        const data = (await res.json()) as FilingsApiResponse;
        if (ignore) return;
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Failed to load filings (${res.status})`);
        }
        setFilings(data.filings || []);
        setDataSource(data.source || "bigquery");
        if (data.dataset) {
          setDatasetRef(data.dataset);
        }
      } catch (err) {
        if (!ignore) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to fetch court filings"
          );
        }
      } finally {
        if (!ignore) {
          setLoadingFilings(false);
        }
      }
    };
    void load();
    return () => {
      ignore = true;
    };
  }, []);

  const metroCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of filings) {
      if (!f.metro_area) continue;
      counts.set(f.metro_area, (counts.get(f.metro_area) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filings]);

  const filteredFilings = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    return filings.filter((f) => {
      if (selectedMetro !== "All" && f.metro_area !== selectedMetro) {
        return false;
      }

      if (q) {
        const matches =
          f.filing_record_id?.toLowerCase().includes(q) ||
          f.census_tract_geoid?.toLowerCase().includes(q) ||
          f.county_name?.toLowerCase().includes(q) ||
          f.metro_area?.toLowerCase().includes(q) ||
          f.reporting_quarter?.toLowerCase().includes(q) ||
          f.tenant_description?.toLowerCase().includes(q) ||
          f.sample_block_address?.toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (urgentOnly) {
        if (!f.hearing_date) return false;
        const target = new Date(`${f.hearing_date}T09:00:00`);
        const diffHours = (target.getTime() - nowMs) / 36e5;
        if (diffHours < 0 || diffHours > 96) return false;
      }

      return true;
    });
  }, [filings, searchQuery, selectedMetro, urgentOnly, nowMs]);

  const visibleFilings = useMemo(
    () => filteredFilings.slice(0, visibleCount),
    [filteredFilings, visibleCount]
  );

  const handleListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (
      el.scrollHeight - el.scrollTop - el.clientHeight < 120 &&
      visibleCount < filteredFilings.length
    ) {
      setVisibleCount((prev) =>
        Math.min(prev + PAGE_SIZE, filteredFilings.length)
      );
    }
  };

  const handleSelectFiling = (filing: CourtEvictionFiling) => {
    const nextCase = filingToCaseState(filing);
    onUpdateCase(nextCase, `Selected filing ${filing.filing_record_id}`);
  };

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
      aria-label="Court Eviction Filings and Live Case File"
      className="flex flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-sm overflow-hidden"
    >
      {/* Top Section: Court Eviction Filings Directory (BigQuery) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
              Court Docket Queue
            </span>
            <h2 className="text-base font-bold text-[var(--text-primary)] truncate">
              Court Eviction Filings
            </h2>
            <p
              className="font-mono text-[10px] text-[var(--text-muted)] truncate"
              title={datasetRef}
            >
              {datasetRef}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                dataSource === "bigquery"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : dataSource === "local-fallback"
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  : "border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
              }`}
            >
              <Database className="h-2.5 w-2.5" />
              {loadingFilings
                ? "Loading..."
                : dataSource === "bigquery"
                ? `BigQuery Live · ${filings.length.toLocaleString()}`
                : dataSource === "local-fallback"
                ? `Offline Fallback · ${filings.length.toLocaleString()}`
                : `${filings.length.toLocaleString()} filings`}
            </span>

            <button
              type="button"
              aria-label="Refresh filings from BigQuery"
              onClick={() => void fetchFilings(true)}
              disabled={loadingFilings}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1.5 text-[var(--text-muted)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loadingFilings ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              aria-label={listExpanded ? "Compact filings list" : "Expand filings list"}
              onClick={() => setListExpanded((v) => !v)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1.5 text-[var(--text-muted)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
            >
              {listExpanded ? (
                <Minimize2 className="h-3 w-3" />
              ) : (
                <Maximize2 className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="mt-2.5 space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              aria-label="Search court eviction filings"
              placeholder="Search filing ID, tract GEOID, county, narrative..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] pl-8 pr-7 py-1.5 text-xs text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1.5 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter filings by metro"
              value={selectedMetro}
              onChange={(e) => setSelectedMetro(e.target.value)}
              className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
            >
              <option value="All">
                All Metros ({filings.length.toLocaleString()})
              </option>
              {metroCounts.map(([metro, count]) => (
                <option key={metro} value={metro}>
                  {metro} ({count.toLocaleString()})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setUrgentOnly((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition ${
                urgentOnly
                  ? "border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  : "border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Clock className="h-3 w-3" />
              Urgent (&le;96h)
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Filings List (Always Visible) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2.5">
        <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--text-muted)]">
          <span>Click a filing to load into intake workspace</span>
          <span className="font-mono">
            {filteredFilings.length.toLocaleString()} shown
          </span>
        </div>

        <div
          onScroll={handleListScroll}
          className={`overflow-y-auto space-y-1.5 pr-1 transition-all ${
            listExpanded ? "max-h-[640px]" : "max-h-[300px]"
          }`}
        >
          {loadingFilings && filings.length === 0 ? (
            <div className="space-y-2 p-1">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-16 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
                />
              ))}
            </div>
          ) : loadError && filings.length === 0 ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
              {loadError}
            </div>
          ) : visibleFilings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
              No court filings match your search or filters.
            </div>
          ) : (
            <>
              {visibleFilings.map((filing) => {
                const isSelected =
                  caseState.filing_record_id === filing.filing_record_id;
                const badge = getHearingBadgeInfo(filing.hearing_date);

                return (
                  <button
                    key={filing.filing_record_id}
                    type="button"
                    onClick={() => handleSelectFiling(filing)}
                    className={`w-full text-left rounded-xl p-2.5 border transition flex flex-col gap-1 ${
                      isSelected
                        ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent-primary)]/40"
                        : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-[var(--accent-primary)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-mono text-[11px] font-bold text-[var(--text-primary)] truncate">
                        {filing.filing_record_id}
                      </span>

                      <div className="flex items-center gap-1 shrink-0">
                        {isSelected && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--accent-primary)] px-1.5 py-0.5 text-[10px] font-bold text-white">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            Active
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                            badge.urgent
                              ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                              : "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                          }`}
                        >
                          <CalendarClock className="h-2.5 w-2.5" />
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <span className="truncate">
                        {filing.county_name || filing.metro_area}, {filing.state_code} ·{" "}
                        <span className="font-mono">{filing.census_tract_geoid}</span>
                      </span>
                      <span className="shrink-0 font-bold text-[var(--text-primary)]">
                        $
                        {Math.round(
                          Number(filing.median_claimed_arrears_usd) || 0
                        ).toLocaleString()}
                      </span>
                    </div>

                    {filing.tenant_description && (
                      <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 leading-snug">
                        {filing.tenant_description}
                      </p>
                    )}
                  </button>
                );
              })}

              {visibleCount < filteredFilings.length && (
                <button
                  type="button"
                  onClick={() =>
                    setVisibleCount((prev) =>
                      Math.min(prev + PAGE_SIZE, filteredFilings.length)
                    )
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                >
                  Load more (showing {visibleFilings.length.toLocaleString()} of{" "}
                  {filteredFilings.length.toLocaleString()})
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Bottom Section: Selected Live Case File */}
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2.5">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            Shared Agent State
          </span>
          <h3 className="text-sm font-bold text-[var(--text-primary)]">
            Selected Live Case File
          </h3>
        </div>
        {caseState.filing_record_id && (
          <span className="rounded-md bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
            {caseState.reporting_quarter || "Docket"}
          </span>
        )}
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-sm">
        {onUploadExtracted && onSelectDocketRow && onRemoveExhibit && (
          <CaseIntakeUploader
            exhibits={caseState.evidence_files || []}
            docketRows={docketRows}
            activeDocketId={activeDocketId}
            onUploadExtracted={onUploadExtracted}
            onSelectDocketRow={onSelectDocketRow}
            onRemoveExhibit={onRemoveExhibit}
          />
        )}

        {/* Selected Filing Context & Narrative */}
        {caseState.filing_record_id && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              <span className="font-mono font-bold text-[var(--accent-primary)]">
                {caseState.filing_record_id}
              </span>
              <span className="font-mono text-[var(--text-muted)]">
                NP {caseState.nonpayment_filings_count ?? 0} · Holdover{" "}
                {caseState.holdover_or_no_fault_filings_count ?? 0} · Defaults{" "}
                {caseState.default_judgments_count ?? 0}
              </span>
            </div>

            {caseState.tenant_description && (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {caseState.tenant_description}
              </p>
            )}

            {onSendToChat && caseState.tenant_description && (
              <button
                type="button"
                onClick={() =>
                  onSendToChat(
                    `Triage filing ${caseState.filing_record_id} (Tract ${caseState.census_tract_geoid}, ${caseState.address}, hearing ${caseState.hearing_date}, arrears $${caseState.arrears_amount}): ${caseState.tenant_description}`
                  )
                }
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Triage Statement in Chat
              </button>
            )}
          </div>
        )}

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
