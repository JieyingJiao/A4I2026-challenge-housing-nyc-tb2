#!/usr/bin/env python3
"""
vectorization.py

Prepares, vectorizes, and uploads embedding tables to BigQuery for downstream semantic search
in the Eviction Prevention & Triage Coordinator Agent.

Targets:
1. `court_eviction_filings` -> embeds `tenant_description`
2. `municipal_311_housing_complaints` -> embeds `complaint_narrative`
3. `municipal_housing_ordinance_statutes` -> embeds `raw_statute_text`
4. `rental_relief_program_bulletins` -> embeds `raw_bulletin_text`

Supports two execution paths:
- BigQuery Native: Uses BigQuery `AI.EMBED()` and `VECTOR_SEARCH` with Vertex AI connection `us.a4i-vertex`.
- Python-driven: Embeds locally via Vertex AI / google-genai and uploads tables with ARRAY<FLOAT64> embeddings.
- Also outputs local `_embedded.parquet` files for fast offline exploration.
"""

import argparse
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple, Any
import pandas as pd
from google.cloud import bigquery


# ------------------------------------------------------------------------------
# Configuration & Constants
# ------------------------------------------------------------------------------

DEFAULT_PROJECT_ID = "qwiklabs-gcp-00-1dcfb9a8d513"
DEFAULT_DATASET = "a4i_housing_embedding"
DEFAULT_LOCATION = "US"
DEFAULT_EMBEDDING_MODEL = "text-embedding-004"  # or gemini-embedding-2 / text-embedding-005
DEFAULT_CONNECTION_ID = "us.a4i-vertex"

TABLE_DEFINITIONS: Dict[str, Dict[str, Any]] = {
    "court_eviction_filings": {
        "parquet_name": "court_eviction_filings.parquet",
        "bq_table": "court_eviction_filings",
        "embedded_table": "court_eviction_filings_embedded",
        "id_col": "filing_record_id",
        "text_col": "tenant_description",
        "metadata_cols": [
            "filing_record_id", "census_tract_geoid", "state_code", "metro_area",
            "county_name", "reporting_quarter", "nonpayment_filings_count",
            "holdover_or_no_fault_filings_count", "default_judgments_count",
            "median_claimed_arrears_usd", "data_provenance", "tenant_description",
            "hearing_date"
        ],
    },
    "municipal_311_housing_complaints": {
        "parquet_name": "municipal_311_housing_complaints.parquet",
        "bq_table": "municipal_311_housing_complaints",
        "embedded_table": "complaints_embedded",
        "id_col": "request_id",
        "text_col": "complaint_narrative",
        "metadata_cols": [
            "request_id", "state_code", "metro_area", "jurisdiction", "block_address",
            "census_tract_geoid", "agency_code", "property_type", "raw_complaint_type",
            "inspection_status", "created_date", "closed_date", "data_provenance",
            "complaint_narrative"
        ],
    },
    "municipal_housing_ordinance_statutes": {
        "parquet_name": "municipal_housing_ordinance_statutes.parquet",
        "bq_table": "municipal_housing_ordinance_statutes",
        "embedded_table": "statutes_embedded",
        "id_col": "statute_section_id",
        "text_col": "raw_statute_text",
        "metadata_cols": [
            "statute_section_id", "state_code", "metro_area", "jurisdiction",
            "code_citation", "ordinance_title", "data_provenance", "raw_statute_text"
        ],
    },
    "rental_relief_program_bulletins": {
        "parquet_name": "rental_relief_program_bulletins.parquet",
        "bq_table": "rental_relief_program_bulletins",
        "embedded_table": "relief_bulletins_embedded",
        "id_col": "bulletin_id",
        "text_col": "raw_bulletin_text",
        "metadata_cols": [
            "bulletin_id", "state_code", "metro_area", "service_region",
            "program_name", "administering_agency", "funding_stream",
            "requires_open_habitability_case", "residential_tenants_only",
            "intake_url", "data_provenance", "effective_date", "raw_bulletin_text"
        ],
    },
}


# ------------------------------------------------------------------------------
# Helpers: BigQuery Table Ingestion & Embedding
# ------------------------------------------------------------------------------

