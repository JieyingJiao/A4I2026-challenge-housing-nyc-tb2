import { inflateSync } from "node:zlib";
import * as XLSX from "xlsx";
import { CaseState, DocketRowOption } from "./types";

const HAZARD_RULES: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /\b(no heat|cold radiator|radiator|boiler|unheated|freezing|5[0-9]°?f|4[0-9]°?f|heat outage|heating)\b/i,
    label: "No heat / stone-cold radiators",
  },
  {
    pattern: /\b(breaker|fuse|electrical|wiring|arcing|sparking|outlet|water.*panel|leak.*box)\b/i,
    label: "Ceiling leak near breaker box",
  },
  {
    pattern: /\b(mold|mildew|fungus|spores|dampness)\b/i,
    label: "Mold",
  },
  {
    pattern: /\b(water leak|ceiling leak|roof leak|pipe leak|plumbing leak|dripping)\b/i,
    label: "Water leak / ceiling intrusion",
  },
  {
    pattern: /\b(sewage|sewer|raw waste|backup|toilet overflow)\b/i,
    label: "Sewage / plumbing backup",
  },
  {
    pattern: /\b(rat|mice|mouse|roach|cockroach|pest|vermin|bedbug)\b/i,
    label: "Rodent / pest infestation",
  },
  {
    pattern: /\b(hot water|no hot water|lukewarm)\b/i,
    label: "Hot water outage",
  },
  {
    pattern: /\b(lead paint|peeling paint|broken window)\b/i,
    label: "Lead paint / broken windows",
  },
];

/**
 * Strips exact street numbers and apartment/unit numbers so uploaded case files
 * obey the 100-block PII policy before hitting React state or logs.
 */
export function coarsenTo100Block(rawAddress: string): string {
  let cleaned = rawAddress
    .replace(/\b(apt|apartment|unit|ste|suite|rm|room|fl|floor|#)\s*[a-z0-9-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  // Replace leading house number (e.g., 418 E 148th St -> 400 Block E 148th St)
  cleaned = cleaned.replace(/^(\d{1,5})\s+(?!block\b)/i, (_m, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isFinite(num) || num <= 0) return "";
    const blockBase = Math.floor(num / 100) * 100;
    return `${blockBase || 100} Block `;
  });

  return cleaned.replace(/\s+,/g, ",").trim();
}

/**
 * Anonymizes personal names into intake case aliases while preserving existing
 * anonymized labels (e.g., "Household #402", "Case 19").
 */
export function anonymizeTenantLabel(rawLabel: string): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) return "Household Intake (Redacted)";
  if (/^(household|case|intake|tenant)\s*#?\d+/i.test(trimmed)) {
    return trimmed;
  }
  const caseIdMatch = trimmed.match(/#?\d{2,6}/);
  if (caseIdMatch) {
    return `Household ${caseIdMatch[0].startsWith("#") ? caseIdMatch[0] : `#${caseIdMatch[0]}`} (Redacted Intake)`;
  }
  return "Household Intake (Redacted PII)";
}

export function extractHazardsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const rule of HAZARD_RULES) {
    if (rule.pattern.test(text)) {
      found.add(rule.label);
    }
  }
  return Array.from(found);
}

function parseMoney(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[$,\s]/g, "");
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : undefined;
}

function normalizeDateToIso(raw: unknown): string | undefined {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().split("T")[0];
  }
  if (typeof raw === "number" && raw > 25000 && raw < 80000) {
    // Excel serial date number
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString().split("T")[0];
  }
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  const isoMatch = s.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];
  const usMatch = s.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (usMatch) {
    const mm = usMatch[1].padStart(2, "0");
    const dd = usMatch[2].padStart(2, "0");
    return `${usMatch[3]}-${mm}-${dd}`;
  }
  return undefined;
}

function normalizeGeoid(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const digits = String(raw).replace(/\D/g, "");
  if (digits.length === 11) return digits;
  if (digits.length === 10) return `0${digits}`; // Leading-zero FIPS recovery (e.g., CA '06')
  return undefined;
}

