import { createPublicClient, formatUnits, http } from 'viem';
import { polygonAmoy } from 'viem/chains';
import { BOOTH_REGISTRY_ABI } from '@repo/contracts-sdk';
import { WEB3_CONFIG } from '../config/env';

export interface BoothInfo {
  id: string;
  name: string;
  location: string;
  coordinates?: string;
  address: string;
  collateralUsdc: number;
  description: string;
}

let cachedBooths: BoothInfo[] | null = null;
let inFlightPromise: Promise<BoothInfo[]> | null = null;

const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

async function fetchWithTimeout(url: string, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchIpfsMeta(ipfsHash: string) {
  const cid = ipfsHash.replace(/^ipfs:\/\//i, '').replace(/^\/?ipfs\//i, '').trim();
  if (!cid) return null;
  const customGateway = WEB3_CONFIG.PINATA_GATEWAY.replace(/\/$/, '').replace(/\/ipfs$/i, '');
  const gateways = [
    ...(customGateway ? [`${customGateway}/ipfs/${cid}`] : []),
    `https://gateway.pinata.cloud/ipfs/${cid}`,
    `https://ipfs.io/ipfs/${cid}`,
    `https://dweb.link/ipfs/${cid}`,
  ];
  try {
    return await Promise.any(
      gateways.map(async (url) => {
        const res = await fetchWithTimeout(url, 6000);
        if (!res.ok) throw new Error('IPFS fetch failed');
        return await res.json();
      })
    );
  } catch {
    return null;
  }
}

async function fetchPublicBoothMap(): Promise<
  Record<string, { store_name?: string; physical_address?: string; coordinates?: string }>
> {
  if (!WEB3_CONFIG.API_URL) return {};
  try {
    const res = await fetchWithTimeout(`${WEB3_CONFIG.API_URL.replace(/\/$/, '')}/api/booths`, 5000);
    if (!res.ok) return {};
    const data = (await res.json()) as {
      booths?: Array<{
        wallet_address?: string;
        store_name?: string;
        physical_address?: string;
        coordinates?: string;
      }>;
    };
    const map: Record<string, { store_name?: string; physical_address?: string; coordinates?: string }> = {};
    for (const row of data.booths || []) {
      if (row.wallet_address) {
        map[row.wallet_address.toLowerCase()] = row;
      }
    }
    return map;
  } catch {
    return {};
  }
}

export function getCachedBooths(): BoothInfo[] {
  return cachedBooths ?? [];
}

export async function fetchRegisteredBooths(forceRefresh = false): Promise<BoothInfo[]> {
  if (!forceRefresh && cachedBooths) return cachedBooths;
  if (!forceRefresh && inFlightPromise) return inFlightPromise;

  inFlightPromise = (async () => {
    const publicClient = createPublicClient({
      chain: polygonAmoy,
      transport: http(WEB3_CONFIG.PUBLIC_RPC_URL),
    });

    const addresses = await publicClient.readContract({
      address: WEB3_CONFIG.BOOTH_REGISTRY_ADDRESS as `0x${string}`,
      abi: BOOTH_REGISTRY_ABI,
      functionName: 'getBoothAddresses',
    });

    const [boothResults, publicBoothMap] = await Promise.all([
      publicClient.multicall({
        contracts: addresses.map((addr) => ({
          address: WEB3_CONFIG.BOOTH_REGISTRY_ADDRESS as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: 'booths' as const,
          args: [addr] as const,
        })),
      }),
      fetchPublicBoothMap(),
    ]);

    const approvedEntries = addresses
      .map((addr, idx) => ({ addr, res: boothResults[idx] }))
      .filter(
        (
          entry
        ): entry is {
          addr: `0x${string}`;
          res: { status: 'success'; result: readonly [string, bigint, number, bigint] };
        } => entry.res?.status === 'success' && entry.res.result[2] === 1
      );

    const settled = await Promise.allSettled(
      approvedEntries.map(async ({ addr, res }): Promise<BoothInfo> => {
        const [ipfsHash, collateralRaw] = res.result;
        const dbFallback = publicBoothMap[addr.toLowerCase()];
        let name = dbFallback?.store_name?.trim() || `Booth ${shortAddress(addr)}`;
        let location = dbFallback?.physical_address?.trim() || 'Location details unavailable';
        let coordinates = dbFallback?.coordinates?.trim() || '';
        let description = '';

        if (ipfsHash) {
          const meta = await fetchIpfsMeta(ipfsHash);
          if (meta) {
            name = meta.storeName || meta.name || meta.boothName || name;
            location = meta.address || meta.location || meta.physicalAddress || location;
            coordinates = (typeof meta.coordinates === 'string' && meta.coordinates.trim()) || coordinates;
            description = meta.description || '';
          }
        }

        return {
          id: addr,
          name,
          location,
          coordinates: coordinates || undefined,
          address: addr,
          collateralUsdc: Number(formatUnits(collateralRaw, 6)),
          description,
        };
      })
    );

    const list = settled
      .filter((r): r is PromiseFulfilledResult<BoothInfo> => r.status === 'fulfilled')
      .map((r) => r.value);

    cachedBooths = list;
    return list;
  })();

  try {
    return await inFlightPromise;
  } finally {
    inFlightPromise = null;
  }
}
