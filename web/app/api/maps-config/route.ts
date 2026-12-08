import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || "").trim();
  return NextResponse.json(
    {
      configured: Boolean(apiKey),
      apiKey,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