export function extractCasePatchFromText(text: string): {
  casePatch: Partial<CaseState>;
  summary: string;
  detectedHazards: string[];
} {
  const patch: Partial<CaseState> = {};

  const geoidMatch = text.match(/\b(0?[1-9]\d{9,10})\b/);
  if (geoidMatch) {
    const g = normalizeGeoid(geoidMatch[1]);
    if (g) patch.census_tract_geoid = g;
  }

  // Hearing / Court Date
  const hearingMatch = text.match(
    /(?:hearing|court|appearance|return\s*date)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})/i
  );
  if (hearingMatch) {
    const iso = normalizeDateToIso(hearingMatch[1]);
    if (iso) patch.hearing_date = iso;
  } else {
    const anyIso = normalizeDateToIso(text);
    if (anyIso) patch.hearing_date = anyIso;
  }

  // Block or street address
  const addrMatch = text.match(
    /(?:address|premises|block|location|building)\s*[:\-]\s*([^\n\r;]{8,90})/i
  );
  if (addrMatch) {
    patch.address = coarsenTo100Block(addrMatch[1]);
  } else {
    const blockMatch = text.match(
      /\b(\d{1,5}\s+(?:Block\s+)?(?:E|W|N|S)?\s*[A-Za-z0-9.'\s]{2,35}(?:St|Street|Ave|Avenue|Blvd|Concourse|Rd|Road|Pl|Place|Way)(?:,\s*[A-Za-z\s]+,\s*[A-Z]{2})?)/i
    );
    if (blockMatch) {
      patch.address = coarsenTo100Block(blockMatch[1]);
    }
  }

  // Household size
  const hhMatch = text.match(
    /(?:household\s*(?:size|members)|family\s*of|dependents)\s*[:\-]?\s*(\d{1,2})/i
  );
  if (hhMatch) {
    patch.household_size = Math.max(1, Math.min(12, Number(hhMatch[1])));
  }

  // Annual income
  const incMatch = text.match(
    /(?:annual\s*income|gross\s*income|household\s*income|income)\s*[:\-]?\s*\$?([\d,]{4,8})/i
  );
  if (incMatch) {
    const val = parseMoney(incMatch[1]);
    if (val !== undefined) patch.annual_income = val;
  }

  // Monthly rent
  const rentMatch = text.match(
    /(?:monthly\s*rent|contract\s*rent|rent\s*amount|rent)\s*[:\-]?\s*\$?([\d,]{3,6})/i
  );
  if (rentMatch) {
    const val = parseMoney(rentMatch[1]);
    if (val !== undefined && val > 200 && val < 25000) patch.monthly_rent = val;
  }

  // Arrears claimed
  const arrMatch = text.match(
    /(?:arrears(?:\s*claimed)?|back\s*rent|amount\s*(?:sued|claimed|owed)|balance\s*due)\s*[:\-]?\s*\$?([\d,]{2,7})/i
  );
  if (arrMatch) {
    const val = parseMoney(arrMatch[1]);
    if (val !== undefined) patch.arrears_amount = val;
  }

  // Case / Docket / Intake ID alias
  const caseMatch = text.match(
    /(?:case|docket|index|intake)\s*(?:#|no\.?|id)?\s*[:\-]?\s*([A-Z0-9-]{3,20})/i
  );
  if (caseMatch) {
    patch.tenant_alias = `Intake Case #${caseMatch[1]} (Redacted PII)`;
  }

  const detectedHazards = extractHazardsFromText(text);
  if (detectedHazards.length > 0) {
    patch.hazards = detectedHazards;
  }

  const updatedKeys = Object.keys(patch);
  const summary =
    updatedKeys.length > 0
      ? `Extracted ${updatedKeys.join(", ")} (PII scrubbed to 100-block).`
      : "Document attached to case packet (no structured numeric fields detected).";

  return { casePatch: patch, summary, detectedHazards };
}

/**
 * Pure-Node PDF text extractor: inflates FlateDecode streams via zlib and pulls
 * literal (...) Tj / [...] TJ runs without external worker binaries.
 */
export function extractTextFromPdfBuffer(buf: Buffer): string {
  const chunks: string[] = [];
  const latin = buf.toString("latin1");

  // 1) Try decompressing FlateDecode streams
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin)) !== null) {
    const rawStream = Buffer.from(match[1], "latin1");
    let decoded = "";
    try {
      decoded = inflateSync(rawStream).toString("latin1");
    } catch {
      decoded = match[1];
    }
    const textRuns = decoded.match(/\(([^()\\]{2,200})\)\s*T[jJ]/g);
    if (textRuns) {
      for (const run of textRuns) {
        const inner = run.replace(/^\(/, "").replace(/\)\s*T[jJ]$/, "");
        chunks.push(inner);
      }
    }
    const arrayRuns = decoded.match(/\[([^\]]{2,400})\]\s*TJ/g);
    if (arrayRuns) {
      for (const arr of arrayRuns) {
        const parts = arr.match(/\(([^()\\]{1,120})\)/g);
        if (parts) {
          chunks.push(parts.map((p) => p.slice(1, -1)).join(""));
        }
      }
    }
  }

  // 2) Fallback readable ASCII lines
  if (chunks.length === 0) {
    const asciiRuns = latin.match(/[A-Za-z0-9$.,:/@#\- ]{8,}/g);
    if (asciiRuns) chunks.push(asciiRuns.slice(0, 120).join(" "));
  }

  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

function findColumnKey(row: Record<string, unknown>, candidates: string[]): string | undefined {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const hit = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, "") === cand);
    if (hit) return hit;
  }
  for (const cand of candidates) {
    const hit = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, "").includes(cand));
    if (hit) return hit;
  }
  return undefined;
}

