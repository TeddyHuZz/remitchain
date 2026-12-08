import test from "node:test";
import assert from "node:assert/strict";
import {
  computePayoutSuccessRate,
  handleAdminStatsRequest,
} from "../../../../lib/adminStats.ts";

test("computePayoutSuccessRate calculates percentage and handles zero orders", () => {
  assert.equal(computePayoutSuccessRate(0, 0), null);
  assert.equal(computePayoutSuccessRate(3, 4), 75);
  assert.equal(computePayoutSuccessRate(5, 4), 100);
});

test("handleAdminStatsRequest rejects missing auth headers, expired timestamps, and non-admins", async () => {
  const noHeaders = await handleAdminStatsRequest(new Request("http://localhost/api/admin/stats"));
  assert.equal(noHeaders.status, 401);

  const now = 1_700_000_000_000;
  const expired = await handleAdminStatsRequest(
    new Request("http://localhost/api/admin/stats", {
      headers: {
        "x-wallet-address": "0x1111111111111111111111111111111111111111",
        "x-wallet-signature": "0xdeadbeef",
        "x-wallet-timestamp": String(now - 2 * 60 * 60 * 1000),
      },
    }),
    { now: () => now }
  );
  assert.equal(expired.status, 401);

  const forbidden = await handleAdminStatsRequest(
    new Request("http://localhost/api/admin/stats", {
      headers: {
        "x-wallet-address": "0x1111111111111111111111111111111111111111",
        "x-wallet-signature": "0xdeadbeef",
        "x-wallet-timestamp": String(now),
      },
    }),
    {
      now: () => now,
      verifyWalletSignature: async () => true,
      checkIsAdmin: async () => false,
    }
  );
  assert.equal(forbidden.status, 403);
});

test("handleAdminStatsRequest returns aggregated DB and on-chain metrics for authorized admin", async () => {
  const now = 1_700_000_000_000;
  let queryIndex = 0;
  const fakeDb = (async () => {
    queryIndex += 1;
    if (queryIndex === 1) {
      return [{ total_payouts: 3, payout_volume: 150.5, payout_commissions: 1.505 }];
    }
    if (queryIndex === 2) {
      return [{ total_transfers: 12, transfer_volume: 640.25 }];
    }
    return [{ total_users: 7 }];
  }) as unknown as NonNullable<Parameters<typeof handleAdminStatsRequest>[1]>["db"];

  const res = await handleAdminStatsRequest(
    new Request("http://localhost/api/admin/stats", {
      headers: {
        "x-wallet-address": "0x1111111111111111111111111111111111111111",
        "x-wallet-signature": "0xdeadbeef",
        "x-wallet-timestamp": String(now),
      },
    }),
    {
      db: fakeDb,
      now: () => now,
      verifyWalletSignature: async () => true,
      checkIsAdmin: async () => true,
      readTotalEscrowOrders: async () => 4,
    }
  );

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    configured: true,
    totalUsers: 7,
    totalPayouts: 3,
    payoutVolumeUsdc: 150.5,
    payoutCommissionsUsdc: 1.505,
    totalEscrowOrders: 4,
    payoutSuccessRate: 75,
    totalTransfers: 12,
    transferVolumeUsdc: 640.25,
  });
});
