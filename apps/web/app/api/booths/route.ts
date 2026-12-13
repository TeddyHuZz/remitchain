import { NextResponse } from "next/server.js";
import { getDb } from "../../../lib/db.ts";

export async function GET() {
  const db = getDb();
  if (!db) {
    return NextResponse.json({ booths: [], configured: false });
  }

  try {
    const rows = await db`
      SELECT wallet_address, store_name, physical_address, coordinates
      FROM merchants
      ORDER BY updated_at DESC
    `;
    return NextResponse.json({ booths: rows, configured: true });
  } catch (error) {
    console.error("Failed to fetch public booths:", error);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
}
