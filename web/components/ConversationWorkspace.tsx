"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Bot,
  CalendarClock,
  Camera,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Loader2,
  MapPin,
  Mic,
  Paperclip,
  Send,
  Sparkles,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import {
  BriefChecklistState,
  CaseState,
  ChatMessage,
  ConnectionMode,
  DocketRowOption,
  DraftMemoResult,
  EquityAuditResult,
  EvidenceExhibit,
  FindHazardsResult,
  HotspotsResult,
  MatchFundResult,
  MatchStatutesResult,
  ToolCallItem,
  VoiceInstructionMeta,
} from "@/lib/types";
import { uploadCaseFilesToApi } from "@/lib/upload-client";
import { CompiledVoicePayload, VoiceInstructionBar } from "./VoiceInstructionBar";
import {
  buildDemoEquityAudit,
  buildDemoFunds,
  buildDemoHazards,
  buildDemoHotspots,
  buildDemoMemo,
  buildDemoStatutes,
  computeAmiFromIncome,
} from "@/lib/demo-data";
import { extractCasePatchFromChat } from "@/lib/chat-case-extractor";
import {
  EquityAuditToolCard,
  FundsToolCard,
  HazardsToolCard,
  HotspotsToolCard,
  MemoToolCard,
  StatutesToolCard,
  ToolSkeletonCard,
} from "./ToolCards";
import { AgUiCopilotChatSurface } from "./AgUiCopilotChatSurface";
import { FormattedMarkdown } from "./FormattedMarkdown";

const CANONICAL_TOOL_NAMES = new Set([
  "find_hazards",
  "match_statutes",
  "match_fund",
  "equity_audit",
  "hotspots",
  "draft_memo",
]);

function normalizeToolKey(rawName: string): string {
  const n = rawName.toLowerCase();
  if (CANONICAL_TOOL_NAMES.has(n)) return n;
  if (n === "transfer_to_agent" || n.endsWith("_agent")) return rawName;
  if (n.includes("hazard") || n.includes("311") || n.includes("complaint")) return "find_hazards";
  if (n.includes("statute") || n.includes("ordinance") || n.includes("law")) return "match_statutes";
  if (n.includes("fund") || n.includes("relief") || n.includes("program")) return "match_fund";
  if (n.includes("equity") || n.includes("audit") || n.includes("tract")) return "equity_audit";
  if (n.includes("hotspot") || n.includes("cluster") || n.includes("map")) return "hotspots";
  if (n.includes("memo") || n.includes("brief") || n.includes("draft")) return "draft_memo";
  return rawName;
}

