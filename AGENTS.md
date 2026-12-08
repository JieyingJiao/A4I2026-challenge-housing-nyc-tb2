# AGENTS.md — Tenant Stabilization Navigator (Frontend)

> Instructions for Google Antigravity. Place this file at the **root of the team's GitHub repo**.
> I am the **frontend engineer**. Teammates own the ADK agent and BigQuery work. Your job is to
> import a custom UI for our ADK agent, wire it up, and deploy both pieces to Cloud Run.

---

## 0. Project context (read first)

- Hackathon: Google Cloud, **Challenge 02 – Affordable Housing Stability & Eviction Prevention Navigator**.
- Users: a legal-aid paralegal or municipal housing counselor doing tenant intake under time pressure.
- The judges said explicitly: **not a dashboard, and not a single query with a chat box.** The UI is a
  *working conversation* where rich results (hazard records, statutes, fund matches, memo) appear
  **inline as the agent calls tools**, plus a live "case file" panel that updates as case details change.
- Backend: Python **Google ADK** agent (`root_agent`) whose tools query **BigQuery Vector Search**
  (AI.EMBED + VECTOR_SEARCH).
- Final deliverable for the user: a **Tenant Stabilization Brief** (corroborated residential complaints,
  matching habitability statute, matching emergency relief fund + why the household qualifies, equity
  audit of the corridor, what public records can't prove alone, and a drafted legal-aid intake memo).

## 1. Ground rules

1. **Do not change agent logic, prompts, tools or SQL** in the backend package. You may only ADD:
   `server.py`, `Dockerfile`, `requirements` entries, `.dockerignore`. If a change to the backend
   seems necessary, stop and write the request to `docs/backend-requests.md` instead.
2. Never commit secrets, `.env` files, service-account keys or API keys. Use Cloud Run env vars and
   Application Default Credentials. Add `.env*` to `.gitignore`.
3. Work on a branch named `feat/custom-ui`. Commit in small steps with clear messages. Do not push to
   `main` or open a PR unless I ask.
4. Use current docs as the source of truth whenever an API looks different from what's written here.
   Library versions move fast:
   - ADK + AG-UI: https://adk.dev/integrations/ag-ui/ and https://adk.dev/integrations/copilotkit/
   - CopilotKit + ADK: https://docs.copilotkit.ai/adk
   - ADK on Cloud Run: https://adk.dev/deploy/cloud-run/
5. Before running any `gcloud` command that creates or changes cloud resources, show me the command
   and wait for my approval.
