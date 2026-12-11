# RemitChain

> **Final Year Project (FYP):** A gasless stablecoin remittance and local cash-out platform built for Indonesian migrant workers in Malaysia, enabling fast, low-fee USDC transfers to Indonesia with real-time Chainlink FX estimates and physical IDR off-ramping at verified merchant booths.

---

## Problem & FYP Motivation

Cross-border remittances along the Malaysia–Indonesia corridor traditionally suffer from high fees, opaque exchange-rate spreads, and multi-day settlement delays. RemitChain replaces traditional remittance rails with:

- **Gasless USDC Transfers (Account Abstraction):** Workers send USDC on Polygon Amoy without holding native POL for gas, powered by ZeroDev Kernel v3.1 smart accounts and Web3Auth social login.
- **Pre-Transfer Chainlink USD → IDR Estimate:** Before sending, users see a daily-locked `USD / IDR` rate sourced from Chainlink's `IDR / USD` Data Feed on Polygon Mainnet (`0x80a5cb83ce268Ed11a6EFC4bBF0beC39dF35Db21`), with net IDR payout calculated after applicable fees.
- **Physical Cash-Out Escrow:** Recipients in Indonesia can off-ramp USDC into physical Indonesian Rupiah (IDR) at verified local merchant booths using a pickup code locked in `RemittanceEscrow`.

---

## Use Cases

| Use Case | Actor | Flow Summary |
| :--- | :--- | :--- |
| **1. Daily-Locked FX Estimate** | Sender (Malaysia) | App fetches today's `USD/IDR` rate from `/api/fx-rate` (locked once per day in `UTC+8` from Chainlink Mainnet) and displays net IDR received before transfer. |
| **2. Direct Gasless Transfer** | Sender → Recipient | Sends USDC directly to a recipient wallet address with `$0` gas (`0%` platform fee) via ZeroDev Paymaster. |
| **3. Atomic Split Remittance** | Sender → Family + Savings | Splits a single USDC transfer by ratio (`80/20`, `70/30`, or `50/50`) between a family address and a personal savings address in one atomic `UserOperation`. |
| **4. Booth Cash-Out Off-Ramp** | Sender → Booth → Recipient | Locks USDC in `RemittanceEscrow` with a `keccak256(pickupCode)` hash (`0.50%` platform fee + `1.00%` booth commission). The verified booth claims the USDC on-chain using the pickup code and hands physical IDR to the recipient. |
| **5. Savings Yield Vault** | Worker / Recipient | Deposits idle USDC into `YieldVault` to earn configurable APY and withdraw principal + accrued interest on demand. |
| **6. Merchant Booth Onboarding** | Merchant & Admin | Merchants stake USDC collateral and pin store metadata to IPFS via `/api/ipfs` (`BoothRegistry.applyForBooth`); admins review and approve/revoke booths in the Next.js Admin Dashboard. |

---

## System Architecture

### High-Level Architecture

```mermaid
flowchart LR
    subgraph Mobile["Mobile App (Expo / React Native)"]
        UI["DashboardScreen / BoothsTab / YieldTab / HistoryTab"]
        WS["walletService (ZeroDev Kernel v3.1 + Web3Auth)"]
        FXC["fxService"]
    end

    subgraph Web["Web Backend & Portals (Next.js 16)"]
        Portals["Admin Dashboard & Booth Application"]
        API_FX["/api/fx-rate (Daily Lock)"]
        API_OTHERS["/api/ipfs, /api/merchants, /api/payouts, /api/history, /api/webhooks/alchemy"]
    end

    subgraph Data["Off-Chain Storage & Oracles"]
        Neon["Neon Serverless Postgres"]
        Pinata["Pinata IPFS"]
        CL["Polygon Mainnet Chainlink IDR/USD Feed"]
    end

    subgraph Chain["Polygon Amoy Testnet (Chain ID: 80002)"]
        USDC["MockUSDC / Amoy USDC"]
        Escrow["RemittanceEscrow"]
        Registry["BoothRegistry"]
        Vault["YieldVault"]
    end

    UI --> WS
    UI --> FXC
    FXC --> API_FX
    FXC -. "Fallback direct read" .-> CL
    API_FX --> CL
    API_FX --> Neon
    Portals --> API_OTHERS
    API_OTHERS --> Neon
    API_OTHERS --> Pinata
    WS --> USDC
    WS --> Escrow
    WS --> Registry
    WS --> Vault
```

### Cash-Out & Chainlink FX Sequence

