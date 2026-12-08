import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { BigQuery } from "@google-cloud/bigquery";
import { CourtEvictionFiling } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_ID =
  process.env.BIGQUERY_PROJECT_ID ||
  process.env.GOOGLE_CLOUD_PROJECT ||
  "qwiklabs-gcp-00-1dcfb9a8d513";
const DATASET_ID = process.env.BIGQUERY_DATASET || "a4i_housing_embedding";
const FILINGS_TABLE =
  process.env.BIGQUERY_FILINGS_TABLE || "court_eviction_filings";
const COMPLAINTS_TABLE =
  process.env.BIGQUERY_COMPLAINTS_TABLE || "municipal_311_housing_complaints";
const LOCATION = process.env.BIGQUERY_LOCATION || "US";

const VALID_IDENT_RE = /^[A-Za-z0-9_-]+$/;
const CACHE_TTL_MS = 600_000;

interface CachedFilings {
  fetchedAt: number;
  source: "bigquery" | "local-fallback";
  dataset: string;
  fallbackReason?: string;
  rows: CourtEvictionFiling[];
}

let cache: CachedFilings | null = null;
let inflight: Promise<CachedFilings> | null = null;
let bqClient: BigQuery | null = null;

function getBigQueryClient(projectId: string): BigQuery {
  if (!bqClient) {
    bqClient = new BigQuery({ projectId, location: LOCATION });
  }
  return bqClient;
}

function assertValidIdentifier(value: string, label: string): string {
  if (!VALID_IDENT_RE.test(value)) {
    throw new Error(`Invalid BigQuery ${label}: ${value}`);
  }
  return value;
}

function unwrapValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "object" && "value" in (val as Record<string, unknown>)) {
    return String((val as { value: unknown }).value ?? "");
  }
  return String(val);
}

function normalizeRow(raw: Record<string, unknown>): CourtEvictionFiling {
  return {
    filing_record_id: String(raw.filing_record_id ?? ""),
    census_tract_geoid: String(raw.census_tract_geoid ?? "").padStart(11, "0"),
    state_code: String(raw.state_code ?? ""),
    metro_area: String(raw.metro_area ?? ""),
    county_name: String(raw.county_name ?? ""),
    reporting_quarter: String(raw.reporting_quarter ?? ""),
    nonpayment_filings_count: Number(raw.nonpayment_filings_count ?? 0),
    holdover_or_no_fault_filings_count: Number(
      raw.holdover_or_no_fault_filings_count ?? 0
    ),
    default_judgments_count: Number(raw.default_judgments_count ?? 0),
    median_claimed_arrears_usd: Number(raw.median_claimed_arrears_usd ?? 0),
    data_provenance: raw.data_provenance ? String(raw.data_provenance) : undefined,
    tenant_description: raw.tenant_description
      ? String(raw.tenant_description)
      : undefined,
    hearing_date: unwrapValue(raw.hearing_date),
    sample_block_address: raw.sample_block_address
      ? String(raw.sample_block_address)
      : null,
    open_311_count: Number(raw.open_311_count ?? 0),
  };
}

async function fetchFromBigQuery(): Promise<CourtEvictionFiling[]> {
  const project = assertValidIdentifier(PROJECT_ID, "project_id");
  const dataset = assertValidIdentifier(DATASET_ID, "dataset_id");
  const filingsTable = assertValidIdentifier(FILINGS_TABLE, "filings_table");
  const complaintsTable = assertValidIdentifier(
    COMPLAINTS_TABLE,
    "complaints_table"
  );

  const bigquery = getBigQueryClient(project);
  const query = `
    WITH tract_blocks AS (
      SELECT
        LPAD(CAST(census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
        ANY_VALUE(block_address) AS sample_block_address,
        COUNTIF(property_type = 'Residential' AND closed_date IS NULL) AS open_311_count
      FROM \`${project}.${dataset}.${complaintsTable}\`
      WHERE NOT STARTS_WITH(request_id, 'DECOY-')
      GROUP BY 1
    )
    SELECT
      f.filing_record_id,
      LPAD(CAST(f.census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
      f.state_code,
      f.metro_area,
      f.county_name,
      f.reporting_quarter,
      CAST(f.nonpayment_filings_count AS INT64) AS nonpayment_filings_count,
      CAST(f.holdover_or_no_fault_filings_count AS INT64) AS holdover_or_no_fault_filings_count,
      CAST(f.default_judgments_count AS INT64) AS default_judgments_count,
      CAST(f.median_claimed_arrears_usd AS FLOAT64) AS median_claimed_arrears_usd,
      f.data_provenance,
      f.tenant_description,
      CAST(f.hearing_date AS STRING) AS hearing_date,
      tb.sample_block_address,
      COALESCE(tb.open_311_count, 0) AS open_311_count
    FROM \`${project}.${dataset}.${filingsTable}\` AS f
    LEFT JOIN tract_blocks AS tb
      ON LPAD(CAST(f.census_tract_geoid AS STRING), 11, '0') = tb.census_tract_geoid
    ORDER BY f.hearing_date ASC, f.filing_record_id ASC
  `;

  const [rows] = await bigquery.query({
    query,
    location: LOCATION,
    labels: { datacloud: "antigravity" },
  });

  return (rows as Record<string, unknown>[]).map(normalizeRow);
}

