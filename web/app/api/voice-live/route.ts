import { NextRequest, NextResponse } from "next/server";
import WebSocket from "ws";
import {
  anonymizeTenantLabel,
  coarsenTo100Block,
  extractCasePatchFromText,
} from "@/lib/intake-parser";
import { CaseState } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live";

interface VoiceLiveOutput {
  transcript: string;
  agentInstruction: string;
  targetTools: string[];
  casePatch: Partial<CaseState>;
  modelUsed: string;
}

const VALID_TOOLS = [
  "find_hazards",
  "match_statutes",
  "match_fund",
  "equity_audit",
  "hotspots",
  "draft_memo",
] as const;

function scrubTextPii(raw: string): string {
  return raw
    .replace(/\b(apt|apartment|unit|ste|suite|rm|room)\s*[:#]?\s*[a-z0-9-]+\b/gi, "[REDACTED UNIT]")
    .replace(/\bmy\s+name\s+is\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/gi, "my name is [REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
}

function inferTargetTools(text: string): string[] {
  const lower = text.toLowerCase();
  const tools = new Set<string>();

  if (
    /\b(hazard|311|heat|radiator|cold|mold|leak|breaker|sewage|pest|corroborat|violation)\b/.test(
      lower
    )
  ) {
    tools.add("find_hazards");
  }
  if (/\b(statute|law|code|ordinance|defense|warranty|rpapl|retaliat)\b/.test(lower)) {
    tools.add("match_statutes");
  }
  if (/\b(fund|relief|grant|ami|eligib|arrears|income|household|qualif|aid)\b/.test(lower)) {
    tools.add("match_fund");
  }
  if (/\b(equity|audit|demographic|silent distress|burden|tract)\b/.test(lower)) {
    tools.add("equity_audit");
  }
  if (/\b(hotspot|map|block|cluster|quarter|outreach)\b/.test(lower)) {
    tools.add("hotspots");
  }
  if (/\b(memo|brief|draft|pdf|packet|summary|attorney)\b/.test(lower)) {
    tools.add("draft_memo");
  }

  if (tools.size === 0) {
    tools.add("find_hazards");
    tools.add("match_fund");
  }
  return Array.from(tools);
}

function synthesizeInstructionFromTranscript(
  rawTranscript: string,
  caseState: Partial<CaseState>,
  modelTag: string
): VoiceLiveOutput {
  const cleanTranscript = scrubTextPii(rawTranscript);
  const { casePatch } = extractCasePatchFromText(cleanTranscript);
  const targetTools = inferTargetTools(cleanTranscript);

  const effectiveAddress = casePatch.address || caseState.address || "NYC Corridor";
  const effectiveHazards =
    casePatch.hazards && casePatch.hazards.length > 0
      ? casePatch.hazards
      : caseState.hazards || [];

  const actionClauses: string[] = [];
  if (targetTools.includes("find_hazards")) {
    actionClauses.push(
      `corroborate open residential 311 hazards near ${effectiveAddress}${
        effectiveHazards.length > 0 ? ` (${effectiveHazards.join(", ")})` : ""
      } and list filtered DECOY-* cases`
    );
  }
  if (targetTools.includes("match_statutes")) {
    actionClauses.push("match applicable NY habitability and rent-stay statutes");
  }
  if (targetTools.includes("match_fund")) {
    actionClauses.push("evaluate emergency stabilization fund eligibility against current AMI%");
  }
  if (targetTools.includes("hotspots")) {
    actionClauses.push("map rent-burdened open-hazard block clusters");
  }
  if (targetTools.includes("equity_audit")) {
    actionClauses.push("run the post-output corridor Equity Audit");
  }
  if (targetTools.includes("draft_memo")) {
    actionClauses.push("draft the Tenant Stabilization Intake Memo for PDF export");
  }

  const agentInstruction =
    actionClauses.length > 0
      ? `Paralegal voice instruction: ${
          actionClauses.join("; ").replace(/^./, (c) => c.toUpperCase())
        }.`
      : cleanTranscript;

  return {
    transcript: cleanTranscript,
    agentInstruction,
    targetTools,
    casePatch,
    modelUsed: modelTag,
  };
}

function sanitizeCasePatch(rawPatch: Record<string, unknown> | undefined): Partial<CaseState> {
  const patch: Partial<CaseState> = {};
  if (!rawPatch || typeof rawPatch !== "object") return patch;

  if (typeof rawPatch.tenant_alias === "string" && rawPatch.tenant_alias.trim()) {
    patch.tenant_alias = anonymizeTenantLabel(rawPatch.tenant_alias);
  }
  if (typeof rawPatch.address === "string" && rawPatch.address.trim()) {
    patch.address = coarsenTo100Block(rawPatch.address);
  }
  if (
    typeof rawPatch.census_tract_geoid === "string" &&
    /^\d{10,11}$/.test(rawPatch.census_tract_geoid.trim())
  ) {
    const g = rawPatch.census_tract_geoid.trim();
    patch.census_tract_geoid = g.length === 10 ? `0${g}` : g;
  }
  if (typeof rawPatch.hearing_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawPatch.hearing_date)) {
    patch.hearing_date = rawPatch.hearing_date;
  }
  if (typeof rawPatch.household_size === "number" && rawPatch.household_size >= 1) {
    patch.household_size = Math.min(12, Math.round(rawPatch.household_size));
  }
  if (typeof rawPatch.annual_income === "number" && rawPatch.annual_income >= 0) {
    patch.annual_income = Math.round(rawPatch.annual_income);
  }
  if (typeof rawPatch.monthly_rent === "number" && rawPatch.monthly_rent > 0) {
    patch.monthly_rent = Math.round(rawPatch.monthly_rent);
  }
  if (typeof rawPatch.arrears_amount === "number" && rawPatch.arrears_amount >= 0) {
    patch.arrears_amount = Math.round(rawPatch.arrears_amount);
  }
  if (Array.isArray(rawPatch.hazards)) {
    const cleanHazards = rawPatch.hazards
      .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
      .map((h) => h.trim());
    if (cleanHazards.length > 0) patch.hazards = cleanHazards;
  }

  return patch;
}

async function resolveLiveEndpoint(): Promise<{
  wsUrl: string;
  modelResource: string;
  headers: Record<string, string>;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (apiKey) {
    return {
      wsUrl: `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${apiKey}`,
      modelResource: `models/${DEFAULT_LIVE_MODEL}`,
      headers: {},
    };
  }

  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GOOGLE_CLOUD_LOCATION || "us-central1";
  let accessToken = process.env.GOOGLE_OAUTH_ACCESS_TOKEN || "";

  if (!accessToken && project) {
    try {
      const tokenRes = await fetch(
        "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
        {
          headers: { "Metadata-Flavor": "Google" },
          signal: AbortSignal.timeout(800),
        }
      );
      if (tokenRes.ok) {
        const data = (await tokenRes.json()) as { access_token?: string };
        accessToken = data.access_token || "";
      }
    } catch {
      accessToken = "";
    }
  }

  if (project && accessToken) {
    return {
      wsUrl: `wss://${location}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`,
      modelResource: `projects/${project}/locations/${location}/publishers/google/models/${DEFAULT_LIVE_MODEL}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    };
  }

  return null;
}

async function runGeminiLiveBidi(params: {
  pcmBase64: string;
  clientTranscriptHint?: string;
  caseState: Partial<CaseState>;
}): Promise<VoiceLiveOutput | null> {
  const endpoint = await resolveLiveEndpoint();
  if (!endpoint) return null;

  const systemText = `You are the voice-to-agent instruction compiler for the Tenant Stabilization Navigator.
Listen to the paralegal's 16kHz PCM audio command and output ONLY valid JSON (no markdown fences) with this exact schema:
{
  "transcript": "verbatim speech with exact apartment numbers and personal names redacted",
  "agent_instruction": "concise, actionable instruction telling the housing agent which data to fetch and analyze",
  "target_tools": ["subset of: find_hazards, match_statutes, match_fund, equity_audit, hotspots, draft_memo"],
  "case_patch": {
    "address": "100-block coarsened address or omit",
    "household_size": number or omit,
    "annual_income": number or omit,
    "monthly_rent": number or omit,
    "arrears_amount": number or omit,
    "hearing_date": "YYYY-MM-DD or omit",
    "hazards": ["optional array of hazard strings"]
  }
}`;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: VoiceLiveOutput | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      resolve(val);
    };

    const ws = new WebSocket(endpoint.wsUrl, { headers: endpoint.headers });
    const timer = setTimeout(() => finish(null), 12000);

    let inputTranscript = "";
    let modelText = "";
    let setupDone = false;

    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          setup: {
            model: endpoint.modelResource,
            generationConfig: {
              responseModalities: ["TEXT"],
              temperature: 0.1,
            },
            inputAudioTranscription: {},
            systemInstruction: {
              parts: [{ text: systemText }],
            },
          },
        })
      );
    });

    ws.on("message", (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;

        if (msg.setupComplete && !setupDone) {
          setupDone = true;
          // Stream 16kHz PCM audio chunks
          const rawPcm = params.pcmBase64;
          const chunkLen = 32768;
          for (let i = 0; i < rawPcm.length; i += chunkLen) {
            ws.send(
              JSON.stringify({
                realtimeInput: {
                  mediaChunks: [
                    {
                      mimeType: "audio/pcm;rate=16000",
                      data: rawPcm.slice(i, i + chunkLen),
                    },
                  ],
                },
              })
            );
          }

          ws.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: "user",
                    parts: [
                      {
                        text: `Current Case Context: ${JSON.stringify({
                          address: params.caseState.address,
                          household_size: params.caseState.household_size,
                          annual_income: params.caseState.annual_income,
                          ami_percent: params.caseState.ami_percent,
                          arrears_amount: params.caseState.arrears_amount,
                        })}${
                          params.clientTranscriptHint
                            ? `\nBrowser Audio Hint: ${params.clientTranscriptHint}`
                            : ""
                        }\nTranscribe the audio, redact PII, and return the JSON instruction for the housing agent.`,
                      },
                    ],
                  },
                ],
                turnComplete: true,
              },
            })
          );
          return;
        }

        const sc = msg.serverContent as Record<string, unknown> | undefined;
        if (sc) {
          const inTx = sc.inputTranscription as { text?: string } | undefined;
          if (inTx?.text) inputTranscript += inTx.text;

          const mt = sc.modelTurn as { parts?: Array<{ text?: string }> } | undefined;
          if (mt?.parts) {
            for (const p of mt.parts) {
              if (typeof p.text === "string") modelText += p.text;
            }
          }

          if (sc.turnComplete) {
            const cleanedJson = modelText
              .replace(/^```json\s*/i, "")
              .replace(/```$/i, "")
              .trim();
            try {
              const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
              const transcript = scrubTextPii(
                (typeof parsed.transcript === "string" && parsed.transcript) ||
                  inputTranscript ||
                  params.clientTranscriptHint ||
                  ""
              );
              const rawTools = Array.isArray(parsed.target_tools)
                ? parsed.target_tools.filter((t): t is string =>
                    VALID_TOOLS.includes(t as (typeof VALID_TOOLS)[number])
                  )
                : [];
              const targetTools =
                rawTools.length > 0 ? rawTools : inferTargetTools(transcript);

              const casePatch = sanitizeCasePatch(
                parsed.case_patch as Record<string, unknown> | undefined
              );

              const agentInstruction = scrubTextPii(
                typeof parsed.agent_instruction === "string" && parsed.agent_instruction
                  ? parsed.agent_instruction
                  : transcript
              );

              finish({
                transcript,
                agentInstruction,
                targetTools,
                casePatch,
                modelUsed: `${DEFAULT_LIVE_MODEL} (BidiGenerateContent)`,
              });
            } catch {
              const fallbackText =
                inputTranscript || params.clientTranscriptHint || modelText;
              if (fallbackText.trim()) {
                finish(
                  synthesizeInstructionFromTranscript(
                    fallbackText,
                    params.caseState,
                    `${DEFAULT_LIVE_MODEL} (Transcript + Compiler)`
                  )
                );
              } else {
                finish(null);
              }
            }
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on("error", () => finish(null));
    ws.on("close", () => {
      if (!settled) finish(null);
    });
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      pcmBase64?: string;
      sampleRate?: number;
      durationSec?: number;
      clientTranscriptHint?: string;
      caseState?: Partial<CaseState>;
    };

    const pcmBase64 = body.pcmBase64 || "";
    const clientHint = (body.clientTranscriptHint || "").trim();
    const caseState = body.caseState || {};

    if (!pcmBase64 && !clientHint) {
      return NextResponse.json(
        { ok: false, error: "No audio or speech transcript received." },
        { status: 400 }
      );
    }

    // 1) Try live WebSocket BidiGenerateContent on gemini-3.8-live
    const liveResult = pcmBase64
      ? await runGeminiLiveBidi({
          pcmBase64,
          clientTranscriptHint: clientHint,
          caseState,
        })
      : null;

    if (liveResult && liveResult.transcript) {
      return NextResponse.json({
        ok: true,
        ...liveResult,
      });
    }

    // 2) Graceful fallback when local ADC / Live API credentials aren't active
    if (clientHint) {
      const synthesized = synthesizeInstructionFromTranscript(
        clientHint,
        caseState,
        `${DEFAULT_LIVE_MODEL} (Local Speech + Instruction Compiler)`
      );
      return NextResponse.json({
        ok: true,
        ...synthesized,
      });
    }

    return NextResponse.json(
      {
        ok: false,
        error:
          "Could not transcribe speech. Check microphone access or set GEMINI_API_KEY / Vertex AI credentials for gemini-3.8-live, or use a Voice Simulation preset.",
      },
      { status: 422 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Voice Live API error",
      },
      { status: 500 }
    );
  }
}
