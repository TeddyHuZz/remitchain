import test from "node:test";
import assert from "node:assert/strict";
import { computeIdrEstimate, computeUsdToIdrRate } from "@repo/contracts-sdk";
import { getDailyLockedFxRate, resetFxRateCacheForTest } from "../../../lib/fxRate.ts";

test("computeUsdToIdrRate converts 8-decimal Chainlink IDR/USD answer to USD/IDR", () => {
  const rate = computeUsdToIdrRate(6250n, 8);
  assert.equal(rate, 16000);
  assert.throws(() => computeUsdToIdrRate(0n, 8), /must be positive/);
});

test("computeIdrEstimate deducts 1.5% total fee for cash-out and 0% for direct/split", () => {
  const cashOut = computeIdrEstimate(100, 16000, true);
  assert.equal(cashOut.feeUsdc, 1.5);
  assert.equal(cashOut.netUsdc, 98.5);
  assert.equal(cashOut.grossIdr, 1_600_000);
  assert.equal(cashOut.netIdr, 1_576_000);

  const direct = computeIdrEstimate(100, 16000, false);
  assert.equal(direct.feeUsdc, 0);
  assert.equal(direct.netUsdc, 100);
  assert.equal(direct.netIdr, 1_600_000);

  const empty = computeIdrEstimate(0, 16000, true);
  assert.equal(empty.netIdr, 0);
});

test("getDailyLockedFxRate locks rate for the same day and refreshes on the next day", async () => {
  resetFxRateCacheForTest();
  let currentDate = "2026-12-07";
  let fetchCount = 0;

  const fetchChainlinkRate = async () => {
    fetchCount += 1;
    return {
      rate: fetchCount === 1 ? 16000 : 16250,
      roundId: String(100 + fetchCount),
      feedAddress: "0x80a5cb83ce268Ed11a6EFC4bBF0beC39dF35Db21",
    };
  };

  const first = await getDailyLockedFxRate({
    getDateKey: () => currentDate,
    fetchChainlinkRate,
    db: null,
  });
  assert.equal(first.rate, 16000);
  assert.equal(first.date, "2026-12-07");
  assert.equal(fetchCount, 1);

  const secondSameDay = await getDailyLockedFxRate({
    getDateKey: () => currentDate,
    fetchChainlinkRate,
    db: null,
  });
  assert.equal(secondSameDay.rate, 16000);
  assert.equal(fetchCount, 1);

  currentDate = "2026-12-08";
  const nextDay = await getDailyLockedFxRate({
    getDateKey: () => currentDate,
    fetchChainlinkRate,
    db: null,
  });
  assert.equal(nextDay.rate, 16250);
  assert.equal(nextDay.date, "2026-12-08");
  assert.equal(fetchCount, 2);
});
