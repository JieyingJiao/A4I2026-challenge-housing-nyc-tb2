import type { CaseState } from "./types";

const HAZARD_RULES: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /\b(no heat|cold radiators?|radiators?|boiler|unheated|freezing|heat outage|heating)\b/i,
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
    pattern: /\b(water leaks?|ceiling leaks?|roof leaks?|pipe leaks?|plumbing leaks?|dripping|water damage)\b/i,
    label: "Water leak / ceiling intrusion",
  },
  {
    pattern: /\b(sewage|sewer|raw waste|backup|backed up|toilet overflow)\b/i,
    label: "Sewage / plumbing backup",
  },
  {
    pattern: /\b(rats?|mice|mouse|roach(?:es)?|cockroach(?:es)?|pests?|vermin|bedbugs?|rodents?)\b/i,
    label: "Rodent / pest infestation",
  },
  {
    pattern: /\b(hot water|no hot water|lukewarm)\b/i,
    label: "Hot water outage",
  },
  {
    pattern: /\b(lead paint|peeling paint|broken windows?|window sash(?:es)?)\b/i,
    label: "Lead paint / broken windows",
  },
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
};

function coarsenTo100Block(rawAddress: string): string {
  let cleaned = rawAddress
    .replace(/\b(apt|apartment|unit|ste|suite|rm|room|fl|floor|#)\s*[a-z0-9-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  cleaned = cleaned.replace(/^(\d{1,5})\s+(?!block\b)/i, (_m, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isFinite(num) || num <= 0) return "";
    const blockBase = Math.floor(num / 100) * 100;
    return `${blockBase || 100} Block `;
  });

  return cleaned.replace(/\s+,/g, ",").trim();
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split("T")[0];
}

function nextMondayIso(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = (8 - day) % 7 || 7;
  d.setDate(d.getDate() + diff);
  return d.toISOString().split("T")[0];
}

