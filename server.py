import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from ag_ui_adk import ADKAgent, add_adk_fastapi_endpoint

try:
    from agent.agent import root_agent
except ImportError as exc:
    try:
        from agent import root_agent
    except ImportError:
        raise ImportError(
            "Could not import `root_agent` from `agent.agent` or `agent`. "
            "Ensure the ADK backend package is present at `agent/`."
        ) from exc

# Support both older/newer ag-ui-adk constructors cleanly
if hasattr(ADKAgent, "from_app"):
    from google.adk.apps import App

    adk_app = App(name="navigator", root_agent=root_agent)
    navigator = ADKAgent.from_app(
        app=adk_app,
        user_id="intake-worker",
        use_in_memory_services=True,
    )
else:
    navigator = ADKAgent(
        adk_agent=root_agent,
        app_name="navigator",
        user_id="intake-worker",
        use_in_memory_services=True,
    )

app = FastAPI(title="Tenant Stabilization Navigator API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.getenv("ALLOWED_ORIGINS", "*").split(",")
        if origin.strip()
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)
add_adk_fastapi_endpoint(app, navigator, path="/")


@app.get("/healthz")
def healthz():
    return {"ok": True, "agent": "navigator"}