def get_project_id(explicit_project: Optional[str] = None) -> str:
    """Resolves GCP Project ID from argument, hardcoded default, environment variable, or gcloud config."""
    if explicit_project:
        return explicit_project
    if DEFAULT_PROJECT_ID:
        return DEFAULT_PROJECT_ID
    if os.environ.get("GOOGLE_CLOUD_PROJECT"):
        return os.environ["GOOGLE_CLOUD_PROJECT"]
    try:
        import subprocess
        res = subprocess.run(
            ["gcloud", "config", "get-value", "project"],
            capture_output=True, text=True, check=True
        )
        project = res.stdout.strip()
        if project:
            return project
    except Exception:
        pass
    raise RuntimeError(
        "Could not determine GCP project. Pass --project-id or run 'gcloud config set project <PROJECT_ID>'."
    )


def ensure_dataset(bq_client: bigquery.Client, dataset_id: str, location: str = DEFAULT_LOCATION) -> bigquery.Dataset:
    """Creates BigQuery dataset if it doesn't already exist."""
    full_dataset_id = f"{bq_client.project}.{dataset_id}"
    dataset = bigquery.Dataset(full_dataset_id)
    dataset.location = location
    dataset = bq_client.create_dataset(dataset, exists_ok=True)
    print(f"[BigQuery] Dataset verified: {full_dataset_id} in {location}")
    return dataset


def load_parquet_to_bigquery(
    bq_client: bigquery.Client,
    dataset_id: str,
    table_id: str,
    parquet_path: Path,
) -> None:
    """Loads a local Parquet file into a BigQuery table with schema auto-detection."""
    full_table_id = f"{bq_client.project}.{dataset_id}.{table_id}"
    print(f"[BigQuery] Loading {parquet_path.name} -> {full_table_id}...")

    df = pd.read_parquet(parquet_path)
    job_config = bigquery.LoadJobConfig(
        write_disposition=bigquery.WriteDisposition.WRITE_TRUNCATE,
        source_format=bigquery.SourceFormat.PARQUET,
    )

    # Convert geometry / object types if needed for BigQuery compatibility
    if "property_geom" in df.columns:
        df = df.drop(columns=["property_geom"])

    job = bq_client.load_table_from_dataframe(df, full_table_id, job_config=job_config)
    job.result()  # Wait for completion
    print(f"[BigQuery] Loaded {len(df):,} rows into {full_table_id}")


def create_embedded_tables_bigquery_native(
    bq_client: bigquery.Client,
    dataset_id: str,
    connection_id: str = DEFAULT_CONNECTION_ID,
    endpoint: str = "text-embedding-004",
) -> None:
    """
    Executes BigQuery SQL to generate embeddings using BigQuery ML native AI.EMBED().
    Requires the Vertex AI connection (e.g. us.a4i-vertex) with roles/aiplatform.user.
    """
    project = bq_client.project

    for name, config in TABLE_DEFINITIONS.items():
        src_table = f"`{project}.{dataset_id}.{config['bq_table']}`"
        dest_table = f"`{project}.{dataset_id}.{config['embedded_table']}`"
        text_col = config["text_col"]
        select_cols = ", ".join(config["metadata_cols"])

        print(f"\n[BigQuery AI.EMBED] Embedding {src_table} -> {dest_table}...")

        sql = f"""
        CREATE OR REPLACE TABLE {dest_table} AS
        SELECT
          {select_cols},
          embedded.result AS embedding
        FROM (
          SELECT *,
            AI.EMBED(
              {text_col},
              connection_id => '{connection_id}',
              endpoint => '{endpoint}'
            ) AS embedded
          FROM {src_table}
        )
        WHERE embedded.status = '';
        """

        try:
            query_job = bq_client.query(sql)
            query_job.result()
            print(f"[BigQuery AI.EMBED] Successfully created {dest_table}")
        except Exception as e:
            print(f"[ERROR] Failed creating {dest_table} with native AI.EMBED: {e}")
            print("Tip: Ensure the Vertex AI connection exists and has 'roles/aiplatform.user' permission.")
            raise e