export function extractCasePatchFromChat(text: string): Partial<CaseState> {
  const patch: Partial<CaseState> = {};
  if (!text || !text.trim()) return patch;

  // 1. Court eviction filing ID (EVF-<11-char-geoid>-20XXQX)
  const evfMatch = text.match(/\b(EVF-(\d{11})-20\d{2}Q[1-4])\b/i);
  if (evfMatch) {
    patch.filing_record_id = evfMatch[1].toUpperCase();
    patch.census_tract_geoid = evfMatch[2];
  }

  // 2. Explicit 11-char census tract GEOID
  const geoidMatch = text.match(/\b(36\d{9}|06\d{9}|17\d{9}|48\d{9}|22\d{9}|39\d{9})\b/);
  if (geoidMatch) {
    patch.census_tract_geoid = geoidMatch[1];
  }

  // 3. Street or 100-block address (coarsened to 100-block for PII hygiene)
  const prefixedAddr = text.match(
    /(?:at|near|on|address\s*[:\-]|premises\s*[:\-])\s*(\d{1,5}\s+(?:Block\s+(?:of\s+)?)?[A-Za-z0-9.'\s]{2,40}(?:St|Street|Ave|Avenue|Blvd|Boulevard|Concourse|Rd|Road|Pl|Place|Way|Dr|Drive|Ct|Court)(?:,\s*[A-Za-z\s]+(?:,\s*[A-Z]{2})?)?)/i
  );
  const blockOnlyAddr = text.match(
    /\b(\d{2,5}\s+Block\s+(?:of\s+)?[A-Za-z0-9.'\s]{2,40}(?:St|Street|Ave|Avenue|Blvd|Boulevard|Concourse|Rd|Road|Pl|Place|Way)(?:,\s*[A-Za-z\s]+(?:,\s*[A-Z]{2})?)?)/i
  );
  const rawAddr = prefixedAddr?.[1] || blockOnlyAddr?.[1];
  if (rawAddr) {
    patch.address = coarsenTo100Block(rawAddr.replace(/\bBlock\s+of\s+/i, "Block "));
  }

  // 4. Hearing date (ISO, US MM/DD/YYYY, or relative)
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    patch.hearing_date = isoMatch[1];
  } else {
    const usMatch = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
    if (usMatch) {
      patch.hearing_date = `${usMatch[3]}-${usMatch[1].padStart(2, "0")}-${usMatch[2].padStart(2, "0")}`;
    } else if (/\btomorrow\b/i.test(text)) {
      patch.hearing_date = addDaysIso(1);
    } else if (/\bin\s+48\s+hours\b/i.test(text)) {
      patch.hearing_date = addDaysIso(2);
    } else if (/\bmonday\b/i.test(text)) {
      patch.hearing_date = nextMondayIso();
    }
  }

  // 5. Household size
  const hhMatch = text.match(/(?:household(?:\s*size)?|family\s*of|hh\s*size)\s*[:\-]?\s*(\d{1,2})/i);
  if (hhMatch) {
    patch.household_size = Math.max(1, Math.min(12, Number(hhMatch[1])));
  } else {
    const parentMatch = text.match(
      /(?:mother|father|mom|dad|parent)\s+(?:of|with)\s+(\d{1,2}|one|two|three|four)\b/i
    );
    if (parentMatch) {
      const token = parentMatch[1].toLowerCase();
      const children = NUMBER_WORDS[token] ?? Number(token);
      if (Number.isFinite(children) && children >= 1) {
        patch.household_size = Math.max(1, Math.min(12, 1 + children));
      }
    } else if (/\bsingle\s+(?:tenant|adult|renter)\b/i.test(text)) {
      patch.household_size = 1;
    }
  }

  // 6. Annual income (supports annual, monthly, or hourly)
  const incMatch = text.match(
    /(?:annual\s*income|income|earning|makes|earns)\s*[:\-]?\s*\$([\d,]+)\s*(\/\s*(?:mo|month)|per\s*month|monthly)?/i
  );
  if (incMatch) {
    const rawVal = Number(incMatch[1].replace(/,/g, ""));
    if (Number.isFinite(rawVal) && rawVal > 0) {
      patch.annual_income = incMatch[2] ? Math.round(rawVal * 12) : Math.round(rawVal);
    }
  } else {
    const hourlyMatch = text.match(/\$([\d.]+)\s*\/\s*(?:hr|hour)\b/i);
    if (hourlyMatch) {
      const hr = Number(hourlyMatch[1]);
      if (Number.isFinite(hr) && hr > 0) {
        patch.annual_income = Math.round(hr * 2080);
      }
    }
  }

  // 7. Monthly rent
  const rentMatch =
    text.match(/(?:monthly\s*rent|contract\s*rent|rent(?:\s*is)?)\s*[:\-]?\s*\$([\d,]{3,5})\b/i) ||
    text.match(/\$([\d,]{3,5})\s*(?:\/\s*mo|per\s*month)\s*rent/i);
  if (rentMatch) {
    const rent = Number(rentMatch[1].replace(/,/g, ""));
    if (Number.isFinite(rent) && rent > 200 && rent < 25000) {
      patch.monthly_rent = Math.round(rent);
    }
  }

  // 8. Arrears claimed
  const arrMatch =
    text.match(
      /(?:arrears(?:\s*claimed)?|owes|back\s*rent|behind(?:\s*by)?|sued\s*for|balance(?:\s*due)?)\s*[:\-]?\s*\$([\d,]+(?:\.\d{1,2})?)/i
    ) ||
    text.match(/\$([\d,]+(?:\.\d{1,2})?)\s+in\s+(?:arrears|back\s*rent)/i);
  if (arrMatch) {
    const arr = Number(arrMatch[1].replace(/,/g, ""));
    if (Number.isFinite(arr) && arr >= 0) {
      patch.arrears_amount = Math.round(arr);
    }
  }

  // 9. Hazards
  const hazards = new Set<string>();
  for (const rule of HAZARD_RULES) {
    if (rule.pattern.test(text)) {
      hazards.add(rule.label);
    }
  }
  if (hazards.size > 0) {
    patch.hazards = Array.from(hazards);
  }

  return patch;
}