export function ConversationWorkspace({
  mode,
  adkUrl,
  adkAppName,
  caseState,
  draftCasePrompt,
  onSyncCaseFromAgent,
  onUploadExtracted,
  onVoiceCasePatch,
  onChatCasePatch,
  onToolComplete,
  editedMarkdown,
  onChangeMarkdown,
  queuedPrompt,
  onClearQueuedPrompt,
}: {
  mode: ConnectionMode;
  adkUrl: string;
  adkAppName: string;
  caseState: CaseState;
  draftCasePrompt?: { id: number; text: string } | null;
  onSyncCaseFromAgent: (next: CaseState) => void;
  onUploadExtracted: (
    patch: Partial<CaseState>,
    newExhibits: EvidenceExhibit[],
    docketRows: DocketRowOption[],
    sourceLabel: string
  ) => void;
  onVoiceCasePatch: (patch: Partial<CaseState>) => void;
  onChatCasePatch?: (patch: Partial<CaseState>) => void;
  onToolComplete: (name: keyof BriefChecklistState, payload: unknown) => void;
  editedMarkdown: string;
  onChangeMarkdown: (val: string) => void;
  queuedPrompt: string | null;
  onClearQueuedPrompt: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome-msg",
      role: "assistant",
      timestamp: "Just now",
      content:
        "Good afternoon. I'm your **Tenant Stabilization Navigator**. Select any court filing on the left to load its case details here, attach evidence or speak via **Gemini 3.8 Live**, and send to enrich with 311 hazards, statutory defenses, emergency relief funds, and an intake brief.",
    },
  ]);
  const [input, setInput] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [isUploadingInChat, setIsUploadingInChat] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [caseSummaryExpanded, setCaseSummaryExpanded] = useState(true);
  const [agUiVoicePrompt, setAgUiVoicePrompt] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState(() => `session-${Date.now()}`);
  const bottomRef = useRef<HTMLDivElement>(null);
  const chatFileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!draftCasePrompt) return;
    setMessages([
      {
        id: `case-loaded-${draftCasePrompt.id}`,
        role: "assistant",
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        content: `Loaded **${
          caseState.filing_record_id || caseState.address
        }** (Tract \`${caseState.census_tract_geoid}\`, Hearing ${
          caseState.hearing_date
        }, Arrears $${caseState.arrears_amount.toLocaleString()}). Previous case conversation cleared — review the populated case prompt below and click **Send** or **Enrich with Agent** to run corroboration and relief matching.`,
      },
    ]);
    setSessionId(`session-${draftCasePrompt.id}`);
    setAgUiVoicePrompt(null);
    setVoiceOpen(false);
    setInput(draftCasePrompt.text);
    setCaseSummaryExpanded(true);
    const timer = window.setTimeout(() => {
      composerRef.current?.focus();
    }, 50);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftCasePrompt]);

  const hazardSummary =
    caseState.hazards.length > 0
      ? caseState.hazards.slice(0, 2).join(" & ")
      : "habitability hazards";

  const suggestionChips = [
    `Tenant has a ${caseState.hearing_date || "upcoming"} hearing with ${hazardSummary} at ${caseState.address}`,
    "Which emergency fund fits this household?",
    "Which rent-burdened blocks have the most open hazards this quarter?",
  ];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const renderInlineTool = (tc: ToolCallItem) => {
    const canonical = normalizeToolKey(tc.name);
    if (tc.status !== "complete" || !tc.result) {
      return <ToolSkeletonCard key={tc.id} toolName={canonical} />;
    }

    switch (canonical) {
      case "find_hazards":
        return <HazardsToolCard key={tc.id} data={tc.result as FindHazardsResult} />;
      case "match_statutes":
        return <StatutesToolCard key={tc.id} data={tc.result as MatchStatutesResult} />;
      case "match_fund":
        return <FundsToolCard key={tc.id} data={tc.result as MatchFundResult} />;
      case "equity_audit":
        return <EquityAuditToolCard key={tc.id} data={tc.result as EquityAuditResult} />;
      case "hotspots":
        return <HotspotsToolCard key={tc.id} data={tc.result as HotspotsResult} />;
      case "draft_memo":
        return (
          <MemoToolCard
            key={tc.id}
            data={tc.result as DraftMemoResult}
            caseState={caseState}
            editedMarkdown={editedMarkdown}
            onChangeMarkdown={onChangeMarkdown}
          />
        );
      default:
        return (
          <div
            key={tc.id}
            className="my-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-xs"
          >
            <div className="flex items-center gap-1.5 font-mono font-bold text-[var(--accent-primary)] mb-1">
              <Wrench className="h-3.5 w-3.5" />
              {tc.name}
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-[var(--text-secondary)]">
              {typeof tc.result === "string" ? tc.result : JSON.stringify(tc.result, null, 2)}
            </pre>
          </div>
        );
    }
  };

  const syncBriefFromCanonicalTool = (canonical: string, payload: unknown) => {
    if (canonical === "find_hazards") onToolComplete("hazards", payload);
    if (canonical === "match_statutes") onToolComplete("statutes", payload);
    if (canonical === "match_fund") onToolComplete("funds", payload);
    if (canonical === "equity_audit") onToolComplete("equity", payload);
    if (canonical === "hotspots") onToolComplete("hotspots", payload);
    if (canonical === "draft_memo") onToolComplete("memo", payload);
  };

  const runDemoWorkflow = async (
    promptText: string,
    assistantId: string,
    explicitTools?: string[],
    effectiveCaseState?: CaseState
  ) => {
    const activeCase = effectiveCaseState || caseState;
    const lower = promptText.toLowerCase();
    const plannedTools: Array<{ name: string; build: () => unknown; summary: string }> = [];

    const wantsTool = (toolName: string, keywordMatch: boolean) =>
      explicitTools && explicitTools.length > 0 ? explicitTools.includes(toolName) : keywordMatch;

    if (
      wantsTool(
        "find_hazards",
        lower.includes("hearing") ||
          lower.includes("cold") ||
          lower.includes("mold") ||
          lower.includes("hazard") ||
          lower.includes("311")
      )
    ) {
      plannedTools.push({
        name: "find_hazards",
        build: () => buildDemoHazards(activeCase),
        summary:
          "Corroborated **3 open residential 311 complaints** within 150m via BigQuery `AI.EMBED + VECTOR_SEARCH`, while filtering out **3 planted near-miss decoys** (1 Commercial warehouse, 1 Closed/Abated repair, and 1 No-Violation proactive sweep).",
      });
    }

    if (
      wantsTool(
        "match_statutes",
        lower.includes("hearing") ||
          lower.includes("cold") ||
          lower.includes("mold") ||
          lower.includes("hazard") ||
          lower.includes("statute") ||
          lower.includes("311")
      )
    ) {
      plannedTools.push({
        name: "match_statutes",
        build: () => buildDemoStatutes(),
        summary:
          "Matched **NY Real Property Law § 235-b**, **NYC HMC § 27-2029**, and **RPAPL § 755** rent-stay protections covering heat loss and electrical water intrusion.",
      });
    }

    if (
      wantsTool(
        "match_fund",
        lower.includes("fund") ||
          lower.includes("eligible") ||
          lower.includes("ami") ||
          lower.includes("relief")
      )
    ) {
      plannedTools.push({
        name: "match_fund",
        build: () => buildDemoFunds(activeCase),
        summary: `Evaluated all 4 NYC stabilization programs at **${activeCase.ami_percent}% AMI**: household qualifies for **${
          buildDemoFunds(activeCase).funds.filter((f) => f.eligible).length
        } emergency program(s)**.`,
      });
    }

    if (
      wantsTool(
        "equity_audit",
        lower.includes("equity") ||
          lower.includes("audit") ||
          (lower.includes("burden") && !lower.includes("block"))
      )
    ) {
      plannedTools.push({
        name: "equity_audit",
        build: () => buildDemoEquityAudit(activeCase),
        summary:
          "Completed post-output Corridor Equity Audit (`audit_*` kept strictly out of retrieval/ranking; 4 quarterly eviction rows pre-aggregated cleanly per tract).",
      });
    }

    if (
      wantsTool(
        "hotspots",
        lower.includes("block") ||
          lower.includes("hotspot") ||
          lower.includes("quarter") ||
          lower.includes("map")
      )
    ) {
      plannedTools.push({
        name: "hotspots",
        build: () => buildDemoHotspots(activeCase),
        summary:
          "Mapped the heaviest open-residential-hazard clusters paired with pre-aggregated annual modeled filings across Bronx & Upper Manhattan.",
      });
      if (!plannedTools.some((t) => t.name === "equity_audit") && (!explicitTools || explicitTools.length === 0)) {
        plannedTools.push({
          name: "equity_audit",
          build: () => buildDemoEquityAudit(activeCase),
          summary: "Attached tract-level severe rent burden & silent-distress under-reporting check.",
        });
      }
    }

    if (
      wantsTool(
        "draft_memo",
        lower.includes("memo") ||
          lower.includes("brief") ||
          lower.includes("draft") ||
          lower.includes("packet") ||
          lower.includes("cannot prove") ||
          lower.includes("not prove")
      )
    ) {
      if (lower.includes("prove")) {
        onToolComplete("gapsConfirmed", true);
      }
      plannedTools.push({
        name: "draft_memo",
        build: () => buildDemoMemo(activeCase),
        summary:
          "Drafted the **Tenant Stabilization Intake Memo** with cited 311 IDs, statutory defenses, fund referral, and explicit 100-block evidentiary caveats. You can edit it inline or click **Download Brief (PDF)**.",
      });
    }

    // Fallback full triage if user typed an open-ended intake question
    if (plannedTools.length === 0) {
      plannedTools.push(
        {
          name: "find_hazards",
          build: () => buildDemoHazards(activeCase),
          summary: "Ran semantic 311 search + residential open-case guardrails.",
        },
        {
          name: "match_fund",
          build: () => buildDemoFunds(activeCase),
          summary: `Checked emergency stabilization funds at ${activeCase.ami_percent}% AMI.`,
        }
      );
    }

    // Stream skeleton -> result sequentially for realistic working conversation UX
    const activeTools: ToolCallItem[] = [];
    const summaries: string[] = [];

    for (const step of plannedTools) {
      const callId = `${step.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeTools.push({ id: callId, name: step.name, status: "executing" });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, toolCalls: [...activeTools], isStreaming: true } : m
        )
      );

      await new Promise((r) => setTimeout(r, 650));

      const output = step.build();
      if (step.name === "draft_memo") {
        onChangeMarkdown((output as DraftMemoResult).full_markdown);
      }
      syncBriefFromCanonicalTool(step.name, output);

      const idx = activeTools.findIndex((t) => t.id === callId);
      if (idx !== -1) {
        activeTools[idx] = { ...activeTools[idx], status: "complete", result: output };
      }
      summaries.push(`• ${step.summary}`);

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                toolCalls: [...activeTools],
                content: summaries.join("\n"),
              }
            : m
        )
      );
    }

    setMessages((prev) =>
      prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
    );
  };

  const runAdkWebSse = async (
    promptText: string,
    assistantId: string,
    effectiveCase?: CaseState
  ) => {
    let latestCase = effectiveCase || caseState;
    const res = await fetch("/api/adk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: promptText,
        sessionId,
        appName: adkAppName,
        agentUrl: adkUrl,
        caseState: latestCase,
      }),
    });

    if (!res.ok || !res.body) {
      throw new Error(`ADK web server returned ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let accumulatedText = "";
    const toolMap = new Map<string, ToolCallItem>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.replace(/^data:\s*/, "").trim();
        if (!jsonStr || jsonStr === "[DONE]") continue;

        try {
          const evt = JSON.parse(jsonStr);
          const parts = evt?.content?.parts || [];
          const isPartial = Boolean(evt?.partial);

          for (const part of parts) {
            if (typeof part.text === "string" && part.text) {
              if (isPartial) {
                accumulatedText += part.text;
              } else if (!accumulatedText) {
                accumulatedText = part.text;
              }
            }

            if (part.functionCall) {
              const fc = part.functionCall;
              if (fc.name === "transfer_to_agent") continue;
              accumulatedText = "";
              const id = fc.id || fc.name;
              toolMap.set(id, {
                id,
                name: fc.name,
                args: fc.args,
                status: "executing",
              });
            }

            if (part.functionResponse) {
              const fr = part.functionResponse;
              if (fr.name === "transfer_to_agent") continue;
              const id = fr.id || fr.name;
              const payload = fr.response?.result ?? fr.response ?? fr;
              const canonical = normalizeToolKey(fr.name);
              syncBriefFromCanonicalTool(canonical, payload);
              if (canonical === "draft_memo" && (payload as DraftMemoResult)?.full_markdown) {
                onChangeMarkdown((payload as DraftMemoResult).full_markdown);
              }
              toolMap.set(id, {
                id,
                name: fr.name,
                status: "complete",
                result: payload,
              });
            }
          }

          // Sync stateDelta from ADK session back to Case File if updated
          const nextCase = evt?.actions?.stateDelta?.case;
          if (nextCase && typeof nextCase === "object") {
            latestCase = { ...latestCase, ...nextCase };
            onSyncCaseFromAgent(latestCase);
          }

          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: accumulatedText,
                    toolCalls: Array.from(toolMap.values()),
                    isStreaming: true,
                  }
                : m
            )
          );
        } catch {
          // Ignore non-JSON SSE keepalives
        }
      }
    }

    setMessages((prev) =>
      prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
    );
  };

  const handleChatFileAttach = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || isRunning || isUploadingInChat) return;
    const files = Array.from(fileList);
    setIsUploadingInChat(true);
    try {
      const res = await uploadCaseFilesToApi(files, caseState.evidence_files?.length || 0);
      onUploadExtracted(
        res.casePatch,
        res.exhibits,
        res.docketRows,
        `${files.length} file(s) attached in chat`
      );

      const mergedAddress = res.casePatch.address || caseState.address;
      const mergedHazards = res.casePatch.hazards || caseState.hazards;
      const prompt = `Uploaded ${files
        .map((f) => f.name)
        .join(", ")}. Corroborate open 311 hazards at ${mergedAddress} for [${mergedHazards.join(
        ", "
      )}] and re-check emergency stabilization funds.`;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: prompt,
        attachments: res.exhibits,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      const assistantId = `a-${Date.now() + 1}`;
      const assistantMsg: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        toolCalls: [],
        isStreaming: true,
      };

      const effectiveHazards =
        res.casePatch.hazards && res.casePatch.hazards.length > 0
          ? Array.from(new Set([...(caseState.hazards || []), ...res.casePatch.hazards]))
          : caseState.hazards;
      const effectiveIncome = res.casePatch.annual_income ?? caseState.annual_income;
      const effectiveHh = res.casePatch.household_size ?? caseState.household_size;
      const effectiveCase: CaseState = {
        ...caseState,
        ...res.casePatch,
        hazards: effectiveHazards,
        ami_percent: computeAmiFromIncome(effectiveIncome, effectiveHh),
        evidence_files: [...(caseState.evidence_files || []), ...res.exhibits],
      };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setIsRunning(true);
      try {
        if (mode === "adk-web") {
          await runAdkWebSse(prompt, assistantId, effectiveCase);
        } else {
          await runDemoWorkflow(prompt, assistantId, undefined, effectiveCase);
        }
      } catch {
        await runDemoWorkflow(prompt, assistantId, undefined, effectiveCase);
      } finally {
        setIsRunning(false);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not attach files");
    } finally {
      setIsUploadingInChat(false);
    }
  };

  const handleSend = async (
    rawPrompt?: string,
    voiceContext?: { meta: VoiceInstructionMeta; patchedCase?: CaseState }
  ) => {
    const text = (rawPrompt ?? input).trim();
    if (!text || isRunning) return;
    setInput("");
    setIsRunning(true);

    let effectiveCase = voiceContext?.patchedCase || caseState;
    if (!voiceContext) {
      const chatPatch = extractCasePatchFromChat(text);
      if (Object.keys(chatPatch).length > 0) {
        const nextIncome = chatPatch.annual_income ?? caseState.annual_income;
        const nextHh = chatPatch.household_size ?? caseState.household_size;
        effectiveCase = {
          ...caseState,
          ...chatPatch,
          hazards:
            chatPatch.hazards && chatPatch.hazards.length > 0
              ? chatPatch.hazards
              : caseState.hazards,
          ami_percent: computeAmiFromIncome(nextIncome, nextHh),
        };
        onChatCasePatch?.(chatPatch);
      }
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      voiceMeta: voiceContext?.meta,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    const assistantId = `a-${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      toolCalls: [],
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    try {
      if (mode === "adk-web") {
        await runAdkWebSse(text, assistantId, effectiveCase);
      } else {
        await runDemoWorkflow(
          text,
          assistantId,
          voiceContext?.meta.targetTools,
          effectiveCase
        );
      }
    } catch {
      // Seamless fallback to demo cards if local ADK server isn't started yet
      await runDemoWorkflow(
        text,
        assistantId,
        voiceContext?.meta.targetTools,
        effectiveCase
      );
    } finally {
      setIsRunning(false);
    }
  };

  const handleDispatchVoice = (payload: CompiledVoicePayload) => {
    let nextCase = caseState;
    if (Object.keys(payload.casePatch).length > 0) {
      onVoiceCasePatch(payload.casePatch);
      nextCase = {
        ...caseState,
        ...payload.casePatch,
        hazards:
          payload.casePatch.hazards && payload.casePatch.hazards.length > 0
            ? Array.from(new Set([...(caseState.hazards || []), ...payload.casePatch.hazards]))
            : caseState.hazards,
      };
    }

    if (mode === "ag-ui") {
      setAgUiVoicePrompt(payload.meta.agentInstruction);
    } else {
      void handleSend(payload.meta.agentInstruction, {
        meta: payload.meta,
        patchedCase: nextCase,
      });
    }
  };

  useEffect(() => {
    if (queuedPrompt && !isRunning) {
      onClearQueuedPrompt();
      const timer = setTimeout(() => {
        if (mode === "ag-ui") {
          setAgUiVoicePrompt(queuedPrompt);
        } else {
          void handleSend(queuedPrompt);
        }
      }, 0);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedPrompt, isRunning]);

  return (
    <section
      aria-label="Working Intake Conversation"
      className="flex flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-sm overflow-hidden min-h-[620px]"
    >
      {/* Conversation Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-[var(--accent-soft)] p-1.5 text-[var(--accent-primary)]">
            <Terminal className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Working Intake Conversation
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Rich tool cards stream inline as <code className="font-mono">root_agent</code> queries BigQuery
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVoiceOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
              voiceOpen
                ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
            }`}
          >
            <Mic className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            Voice (Gemini 3.8 Live)
          </button>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">
            <span
              className={`h-2 w-2 rounded-full ${
                mode === "adk-web"
                  ? "bg-emerald-500"
                  : mode === "ag-ui"
                  ? "bg-sky-500"
                  : "bg-amber-500"
              }`}
            />
            {mode === "adk-web"
              ? `Connected: adk web (${adkAppName})`
              : mode === "ag-ui"
              ? "Connected: CopilotKit AG-UI"
              : "Interactive Demo Engine"}
          </span>
        </div>
      </div>

      {/* Selected Case Information Banner (populated from left pane selection) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent-primary)]">
              <FolderKanban className="h-3.5 w-3.5" />
              {caseState.filing_record_id || "Selected Case"}
            </span>
            {caseState.reporting_quarter && (
              <span className="rounded-md bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                {caseState.reporting_quarter}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-primary)] truncate">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              {caseState.address}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                const promptToSend =
                  input.trim() ||
                  `Triage & enrich ${
                    caseState.filing_record_id
                      ? `filing ${caseState.filing_record_id}`
                      : "this case"
                  } at ${caseState.address} (Tract GEOID ${caseState.census_tract_geoid}, Hearing ${caseState.hearing_date}, Arrears $${caseState.arrears_amount.toLocaleString()}, Household ${caseState.household_size} at ${caseState.ami_percent}% AMI).${
                    caseState.tenant_description
                      ? ` Tenant statement: "${caseState.tenant_description}".`
                      : ""
                  } Corroborate open 311 hazards, match statutes and emergency stabilization funds, and draft the stabilization brief.`;
                if (mode === "ag-ui") {
                  setAgUiVoicePrompt(promptToSend);
                } else {
                  void handleSend(promptToSend);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1 text-xs font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Enrich with Agent
            </button>
            <button
              type="button"
              aria-label={caseSummaryExpanded ? "Collapse selected case info" : "Expand selected case info"}
              onClick={() => setCaseSummaryExpanded((v) => !v)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 text-[var(--text-muted)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
            >
              {caseSummaryExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {caseSummaryExpanded && (
          <div className="mt-2.5 space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--text-secondary)]">
              <span className="font-mono">
                <strong>Tract:</strong> {caseState.census_tract_geoid}
              </span>
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                <strong>Hearing:</strong> {caseState.hearing_date}
              </span>
              <span>
                <strong>Arrears:</strong> ${caseState.arrears_amount.toLocaleString()}
              </span>
              <span>
                <strong>Rent:</strong> ${caseState.monthly_rent.toLocaleString()}/mo
              </span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-bold text-[var(--accent-primary)]">
                HH {caseState.household_size} · {caseState.ami_percent}% AMI
              </span>
              {caseState.filing_record_id && (
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  NP {caseState.nonpayment_filings_count ?? 0} · Holdover{" "}
                  {caseState.holdover_or_no_fault_filings_count ?? 0} · Defaults{" "}
                  {caseState.default_judgments_count ?? 0}
                </span>
              )}
            </div>

            {caseState.tenant_description && (
              <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-2 text-xs leading-relaxed text-[var(--text-primary)]">
                <span className="font-semibold text-[var(--accent-primary)] mr-1">
                  Tenant Statement:
                </span>
                {caseState.tenant_description}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {caseState.hazards.map((hz) => (
                <span
                  key={hz}
                  className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:text-amber-200"
                >
                  {hz}
                </span>
              ))}
              {caseState.evidence_files && caseState.evidence_files.length > 0 && (
                <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {caseState.evidence_files.length} Evidence Exhibit(s) Attached
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Suggestion Chips (Always accessible per AGENTS.md §5.3) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-muted)]/40 px-4 py-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
          <Sparkles className="h-3 w-3 text-[var(--accent-primary)]" />
          Quick Intake Prompts
        </div>
        <div className="flex flex-wrap gap-1.5">
          {suggestionChips.map((chip, idx) => (
            <button
              key={idx}
              type="button"
              disabled={isRunning}
              onClick={() => handleSend(chip)}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-1 text-left text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>
      </div>

      {/* Mode Switch: Native CopilotChat when AG-UI server.py is selected, or ADK-Web SSE / Demo Stream */}
      {mode === "ag-ui" ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          {voiceOpen && (
            <VoiceInstructionBar
              caseState={caseState}
              isBusy={isRunning}
              onClose={() => setVoiceOpen(false)}
              onDispatchVoiceInstruction={handleDispatchVoice}
            />
          )}
          <AgUiCopilotChatSurface
            sessionKey={sessionId}
            caseState={caseState}
            onSyncCaseFromAgent={onSyncCaseFromAgent}
            onToolComplete={onToolComplete}
            editedMarkdown={editedMarkdown}
            onChangeMarkdown={onChangeMarkdown}
            queuedPrompt={agUiVoicePrompt}
            onClearQueuedPrompt={() => setAgUiVoicePrompt(null)}
          />
        </div>
      ) : (
        <>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                {msg.role === "assistant" && (
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                    <Bot className="h-4 w-4" />
                  </div>
                )}

                <div
                  className={`max-w-[92%] space-y-2 ${
                    msg.role === "user"
                      ? "rounded-2xl rounded-tr-sm bg-[var(--accent-primary)] px-4 py-2.5 text-sm text-white shadow-sm"
                      : "w-full"
                  }`}
                >
                  {msg.role === "user" ? (
                    <div className="space-y-2">
                      {msg.voiceMeta && (
                        <div className="rounded-lg bg-black/15 px-2.5 py-1.5 text-[11px] space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 font-bold">
                            <span className="inline-flex items-center gap-1">
                              <AudioLines className="h-3 w-3" />
                              {msg.voiceMeta.modelUsed}
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {msg.voiceMeta.targetTools.map((t) => (
                                <span
                                  key={t}
                                  className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px]"
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          </div>
                          <p className="opacity-90 italic">
                            Spoken: &ldquo;{msg.voiceMeta.transcript}&rdquo;
                          </p>
                        </div>
                      )}
                      <p className="leading-relaxed">{msg.content}</p>
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {msg.attachments.map((att) => (
                            <span
                              key={att.id}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2 py-1 text-[11px] font-semibold text-white"
                            >
                              {att.category === "photo" ? (
                                <Camera className="h-3 w-3" />
                              ) : att.category === "spreadsheet" ? (
                                <FileSpreadsheet className="h-3 w-3" />
                              ) : (
                                <FileText className="h-3 w-3" />
                              )}
                              {att.id}: {att.fileName}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {/* Inline Generative UI Tool Cards */}
                      {msg.toolCalls && msg.toolCalls.length > 0 && (
                        <div className="space-y-2">{msg.toolCalls.map(renderInlineTool)}</div>
                      )}

                      {msg.content && (
                        <div className="rounded-2xl rounded-tl-sm border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3 text-sm leading-relaxed text-[var(--text-primary)]">
                          <FormattedMarkdown content={msg.content} />
                        </div>
                      )}
                    </>
                  )}
                </div>

                {msg.role === "user" && (
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-muted)] text-[var(--text-secondary)]">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          {/* Expandable Gemini 3.8 Live Voice Instruction Panel */}
          {voiceOpen && (
            <VoiceInstructionBar
              caseState={caseState}
              isBusy={isRunning}
              onClose={() => setVoiceOpen(false)}
              onDispatchVoiceInstruction={handleDispatchVoice}
            />
          )}

          {/* Input Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3"
          >
            <div className="flex items-end gap-2">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setVoiceOpen((v) => !v)}
                title="Speak voice instructions (Gemini 3.8 Live Speech-to-Instruction)"
                aria-label="Toggle Gemini 3.8 Live voice input"
                className={`inline-flex items-center justify-center rounded-xl border p-2.5 transition focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] disabled:opacity-45 ${
                  voiceOpen
                    ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                }`}
              >
                <Mic className="h-4 w-4" />
              </button>
              <input
                ref={chatFileInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,.pdf,image/*,.json,.txt,.md"
                className="hidden"
                onChange={(e) => {
                  void handleChatFileAttach(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={isRunning || isUploadingInChat}
                onClick={() => chatFileInputRef.current?.click()}
                title="Attach Excel sheet, PDF court notice, or unit evidence photos"
                aria-label="Attach case files or evidence photos"
                className="inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-2.5 text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] disabled:opacity-45"
              >
                {isUploadingInChat ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>
              <label htmlFor="navigator-chat-input" className="sr-only">
                Message Tenant Stabilization Navigator
              </label>
              <textarea
                ref={composerRef}
                id="navigator-chat-input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="Select a case on the left to auto-fill details here, or type / speak instructions to enrich with agents..."
                className="flex-1 resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
              />
              <button
                type="submit"
                disabled={isRunning || !input.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
                Send
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
