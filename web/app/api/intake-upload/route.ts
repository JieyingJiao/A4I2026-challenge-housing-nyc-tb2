import { NextRequest, NextResponse } from "next/server";
import {
  analyzePhotoMetadataFallback,
  anonymizeTenantLabel,
  coarsenTo100Block,
  extractCasePatchFromText,
  extractTextFromPdfBuffer,
  parseSpreadsheetBuffer,
} from "@/lib/intake-parser";
import { CaseState, DocketRowOption, EvidenceCategory, EvidenceExhibit } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface GeminiExtractionResult {
  casePatch: Partial<CaseState>;
  summary: string;
  detectedHazards: string[];
}

async function tryGeminiMultimodalExtract(
  fileName: string,
  mimeType: string,
  base64Data: string
): Promise<GeminiExtractionResult | null> {
  const prompt = `You are a legal-aid housing intake parser. Extract structured tenant stabilization details from this uploaded exhibit (${fileName}).
STRICT PRIVACY RULE:
- Coarsen any street address to the 100-block (e.g. "418 E 148th St Apt 4B" -> "400 Block E 148th St, Bronx, NY") and NEVER output apartment/unit numbers.
- NEVER output personal names; convert any tenant name to an anonymized alias like "Household Intake (Redacted PII)" or preserve "Case #...".
Return valid JSON matching this schema:
{
  "tenant_alias": string | null,
  "address": string | null,
  "census_tract_geoid": string | null,
  "hearing_date": "YYYY-MM-DD" | null,
  "household_size": number | null,
  "annual_income": number | null,
  "monthly_rent": number | null,
  "arrears_amount": number | null,
  "hazards": string[],
  "exhibit_summary": string
}`;

  const payload = {
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt },
          { inlineData: { mimeType, data: base64Data } },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.1,
    },
  };

  try {
    let url = "";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

    if (apiKey) {
      url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
    } else if (process.env.GOOGLE_CLOUD_PROJECT) {
      // Cloud Run ADC token via GCE metadata server (fast timeout so local dev never stalls)
      const tokenRes = await fetch(
        "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
        {
          headers: { "Metadata-Flavor": "Google" },
          signal: AbortSignal.timeout(800),
        }
      );
      if (!tokenRes.ok) return null;
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) return null;

      const project = process.env.GOOGLE_CLOUD_PROJECT;
      const location = process.env.GOOGLE_CLOUD_LOCATION || "us-central1";
      url = `https://${location}-aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google/models/gemini-2.0-flash:generateContent`;
      headers.Authorization = `Bearer ${tokenData.access_token}`;
    } else {
      return null;
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) return null;
    const json = await res.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;

    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const patch: Partial<CaseState> = {};
    if (typeof parsed.tenant_alias === "string" && parsed.tenant_alias) {
      patch.tenant_alias = anonymizeTenantLabel(parsed.tenant_alias);
    }
    if (typeof parsed.address === "string" && parsed.address) {
      patch.address = coarsenTo100Block(parsed.address);
    }
    if (typeof parsed.census_tract_geoid === "string" && /^\d{10,11}$/.test(parsed.census_tract_geoid)) {
      patch.census_tract_geoid =
        parsed.census_tract_geoid.length === 10
          ? `0${parsed.census_tract_geoid}`
          : parsed.census_tract_geoid;
    }
    if (typeof parsed.hearing_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.hearing_date)) {
      patch.hearing_date = parsed.hearing_date;
    }
    if (typeof parsed.household_size === "number" && parsed.household_size >= 1) {
      patch.household_size = Math.round(parsed.household_size);
    }
    if (typeof parsed.annual_income === "number" && parsed.annual_income >= 0) {
      patch.annual_income = Math.round(parsed.annual_income);
    }
    if (typeof parsed.monthly_rent === "number" && parsed.monthly_rent > 0) {
      patch.monthly_rent = Math.round(parsed.monthly_rent);
    }
    if (typeof parsed.arrears_amount === "number" && parsed.arrears_amount >= 0) {
      patch.arrears_amount = Math.round(parsed.arrears_amount);
    }
    const hazards = Array.isArray(parsed.hazards)
      ? parsed.hazards.filter((h): h is string => typeof h === "string" && h.trim().length > 0)
      : [];
    if (hazards.length > 0) {
      patch.hazards = hazards;
    }

    return {
      casePatch: patch,
      summary:
        typeof parsed.exhibit_summary === "string" && parsed.exhibit_summary
          ? parsed.exhibit_summary
          : "Multimodal Gemini extraction completed (PII redacted to 100-block).",
      detectedHazards: hazards,
    };
  } catch {
    return null;
  }
}

