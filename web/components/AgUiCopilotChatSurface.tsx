"use client";

import React, { useEffect } from "react";
import {
  CopilotKit,
  useCoAgent,
  useCopilotAction,
  useCopilotChatInternal,
} from "@copilotkit/react-core";
import { CopilotChat } from "@copilotkit/react-ui";
import "@copilotkit/react-ui/styles.css";
import {
  BriefChecklistState,
  CaseState,
  DraftMemoResult,
  EquityAuditResult,
  FindHazardsResult,
  HotspotsResult,
  MatchFundResult,
  MatchStatutesResult,
} from "@/lib/types";
import {
  EquityAuditToolCard,
  FundsToolCard,
  HazardsToolCard,
  HotspotsToolCard,
  MemoToolCard,
  StatutesToolCard,
  ToolSkeletonCard,
} from "./ToolCards";

function CoAgentToolRenderers({
  caseState,
  onSyncCaseFromAgent,
  onToolComplete,
  editedMarkdown,
  onChangeMarkdown,
  queuedPrompt,
  onClearQueuedPrompt,
}: {
  caseState: CaseState;
  onSyncCaseFromAgent: (next: CaseState) => void;
  onToolComplete: (name: keyof BriefChecklistState, payload: unknown) => void;
  editedMarkdown: string;
  onChangeMarkdown: (val: string) => void;
  queuedPrompt?: string | null;
  onClearQueuedPrompt?: () => void;
}) {
  const { state, setState } = useCoAgent<{ case: CaseState }>({
    name: "navigator",
    initialState: { case: caseState },
  });
  const { sendMessage, isLoading } = useCopilotChatInternal();

  // Forward voice instructions / checklist prompts into CopilotKit AG-UI chat
  useEffect(() => {
    if (queuedPrompt && !isLoading) {
      onClearQueuedPrompt?.();
      void sendMessage({
        id: `prompt-${Date.now()}`,
        role: "user",
        content: queuedPrompt,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedPrompt, isLoading]);

  // Push local Case File edits into CopilotKit shared agent state
  useEffect(() => {
    setState({ case: caseState });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseState]);

  // Pull agent-initiated updates back to UI if present
  useEffect(() => {
    if (state?.case && state.case.address && state.case.ami_percent !== caseState.ami_percent) {
      onSyncCaseFromAgent(state.case);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.case]);

  useCopilotAction({
    name: "find_hazards",
    available: "disabled",
    render: ({ status, result }) => {
      if (status !== "complete" || !result) {
        return <ToolSkeletonCard toolName="find_hazards" />;
      }
      onToolComplete("hazards", result);
      return <HazardsToolCard data={result as FindHazardsResult} />;
    },
  });

  useCopilotAction({
    name: "match_statutes",
    available: "disabled",
    render: ({ status, result }) => {
      if (status !== "complete" || !result) {
        return <ToolSkeletonCard toolName="match_statutes" />;
      }
      onToolComplete("statutes", result);
      return <StatutesToolCard data={result as MatchStatutesResult} />;
    },
  });

  useCopilotAction({
    name: "match_fund",
    available: "disabled",
    render: ({ status, result }) => {
      if (status !== "complete" || !result) {
        return <ToolSkeletonCard toolName="match_fund" />;
      }
      onToolComplete("funds", result);
      return <FundsToolCard data={result as MatchFundResult} />;
    },
  });

  useCopilotAction({
    name: "equity_audit",
    available: "disabled",
    render: ({ status, result }) => {
      if (status !== "complete" || !result) {
        return <ToolSkeletonCard toolName="equity_audit" />;
      }
      onToolComplete("equity", result);
      return <EquityAuditToolCard data={result as EquityAuditResult} />;
    },
  });

  useCopilotAction({
    name: "hotspots",
    available: "disabled",
    render: ({ status, result }) => {
      if (status !== "complete" || !result) {
        return <ToolSkeletonCard toolName="hotspots" />;
      }
      onToolComplete("hotspots", result);
      return <HotspotsToolCard data={result as HotspotsResult} />;
    },
  });

  useCopilotAction({
    name: "draft_memo",
    available: "disabled",
    render: ({ status, result }) => {
      if (status !== "complete" || !result) {
        return <ToolSkeletonCard toolName="draft_memo" />;
      }
      onToolComplete("memo", result);
      return (
        <MemoToolCard
          data={result as DraftMemoResult}
          caseState={caseState}
          editedMarkdown={editedMarkdown}
          onChangeMarkdown={onChangeMarkdown}
        />
      );
    },
  });

  return null;
}

export function AgUiCopilotChatSurface({
  sessionKey,
  caseState,
  onSyncCaseFromAgent,
  onToolComplete,
  editedMarkdown,
  onChangeMarkdown,
  queuedPrompt,
  onClearQueuedPrompt,
}: {
  sessionKey?: string;
  caseState: CaseState;
  onSyncCaseFromAgent: (next: CaseState) => void;
  onToolComplete: (name: keyof BriefChecklistState, payload: unknown) => void;
  editedMarkdown: string;
  onChangeMarkdown: (val: string) => void;
  queuedPrompt?: string | null;
  onClearQueuedPrompt?: () => void;
}) {
  return (
    <CopilotKit key={sessionKey} runtimeUrl="/api/copilotkit" agent="navigator">
      <CoAgentToolRenderers
        caseState={caseState}
        onSyncCaseFromAgent={onSyncCaseFromAgent}
        onToolComplete={onToolComplete}
        editedMarkdown={editedMarkdown}
        onChangeMarkdown={onChangeMarkdown}
        queuedPrompt={queuedPrompt}
        onClearQueuedPrompt={onClearQueuedPrompt}
      />
      <div className="flex-1 overflow-hidden rounded-b-2xl">
        <CopilotChat
          className="h-full"
          labels={{
            title: "Tenant Stabilization Navigator (AG-UI Live)",
            initial:
              "Ready for Right-to-Counsel intake. Describe the tenant's notice, block address, and unit conditions—or pick a quick triage prompt.",
            placeholder:
              "Ask about 100-block open hazards, statutory defenses, relief funds, or draft the intake memo...",
          }}
        />
      </div>
    </CopilotKit>
  );
}
