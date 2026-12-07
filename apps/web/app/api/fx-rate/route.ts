import { NextResponse } from "next/server.js";
import { getDailyLockedFxRate } from "../../../lib/fxRate.ts";

export async function GET() {
  try {
    const fxRate = await getDailyLockedFxRate();
    return NextResponse.json(fxRate, {
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to fetch Chainlink FX rate";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
