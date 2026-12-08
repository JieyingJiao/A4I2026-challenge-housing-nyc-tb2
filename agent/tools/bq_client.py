"""Shared BigQuery client and environment configuration for the Housing Navigator agents."""

from __future__ import annotations

import os
import re
from datetime import date, datetime
from decimal import Decimal
from functools import lru_cache
from typing import Any, Dict, Optional

from google.cloud import bigquery

try:
    from google.adk.tools.tool_context import ToolContext
except ImportError:  # pragma: no cover
    ToolContext = Any  # type: ignore[assignment,misc]

DEFAULT_DATASET = "a4i_housing"
DEFAULT_EMBEDDING_DATASET = "a4i_housing_embedding"
DEFAULT_METRO = "New York"
DEFAULT_LOCATION = "US"
DEFAULT_BQ_CONNECTION = "us.a4i-vertex"
DEFAULT_EMBEDDING_ENDPOINT = "gemini-embedding-2"
DEFAULT_NYC_TRACT = "36005006900"


def get_project_id() -> str:
    """Resolve the active GCP project ID from env or Application Default Credentials."""
    project = (
        os.environ.get("GOOGLE_CLOUD_PROJECT")
        or os.environ.get("GCP_PROJECT")
        or os.environ.get("DEVSHELL_PROJECT_ID")
    )
    if project:
        return project
    return get_bq_client().project


def get_dataset_id() -> str:
    return os.environ.get("A4I_DATASET", DEFAULT_DATASET)


def get_embedding_dataset_id() -> str:
    return os.environ.get("A4I_EMBEDDING_DATASET", DEFAULT_EMBEDDING_DATASET)


def get_metro() -> str:
    return os.environ.get("A4I_METRO", DEFAULT_METRO)


def get_location() -> str:
    return os.environ.get("A4I_LOCATION", DEFAULT_LOCATION)


def get_bq_connection() -> str:
    return (
        os.environ.get("A4I_VERTEX_CONNECTION")
        or os.environ.get("A4I_BQ_CONNECTION")
        or DEFAULT_BQ_CONNECTION
    )


def get_embedding_endpoint() -> str:
    return os.environ.get("A4I_EMBEDDING_ENDPOINT", DEFAULT_EMBEDDING_ENDPOINT)


def fq_table(table_name: str, client: Optional[bigquery.Client] = None) -> str:
    """Return a fully-qualified backtick-ready BigQuery table reference."""
    project = client.project if client is not None else get_project_id()
    return f"{project}.{get_dataset_id()}.{table_name}"


def fq_embedding_table(table_name: str, client: Optional[bigquery.Client] = None) -> str:
    """Return a fully-qualified reference in the embedding/filings dataset."""
    project = client.project if client is not None else get_project_id()
    return f"{project}.{get_embedding_dataset_id()}.{table_name}"


@lru_cache(maxsize=4)
def _cached_bq_client(project: Optional[str], location: str) -> bigquery.Client:
    return bigquery.Client(project=project, location=location)


def get_bq_client() -> bigquery.Client:
    """Return a cached BigQuery client authenticated via ADC (Cloud Shell / Cloud Run)."""
    project = (
        os.environ.get("GOOGLE_CLOUD_PROJECT")
        or os.environ.get("GCP_PROJECT")
        or os.environ.get("DEVSHELL_PROJECT_ID")
        or None
    )
    return _cached_bq_client(project, get_location())


def _json_safe(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def _row_to_dict(row: bigquery.Row) -> Dict[str, Any]:
    return {k: _json_safe(v) for k, v in dict(row).items()}


def _get_case_state(tool_context: Optional[ToolContext]) -> Dict[str, Any]:
    if tool_context is None:
        return {}
    state = getattr(tool_context, "state", None)
    if state is None:
        return {}
    case = state.get("case")
    return dict(case) if isinstance(case, dict) else {}


def normalize_geoid(tract_geoid: str) -> str:
    """Preserve 11-character census tract GEOIDs as zero-padded strings."""
    cleaned = re.sub(r"\D", "", str(tract_geoid or "").strip())
    if not cleaned:
        raw = str(tract_geoid or "").strip()
        return raw
    return cleaned.zfill(11) if len(cleaned) <= 11 else cleaned
