import { NextResponse } from "next/server.js";
import { handleAdminStatsRequest } from "../../../../lib/adminStats.ts";

export async function GET(request: Request) {
  try {
    const result = await handleAdminStatsRequest(request);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to load admin stats";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
