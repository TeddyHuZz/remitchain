import { NextResponse } from "next/server.js";
import { createPublicClient, decodeEventLog, formatUnits, http, isAddress, keccak256, toBytes } from "viem";
import { polygonAmoy } from "viem/chains";
import { AMOY_PUBLIC_RPC } from "@repo/contracts-sdk";
import { getDb } from "../../../lib/db.ts";

const ORDER_CLAIMED_TOPIC = keccak256(toBytes("OrderClaimed(uint256,address,uint256,uint256)"));

const ORDER_CLAIMED_EVENT_ABI = [
  {
    type: "event",
    name: "OrderClaimed",
    inputs: [
      { name: "orderId", type: "uint256", indexed: true },
      { name: "booth", type: "address", indexed: true },
      { name: "boothPayout", type: "uint256", indexed: false },
      { name: "platformFee", type: "uint256", indexed: false },
    ],
  },
] as const;

export async function GET(request: Request) {
  const db = getDb();
  if (!db) {
    return NextResponse.json({ payouts: 0, volume: 0, commissions: 0, configured: false });
  }

  const { searchParams } = new URL(request.url);
  const booth = searchParams.get("booth")?.toLowerCase();
  if (!booth || !isAddress(booth)) {
    return NextResponse.json({ error: "Invalid booth address" }, { status: 400 });
  }

  const rows = await db`
    SELECT
      COUNT(*)::int AS payouts,
      COALESCE(SUM(amount_usdc), 0)::float AS volume,
      COALESCE(SUM(commission_usdc), 0)::float AS commissions
    FROM payouts
    WHERE booth_address = ${booth}
  `;

  return NextResponse.json({
    payouts: rows[0]?.payouts ?? 0,
    volume: rows[0]?.volume ?? 0,
    commissions: rows[0]?.commissions ?? 0,
    configured: true,
  });
}

export async function POST(request: Request) {
  try {
    const db = getDb();
    if (!db) {
      return NextResponse.json({ saved: false, configured: false });
    }

    const body = await request.json();
    const { boothAddress, txHash } = body ?? {};
    if (
      !isAddress(boothAddress) ||
      typeof txHash !== "string" ||
      !/^0x[a-fA-F0-9]{64}$/.test(txHash)
    ) {
      return NextResponse.json({ error: "Invalid payout payload" }, { status: 400 });
    }

    const escrowAddress = process.env.NEXT_PUBLIC_REMITTANCE_ESCROW_ADDRESS;
    if (!escrowAddress || !isAddress(escrowAddress)) {
      return NextResponse.json({ error: "Escrow contract not configured" }, { status: 500 });
    }

    const publicClient = createPublicClient({
      chain: polygonAmoy,
      transport: http(process.env.NEXT_PUBLIC_RPC_URL || AMOY_PUBLIC_RPC),
    });
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash as `0x${string}` });
    if (receipt.status !== "success") {
      return NextResponse.json({ error: "Transaction failed on-chain" }, { status: 400 });
    }

    let claimedOrderId: bigint | null = null;
    let grossAmountWei = 0n;

    for (const log of receipt.logs) {
      if (
        log.address.toLowerCase() !== escrowAddress.toLowerCase() ||
        log.topics[0] !== ORDER_CLAIMED_TOPIC
      ) {
        continue;
      }
      try {
        const decoded = decodeEventLog({
          abi: ORDER_CLAIMED_EVENT_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.args.booth.toLowerCase() === boothAddress.toLowerCase()) {
          claimedOrderId = decoded.args.orderId;
          grossAmountWei = decoded.args.boothPayout + decoded.args.platformFee;
          break;
        }
      } catch {
        continue;
      }
    }

    if (claimedOrderId === null || grossAmountWei <= 0n) {
      return NextResponse.json(
        { error: "No matching OrderClaimed event found in receipt" },
        { status: 403 }
      );
    }

    const amountUsdc = Number(formatUnits(grossAmountWei, 6));
    const commissionUsdc = Number((amountUsdc * 0.01).toFixed(6));
    await db`
      INSERT INTO payouts (booth_address, order_id, amount_usdc, commission_usdc, tx_hash)
      VALUES (${boothAddress.toLowerCase()}, ${Number(claimedOrderId)}, ${amountUsdc}, ${commissionUsdc}, ${txHash})
      ON CONFLICT (tx_hash) DO NOTHING
    `;

    return NextResponse.json({ saved: true, configured: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to verify payout";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
