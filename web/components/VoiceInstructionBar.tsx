"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Loader2,
  Mic,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { CaseState, VoiceInstructionMeta } from "@/lib/types";
import {
  PcmVoiceRecorder,
  VOICE_SIMULATION_PRESETS,
  buildSimulatedPcmBase64,
  sendVoiceToGeminiLive,
} from "@/lib/voice-client";

export interface CompiledVoicePayload {
  casePatch: Partial<CaseState>;
  meta: VoiceInstructionMeta;
}

export function VoiceInstructionBar({
  caseState,
  isBusy,
  onClose,
  onDispatchVoiceInstruction,
}: {
  caseState: CaseState;
  isBusy: boolean;
  onClose: () => void;
  onDispatchVoiceInstruction: (payload: CompiledVoicePayload) => void;
}) {
  const recorderRef = useRef<PcmVoiceRecorder | null>(null);
  const [status, setStatus] = useState<"idle" | "recording" | "processing" | "review">("idle");
  const [autoDispatch, setAutoDispatch] = useState(true);
  const [interimText, setInterimText] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(12).fill(0.16));
  const [draftPayload, setDraftPayload] = useState<CompiledVoicePayload | null>(null);
  const [editableInstruction, setEditableInstruction] = useState("");

  useEffect(() => {
    if (status !== "recording") return;
    const meterTimer = window.setInterval(() => {
      if (recorderRef.current) {
        setLevels(recorderRef.current.getLevels());
      }
    }, 90);
    const clockTimer = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => {
      window.clearInterval(meterTimer);
      window.clearInterval(clockTimer);
    };
  }, [status]);

  // Clean up mic stream if component unmounts mid-recording
  useEffect(() => {
    return () => {
      if (recorderRef.current) {
        void recorderRef.current.stop().catch(() => {});
      }
    };
  }, []);

  const handleStartRecording = async () => {
    if (isBusy || status === "recording" || status === "processing") return;
    try {
      const rec = new PcmVoiceRecorder();
      recorderRef.current = rec;
      setInterimText("");
      setElapsedSec(0);
      setDraftPayload(null);
      await rec.start((liveText) => setInterimText(liveText));
      setStatus("recording");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Microphone access denied. Try a Voice Simulation preset below."
      );
      setStatus("idle");
    }
  };

  const finalizeAudio = async (
    pcmBase64: string,
    durationSec: number,
    hint: string
  ) => {
    setStatus("processing");
    try {
      const res = await sendVoiceToGeminiLive({
        pcmBase64,
        sampleRate: 16000,
        durationSec,
        clientTranscriptHint: hint,
        caseState,
      });

      const payload: CompiledVoicePayload = {
        casePatch: res.casePatch || {},
        meta: {
          transcript: res.transcript,
          agentInstruction: res.agentInstruction,
          targetTools: res.targetTools,
          modelUsed: res.modelUsed,
          casePatchApplied: Object.keys(res.casePatch || {}),
          durationSec,
        },
      };

      if (autoDispatch) {
        onDispatchVoiceInstruction(payload);
        setStatus("idle");
        setInterimText("");
        onClose();
      } else {
        setDraftPayload(payload);
        setEditableInstruction(res.agentInstruction);
        setStatus("review");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Voice transcription failed");
      setStatus("idle");
    }
  };

  const handleStopAndGenerate = async () => {
    if (!recorderRef.current) return;
    const { pcmBase64, durationSec, clientTranscriptHint } = await recorderRef.current.stop();
    recorderRef.current = null;
    await finalizeAudio(pcmBase64, durationSec, clientTranscriptHint || interimText);
  };

  const handleCancelRecording = async () => {
    if (recorderRef.current) {
      await recorderRef.current.stop().catch(() => {});
      recorderRef.current = null;
    }
    setStatus("idle");
    setInterimText("");
    setDraftPayload(null);
    onClose();
  };

  const handleSimulatePreset = async (spokenText: string) => {
    if (isBusy || status === "processing") return;
    setInterimText(spokenText);
    const pcmBase64 = buildSimulatedPcmBase64(450);
    await finalizeAudio(pcmBase64, 2.4, spokenText);
  };

  const handleSendReviewed = () => {
    if (!draftPayload) return;
    onDispatchVoiceInstruction({
      ...draftPayload,
      meta: {
        ...draftPayload.meta,
        agentInstruction: editableInstruction.trim() || draftPayload.meta.agentInstruction,
      },
    });
    setDraftPayload(null);
    setStatus("idle");
    onClose();
  };

  return (
    <div
      role="region"
      aria-label="Gemini 3.8 Live Voice Instruction Panel"
      className="border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 space-y-2.5"
    >
      {/* Top Status & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent-primary)]">
            <AudioLines className="h-3.5 w-3.5" />
            gemini-3.8-live · 16kHz PCM
          </span>
          {status === "recording" && (
            <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-rose-600 dark:text-rose-400">
              <span className="h-2 w-2 animate-ping rounded-full bg-rose-500" />
              REC {elapsedSec}s
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={autoDispatch}
              onChange={(e) => setAutoDispatch(e.target.checked)}
              className="rounded accent-[var(--accent-primary)]"
            />
            Auto-dispatch to agent
          </label>
          <button
            type="button"
            aria-label="Close voice instruction panel"
            onClick={() => void handleCancelRecording()}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Idle / Recording / Processing Body */}
      {status === "idle" && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleStartRecording()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-45"
          >
            <Mic className="h-4 w-4" />
            Start Speaking
          </button>
          <span className="text-xs text-[var(--text-muted)]">
            Speak naturally (e.g., address, income, hazards, and which records to pull) or test without a mic:
          </span>
        </div>
      )}

      {status === "recording" && (
        <div className="space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/5 p-3">
          <div className="flex items-center justify-between gap-3">
            {/* Live 12-Bar Audio Level Meter */}
            <div className="flex h-7 items-end gap-1" aria-hidden="true">
              {levels.map((lvl, i) => (
                <span
                  key={i}
                  className="w-1.5 rounded-full bg-[var(--accent-primary)] transition-all duration-75"
                  style={{ height: `${Math.max(18, Math.round(lvl * 100))}%` }}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCancelRecording()}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleStopAndGenerate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-rose-700"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop &amp; Generate Instruction
              </button>
            </div>
          </div>

          <p className="text-xs text-[var(--text-secondary)] italic min-h-[1.25rem]">
            {interimText || "Listening via 16kHz PCM stream — speak your instructions now..."}
          </p>
        </div>
      )}

      {status === "processing" && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-xs font-semibold text-[var(--accent-primary)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Streaming to gemini-3.8-live &amp; compiling PII-scrubbed agent instruction...
        </div>
      )}

      {status === "review" && draftPayload && (
        <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[var(--text-primary)]">
              Compiled Agent Instruction ({draftPayload.meta.modelUsed})
            </span>
            <div className="flex flex-wrap gap-1">
              {draftPayload.meta.targetTools.map((t) => (
                <span
                  key={t}
                  className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-primary)]"
                >
                  {t}
                </span>
              ))}
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-muted)]">
            <strong>Heard (PII-scrubbed):</strong> &ldquo;{draftPayload.meta.transcript}&rdquo;
          </p>

          <textarea
            value={editableInstruction}
            onChange={(e) => setEditableInstruction(e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-2 text-xs text-[var(--text-primary)]"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDraftPayload(null);
                setStatus("idle");
              }}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)]"
            >
              Re-record
            </button>
            <button
              type="button"
              onClick={handleSendReviewed}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-bold text-white"
            >
              <Send className="h-3.5 w-3.5" />
              Send Instruction to Agent
            </button>
          </div>
        </div>
      )}

      {/* Mic-free Simulation Presets */}
      {(status === "idle" || status === "review") && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] mr-1">
            <Sparkles className="h-3 w-3 text-[var(--accent-primary)]" />
            No mic? Test voice flow:
          </span>
          {VOICE_SIMULATION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={isBusy}
              onClick={() => void handleSimulatePreset(preset.spokenText)}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:opacity-45"
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
