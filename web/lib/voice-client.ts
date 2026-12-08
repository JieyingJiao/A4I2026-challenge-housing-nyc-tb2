"use client";

import { CaseState } from "./types";

export interface VoiceLiveApiResponse {
  ok: boolean;
  transcript: string;
  agentInstruction: string;
  targetTools: string[];
  casePatch: Partial<CaseState>;
  modelUsed: string;
  error?: string;
}

export interface VoiceSimulationPreset {
  id: string;
  label: string;
  spokenText: string;
}

export const VOICE_SIMULATION_PRESETS: VoiceSimulationPreset[] = [
  {
    id: "heat-leak",
    label: "Simulate: Heat & Leak",
    spokenText:
      "Tenant at 418 East 148th Street has a Monday nonpayment hearing, freezing radiators, and water dripping near the breaker box—pull open 311 hazards and NY habitability statutes.",
  },
  {
    id: "income-funds",
    label: "Simulate: Income & Funds",
    spokenText:
      "Update this case to a household of 4 earning $36,500 a year with $4,200 in arrears, and check which emergency stabilization funds they qualify for.",
  },
  {
    id: "hotspots-memo",
    label: "Simulate: Hotspots & Memo",
    spokenText:
      "Map the rent-burdened blocks with the heaviest open hazards this quarter, run the corridor equity audit, and draft the intake memo.",
  },
];

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function downsampleTo16kPcm16(input: Float32Array, inputRate: number): Int16Array {
  const targetRate = 16000;
  if (inputRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < out.length) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Captures mono 16kHz 16-bit PCM audio from the user's microphone alongside
 * live frequency levels and optional browser speech-recognition interim captions.
 */
export class PcmVoiceRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private recognition: SpeechRecognitionLike | null = null;
  private finalHint = "";
  private latestHint = "";
  private startedAt = 0;

  async start(onInterimTranscript?: (text: string) => void): Promise<void> {
    if (!navigator?.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }

    this.chunks = [];
    this.finalHint = "";
    this.latestHint = "";
    this.startedAt = Date.now();

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioCtx();
    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 64;

    this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (ev) => {
      const channelData = ev.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(channelData));
    };

    this.source.connect(this.analyser);
    this.analyser.connect(this.processor);
    this.processor.connect(this.audioCtx.destination);

    // Optional real-time interim captions via Web Speech API (if supported)
    try {
      const win = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (SpeechRec) {
        const rec = new SpeechRec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = "en-US";
        rec.onresult = (ev) => {
          let interim = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const text = ev.results[i][0]?.transcript || "";
            if (ev.results[i].isFinal) {
              this.finalHint += (this.finalHint ? " " : "") + text.trim();
            } else {
              interim += text;
            }
          }
          this.latestHint = [this.finalHint, interim.trim()].filter(Boolean).join(" ").trim();
          if (onInterimTranscript) {
            onInterimTranscript(this.latestHint);
          }
        };
        rec.onerror = () => {
          // Non-fatal: Gemini 3.8 Live still processes the raw 16kHz PCM audio
        };
        rec.start();
        this.recognition = rec;
      }
    } catch {
      // Non-fatal
    }
  }

  getLevels(): number[] {
    const bars = 12;
    if (!this.analyser) return Array(bars).fill(0.15);
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    const step = Math.max(1, Math.floor(data.length / bars));
    const levels: number[] = [];
    for (let i = 0; i < bars; i++) {
      const val = data[Math.min(data.length - 1, i * step)] / 255;
      levels.push(Math.max(0.14, Math.min(1, val)));
    }
    return levels;
  }

  async stop(): Promise<{
    pcmBase64: string;
    sampleRate: number;
    durationSec: number;
    clientTranscriptHint: string;
  }> {
    const durationSec = Math.max(0.5, Number(((Date.now() - this.startedAt) / 1000).toFixed(1)));
    const inputRate = this.audioCtx?.sampleRate || 16000;

    try {
      this.recognition?.stop();
    } catch {
      // ignore
    }
    this.recognition = null;

    this.processor?.disconnect();
    this.analyser?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.audioCtx && this.audioCtx.state !== "closed") {
      await this.audioCtx.close().catch(() => {});
    }

    const totalLen = this.chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of this.chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    const pcm16 = downsampleTo16kPcm16(merged, inputRate);
    const pcmBase64 = int16ToBase64(pcm16);

    this.chunks = [];
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.processor = null;
    this.source = null;

    return {
      pcmBase64,
      sampleRate: 16000,
      durationSec,
      clientTranscriptHint: (this.latestHint || this.finalHint).trim(),
    };
  }
}

export function buildSimulatedPcmBase64(durationMs = 400): string {
  const sampleRate = 16000;
  const len = Math.round((sampleRate * durationMs) / 1000);
  const pcm = new Int16Array(len);
  // Subtle low-amplitude sine tone so payload is valid 16kHz PCM16
  for (let i = 0; i < len; i++) {
    pcm[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 280);
  }
  return int16ToBase64(pcm);
}

export async function sendVoiceToGeminiLive(payload: {
  pcmBase64: string;
  sampleRate: number;
  durationSec: number;
  clientTranscriptHint?: string;
  caseState: CaseState;
}): Promise<VoiceLiveApiResponse> {
  const res = await fetch("/api/voice-live", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as VoiceLiveApiResponse;
  if (!res.ok || !json.ok) {
    throw new Error(json.error || "Gemini 3.8 Live voice processing failed");
  }
  return json;
}
