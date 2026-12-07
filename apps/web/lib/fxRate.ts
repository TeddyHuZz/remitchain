import { createPublicClient, http } from "viem";
import { polygon } from "viem/chains";
import {
  AGGREGATOR_V3_ABI,
  CHAINLINK_IDR_USD_FEED_POLYGON,
  POLYGON_MAINNET_RPC,
  computeUsdToIdrRate,
} from "@repo/contracts-sdk";
import { getDb } from "./db.ts";

export interface DailyFxRate {
  pair: "USD/IDR";
  rate: number;
  date: string;
  roundId: string;
  feedAddress: string;
  lockedAt: string;
  source: "chainlink-daily-lock";
}

export interface ChainlinkSnapshot {
  rate: number;
  roundId: string;
  feedAddress: string;
}

export interface FxRateDeps {
  getDateKey?: () => string;
  fetchChainlinkRate?: () => Promise<ChainlinkSnapshot>;
  db?: ReturnType<typeof getDb>;
}

let memoryCache: DailyFxRate | null = null;

export function resetFxRateCacheForTest() {
  memoryCache = null;
}

export function getMalaysiaDateKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export async function fetchChainlinkIdrRate(): Promise<ChainlinkSnapshot> {
  const feedAddress = (process.env.CHAINLINK_IDR_USD_FEED_ADDRESS ||
    CHAINLINK_IDR_USD_FEED_POLYGON) as `0x${string}`;
  const rpcUrl = process.env.POLYGON_MAINNET_RPC_URL || POLYGON_MAINNET_RPC;

  const client = createPublicClient({
    chain: polygon,
    transport: http(rpcUrl),
  });

  const [decimals, roundData] = await Promise.all([
    client.readContract({
      address: feedAddress,
      abi: AGGREGATOR_V3_ABI,
      functionName: "decimals",
    }),
    client.readContract({
      address: feedAddress,
      abi: AGGREGATOR_V3_ABI,
      functionName: "latestRoundData",
    }),
  ]);

  const [roundId, answer] = roundData;
  const rate = computeUsdToIdrRate(answer, Number(decimals));

  return {
    rate,
    roundId: roundId.toString(),
    feedAddress,
  };
}

export async function getDailyLockedFxRate(deps: FxRateDeps = {}): Promise<DailyFxRate> {
  const dateKey = (deps.getDateKey ?? getMalaysiaDateKey)();

  if (memoryCache && memoryCache.date === dateKey) {
    return memoryCache;
  }

  const db = deps.db !== undefined ? deps.db : getDb();

  if (db) {
    await db`
      CREATE TABLE IF NOT EXISTS fx_daily_rates (
        rate_date TEXT PRIMARY KEY,
        pair TEXT NOT NULL,
        usd_to_idr DOUBLE PRECISION NOT NULL,
        round_id TEXT NOT NULL,
        feed_address TEXT NOT NULL,
        locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    const existing = await db`
      SELECT usd_to_idr, round_id, feed_address, locked_at
      FROM fx_daily_rates
      WHERE rate_date = ${dateKey} AND pair = 'USD/IDR'
      LIMIT 1
    `;

    if (existing.length > 0) {
      const row = existing[0] as {
        usd_to_idr: number;
        round_id: string;
        feed_address: string;
        locked_at: string | Date;
      };
      const locked: DailyFxRate = {
        pair: "USD/IDR",
        rate: Number(row.usd_to_idr),
        date: dateKey,
        roundId: String(row.round_id),
        feedAddress: String(row.feed_address),
        lockedAt: new Date(row.locked_at).toISOString(),
        source: "chainlink-daily-lock",
      };
      memoryCache = locked;
      return locked;
    }
  }

  const snapshot = await (deps.fetchChainlinkRate ?? fetchChainlinkIdrRate)();
  const lockedAt = new Date().toISOString();

  if (db) {
    await db`
      INSERT INTO fx_daily_rates (rate_date, pair, usd_to_idr, round_id, feed_address, locked_at)
      VALUES (${dateKey}, 'USD/IDR', ${snapshot.rate}, ${snapshot.roundId}, ${snapshot.feedAddress}, ${lockedAt})
      ON CONFLICT (rate_date) DO NOTHING
    `;

    const saved = await db`
      SELECT usd_to_idr, round_id, feed_address, locked_at
      FROM fx_daily_rates
      WHERE rate_date = ${dateKey} AND pair = 'USD/IDR'
      LIMIT 1
    `;

    if (saved.length > 0) {
      const row = saved[0] as {
        usd_to_idr: number;
        round_id: string;
        feed_address: string;
        locked_at: string | Date;
      };
      const locked: DailyFxRate = {
        pair: "USD/IDR",
        rate: Number(row.usd_to_idr),
        date: dateKey,
        roundId: String(row.round_id),
        feedAddress: String(row.feed_address),
        lockedAt: new Date(row.locked_at).toISOString(),
        source: "chainlink-daily-lock",
      };
      memoryCache = locked;
      return locked;
    }
  }

  const locked: DailyFxRate = {
    pair: "USD/IDR",
    rate: snapshot.rate,
    date: dateKey,
    roundId: snapshot.roundId,
    feedAddress: snapshot.feedAddress,
    lockedAt,
    source: "chainlink-daily-lock",
  };
  memoryCache = locked;
  return locked;
}
