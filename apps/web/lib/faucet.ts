import { createPublicClient, createWalletClient, http, isAddress, parseGwei } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygonAmoy } from "viem/chains";
import {
  AMOY_PUBLIC_RPC,
  CIRCLE_AMOY_USDC_ADDRESS,
  MOCK_USDC_ABI,
} from "@repo/contracts-sdk";

export const ONE_MILLION_USDC = 1_000_000n * 1_000_000n;
export const AUTO_FAUCET_THRESHOLD = 10_000n * 1_000_000n;

export interface FaucetResult {
  minted: boolean;
  configured: boolean;
  alreadyFunded?: boolean;
  txHash?: string;
  amountUsdc?: string;
  error?: string;
}

export interface FaucetDeps {
  minterPrivateKey?: string;
  usdcAddress?: string;
  readBalance?: (address: `0x${string}`, usdcAddress: `0x${string}`) => Promise<bigint>;
  mintTo?: (
    to: `0x${string}`,
    amount: bigint,
    usdcAddress: `0x${string}`,
    minterKey: `0x${string}`
  ) => Promise<`0x${string}`>;
}

function normalizePrivateKey(raw: string): `0x${string}` {
  const trimmed = raw.trim();
  return (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as `0x${string}`;
}

async function defaultReadBalance(
  address: `0x${string}`,
  usdcAddress: `0x${string}`
): Promise<bigint> {
  const publicClient = createPublicClient({
    chain: polygonAmoy,
    transport: http(process.env.NEXT_PUBLIC_RPC_URL || AMOY_PUBLIC_RPC),
  });
  return publicClient.readContract({
    address: usdcAddress,
    abi: MOCK_USDC_ABI,
    functionName: "balanceOf",
    args: [address],
  });
}

async function defaultMintTo(
  to: `0x${string}`,
  amount: bigint,
  usdcAddress: `0x${string}`,
  minterKey: `0x${string}`
): Promise<`0x${string}`> {
  const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL || AMOY_PUBLIC_RPC;
  const account = privateKeyToAccount(minterKey);
  const publicClient = createPublicClient({
    chain: polygonAmoy,
    transport: http(rpcUrl),
  });
  const walletClient = createWalletClient({
    account,
    chain: polygonAmoy,
    transport: http(rpcUrl),
  });
  const txHash = await walletClient.writeContract({
    address: usdcAddress,
    abi: MOCK_USDC_ABI,
    functionName: "mint",
    args: [to, amount],
    maxPriorityFeePerGas: parseGwei("30"),
    maxFeePerGas: parseGwei("60"),
  });
  await publicClient.waitForTransactionReceipt({ hash: txHash });
  return txHash;
}

export async function handleFaucetRequest(
  request: Request,
  deps: FaucetDeps = {}
): Promise<{ status: number; body: FaucetResult }> {
  const minterRaw = deps.minterPrivateKey ?? process.env.FAUCET_MINTER_PRIVATE_KEY ?? "";
  const usdcAddress = deps.usdcAddress ?? process.env.NEXT_PUBLIC_USDC_ADDRESS ?? "";

  if (
    !minterRaw.trim() ||
    !isAddress(usdcAddress) ||
    usdcAddress.toLowerCase() === CIRCLE_AMOY_USDC_ADDRESS.toLowerCase()
  ) {
    return {
      status: 200,
      body: { minted: false, configured: false },
    };
  }

  let body: { address?: unknown };
  try {
    body = (await request.json()) as { address?: unknown };
  } catch {
    return {
      status: 400,
      body: { minted: false, configured: true, error: "Invalid JSON body" },
    };
  }

  const target = typeof body?.address === "string" ? body.address.trim() : "";
  if (!isAddress(target)) {
    return {
      status: 400,
      body: { minted: false, configured: true, error: "Invalid wallet address" },
    };
  }

  const balance = await (deps.readBalance ?? defaultReadBalance)(
    target as `0x${string}`,
    usdcAddress as `0x${string}`
  );
  if (balance >= AUTO_FAUCET_THRESHOLD) {
    return {
      status: 200,
      body: { minted: false, configured: true, alreadyFunded: true },
    };
  }

  const txHash = await (deps.mintTo ?? defaultMintTo)(
    target as `0x${string}`,
    ONE_MILLION_USDC,
    usdcAddress as `0x${string}`,
    normalizePrivateKey(minterRaw)
  );

  return {
    status: 200,
    body: {
      minted: true,
      configured: true,
      txHash,
      amountUsdc: "1000000",
    },
  };
}
