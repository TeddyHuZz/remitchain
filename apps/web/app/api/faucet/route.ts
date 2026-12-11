import { NextResponse } from "next/server.js";
import { handleFaucetRequest } from "../../../lib/faucet.ts";

export async function POST(request: Request) {
  try {
    const result = await handleFaucetRequest(request);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Faucet mint failed";
    return NextResponse.json(
      { minted: false, configured: true, error: message },
      { status: 500 }
    );
  }
}
