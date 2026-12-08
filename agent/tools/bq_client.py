"""Shared BigQuery client and environment configuration for the Housing Navigator agents."""

from __future__ import annotations

import os
from functools import lru_cache
from google.cloud import bigquery

DEFAULT_DATASET = "a4i_housing"
DEFAULT_METRO = "New York"
DEFAULT_BQ_CONNECTION = "us.a4i-vertex"
DEFAULT_EMBEDDING_ENDPOINT = "gemini-embedding-2"


def get_project_id() -> str:
    """Resolve the active GCP project ID from env or Application Default Credentials."""
    project = (
        os.getenv("GOOGLE_CLOUD_PROJECT")
        or os.getenv("GCP_PROJECT")
        or os.getenv("DEVSHELL_PROJECT_ID")
    )
    if project:
        return project
    client = get_bq_client()
    return client.project


def get_dataset_id() -> str:
    return os.getenv("A4I_DATASET", DEFAULT_DATASET)


def get_metro() -> str:
    return os.getenv("A4I_METRO", DEFAULT_METRO)


def get_bq_connection() -> str:
    return os.getenv("A4I_BQ_CONNECTION", DEFAULT_BQ_CONNECTION)


def get_embedding_endpoint() -> str:
    return os.getenv("A4I_EMBEDDING_ENDPOINT", DEFAULT_EMBEDDING_ENDPOINT)


def fq_table(table_name: str) -> str:
    """Return a fully-qualified backtick-ready BigQuery table reference."""
    return f"{get_project_id()}.{get_dataset_id()}.{table_name}"


@lru_cache(maxsize=1)
def get_bq_client() -> bigquery.Client:
    """Return a cached BigQuery client authenticated via ADC (Cloud Shell / Cloud Run)."""
    project = (
        os.getenv("GOOGLE_CLOUD_PROJECT")
        or os.getenv("GCP_PROJECT")
        or os.getenv("DEVSHELL_PROJECT_ID")
    )
    return bigquery.Client(project=project) if project else bigquery.Client()