```mermaid
sequenceDiagram
    actor Sender as Migrant Worker (MY)
    participant App as Mobile App
    participant API as Next.js /api/fx-rate
    participant CL as Chainlink IDR/USD (Polygon Mainnet)
    participant Escrow as RemittanceEscrow (Polygon Amoy)
    actor Booth as Verified Booth (ID)

    App->>API: GET /api/fx-rate
    API->>CL: latestRoundData() (if not locked today)
    CL-->>API: IDR/USD answer (8 decimals)
    API-->>App: Locked daily USD/IDR rate
    Sender->>App: Enter USDC amount & select Cash-Out
    App-->>Sender: Show net IDR estimate (after 1.50% total fee)
    Sender->>Escrow: createOrder(booth, amount, keccak256(pickupCode), ttl)
    Sender-->>Booth: Recipient shares pickupCode in person
    Booth->>Escrow: claimOrder(orderId, pickupCode)
    Escrow-->>Booth: 99.5% USDC payout (0.5% to treasury)
    Booth-->>Sender: Physical IDR handed to recipient
```

---

## Monorepo Structure

```text
remitchain/
├── apps/
│   ├── mobile/                 # Expo React Native wallet app (ZeroDev AA, Web3Auth, Expo SecureStore)
│   └── web/                    # Next.js 16 web portal (Admin Dashboard, Booth Application, API routes)
├── packages/
│   ├── contracts/              # Foundry Solidity project (RemittanceEscrow, BoothRegistry, YieldVault, MockUSDC)
│   ├── contracts-sdk/          # Shared TypeScript ABIs, chain constants, and Chainlink FX conversion helpers
│   ├── eslint-config/          # Shared ESLint presets
│   └── typescript-config/      # Shared tsconfig presets
└── docs/                       # Audit reports, brand guidelines, and FYP integration plans
```

---

## Requirements & Prerequisites

### Tooling
- **Node.js** `>= 18` (Node 22+ recommended for running built-in `.ts` tests with `node --test`)
- **pnpm** `9.0.0` (`packageManager: pnpm@9.0.0`)
- **Foundry** (`forge`, `cast`) for compiling, testing, and deploying Solidity contracts in `packages/contracts`
- **Expo / Android Studio or Xcode** (optional, for running `apps/mobile` on a simulator or physical device)

### External Services (Free Tiers Supported)
- **Polygon Amoy RPC** (public RPC `https://rpc-amoy.polygon.technology/` or Alchemy Amoy RPC)
- **ZeroDev (Sandbox)** & **Web3Auth (Sapphire Devnet)** for gasless Account Abstraction & social login
- **Pinata** for IPFS booth metadata pinning
- **Neon Serverless Postgres** for merchant PII, payout records, indexed history, and daily-locked FX rates
- **Alchemy Webhooks** (optional) for indexing on-chain events into Neon

---

## Getting Started

### 1. Install Dependencies
```sh
pnpm install
```

### 2. Configure Environment Variables
Copy the example environment files and populate your credentials:
- `packages/contracts/.env` from [packages/contracts/.env.example](packages/contracts/.env.example)
- `apps/web/.env.local` from [apps/web/.env.example](apps/web/.env.example)
- `apps/mobile/.env` from [apps/mobile/.env.example](apps/mobile/.env.example)

### 3. Build & Test Smart Contracts (`packages/contracts`)
```sh
cd packages/contracts
forge build
forge test
```
To deploy `MockUSDC`, `BoothRegistry`, `YieldVault`, and `RemittanceEscrow` to Polygon Amoy:
```sh
forge script script/DeployAll.s.sol --rpc-url $POLYGON_AMOY_RPC_URL --broadcast
```

### 4. Run Web App & Tests (`apps/web`)
```sh
cd apps/web
pnpm dev          # Starts Next.js on http://localhost:3000
pnpm test         # Runs Node unit tests (IPFS, Alchemy webhook, FX rate, security, SDK)
pnpm check-types  # Runs next typegen && tsc --noEmit
```

### 5. Run Mobile App (`apps/mobile`)
```sh
cd apps/mobile
pnpm start        # Starts Expo dev server
pnpm android      # Builds/runs Android app
./node_modules/.bin/tsc --noEmit
```

---

## Deployed Contracts (Polygon Amoy Testnet, Chain ID `80002`)

| Contract | Address | Explorer |
| :--- | :--- | :--- |
| **MockUSDC** | `0x90A66141ceA0debC115F99096E053346D3458e37` | [Polygonscan](https://amoy.polygonscan.com/address/0x90A66141ceA0debC115F99096E053346D3458e37) |
| **BoothRegistry** | `0xF186E47A637EA5871B19E0b61B1c2CC8995f877A` | [Polygonscan](https://amoy.polygonscan.com/address/0xF186E47A637EA5871B19E0b61B1c2CC8995f877A) |
| **YieldVault** | `0x5b7eae9FDd39f37C585eDE291a27c152BB47c5fA` | [Polygonscan](https://amoy.polygonscan.com/address/0x5b7eae9FDd39f37C585eDE291a27c152BB47c5fA) |
| **RemittanceEscrow** | `0xc66707DB5eBDFb3311316C1d28dFca7be186364c` | [Polygonscan](https://amoy.polygonscan.com/address/0xc66707DB5eBDFb3311316C1d28dFca7be186364c) |

---

## License

This project was developed as a **Final Year Project (FYP)** for academic and demonstration purposes on the Polygon Amoy Testnet.
