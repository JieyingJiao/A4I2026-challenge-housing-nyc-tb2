"""ADK agent package exporting `root_agent` and specialist sub-agents."""

from . import agent as agent
from .agent import root_agent
from .sub_agents import (
    housing_tenure_agent,
    relief_program_agent,
    tenant_status_agent,
)

__all__ = [
    "agent",
    "root_agent",
    "tenant_status_agent",
    "housing_tenure_agent",
    "relief_program_agent",
]
