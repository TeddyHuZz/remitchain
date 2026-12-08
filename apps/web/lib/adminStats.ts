import { createPublicClient, http, isAddress, verifyMessage } from "viem";
import { polygonAmoy } from "viem/chains";
import {
  AMOY_PUBLIC_RPC,
  BOOTH_REGISTRY_ABI,
  REMITTANCE_ESCROW_ABI,
} from "@repo/contracts-sdk";
import { getDb } from "./db.ts";

export interface AdminStats {
  configured: boolean;
  totalUsers: number;
  totalPayouts: number;
  payoutVolumeUsdc: number;
  payoutCommissionsUsdc: number;
  totalEscrowOrders: number;
  payoutSuccessRate: number | null;
  totalTransfers: number;
  transferVolumeUsdc: number;
}

export interface AdminStatsDeps {
  db?: ReturnType<typeof getDb>;
  now?: () => number;
  verifyWalletSignature?: (
    address: `0x${string}`,
    message: string,
    signature: `0x${string}`
  ) => Promise<boolean>;
  checkIsAdmin?: (address: `0x${string}`) => Promise<boolean>;
  readTotalEscrowOrders?: () => Promise<number>;
}

const SESSION_WINDOW_MS = 60 * 60 * 1000;

async function defaultCheckIsAdmin(address: `0x${string}`): Promise<boolean> {
  const registryAddress = process.env.NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS;
  if (!registryAddress || !isAddress(registryAddress)) {
    throw new Error("Registry not configured");
  }
  const publicClient = createPublicClient({
    chain: polygonAmoy,
    transport: http(process.env.NEXT_PUBLIC_RPC_URL || AMOY_PUBLIC_RPC),
  });
  const allowed = await publicClient.readContract({
    address: registryAddress as `0x${string}`,
    abi: BOOTH_REGISTRY_ABI,
    functionName: "isAdmin",
    args: [address],
  });
  return Boolean(allowed);
}

async function defaultReadTotalEscrowOrders(): Promise<number> {
  const escrowAddress = process.env.NEXT_PUBLIC_REMITTANCE_ESCROW_ADDRESS;
  if (!escrowAddress || !isAddress(escrowAddress)) {
    return 0;
  }
  const publicClient = createPublicClient({
    chain: polygonAmoy,
    transport: http(process.env.NEXT_PUBLIC_RPC_URL || AMOY_PUBLIC_RPC),
  });
  const nextOrderId = await publicClient.readContract({
    address: escrowAddress as `0x${string}`,
    abi: REMITTANCE_ESCROW_ABI,
    functionName: "nextOrderId",
  });
  return nextOrderId > 0n ? Number(nextOrderId - 1n) : 0;
}

export function computePayoutSuccessRate(
  totalPayouts: number,
  totalEscrowOrders: number
): number | null {
  if (totalEscrowOrders <= 0) return null;
  return Math.min(100, Number(((totalPayouts / totalEscrowOrders) * 100).toFixed(1)));
}

export async function handleAdminStatsRequest(
  request: Request,
  deps: AdminStatsDeps = {}
): Promise<{ status: number; body: AdminStats | { error: string } }> {
  const address = request.headers.get("x-wallet-address");
  const signature = request.headers.get("x-wallet-signature");
  const timestampRaw = request.headers.get("x-wallet-timestamp");
  const timestamp = timestampRaw ? Number(timestampRaw) : NaN;

  if (!address || !isAddress(address) || !signature || !Number.isFinite(timestamp)) {
    return { status: 401, body: { error: "Unauthorized" } };
  }

  const nowMs = (deps.now ?? Date.now)();
  if (Math.abs(nowMs - timestamp) > SESSION_WINDOW_MS) {
    return { status: 401, body: { error: "Expired signature" } };
  }

  const message = `RemitChain Admin Login:${address.toLowerCase()}:${timestamp}`;
  const valid = await (deps.verifyWalletSignature ??
    ((addr, msg, sig) => verifyMessage({ address: addr, message: msg, signature: sig })))(
    address as `0x${string}`,
    message,
    signature as `0x${string}`
  );
  if (!valid) {
    return { status: 401, body: { error: "Invalid signature" } };
  }

  let isAdmin = false;
  try {
    isAdmin = await (deps.checkIsAdmin ?? defaultCheckIsAdmin)(address as `0x${string}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Registry check failed";
    return { status: 500, body: { error: msg } };
  }
  if (!isAdmin) {
    return { status: 403, body: { error: "Forbidden: Admin access required" } };
  }

  const totalEscrowOrders = await (deps.readTotalEscrowOrders ?? defaultReadTotalEscrowOrders)().catch(
    () => 0
  );

  const db = deps.db !== undefined ? deps.db : getDb();
  if (!db) {
    return {
      status: 200,
      body: {
        configured: false,
        totalUsers: 0,
        totalPayouts: 0,
        payoutVolumeUsdc: 0,
        payoutCommissionsUsdc: 0,
        totalEscrowOrders,
        payoutSuccessRate: null,
        totalTransfers: 0,
        transferVolumeUsdc: 0,
      },
    };
  }

  const [payoutRows, txRows, userRows] = await Promise.all([
    db`
      SELECT
        COUNT(*)::int AS total_payouts,
        COALESCE(SUM(amount_usdc), 0)::float AS payout_volume,
        COALESCE(SUM(commission_usdc), 0)::float AS payout_commissions
      FROM payouts
    `,
    db`
      SELECT
        COUNT(*)::int AS total_transfers,
        COALESCE(SUM(amount_usdc), 0)::float AS transfer_volume
      FROM transactions
    `,
    db`
      SELECT COUNT(DISTINCT wallet)::int AS total_users
      FROM (
        SELECT LOWER(wallet_address) AS wallet FROM push_tokens
        UNION
        SELECT LOWER(from_address) AS wallet FROM transactions
        UNION
        SELECT LOWER(to_address) AS wallet FROM transactions
        UNION
        SELECT LOWER(wallet_address) AS wallet FROM merchants
      ) AS all_wallets
    `,
  ]);

  const totalPayouts = Number(payoutRows[0]?.total_payouts ?? 0);
  const payoutVolumeUsdc = Number(payoutRows[0]?.payout_volume ?? 0);
  const payoutCommissionsUsdc = Number(payoutRows[0]?.payout_commissions ?? 0);
  const totalTransfers = Number(txRows[0]?.total_transfers ?? 0);
  const transferVolumeUsdc = Number(txRows[0]?.transfer_volume ?? 0);
  const totalUsers = Number(userRows[0]?.total_users ?? 0);

  return {
    status: 200,
    body: {
      configured: true,
      totalUsers,
      totalPayouts,
      payoutVolumeUsdc,
      payoutCommissionsUsdc,
      totalEscrowOrders,
      payoutSuccessRate: computePayoutSuccessRate(totalPayouts, totalEscrowOrders),
      totalTransfers,
      transferVolumeUsdc,
    },
  };
}