def embed_locally_with_python(
    data_dir: Path,
    output_dir: Path,
    project_id: str,
    location: str = "us-central1",
    model_name: str = "text-embedding-004",
) -> Dict[str, pd.DataFrame]:
    """
    Alternative embedding method using Python Vertex AI SDK (batch embedding)
    and saves local `_embedded.parquet` files.
    """
    try:
        from vertexai.language_models import TextEmbeddingModel, TextEmbeddingInput
        import vertexai
        vertexai.init(project=project_id, location=location)
        model = TextEmbeddingModel.from_pretrained(model_name)
    except Exception as e:
        print(f"[Python Embed] Could not initialize Vertex AI SDK ({e}). Checking google.genai...")
        raise e

    output_dir.mkdir(parents=True, exist_ok=True)
    embedded_dfs = {}

    for name, config in TABLE_DEFINITIONS.items():
        parquet_file = data_dir / config["parquet_name"]
        if not parquet_file.exists():
            print(f"[Warning] File not found: {parquet_file}")
            continue

        print(f"\n[Python Embed] Processing {name} ({parquet_file.name})...")
        df = pd.read_parquet(parquet_file)
        text_col = config["text_col"]

        texts = df[text_col].fillna("").astype(str).tolist()
        batch_size = 100
        embeddings: List[List[float]] = []

        for i in range(0, len(texts), batch_size):
            batch = [TextEmbeddingInput(t, "RETRIEVAL_DOCUMENT") for t in texts[i:i + batch_size]]
            results = model.get_embeddings(batch)
            embeddings.extend([r.values for r in results])
            print(f"  Embedded {len(embeddings)}/{len(texts)} rows...", end="\r")

        print(f"\n  Done embedding {len(df)} rows.")
        df["embedding"] = embeddings

        out_path = output_dir / f"{name}_embedded.parquet"
        df.to_parquet(out_path, index=False)
        print(f"  Saved local embedded copy to: {out_path}")
        embedded_dfs[name] = df

    return embedded_dfs


# ------------------------------------------------------------------------------
# Semantic Search Demonstration / Agent Query Helper
# ------------------------------------------------------------------------------

def generate_agent_search_sql(
    project_id: str,
    dataset_id: str,
    tenant_narrative: str,
    connection_id: str = DEFAULT_CONNECTION_ID,
    endpoint: str = "text-embedding-004",
) -> Dict[str, str]:
    """
    Generates exact BigQuery VECTOR_SEARCH queries for:
    1. Similar 311 habitability complaints (enforcing residential & open case filters)
    2. Applicable municipal housing ordinance statutes
    3. Matching emergency rental relief programs
    """
    escaped_query = tenant_narrative.replace("'", "\\'")

    # 1. 311 Complaints Search with Decoy-resilience filters
    complaints_sql = f"""
    SELECT
      base.request_id,
      base.block_address,
      base.census_tract_geoid,
      base.property_type,
      base.inspection_status,
      base.closed_date,
      ROUND(distance, 4) AS cosine_distance,
      base.complaint_narrative
    FROM VECTOR_SEARCH(
      TABLE `{project_id}.{dataset_id}.complaints_embedded`,
      'embedding',
      (
        SELECT AI.EMBED(
          '{escaped_query}',
          connection_id => '{connection_id}',
          endpoint => '{endpoint}'
        ).result AS query_vec
      ),
      query_column_to_search => 'query_vec',
      top_k => 20,
      options => '{{"use_brute_force":true}}'
    )
    WHERE base.property_type = 'Residential'
      AND base.closed_date IS NULL
    ORDER BY distance ASC
    LIMIT 10;
    """

    # 2. Statutes Search
    statutes_sql = f"""
    SELECT
      base.statute_section_id,
      base.jurisdiction,
      base.code_citation,
      base.ordinance_title,
      ROUND(distance, 4) AS cosine_distance,
      base.raw_statute_text
    FROM VECTOR_SEARCH(
      TABLE `{project_id}.{dataset_id}.statutes_embedded`,
      'embedding',
      (
        SELECT AI.EMBED(
          '{escaped_query}',
          connection_id => '{connection_id}',
          endpoint => '{endpoint}'
        ).result AS query_vec
      ),
      query_column_to_search => 'query_vec',
      top_k => 5,
      options => '{{"use_brute_force":true}}'
    )
    ORDER BY distance ASC
    LIMIT 5;
    """

    # 3. Relief Bulletins Search
    relief_sql = f"""
    SELECT
      base.bulletin_id,
      base.program_name,
      base.administering_agency,
      base.requires_open_habitability_case,
      base.residential_tenants_only,
      ROUND(distance, 4) AS cosine_distance,
      base.raw_bulletin_text
    FROM VECTOR_SEARCH(
      TABLE `{project_id}.{dataset_id}.relief_bulletins_embedded`,
      'embedding',
      (
        SELECT AI.EMBED(
          '{escaped_query}',
          connection_id => '{connection_id}',
          endpoint => '{endpoint}'
        ).result AS query_vec
      ),
      query_column_to_search => 'query_vec',
      top_k => 5,
      options => '{{"use_brute_force":true}}'
    )
    ORDER BY distance ASC
    LIMIT 5;
    """

    return {
        "complaints_search": complaints_sql,
        "statutes_search": statutes_sql,
        "relief_search": relief_sql,
    }


