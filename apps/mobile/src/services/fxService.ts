import { createPublicClient, http } from 'viem';
import { polygon } from 'viem/chains';
import {
  AGGREGATOR_V3_ABI,
  CHAINLINK_IDR_USD_FEED_POLYGON,
  POLYGON_MAINNET_RPC,
  computeUsdToIdrRate,
} from '@repo/contracts-sdk';
import { WEB3_CONFIG } from '../config/env';

export interface DailyIdrRate {
  rate: number;
  date: string;
  source: 'api' | 'chainlink-direct';
}

export function formatIdr(amountIdr: number): string {
  return `Rp ${Math.round(amountIdr).toLocaleString('en-US')}`;
}

export async function fetchDailyIdrRate(): Promise<DailyIdrRate> {
  if (WEB3_CONFIG.API_URL) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${WEB3_CONFIG.API_URL.replace(/\/$/, '')}/api/fx-rate`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as { rate?: number; date?: string };
        if (typeof data.rate === 'number' && data.rate > 0) {
          return {
            rate: data.rate,
            date: data.date || new Date().toISOString().slice(0, 10),
            source: 'api',
          };
        }
      }
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }

  const client = createPublicClient({
    chain: polygon,
    transport: http(POLYGON_MAINNET_RPC),
  });

  const [decimals, roundData] = await Promise.all([
    client.readContract({
      address: CHAINLINK_IDR_USD_FEED_POLYGON,
      abi: AGGREGATOR_V3_ABI,
      functionName: 'decimals',
    }),
    client.readContract({
      address: CHAINLINK_IDR_USD_FEED_POLYGON,
      abi: AGGREGATOR_V3_ABI,
      functionName: 'latestRoundData',
    }),
  ]);

  const [, answer] = roundData;
  return {
    rate: computeUsdToIdrRate(answer, Number(decimals)),
    date: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
    source: 'chainlink-direct',
  };
}