async function fetchLocalFallback(): Promise<CourtEvictionFiling[]> {
  const fallbackPath = path.join(
    process.cwd(),
    "lib",
    "court_eviction_filings.json"
  );
  const raw = await fs.readFile(fallbackPath, "utf-8");
  const parsed = JSON.parse(raw) as Record<string, unknown>[];
  return parsed
    .map(normalizeRow)
    .sort(
      (a, b) =>
        a.hearing_date.localeCompare(b.hearing_date) ||
        a.filing_record_id.localeCompare(b.filing_record_id)
    );
}

async function getFilingsCached(forceRefresh: boolean): Promise<CachedFilings> {
  if (
    !forceRefresh &&
    cache &&
    Date.now() - cache.fetchedAt < CACHE_TTL_MS &&
    cache.rows.length > 0
  ) {
    return cache;
  }

  if (!forceRefresh && inflight) {
    return inflight;
  }

  const datasetRef = `${PROJECT_ID}.${DATASET_ID}.${FILINGS_TABLE}`;
  const loadPromise = (async (): Promise<CachedFilings> => {
    try {
      const rows = await fetchFromBigQuery();
      cache = {
        fetchedAt: Date.now(),
        source: "bigquery",
        dataset: datasetRef,
        rows,
      };
      return cache;
    } catch (err) {
      const fallbackReason = err instanceof Error ? err.message : String(err);
      const rows = await fetchLocalFallback();
      cache = {
        fetchedAt: Date.now(),
        source: "local-fallback",
        dataset: datasetRef,
        fallbackReason,
        rows,
      };
      return cache;
    } finally {
      inflight = null;
    }
  })();

  if (!forceRefresh) {
    inflight = loadPromise;
  }
  return loadPromise;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const metro = searchParams.get("metro") || "";
    const quarter = searchParams.get("quarter") || "";
    const search = searchParams.get("search")?.toLowerCase().trim() || "";
    const urgentOnly = searchParams.get("urgent_only") === "true";
    const forceRefresh = searchParams.get("refresh") === "1";
    const limitParam = searchParams.get("limit");
    const limit = limitParam !== null ? parseInt(limitParam, 10) : 2000;
    const offset = parseInt(searchParams.get("offset") || "0", 10);

    const loaded = await getFilingsCached(forceRefresh);
    const allRows = loaded.rows;

    const metros = Array.from(
      new Set(allRows.map((f) => f.metro_area).filter(Boolean))
    ).sort();
    const quarters = Array.from(
      new Set(allRows.map((f) => f.reporting_quarter).filter(Boolean))
    ).sort();

    let filtered = allRows;

    if (metro && metro !== "All") {
      const targetMetro = metro.toLowerCase();
      filtered = filtered.filter(
        (f) => f.metro_area?.toLowerCase() === targetMetro
      );
    }

    if (quarter && quarter !== "All") {
      filtered = filtered.filter((f) => f.reporting_quarter === quarter);
    }

    if (search) {
      filtered = filtered.filter((f) => {
        return (
          f.filing_record_id?.toLowerCase().includes(search) ||
          f.census_tract_geoid?.toLowerCase().includes(search) ||
          f.county_name?.toLowerCase().includes(search) ||
          f.metro_area?.toLowerCase().includes(search) ||
          f.reporting_quarter?.toLowerCase().includes(search) ||
          f.tenant_description?.toLowerCase().includes(search) ||
          f.sample_block_address?.toLowerCase().includes(search)
        );
      });
    }

    if (urgentOnly) {
      const nowMs = Date.now();
      filtered = filtered.filter((f) => {
        if (!f.hearing_date) return false;
        const target = new Date(`${f.hearing_date}T09:00:00`);
        const diffHours = (target.getTime() - nowMs) / 36e5;
        return diffHours >= 0 && diffHours <= 96;
      });
    }

    const total = filtered.length;
    const paginated =
      limit > 0 ? filtered.slice(offset, offset + limit) : filtered;

    return NextResponse.json({
      ok: true,
      source: loaded.source,
      dataset: loaded.dataset,
      ...(loaded.fallbackReason
        ? { fallbackReason: loaded.fallbackReason }
        : {}),
      totalOverall: allRows.length,
      total,
      count: paginated.length,
      metros,
      quarters,
      filings: paginated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