# ------------------------------------------------------------------------------
# Main Entry Point
# ------------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Vectorize eviction filings, 311 complaints, statutes, and relief bulletins for BigQuery Vector Search."
    )
    project_root = Path(__file__).resolve().parent.parent
    default_data_dir = project_root / "data"

    parser.add_argument("--project-id", type=str, default=None, help="GCP Project ID")
    parser.add_argument("--dataset", type=str, default=DEFAULT_DATASET, help="Target BigQuery Dataset")
    parser.add_argument("--location", type=str, default=DEFAULT_LOCATION, help="BigQuery Dataset Location (default: US)")
    parser.add_argument("--data-dir", type=Path, default=default_data_dir, help="Directory containing parquet files")
    parser.add_argument("--connection-id", type=str, default=DEFAULT_CONNECTION_ID, help="BigQuery Cloud Resource connection ID")
    parser.add_argument("--endpoint", type=str, default=DEFAULT_EMBEDDING_MODEL, help="Embedding endpoint (e.g. text-embedding-004)")
    parser.add_argument("--load-raw", action="store_true", help="Load base raw parquet files to BigQuery first")
    parser.add_argument("--method", choices=["bq-native", "python-sdk", "generate-sql-only"], default="bq-native",
                        help="Vectorization method: BigQuery AI.EMBED (bq-native) or Python SDK (python-sdk)")

    args = parser.parse_args()
    project_id = get_project_id(args.project_id)
    print(f"Active GCP Project: {project_id}")
    print(f"Target Dataset:     {project_id}.{args.dataset} ({args.location})")
    print(f"Vectorization Mode: {args.method}")

    bq_client = bigquery.Client(project=project_id, location=args.location)
    ensure_dataset(bq_client, args.dataset, args.location)

    # 1. Load Raw Parquets to BigQuery (if requested or missing)
    if args.load_raw or args.method == "bq-native":
        for name, config in TABLE_DEFINITIONS.items():
            p_file = args.data_dir / config["parquet_name"]
            if p_file.exists():
                load_parquet_to_bigquery(bq_client, args.dataset, config["bq_table"], p_file)
            else:
                print(f"[Warning] Parquet file missing: {p_file}")

    # 2. Perform Embeddings
    if args.method == "bq-native":
        create_embedded_tables_bigquery_native(
            bq_client=bq_client,
            dataset_id=args.dataset,
            connection_id=args.connection_id,
            endpoint=args.endpoint,
        )
    elif args.method == "python-sdk":
        embed_locally_with_python(
            data_dir=args.data_dir,
            output_dir=args.data_dir,
            project_id=project_id,
            model_name=args.endpoint,
        )

    # 3. Print Sample Vector Search Queries for your Agent
    sample_narrative = (
        "I received an eviction summons. We have had no heat during freezing temperatures, "
        "and black mold is spreading in the bedrooms. I owe $4,500 in arrears and need emergency rental relief."
    )
    queries = generate_agent_search_sql(
        project_id=project_id,
        dataset_id=args.dataset,
        tenant_narrative=sample_narrative,
        connection_id=args.connection_id,
        endpoint=args.endpoint,
    )

    print("\n==============================================================================")
    print(" SAMPLE VECTOR SEARCH QUERIES READY FOR AGENT TRIAGE")
    print("==============================================================================")
    print("\n-- 1. Semantic Search: 311 Residential Complaints (with Decoy Filters)")
    print(queries["complaints_search"])
    print("\n-- 2. Semantic Search: Housing Ordinance Statutes")
    print(queries["statutes_search"])
    print("\n-- 3. Semantic Search: Rental Relief Bulletins")
    print(queries["relief_search"])


if __name__ == "__main__":
    main()
