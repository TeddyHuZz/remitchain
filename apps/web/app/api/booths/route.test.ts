import test from "node:test";
import assert from "node:assert/strict";
import { GET } from "./route.ts";

test("GET /api/booths returns unconfigured empty list when DATABASE_URL is absent", async () => {
  const prev = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const res = await GET();
    assert.equal(res.status, 200);
    const body = (await res.json()) as { booths: unknown[]; configured: boolean };
    assert.equal(body.configured, false);
    assert.deepEqual(body.booths, []);
  } finally {
    if (prev !== undefined) {
      process.env.DATABASE_URL = prev;
    }
  }
});
