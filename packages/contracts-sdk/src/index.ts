export const AMOY_CHAIN_ID = 80002;
export const AMOY_PUBLIC_RPC = "https://rpc-amoy.polygon.technology/";
export const CIRCLE_AMOY_USDC_ADDRESS = "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582" as const;
export const POLYGON_MAINNET_RPC = "https://polygon-bor-rpc.publicnode.com";
export const CHAINLINK_IDR_USD_FEED_POLYGON = "0x80a5cb83ce268Ed11a6EFC4bBF0beC39dF35Db21" as const;
export const CASH_OUT_PLATFORM_FEE_BPS = 50;
export const CASH_OUT_BOOTH_FEE_BPS = 100;

export interface BoothMetadata {
  storeName: string;
  address: string;
  coordinates?: string;
  description?: string;
}

export const ERC20_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const MOCK_USDC_ABI = [
  ...ERC20_ABI,
  {
    type: "function",
    name: "faucet",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export const BOOTH_REGISTRY_ABI = [
  {
    type: "function",
    name: "owner",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "getBoothAddresses",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address[]" }],
  },
  {
    type: "function",
    name: "booths",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "ipfsHash", type: "string" },
      { name: "collateral", type: "uint256" },
      { name: "status", type: "uint8" },
      { name: "submittedAt", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "applyForBooth",
    stateMutability: "nonpayable",
    inputs: [
      { name: "_ipfsHash", type: "string" },
      { name: "_collateralAmount", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "reviewBooth",
    stateMutability: "nonpayable",
    inputs: [
      { name: "_vendor", type: "address" },
      { name: "_status", type: "uint8" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "cancelApplication",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "requestExit",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "revokeBooth",
    stateMutability: "nonpayable",
    inputs: [{ name: "_vendor", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "exitRequestedAt",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "COOLDOWN_PERIOD",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "isAdmin",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "getAdminAddresses",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address[]" }],
  },
  {
    type: "function",
    name: "addAdmin",
    stateMutability: "nonpayable",
    inputs: [{ name: "account", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "removeAdmin",
    stateMutability: "nonpayable",
    inputs: [{ name: "account", type: "address" }],
    outputs: [],
  },
] as const;

export const REMITTANCE_ESCROW_ABI = [
  {
    type: "function",
    name: "createOrder",
    stateMutability: "nonpayable",
    inputs: [
      { name: "booth", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "pickupCodeHash", type: "bytes32" },
      { name: "ttlSeconds", type: "uint256" },
    ],
    outputs: [{ name: "orderId", type: "uint256" }],
  },
  {
    type: "function",
    name: "claimOrder",
    stateMutability: "nonpayable",
    inputs: [
      { name: "orderId", type: "uint256" },
      { name: "pickupCode", type: "string" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "refundExpiredOrder",
    stateMutability: "nonpayable",
    inputs: [{ name: "orderId", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "nextOrderId",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "orders",
    stateMutability: "view",
    inputs: [{ name: "", type: "uint256" }],
    outputs: [
      { name: "sender", type: "address" },
      { name: "booth", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "pickupCodeHash", type: "bytes32" },
      { name: "expiresAt", type: "uint256" },
      { name: "status", type: "uint8" },
    ],
  },
] as const;

export const YIELD_VAULT_ABI = [
  {
    type: "function",
    name: "deposit",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "withdraw",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "principalOf",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "interestOf",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "apyBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const AGGREGATOR_V3_ABI = [
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
] as const;

export function computeUsdToIdrRate(idrUsdAnswer: bigint, decimals: number): number {
  if (idrUsdAnswer <= 0n) {
    throw new Error("Chainlink IDR/USD answer must be positive");
  }
  const scale = 10 ** decimals;
  return scale / Number(idrUsdAnswer);
}

export interface IdrEstimate {
  grossIdr: number;
  feeUsdc: number;
  netUsdc: number;
  netIdr: number;
}

export function computeIdrEstimate(
  usdcAmount: number,
  usdToIdrRate: number,
  isCashOut: boolean
): IdrEstimate {
  if (!Number.isFinite(usdcAmount) || usdcAmount <= 0 || !Number.isFinite(usdToIdrRate) || usdToIdrRate <= 0) {
    return { grossIdr: 0, feeUsdc: 0, netUsdc: 0, netIdr: 0 };
  }
  const feeBps = isCashOut ? CASH_OUT_PLATFORM_FEE_BPS + CASH_OUT_BOOTH_FEE_BPS : 0;
  const feeUsdc = (usdcAmount * feeBps) / 10_000;
  const netUsdc = usdcAmount - feeUsdc;
  return {
    grossIdr: Math.round(usdcAmount * usdToIdrRate),
    feeUsdc,
    netUsdc,
    netIdr: Math.round(netUsdc * usdToIdrRate),
  };
}
