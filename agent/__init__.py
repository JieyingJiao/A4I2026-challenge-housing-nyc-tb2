"""ADK agent package exporting `root_agent` for `adk web` and `server.py`."""

from agent.agent import root_agent
from agent.sub_agents.tenant_status_agent import tenant_status_agent

__all__ = ["root_agent", "tenant_status_agent"]
