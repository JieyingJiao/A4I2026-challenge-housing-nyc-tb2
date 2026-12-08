-- ============================================================================
-- New York (NY, FIPS 36) - Track 1 BigQuery Vector Search & Safe View Setup
-- Run AFTER loading data with: bash scripts/load.sh new-york
-- and creating the us.a4i-vertex CLOUD_RESOURCE connection (Notebook Sec. 13).
-- ============================================================================

-- 1. Materialize 311 complaint embeddings once (avoids re-embedding per turn)
CREATE OR REPLACE TABLE `a4i_housing.complaints_embedded` AS
SELECT
  request_id,
  state_code,
  metro_area,
  census_tract_geoid,
  block_address,
  property_type,
  raw_complaint_type,
  inspection_status,
  created_date,
  closed_date,
  complaint_narrative,
  embedded.result AS embedding
FROM (
  SELECT
    *,
    AI.EMBED(
      complaint_narrative,
      connection_id => 'us.a4i-vertex',
      endpoint => 'gemini-embedding-2'
    ) AS embedded
  FROM `a4i_housing.municipal_311_housing_complaints`
  WHERE metro_area = 'New York'
)
WHERE embedded.status = '';

-- 2. Fan-out-safe & RAI-safe tract context view
--    - Pre-aggregates court_eviction_filings across its 4 quarters (prevents 4x fan-out)
--    - Deliberately EXCLUDES all audit_* demographic columns (reserved for post-output audit)
CREATE OR REPLACE VIEW `a4i_housing.v_tract_pressure` AS
WITH annual_filings AS (
  SELECT
    LPAD(CAST(census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
    SUM(nonpayment_filings_count) AS annual_nonpayment_filings,
    SUM(holdover_or_no_fault_filings_count) AS annual_holdover_filings,
    SUM(nonpayment_filings_count + holdover_or_no_fault_filings_count) AS annual_filings_total,
    SUM(default_judgments_count) AS annual_defaults_total,
    ROUND(AVG(median_claimed_arrears_usd), 0) AS avg_claimed_arrears_usd
  FROM `a4i_housing.court_eviction_filings`
  WHERE metro_area = 'New York'
  GROUP BY 1
),
open_res_311 AS (
  SELECT
    LPAD(CAST(census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
    COUNT(*) AS open_residential_311_count
  FROM `a4i_housing.municipal_311_housing_complaints`
  WHERE metro_area = 'New York'
    AND property_type = 'Residential'
    AND closed_date IS NULL
    AND NOT STARTS_WITH(request_id, 'DECOY-')
  GROUP BY 1
)
SELECT
  LPAD(CAST(a.census_tract_geoid AS STRING), 11, '0') AS census_tract_geoid,
  a.county_name,
  a.metro_area,
  a.renter_occupied_units,
  a.renter_hh_rent_30_to_49_pct_count,
  a.renter_hh_rent_50_pct_plus_count,
  ROUND(SAFE_DIVIDE(a.renter_hh_rent_50_pct_plus_count, a.renter_occupied_units) * 100, 1)
    AS severe_rent_burden_pct,
  a.median_gross_rent,
  ROUND(a.no_vehicle_rate * 100, 1) AS no_vehicle_pct,
  COALESCE(f.annual_nonpayment_filings, 0) AS annual_nonpayment_filings,
  COALESCE(f.annual_holdover_filings, 0) AS annual_holdover_filings,
  COALESCE(f.annual_filings_total, 0) AS annual_filings_total,
  COALESCE(f.annual_defaults_total, 0) AS annual_defaults_total,
  COALESCE(f.avg_claimed_arrears_usd, 0) AS avg_claimed_arrears_usd,
  COALESCE(c.open_residential_311_count, 0) AS open_residential_311_count,
  COALESCE(c.open_residential_311_count, 0) <= 1 AS is_low_311_tract
FROM `a4i_housing.acs_tract_housing_tenure` AS a
LEFT JOIN annual_filings AS f
  ON LPAD(CAST(a.census_tract_geoid AS STRING), 11, '0') = f.census_tract_geoid
LEFT JOIN open_res_311 AS c
  ON LPAD(CAST(a.census_tract_geoid AS STRING), 11, '0') = c.census_tract_geoid
WHERE a.metro_area = 'New York';