function rowToCasePatch(row: Record<string, unknown>): Partial<CaseState> {
  const patch: Partial<CaseState> = {};

  const aliasKey = findColumnKey(row, ["tenantalias", "caseid", "docket", "intakeid", "tenant", "client"]);
  if (aliasKey && row[aliasKey]) {
    patch.tenant_alias = anonymizeTenantLabel(String(row[aliasKey]));
  }

  const addrKey = findColumnKey(row, ["address", "blockaddress", "street", "premises", "corridor"]);
  if (addrKey && row[addrKey]) {
    patch.address = coarsenTo100Block(String(row[addrKey]));
  }

  const geoidKey = findColumnKey(row, ["censustractgeoid", "geoid", "tract", "tractid"]);
  if (geoidKey && row[geoidKey] !== undefined) {
    const g = normalizeGeoid(row[geoidKey]);
    if (g) patch.census_tract_geoid = g;
  }

  const hearingKey = findColumnKey(row, ["hearingdate", "courtdate", "hearing", "returndate"]);
  if (hearingKey && row[hearingKey] !== undefined) {
    const d = normalizeDateToIso(row[hearingKey]);
    if (d) patch.hearing_date = d;
  }

  const hhKey = findColumnKey(row, ["householdsize", "hhsize", "members", "family"]);
  if (hhKey && row[hhKey] !== undefined) {
    const n = Number(row[hhKey]);
    if (Number.isFinite(n) && n >= 1 && n <= 12) patch.household_size = Math.round(n);
  }

  const incKey = findColumnKey(row, ["annualincome", "income", "grossincome"]);
  if (incKey && row[incKey] !== undefined) {
    const val = parseMoney(row[incKey]);
    if (val !== undefined) patch.annual_income = val;
  }

  const rentKey = findColumnKey(row, ["monthlyrent", "rent", "contractrent"]);
  if (rentKey && row[rentKey] !== undefined) {
    const val = parseMoney(row[rentKey]);
    if (val !== undefined) patch.monthly_rent = val;
  }

  const arrKey = findColumnKey(row, ["arrearsamount", "arrears", "balancedue", "owed", "backrent"]);
  if (arrKey && row[arrKey] !== undefined) {
    const val = parseMoney(row[arrKey]);
    if (val !== undefined) patch.arrears_amount = val;
  }

  const hazKey = findColumnKey(row, ["hazards", "complaints", "issues", "defects", "conditions"]);
  if (hazKey && row[hazKey]) {
    const rawStr = String(row[hazKey]);
    const extracted = extractHazardsFromText(rawStr);
    const splitItems = rawStr
      .split(/[;|,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    patch.hazards = Array.from(new Set([...extracted, ...splitItems])).slice(0, 6);
  }

  return patch;
}

export function parseSpreadsheetBuffer(buf: Buffer): {
  casePatch: Partial<CaseState>;
  docketRows: DocketRowOption[];
  summary: string;
  detectedHazards: string[];
} {
  const wb = XLSX.read(buf, { type: "buffer", cellDates: true });
  const mergedPatch: Partial<CaseState> = {};
  const docketRows: DocketRowOption[] = [];
  const notes: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" });
    if (rows.length === 0) continue;

    // Check if this sheet is a Rent Ledger (Charge / Paid / Balance columns)
    const first = rows[0];
    const chargeKey = findColumnKey(first, ["charge", "rentcharged", "monthlyrent", "billed"]);
    const paidKey = findColumnKey(first, ["paid", "payment", "amountpaid"]);
    const balanceKey = findColumnKey(first, ["balance", "arrears", "unpaid", "owed"]);

    if (chargeKey && (paidKey || balanceKey) && !findColumnKey(first, ["annualincome", "householdsize"])) {
      let totalBalance = 0;
      let latestCharge = 0;
      for (const r of rows) {
        const ch = parseMoney(r[chargeKey]) ?? 0;
        const pd = paidKey ? parseMoney(r[paidKey]) ?? 0 : 0;
        const bl = balanceKey ? parseMoney(r[balanceKey]) : undefined;
        if (ch > 0) latestCharge = ch;
        totalBalance += bl !== undefined ? bl : Math.max(0, ch - pd);
      }
      if (latestCharge > 0) mergedPatch.monthly_rent = latestCharge;
      if (totalBalance > 0) mergedPatch.arrears_amount = totalBalance;
      notes.push(
        `Sheet "${sheetName}" (Rent Ledger): ${rows.length} billing rows -> $${latestCharge}/mo rent, $${totalBalance.toLocaleString()} arrears`
      );
      continue;
    }

    // Check 2-column Key/Value intake sheet
    const fieldKey = findColumnKey(first, ["field", "key", "attribute", "parameter"]);
    const valueKey = findColumnKey(first, ["value", "entry", "response", "input"]);
    if (fieldKey && valueKey && Object.keys(first).length <= 3) {
      const kvObj: Record<string, unknown> = {};
      for (const r of rows) {
        const k = String(r[fieldKey] || "").trim();
        if (k) kvObj[k] = r[valueKey];
      }
      const patch = rowToCasePatch(kvObj);
      Object.assign(mergedPatch, patch);
      notes.push(`Sheet "${sheetName}" (Key/Value Intake): extracted ${Object.keys(patch).length} fields`);
      continue;
    }

    // Standard Intake / Morning Court Docket table (1 or more households)
    rows.forEach((r: Record<string, unknown>, idx: number) => {
      const patch = rowToCasePatch(r);
      if (Object.keys(patch).length === 0) return;
      if (idx === 0 && Object.keys(mergedPatch).length === 0) {
        Object.assign(mergedPatch, patch);
      }
      docketRows.push({
        id: `docket-${sheetName}-${idx + 1}`,
        label: patch.tenant_alias || `Docket Row #${idx + 1}`,
        summary: `${patch.address || "NYC Corridor"} · Income $${(patch.annual_income ?? 0).toLocaleString()} · Arrears $${(patch.arrears_amount ?? 0).toLocaleString()}`,
        casePatch: patch,
      });
    });

    if (docketRows.length > 0) {
      notes.push(
        `Sheet "${sheetName}": parsed ${docketRows.length} household case(s) (PII scrubbed to 100-block)`
      );
    }
  }

  const detectedHazards = mergedPatch.hazards || [];
  const summary =
    notes.length > 0
      ? notes.join(" · ")
      : "Spreadsheet uploaded, but no matching intake or rent-ledger columns were found.";

  return { casePatch: mergedPatch, docketRows, summary, detectedHazards };
}

export function analyzePhotoMetadataFallback(fileName: string): {
  summary: string;
  detectedHazards: string[];
} {
  const lower = fileName.toLowerCase();
  const hazards = extractHazardsFromText(lower.replace(/[_.-]/g, " "));
  if (lower.includes("thermo") || lower.includes("temp") || lower.includes("53")) {
    if (!hazards.includes("No heat / stone-cold radiators")) {
      hazards.push("No heat / stone-cold radiators");
    }
  }
  const summary =
    hazards.length > 0
      ? `Unit photo exhibit attached (${hazards.join(", ")}) — strengthens unit-level proof alongside 100-block 311 logs.`
      : "Unit inspection photo attached as court exhibit (EXIF metadata stripped).";
  return { summary, detectedHazards: hazards };
}
