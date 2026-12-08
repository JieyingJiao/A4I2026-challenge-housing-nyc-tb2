import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normalizeBaseUrl(raw?: string): string {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  const isLocalDefault = !trimmed || trimmed === "http://localhost:8000";
  const resolved = !isLocalDefault
    ? trimmed
    : (process.env.AGENT_URL || trimmed || "http://localhost:8000").trim();
  return resolved.replace(/\/+$/, "");
}

/**
 * GET /api/adk?agentUrl=...
 * Probes the target URL to detect whether `adk web` / `adk api_server` or `server.py` (AG-UI) is live.
 */
export async function GET(req: NextRequest) {
  const customUrl = req.nextUrl.searchParams.get("agentUrl") || undefined;
  const baseUrl = normalizeBaseUrl(customUrl);

  try {
    // 1) Check `adk web` / `adk api_server` `/list-apps`
    const listRes = await fetch(`${baseUrl}/list-apps`, {
      method: "GET",
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });

    if (listRes.ok) {
      const apps = await listRes.json();
      const appList = Array.isArray(apps) ? apps : [];
      return NextResponse.json({
        ok: true,
        protocol: "adk-web",
        baseUrl,
        apps: appList,
        defaultApp: process.env.ADK_APP_NAME || appList[0] || "agent",
      });
    }
  } catch {
    // Fall through to AG-UI check
  }

  try {
    // 2) Check `server.py` AG-UI `/healthz`
    const healthRes = await fetch(`${baseUrl}/healthz`, {
      method: "GET",
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });

    if (healthRes.ok) {
      return NextResponse.json({
        ok: true,
        protocol: "ag-ui",
        baseUrl,
        apps: ["navigator"],
        defaultApp: "navigator",
      });
    }
  } catch {
    // Offline -> UI gracefully falls back to Interactive Demo Mode
  }

  return NextResponse.json({
    ok: false,
    protocol: "demo",
    baseUrl,
    apps: [],
    defaultApp: "navigator",
  });
}

/**
 * POST /api/adk
 * Bridges the Custom UI directly to `adk web` / `adk api_server`:
 *   1. Ensures session exists via POST /apps/{app}/users/{user}/sessions/{session} (with initial case state)
 *   2. Streams SSE events from POST /run_sse without buffering so tool calls & text render progressively
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      message,
      sessionId = "intake-session-1",
      userId = "intake-worker",
      appName: requestedApp,
      caseState,
      agentUrl,
    } = body as {
      message: string;
      sessionId?: string;
      userId?: string;
      appName?: string;
      caseState?: Record<string, unknown>;
      agentUrl?: string;
    };

    const baseUrl = normalizeBaseUrl(agentUrl);

    // Resolve app name from `/list-apps` if not explicitly known
    let appName = requestedApp || process.env.ADK_APP_NAME || "";
    if (!appName) {
      try {
        const listRes = await fetch(`${baseUrl}/list-apps`, {
          cache: "no-store",
          signal: AbortSignal.timeout(2500),
        });
        if (listRes.ok) {
          const apps = await listRes.json();
          if (Array.isArray(apps) && apps.length > 0) {
            appName = apps[0];
          }
        }
      } catch {
        // ignore
      }
    }
    if (!appName) appName = "agent";

    // Ensure or update ADK session state
    const sessionEndpoint = `${baseUrl}/apps/${encodeURIComponent(
      appName
    )}/users/${encodeURIComponent(userId)}/sessions/${encodeURIComponent(
      sessionId
    )}`;

    try {
      const checkSession = await fetch(sessionEndpoint, {
        method: "GET",
        cache: "no-store",
      });
      if (!checkSession.ok) {
        await fetch(sessionEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            state: caseState ? { case: caseState } : {},
          }),
        });
      }
    } catch {
      // Proceed to /run_sse attempt
    }

    // Stream directly from ADK `/run_sse` without buffering (`await res.text()` avoided per AGENTS.md §7)
    const sseRes = await fetch(`${baseUrl}/run_sse`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        app_name: appName,
        user_id: userId,
        session_id: sessionId,
        new_message: {
          role: "user",
          parts: [{ text: message }],
        },
        state_delta: caseState ? { case: caseState } : undefined,
        streaming: true,
      }),
    });

    if (!sseRes.ok || !sseRes.body) {
      const errText = await sseRes.text().catch(() => "ADK server error");
      return NextResponse.json(
        { error: `ADK /run_sse returned ${sseRes.status}: ${errText}` },
        { status: sseRes.status || 502 }
      );
    }

    return new Response(sseRes.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to reach ADK web backend",
      },
      { status: 502 }
    );
  }
}
