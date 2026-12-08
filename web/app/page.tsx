"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Clock,
  ExternalLink,
  Palette,
  PlugZap,
  Scale,
  Settings2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  BriefChecklistState,
  CaseState,
  ConnectionMode,
  DocketRowOption,
  EvidenceExhibit,
  ThemeTemplateId,
} from "@/lib/types";
import {
  INITIAL_CASE_STATE,
  buildDemoFunds,
  buildDemoMemo,
  computeAmiFromIncome,
} from "@/lib/demo-data";
import { UI_THEME_TEMPLATES } from "@/lib/themes";
import { CaseFilePanel } from "@/components/CaseFilePanel";
import { ConversationWorkspace } from "@/components/ConversationWorkspace";
import { BriefChecklistPanel } from "@/components/BriefChecklistPanel";

export default function NavigatorPage() {
  const [theme, setTheme] = useState<ThemeTemplateId>("civic-legal");
  const [templateDrawerOpen, setTemplateDrawerOpen] = useState(false);
  const [connectionDrawerOpen, setConnectionDrawerOpen] = useState(false);

  const [mode, setMode] = useState<ConnectionMode>("demo");
  const [adkUrl, setAdkUrl] = useState("http://localhost:8000");
  const [adkAppName, setAdkAppName] = useState("agent");
  const [availableApps, setAvailableApps] = useState<string[]>([]);

  const [caseState, setCaseState] = useState<CaseState>(INITIAL_CASE_STATE);
  const [draftCasePrompt, setDraftCasePrompt] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [brief, setBrief] = useState<BriefChecklistState>({
    hazards: null,
    statutes: null,
    funds: null,
    equity: null,
    gapsConfirmed: false,
    hotspots: null,
    memo: null,
  });
  const [editedMarkdown, setEditedMarkdown] = useState("");
  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  // Auto-probe local ADK web / AG-UI server on mount so it connects automatically if running
  useEffect(() => {
    const probe = async () => {
      try {
        const res = await fetch(
          `/api/adk?agentUrl=${encodeURIComponent(adkUrl)}`,
          { cache: "no-store" }
        );
        const info = await res.json();
        if (info?.ok && info.protocol === "adk-web") {
          setMode("adk-web");
          if (info.baseUrl) setAdkUrl(info.baseUrl);
          setAvailableApps(info.apps || []);
          if (info.defaultApp) setAdkAppName(info.defaultApp);
          toast.success(
            `Auto-connected to adk web (${info.defaultApp || "agent"})`
          );
        } else if (info?.ok && info.protocol === "ag-ui") {
          setMode("ag-ui");
          if (info.baseUrl) setAdkUrl(info.baseUrl);
          toast.success("Auto-connected to AG-UI ADK server");
        }
      } catch {
        // Stay in interactive demo mode
      }
    };
    void probe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hearingCountdown = useMemo(() => {
    if (!caseState.hearing_date) return { label: "No hearing date", urgent: false };
    const target = new Date(`${caseState.hearing_date}T09:00:00`);
    const now = new Date();
    const diffHours = Math.round((target.getTime() - now.getTime()) / 36e5);
    if (diffHours < 0) {
      return { label: "Hearing in session / past", urgent: true };
    }
    if (diffHours <= 96) {
      return {
        label: `Hearing in ${diffHours}h (${caseState.hearing_date} · 9:00 AM)`,
        urgent: true,
      };
    }
    const days = Math.ceil(diffHours / 24);
    return {
      label: `Hearing in ${days} days (${caseState.hearing_date})`,
      urgent: false,
    };
  }, [caseState.hearing_date]);

  const handleUpdateCase = (next: CaseState, changedFieldLabel: string) => {
    setCaseState(next);
    toast.info(`Case updated (${changedFieldLabel}), re-checking fund eligibility…`);

    if (changedFieldLabel.startsWith("Selected filing")) {
      setEditedMarkdown("");
      setBrief({
        hazards: null,
        statutes: null,
        funds: buildDemoFunds(next),
        equity: null,
        gapsConfirmed: false,
        hotspots: null,
        memo: null,
      });

      const hazardList =
        next.hazards.length > 0 ? next.hazards.join(", ") : "reported habitability hazards";
      const draftText = `Triage & enrich filing ${next.filing_record_id || ""} at ${
        next.address
      } (Tract GEOID ${next.census_tract_geoid}, Hearing: ${
        next.hearing_date
      }, Arrears: $${next.arrears_amount.toLocaleString()}, Household: ${
        next.household_size
      } at ${next.ami_percent}% AMI, Hazards: ${hazardList}).${
        next.tenant_description ? ` Tenant statement: "${next.tenant_description}"` : ""
      } Corroborate open 311 hazards, match NY habitability statutes & emergency relief funds, and draft the stabilization brief.`;

      setDraftCasePrompt({ id: Date.now(), text: draftText });
      return;
    }

    // Immediately recompute fund eligibility in brief if funds were already evaluated
    setBrief((prev) => ({
      ...prev,
      funds: buildDemoFunds(next),
    }));
  };

  const applyCasePatch = (
    patch: Partial<CaseState>,
    newExhibits: EvidenceExhibit[],
    sourceLabel: string
  ) => {
    setCaseState((prev) => {
      const mergedHazards =
        patch.hazards && patch.hazards.length > 0
          ? Array.from(new Set([...(prev.hazards || []), ...patch.hazards]))
          : prev.hazards;
      const nextIncome = patch.annual_income ?? prev.annual_income;
      const nextHousehold = patch.household_size ?? prev.household_size;

      const updated: CaseState = {
        ...prev,
        ...patch,
        hazards: mergedHazards,
        ami_percent: computeAmiFromIncome(nextIncome, nextHousehold),
        evidence_files: [...(prev.evidence_files || []), ...newExhibits],
      };

      setBrief((bPrev) => ({
        ...bPrev,
        funds: buildDemoFunds(updated),
        memo: bPrev.memo ? buildDemoMemo(updated) : null,
      }));

      return updated;
    });

    const fieldCount = Object.keys(patch).length;
    toast.success(
      `Imported ${sourceLabel}: updated ${fieldCount} field(s) & attached ${newExhibits.length} exhibit(s) (PII scrubbed)`
    );
  };

  const handleUploadExtracted = (
    patch: Partial<CaseState>,
    newExhibits: EvidenceExhibit[],
    _rows: DocketRowOption[],
    sourceLabel: string
  ) => {
    applyCasePatch(patch, newExhibits, sourceLabel);
  };

  const handleChatExtractedPatch = (patch: Partial<CaseState>) => {
    const keys = Object.keys(patch) as Array<keyof CaseState>;
    if (keys.length === 0) return;

    const changed = keys.some((k) => {
      if (k === "hazards") {
        const nextH = patch.hazards || [];
        return (
          nextH.length > 0 &&
          (nextH.length !== caseState.hazards.length ||
            nextH.some((h) => !caseState.hazards.includes(h)))
        );
      }
      return patch[k] !== undefined && patch[k] !== caseState[k];
    });
    if (!changed) return;

    setCaseState((prev) => {
      const nextIncome = patch.annual_income ?? prev.annual_income;
      const nextHousehold = patch.household_size ?? prev.household_size;
      const nextHazards =
        patch.hazards && patch.hazards.length > 0 ? patch.hazards : prev.hazards;

      const updated: CaseState = {
        ...prev,
        ...patch,
        hazards: nextHazards,
        ami_percent: computeAmiFromIncome(nextIncome, nextHousehold),
      };

      setBrief((bPrev) => ({
        ...bPrev,
        funds: buildDemoFunds(updated),
      }));

      return updated;
    });

    toast.info("Synced case details from chat report");
  };
  const handleToolComplete = (
    sectionKey: keyof BriefChecklistState,
    payload: unknown
  ) => {
    setBrief((prev) => ({
      ...prev,
      [sectionKey]: payload,
    }));
  };

  const handleTestBackend = async () => {
    try {
      const res = await fetch(
        `/api/adk?agentUrl=${encodeURIComponent(adkUrl)}`,
        { cache: "no-store" }
      );
      const info = await res.json();
      if (info?.ok) {
        setMode(info.protocol as ConnectionMode);
        setAvailableApps(info.apps || []);
        if (info.defaultApp) setAdkAppName(info.defaultApp);
        toast.success(`Connected to ${info.protocol} at ${info.baseUrl}`);
      } else {
        setMode("demo");
        toast.warning(
          `No live server detected at ${adkUrl} — using Interactive Demo Mode`
        );
      }
    } catch {
      toast.error("Could not reach backend URL");
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Application Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--surface-card)]/95 backdrop-blur px-4 lg:px-6 py-3">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3">
          {/* Brand + Title */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-primary)] text-white shadow-sm">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
                  Tenant Stabilization Navigator
                </h1>
                <span className="hidden sm:inline-block rounded-md bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                  NYC Corridor · ADK + BigQuery Vector
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Right-to-Counsel Habitability Corroboration, Statutory Defense & Relief Triage
              </p>
            </div>
          </div>

          {/* Right Controls: Hearing Countdown Chip + ADK Web Connector + UI Templates */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Hearing Countdown Chip */}
            <div
              role="status"
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold border ${
                hearingCountdown.urgent
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {hearingCountdown.label}
            </div>

            {/* ADK Web / Backend Connection Button */}
            <button
              type="button"
              onClick={() => setConnectionDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
            >
              <PlugZap className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Backend:{" "}
              <span className="font-bold">
                {mode === "adk-web"
                  ? "adk web"
                  : mode === "ag-ui"
                  ? "AG-UI"
                  : "Demo"}
              </span>
            </button>

            {/* UI Template Switcher Button */}
            <button
              type="button"
              onClick={() => setTemplateDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-95"
            >
              <Palette className="h-3.5 w-3.5" />
              UI Templates (4)
            </button>
          </div>
        </div>

        {/* Collapsible Template Gallery Bar */}
        {templateDrawerOpen && (
          <div className="mx-auto mt-3 max-w-[1680px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 shadow-lg">
            <div className="flex items-center justify-between mb-2.5">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                  Choose Your UI Visual Template
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Switch live during team review or demo recording — all 4 templates preserve full accessibility & projector contrast.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close UI template selector"
                onClick={() => setTemplateDrawerOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {UI_THEME_TEMPLATES.map((tpl) => {
                const active = theme === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setTheme(tpl.id);
                      toast.success(`Applied "${tpl.name}" template`);
                    }}
                    className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/30 bg-[var(--surface-card)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-card)]/70 hover:border-[var(--accent-primary)]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[var(--text-primary)]">
                          {tpl.name}
                        </span>
                        <div className="flex items-center gap-1">
                          {tpl.previewSwatches.map((hex) => (
                            <span
                              key={hex}
                              className="h-3.5 w-3.5 rounded-full border border-black/15"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-muted)] leading-snug">
                        {tpl.tagline}
                      </p>
                    </div>
                    <span className="mt-2 inline-block text-[11px] font-semibold text-[var(--accent-primary)]">
                      {active ? "✓ Active Template" : tpl.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Collapsible ADK Web / AG-UI Connection Config */}
        {connectionDrawerOpen && (
          <div className="mx-auto mt-3 max-w-[1680px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 shadow-lg">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-[var(--accent-primary)]" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  ADK Web & Cloud Run Backend Connector
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close backend connector"
                onClick={() => setConnectionDrawerOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  Protocol Mode
                </label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as ConnectionMode)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]"
                >
                  <option value="adk-web">
                    adk web / adk api_server (/run_sse)
                  </option>
                  <option value="ag-ui">
                    CopilotKit AG-UI (server.py FastAPI)
                  </option>
                  <option value="demo">
                    Interactive Demo Mode (Offline / Mocked)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  ADK Server URL
                </label>
                <input
                  type="url"
                  value={adkUrl}
                  onChange={(e) => setAdkUrl(e.target.value)}
                  placeholder="http://localhost:8000"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  ADK App Package Name
                </label>
                <input
                  type="text"
                  value={adkAppName}
                  onChange={(e) => setAdkAppName(e.target.value)}
                  placeholder={availableApps[0] || "agent"}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestBackend}
                  className="flex-1 rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  Auto-Detect & Connect
                </button>
                <a
                  href={`${adkUrl.replace(/\/+$/, "")}/dev-ui/`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)]"
                >
                  Open adk web <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Three-Column Desktop Workspace (AGENTS.md §5.3) */}
      <main className="mx-auto w-full max-w-[1680px] flex-1 p-4 lg:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-stretch">
          {/* Left Column: Court Eviction Filings & Case Location (3 cols) */}
          <div className="lg:col-span-3 flex flex-col">
            <CaseFilePanel
              caseState={caseState}
              onUpdateCase={handleUpdateCase}
            />
          </div>

          {/* Center Column: Working Intake Conversation with Selected Case Banner & Tool Cards (6 cols) */}
          <div className="lg:col-span-6 flex flex-col">
            <ConversationWorkspace
              mode={mode}
              adkUrl={adkUrl}
              adkAppName={adkAppName}
              caseState={caseState}
              draftCasePrompt={draftCasePrompt}
              onSyncCaseFromAgent={(next) => setCaseState(next)}
              onUploadExtracted={handleUploadExtracted}
              onVoiceCasePatch={(patch) =>
                applyCasePatch(patch, [], "Gemini 3.8 Live Voice Command")
              }
              onChatCasePatch={handleChatExtractedPatch}
              onToolComplete={handleToolComplete}
              editedMarkdown={editedMarkdown}
              onChangeMarkdown={setEditedMarkdown}
              queuedPrompt={queuedPrompt}
              onClearQueuedPrompt={() => setQueuedPrompt(null)}
            />
          </div>

          {/* Right Column: Stabilization Brief Checklist & PDF Export (3 cols) */}
          <div className="lg:col-span-3 flex flex-col">
            <BriefChecklistPanel
              brief={brief}
              caseState={caseState}
              editedMarkdown={editedMarkdown}
              onTriggerStep={(prompt) => setQueuedPrompt(prompt)}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