function classifyCategory(fileName: string, mimeType: string): EvidenceCategory {
  const lower = fileName.toLowerCase();
  if (mimeType.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic)$/i.test(lower)) {
    return "photo";
  }
  if (mimeType === "application/pdf" || lower.endsWith(".pdf")) {
    return "pdf";
  }
  if (/\.(xlsx|xls|csv)$/i.test(lower) || mimeType.includes("spreadsheet") || mimeType.includes("csv")) {
    return "spreadsheet";
  }
  return "document";
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const files = formData.getAll("files").filter((f): f is File => f instanceof File);
    const thumbsRaw = formData.get("thumbnails");
    let thumbnails: Record<string, string> = {};
    if (typeof thumbsRaw === "string") {
      try {
        thumbnails = JSON.parse(thumbsRaw) as Record<string, string>;
      } catch {
        thumbnails = {};
      }
    }

    const existingCountRaw = Number(formData.get("existingCount") || 0);
    let exhibitCounter = Number.isFinite(existingCountRaw) ? existingCountRaw : 0;

    if (files.length === 0) {
      return NextResponse.json({ ok: false, error: "No files received" }, { status: 400 });
    }

    const mergedPatch: Partial<CaseState> = {};
    const allHazards = new Set<string>();
    const exhibits: EvidenceExhibit[] = [];
    const docketRows: DocketRowOption[] = [];
    let usedGemini = false;

    for (const file of files) {
      exhibitCounter += 1;
      const exhibitId = `EX-${String(exhibitCounter).padStart(2, "0")}`;
      const buf = Buffer.from(await file.arrayBuffer());
      const category = classifyCategory(file.name, file.type);

      let filePatch: Partial<CaseState> = {};
      let summary = "";
      let detectedHazards: string[] = [];

      if (category === "spreadsheet") {
        const parsed = parseSpreadsheetBuffer(buf);
        filePatch = parsed.casePatch;
        summary = parsed.summary;
        detectedHazards = parsed.detectedHazards;
        docketRows.push(...parsed.docketRows);
      } else if (category === "pdf") {
        const geminiResult =
          buf.byteLength <= 6 * 1024 * 1024
            ? await tryGeminiMultimodalExtract(
                file.name,
                "application/pdf",
                buf.toString("base64")
              )
            : null;
        if (geminiResult) {
          usedGemini = true;
          filePatch = geminiResult.casePatch;
          summary = geminiResult.summary;
          detectedHazards = geminiResult.detectedHazards;
        } else {
          const text = extractTextFromPdfBuffer(buf);
          const parsed = extractCasePatchFromText(text);
          filePatch = parsed.casePatch;
          summary = parsed.summary;
          detectedHazards = parsed.detectedHazards;
        }
      } else if (category === "photo") {
        const mime = file.type || "image/jpeg";
        const geminiResult =
          buf.byteLength <= 6 * 1024 * 1024
            ? await tryGeminiMultimodalExtract(file.name, mime, buf.toString("base64"))
            : null;
        if (geminiResult) {
          usedGemini = true;
          filePatch = geminiResult.casePatch;
          summary = geminiResult.summary;
          detectedHazards = geminiResult.detectedHazards;
        } else {
          const fb = analyzePhotoMetadataFallback(file.name);
          summary = fb.summary;
          detectedHazards = fb.detectedHazards;
          if (detectedHazards.length > 0) {
            filePatch.hazards = detectedHazards;
          }
        }
      } else {
        const rawText = buf.toString("utf-8");
        if (file.name.toLowerCase().endsWith(".json")) {
          try {
            const jsonObj = JSON.parse(rawText) as Record<string, unknown>;
            const { casePatch, summary: textSum, detectedHazards: hz } = extractCasePatchFromText(
              JSON.stringify(jsonObj)
            );
            filePatch = casePatch;
            if (typeof jsonObj.address === "string") {
              filePatch.address = coarsenTo100Block(jsonObj.address);
            }
            if (typeof jsonObj.annual_income === "number") {
              filePatch.annual_income = Math.round(jsonObj.annual_income);
            }
            if (typeof jsonObj.household_size === "number") {
              filePatch.household_size = Math.round(jsonObj.household_size);
            }
            if (typeof jsonObj.arrears_amount === "number") {
              filePatch.arrears_amount = Math.round(jsonObj.arrears_amount);
            }
            if (typeof jsonObj.monthly_rent === "number") {
              filePatch.monthly_rent = Math.round(jsonObj.monthly_rent);
            }
            if (typeof jsonObj.hearing_date === "string") {
              filePatch.hearing_date = jsonObj.hearing_date;
            }
            if (typeof jsonObj.census_tract_geoid === "string") {
              filePatch.census_tract_geoid = jsonObj.census_tract_geoid;
            }
            if (Array.isArray(jsonObj.hazards)) {
              filePatch.hazards = jsonObj.hazards.map(String);
            }
            summary = textSum;
            detectedHazards = filePatch.hazards || hz;
          } catch {
            const parsed = extractCasePatchFromText(rawText);
            filePatch = parsed.casePatch;
            summary = parsed.summary;
            detectedHazards = parsed.detectedHazards;
          }
        } else {
          const parsed = extractCasePatchFromText(rawText);
          filePatch = parsed.casePatch;
          summary = parsed.summary;
          detectedHazards = parsed.detectedHazards;
        }
      }

      if (filePatch.hazards) {
        for (const h of filePatch.hazards) allHazards.add(h);
      }
      for (const h of detectedHazards) allHazards.add(h);

      Object.assign(mergedPatch, filePatch);

      exhibits.push({
        id: exhibitId,
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        category,
        sizeBytes: file.size,
        uploadedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        extractedSummary: summary,
        detectedHazards,
        previewDataUrl: thumbnails[file.name],
        piiScrubbed: true,
      });
    }

    if (allHazards.size > 0) {
      mergedPatch.hazards = Array.from(allHazards);
    }

    return NextResponse.json({
      ok: true,
      casePatch: mergedPatch,
      exhibits,
      docketRows,
      updatedFields: Object.keys(mergedPatch),
      engine: usedGemini ? "gemini-multimodal+parser" : "deterministic-parser",
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to process uploaded case files",
      },
      { status: 500 }
    );
  }
}
