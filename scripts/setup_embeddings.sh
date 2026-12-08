#!/usr/bin/env bash
#
# Creates the Vertex AI CLOUD_RESOURCE connection (`us.a4i-vertex`), grants
# `roles/aiplatform.user`, and materializes `a4i_housing.complaints_embedded`
# with `gemini-embedding-2` for Agent 2's `find_hazards()` VECTOR_SEARCH tool.
#
# Run in Google Cloud Shell from the repo root AFTER `bash scripts/load.sh new-york`:
#     bash scripts/setup_embeddings.sh
#
set -euo pipefail

PROJECT_ID="$(gcloud config get-value project)"
DATASET="${A4I_DATASET:-a4i_housing}"
LOCATION="${A4I_LOCATION:-US}"
CONN_ID="${A4I_BQ_CONN_NAME:-a4i-vertex}"
ENDPOINT="${A4I_EMBEDDING_ENDPOINT:-gemini-embedding-2}"

if [[ -z "${PROJECT_ID}" || "${PROJECT_ID}" == "(unset)" ]]; then
  echo "ERROR: No GCP project configured. Run: gcloud config set project YOUR_PROJECT_ID" >&2
  exit 1
fi

echo "==> Project: ${PROJECT_ID} | Dataset: ${DATASET} | Connection: us.${CONN_ID}"

echo "1/4  Enabling BigQuery Connection & Vertex AI APIs..."
gcloud services enable bigqueryconnection.googleapis.com aiplatform.googleapis.com --project="${PROJECT_ID}"

echo "2/4  Ensuring BigQuery CLOUD_RESOURCE connection (us.${CONN_ID})..."
if bq show --connection --project_id="${PROJECT_ID}" --location="${LOCATION}" "${CONN_ID}" >/dev/null 2>&1; then
  echo "     Connection us.${CONN_ID} already exists — reusing."
else
  bq mk --connection --location="${LOCATION}" --project_id="${PROJECT_ID}" \
    --connection_type=CLOUD_RESOURCE "${CONN_ID}"
fi

echo "3/4  Granting roles/aiplatform.user to the connection service account..."
SA="$(bq show --format=json --connection "${PROJECT_ID}.us.${CONN_ID}" \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["cloudResource"]["serviceAccountId"])')"
echo "     Service Account: ${SA}"

gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${SA}" \
  --role="roles/aiplatform.user" \
  --quiet >/dev/null

echo "     Waiting 20s for IAM propagation (if step 4 fails with permission denied, wait 45s and re-run)..."
sleep 20

echo "4/4  Materializing ${PROJECT_ID}.${DATASET}.complaints_embedded via AI.EMBED (${ENDPOINT})..."
bq query --project_id="${PROJECT_ID}" --location="${LOCATION}" --use_legacy_sql=false "
CREATE OR REPLACE TABLE \`${PROJECT_ID}.${DATASET}.complaints_embedded\` AS
SELECT
  request_id,
  state_code,
  metro_area,
  LPAD(census_tract_geoid, 11, '0') AS census_tract_geoid,
  block_address,
  property_type,
  raw_complaint_type,
  inspection_status,
  created_date,
  closed_date,
  latitude,
  longitude,
  complaint_narrative,
  embedded.result AS embedding
FROM (
  SELECT *,
    AI.EMBED(
      complaint_narrative,
      connection_id => 'us.${CONN_ID}',
      endpoint => '${ENDPOINT}'
    ) AS embedded
  FROM \`${PROJECT_ID}.${DATASET}.municipal_311_housing_complaints\`
)
WHERE embedded.status = '';
"

echo "==> Verifying embedded row count:"
bq query --project_id="${PROJECT_ID}" --location="${LOCATION}" --use_legacy_sql=false \
  "SELECT COUNT(*) AS embedded_rows, COUNTIF(request_id LIKE 'DECOY-%') AS decoys_embedded FROM \`${PROJECT_ID}.${DATASET}.complaints_embedded\`"

echo "==> Done! Agent 2's find_hazards() is ready to query ${PROJECT_ID}.${DATASET}.complaints_embedded."
