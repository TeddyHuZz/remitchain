"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Lock,
  ShieldWarning as ShieldAlert,
  Check,
  X,
  Wallet,
  SpinnerGap as Loader2,
  Warning as AlertTriangle
} from "@phosphor-icons/react";
import { createWalletClient, createPublicClient, custom, http, formatUnits, isAddress } from "viem";
import { polygonAmoy } from "viem/chains";
import { BOOTH_REGISTRY_ABI } from "@repo/contracts-sdk";
import { toast } from "sonner";
import type { AdminStats } from "../../lib/adminStats";
import {
  WalletControls,
  useEip6963Wallet,
  ensurePolygonAmoyChain,
  getAmoyGasOverrides,
} from "../components/WalletControls";
import styles from "./page.module.css";

interface Applicant {
  address: string;
  ipfsHash: string;
  collateral: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  submittedAt: number;
  storeName?: string;
  ownerName?: string;
  email?: string;
  addressText?: string;
  coordinates?: string;
  description?: string;
}

export default function AdminDashboard() {
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [loginError, setLoginError] = useState("");

  const [isContractOwner, setIsContractOwner] = useState(false);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [adminAddresses, setAdminAddresses] = useState<string[]>([]);
  const [newAdminInput, setNewAdminInput] = useState("");
  const [adminTxPending, setAdminTxPending] = useState(false);
  const [authSession, setAuthSession] = useState<{
    address: string;
    signature: string;
    timestamp: number;
  } | null>(null);
  const [systemStats, setSystemStats] = useState<AdminStats | null>(null);
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [txPending, setTxPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");
  const [walletMenuSignal, setWalletMenuSignal] = useState(0);
  const autoLoginAttemptedForRef = useRef<string | null>(null);

  const registryAddress = process.env.NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS;
  const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL || "https://rpc-amoy.polygon.technology/";

  const handleAccountReset = useCallback(() => {
    autoLoginAttemptedForRef.current = null;
    setIsAuthorized(false);
    setAuthSession(null);
    setSystemStats(null);
    setIsContractOwner(false);
    setIsAdminUser(false);
    setLoginError("");
  }, []);

  const {
    providers,
    selectedDetail,
    provider,
    walletAddress,
    isConnecting,
    connectWithProvider,
    switchAccountInCurrent,
    disconnect,
  } = useEip6963Wallet(handleAccountReset);

  useEffect(() => {
    const checkAdminAccess = async () => {
      if (!walletAddress || !registryAddress) return;
      try {
        const publicClient = createPublicClient({
          chain: polygonAmoy,
          transport: http(rpcUrl)
        });
        const [ownerAddr, adminAllowed] = await Promise.all([
          publicClient.readContract({
            address: registryAddress as `0x${string}`,
            abi: BOOTH_REGISTRY_ABI,
            functionName: "owner"
          }),
          publicClient.readContract({
            address: registryAddress as `0x${string}`,
            abi: BOOTH_REGISTRY_ABI,
            functionName: "isAdmin",
            args: [walletAddress as `0x${string}`]
          })
        ]);
        setIsContractOwner(ownerAddr.toLowerCase() === walletAddress.toLowerCase());
        setIsAdminUser(Boolean(adminAllowed));
      } catch (e) {
        console.error("Failed to check admin access", e);
      }
    };
    checkAdminAccess();
  }, [walletAddress, registryAddress]);

  const loadAdmins = async () => {
    if (!registryAddress) return;
    try {
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      const list = await publicClient.readContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "getAdminAddresses"
      });
      setAdminAddresses([...list]);
    } catch (e) {
      console.error("Failed to load admins", e);
    }
  };

  const loadSystemStats = async (session: {
    address: string;
    signature: string;
    timestamp: number;
  }) => {
    try {
      const res = await fetch("/api/admin/stats", {
        headers: {
          "x-wallet-address": session.address,
          "x-wallet-signature": session.signature,
          "x-wallet-timestamp": String(session.timestamp)
        }
      });
      if (res.ok) {
        const data = (await res.json()) as AdminStats;
        setSystemStats(data);
      }
    } catch (e) {
      console.error("Failed to load system stats", e);
    }
  };

  useEffect(() => {
    if (isAuthorized) {
      loadAdmins();
      if (authSession) {
        loadSystemStats(authSession);
      }
    }
  }, [isAuthorized, registryAddress, authSession]);

  // Load applicants from smart contract
  const loadApplicants = async () => {
    if (!registryAddress) return;
    setIsLoadingList(true);
    setActionError(null);
    try {
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });

      const addresses = await publicClient.readContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "getBoothAddresses"
      });

      const boothResults = await publicClient.multicall({
        contracts: addresses.map((addr) => ({
          address: registryAddress as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "booths" as const,
          args: [addr] as const
        }))
      });

      const statusMap = ["PENDING", "APPROVED", "REJECTED"] as const;
      const fetchIpfsMeta = async (ipfsHash: string) => {
        const customGateway = process.env.NEXT_PUBLIC_PINATA_GATEWAY?.replace(/\/$/, "");
        const gateways = [
          ...(customGateway ? [`${customGateway}/ipfs/${ipfsHash}`] : []),
          `https://gateway.pinata.cloud/ipfs/${ipfsHash}`,
          `https://ipfs.io/ipfs/${ipfsHash}`,
          `https://dweb.link/ipfs/${ipfsHash}`
        ];
        for (const url of gateways) {
          try {
            const metaRes = await fetch(url, { signal: AbortSignal.timeout(8000) });
            if (metaRes.ok) return await metaRes.json();
          } catch {
            continue;
          }
        }
        return null;
      };

      let merchantMap = new Map<
        string,
        {
          store_name?: string;
          owner_name?: string;
          email?: string;
          physical_address?: string;
          coordinates?: string;
        }
      >();
      if (authSession) {
        const merchantsRes = await fetch("/api/merchants", {
          headers: {
            "x-wallet-address": authSession.address,
            "x-wallet-signature": authSession.signature,
            "x-wallet-timestamp": String(authSession.timestamp),
          },
        }).catch(() => null);
        if (merchantsRes?.ok) {
          const data = (await merchantsRes.json()) as {
            merchants?: Array<{
              wallet_address: string;
              store_name?: string;
              owner_name?: string;
              email?: string;
              physical_address?: string;
              coordinates?: string;
            }>;
          };
          for (const row of data.merchants ?? []) {
            merchantMap.set(row.wallet_address.toLowerCase(), row);
          }
        }
      }

      const settled = await Promise.allSettled(
        addresses.map(async (addr, idx) => {
          const entry = boothResults[idx];
          if (!entry || entry.status !== "success") return null;
          const [ipfsHash, collateralRaw, statusNum, submittedAtRaw] = entry.result;
          const pii = merchantMap.get(addr.toLowerCase());
          const applicant: Applicant = {
            address: addr,
            ipfsHash,
            collateral: Number(formatUnits(collateralRaw, 6)),
            status: statusMap[statusNum] || "PENDING",
            submittedAt: Number(submittedAtRaw) * 1000,
            storeName: pii?.store_name,
            ownerName: pii?.owner_name,
            email: pii?.email,
            addressText: pii?.physical_address,
            coordinates: pii?.coordinates,
          };
          if (ipfsHash) {
            const meta = await fetchIpfsMeta(ipfsHash);
            if (meta) {
              applicant.storeName = applicant.storeName || meta.storeName;
              applicant.ownerName = applicant.ownerName || meta.ownerName;
              applicant.email = applicant.email || meta.email;
              applicant.addressText = applicant.addressText || meta.address;
              applicant.coordinates = applicant.coordinates || meta.coordinates;
              applicant.description = meta.description;
            }
          }
          return applicant;
        })
      );

      const loaded = settled
        .filter((r): r is PromiseFulfilledResult<Applicant | null> => r.status === "fulfilled" && r.value !== null)
        .map((r) => r.value!);

      setApplicants(loaded.reverse());
    } catch (e: any) {
      setActionError(e?.shortMessage || e?.message || "Failed to load booth list from contract.");
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    if (isAuthorized && registryAddress) {
      loadApplicants();
    }
  }, [isAuthorized, registryAddress, authSession]);

  const connectWallet = async () => {
    setActionError(null);
    await connectWithProvider();
  };

  const performAdminSignIn = useCallback(async () => {
    if (!provider || !walletAddress || !registryAddress) return;
    setLoginError("");
    try {
      const activeAccount = walletAddress as `0x${string}`;

      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      const [ownerAddr, adminAllowed] = await Promise.all([
        publicClient.readContract({
          address: registryAddress as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "owner"
        }),
        publicClient.readContract({
          address: registryAddress as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "isAdmin",
          args: [activeAccount]
        })
      ]);
      if (!adminAllowed) {
        setLoginError("Connected wallet is not an authorized BoothRegistry admin.");
        return;
      }

      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const loginTimestamp = Date.now();
      const loginSignature = await walletClient.signMessage({
        account: activeAccount,
        message: `RemitChain Admin Login:${activeAccount.toLowerCase()}:${loginTimestamp}`
      });
      setAuthSession({
        address: activeAccount,
        signature: loginSignature,
        timestamp: loginTimestamp
      });
      setIsContractOwner(ownerAddr.toLowerCase() === activeAccount.toLowerCase());
      setIsAdminUser(true);
      setIsAuthorized(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Wallet authentication failed.";
      setLoginError(message);
    }
  }, [provider, walletAddress, registryAddress, rpcUrl]);

  useEffect(() => {
    if (!walletAddress || !provider || !isAdminUser || isAuthorized) return;
    const key = walletAddress.toLowerCase();
    if (autoLoginAttemptedForRef.current === key) return;
    autoLoginAttemptedForRef.current = key;
    performAdminSignIn();
  }, [walletAddress, provider, isAdminUser, isAuthorized, performAdminSignIn]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    if (!provider || !walletAddress) {
      if (providers.length === 1) {
        await connectWithProvider(providers[0]);
      } else {
        setWalletMenuSignal((prev) => prev + 1);
      }
      return;
    }
    if (!registryAddress) {
      setLoginError("BoothRegistry contract address is not configured.");
      return;
    }
    await performAdminSignIn();
  };

  const ensureCorrectChain = async () => {
    await ensurePolygonAmoyChain(provider);
  };

  const handleReview = async (vendor: string, newStatus: number) => {
    const currentWallet = walletAddress;
    if (!currentWallet || !provider) {
      toast.error("Please connect your admin wallet first.");
      return;
    }

    if (!currentWallet || !registryAddress) return;

    setTxPending(newStatus === 1 ? "Approving booth..." : "Rejecting application...");
    setActionError(null);

    try {
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });

      const adminAllowed = await publicClient.readContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "isAdmin",
        args: [currentWallet as `0x${string}`]
      });
      setIsAdminUser(Boolean(adminAllowed));

      if (!adminAllowed) {
        throw new Error(`Access Denied: Connected wallet (${currentWallet.slice(0, 6)}...${currentWallet.slice(-4)}) is not an authorized admin.`);
      }

      await ensureCorrectChain();

      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });

      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "reviewBooth",
        args: [vendor as `0x${string}`, newStatus],
        account: currentWallet as `0x${string}`,
        ...gasOverrides
      });

      await publicClient.waitForTransactionReceipt({ hash: txHash });
      await loadApplicants(); // Reload
    } catch (e: any) {
      setActionError(e?.shortMessage || e?.message || "Smart contract transaction failed.");
    } finally {
      setTxPending(null);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!registryAddress || !walletAddress) return;
    const target = newAdminInput.trim();
    if (!isAddress(target)) {
      setActionError("Please enter a valid EVM wallet address.");
      return;
    }
    setAdminTxPending(true);
    setActionError(null);
    try {
      await ensureCorrectChain();
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "addAdmin",
        args: [target as `0x${string}`],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setNewAdminInput("");
      toast.success("Admin wallet added on-chain");
      await loadAdmins();
    } catch (err: any) {
      setActionError(err?.shortMessage || err?.message || "Failed to add admin wallet.");
    } finally {
      setAdminTxPending(false);
    }
  };

  const handleRemoveAdmin = async (target: string) => {
    if (!registryAddress || !walletAddress) return;
    setAdminTxPending(true);
    setActionError(null);
    try {
      await ensureCorrectChain();
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "removeAdmin",
        args: [target as `0x${string}`],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      toast.success("Admin wallet removed on-chain");
      await loadAdmins();
    } catch (err: any) {
      setActionError(err?.shortMessage || err?.message || "Failed to remove admin wallet.");
    } finally {
      setAdminTxPending(false);
    }
  };

  const totalCount = applicants.length;
  const pendingCount = applicants.filter(a => a.status === "PENDING").length;
  const approvedCount = applicants.filter(a => a.status === "APPROVED").length;
  const rejectedCount = applicants.filter(a => a.status === "REJECTED").length;

  const filteredApplicants = applicants.filter(app => {
    if (filterStatus === "ALL") return true;
    return app.status === filterStatus;
  });

  return (
    <div className={styles.container}>
      <div className="gridBackground" />

      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.backButton}>
            <ArrowLeft size={16} />
            <span>Back to Home</span>
          </Link>
          <div className={styles.logo}>
            <img src="/logo.png" alt="RemitChain Logo" className={styles.logoImage} />
            <span>RemitChain Admin</span>
          </div>
          <div className={styles.headerActions}>
            <WalletControls
              providers={providers}
              selectedDetail={selectedDetail}
              walletAddress={walletAddress}
              isConnecting={isConnecting}
              openSignal={walletMenuSignal}
              onSelectProvider={connectWithProvider}
              onSwitchAccount={switchAccountInCurrent}
              onDisconnect={disconnect}
              walletDisplayClassName={styles.walletDisplay}
              connectBtnClassName={styles.connectBtn}
            />
          </div>
        </div>
      </header>

      <main className={styles.mainContent}>
        {!registryAddress && (
          <div className={styles.warningPanel}>
            <AlertTriangle size={20} className={styles.warningIcon} />
            <div>
              <h4 className={styles.warningTitle}>Smart Contract Address Missing</h4>
              <p className={styles.warningDesc}>
                This application is running in Testnet Mode, but `NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS` is not configured in your `.env.local`. Deploy the contract first to unlock administrative reviews.
              </p>
            </div>
          </div>
        )}

        {walletAddress && !isAdminUser && registryAddress && (
          <div className={styles.warningPanel}>
            <ShieldAlert size={20} className={styles.warningIcon} style={{ color: "#EF4444" }} />
            <div>
              <h4 className={styles.warningTitle} style={{ color: "#EF4444" }}>Non-Admin Wallet Connected</h4>
              <p className={styles.warningDesc}>
                Your wallet is not an authorized BoothRegistry owner or delegated admin. Writing approval statuses will revert on-chain.
              </p>
            </div>
          </div>
        )}

        {actionError && (
          <div className={styles.errorPanel}>
            <AlertTriangle size={20} className={styles.errorIcon} />
            <div>
              <h4 className={styles.errorTitle}>Transaction Error</h4>
              <p className={styles.errorDesc}>{actionError}</p>
            </div>
          </div>
        )}

        {txPending && (
          <div className={styles.pendingPanel}>
            <Loader2 size={24} className={styles.spin} />
            <div>
              <h4 className={styles.pendingTitle}>Signing Smart Contract Write...</h4>
              <p className={styles.pendingDesc}>{txPending}</p>
            </div>
          </div>
        )}

        {/* LOGIN SCREEN */}
        {!isAuthorized ? (
          <section className={styles.loginCardSection}>
            <div className={styles.loginCard}>
              <div className={styles.lockIconCircle}>
                <Lock size={24} className={styles.lockIcon} />
              </div>
              <h2 className={styles.loginTitle}>Admin Authentication Required</h2>
              <p className={styles.loginDesc}>
                Connect an authorized admin wallet and sign a verification message to continue.
              </p>

              {loginError && (
                <div className={styles.errorBanner}>
                  <ShieldAlert size={16} className={styles.errorIcon} />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleLogin} className={styles.loginForm}>
                <button type="submit" className={styles.loginBtn}>
                  Sign In with Admin Wallet
                </button>
              </form>
            </div>
          </section>
        ) : (
          /* REVIEW PANEL */
          <section className={styles.adminSection}>
            <div className={styles.sectionHeader}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
                <h1 className={styles.sectionTitle}>Booth Registry Dashboard</h1>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "4px 10px",
                    borderRadius: 999,
                    background: isContractOwner ? "rgba(16, 185, 129, 0.12)" : "rgba(59, 130, 246, 0.14)",
                    border: isContractOwner ? "1px solid rgba(16, 185, 129, 0.28)" : "1px solid rgba(59, 130, 246, 0.28)",
                    color: isContractOwner ? "#10B981" : "#60A5FA",
                  }}
                >
                  {isContractOwner ? "Contract Owner" : "Delegated Admin"}
                </span>
              </div>
              <p className={styles.sectionSubtitle}>
                Review incoming registry applications, inspect collateral lock assertions, and approve stores into the geolocated map directory.
              </p>
            </div>

            {/* Quick Stats Grid */}
            <div className={styles.statsGrid}>
              <div className={styles.statCard}>
                <span className={styles.statLabel}>Total Applicants</span>
                <span className={styles.statVal}>{totalCount}</span>
              </div>
              <div className={styles.statCard}>
                <span className={styles.statLabel}>Pending Reviews</span>
                <span className={styles.statVal} style={{ color: "#F59E0B" }}>{pendingCount}</span>
              </div>
              <div className={styles.statCard}>
                <span className={styles.statLabel}>Active Booths</span>
                <span className={styles.statVal} style={{ color: "#10B981" }}>{approvedCount}</span>
              </div>
            </div>

            {systemStats && (
              <div
                className={styles.statsGrid}
                style={{ marginTop: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}
              >
                <div className={styles.statCard}>
                  <span className={styles.statLabel}>Total Users / Wallets</span>
                  <span className={styles.statVal}>{systemStats.totalUsers}</span>
                </div>
                <div className={styles.statCard}>
                  <span className={styles.statLabel}>Payout Volume ({systemStats.totalPayouts} payouts)</span>
                  <span className={styles.statVal} style={{ color: "#10B981" }}>
                    ${systemStats.payoutVolumeUsdc.toFixed(2)}
                  </span>
                </div>
                <div className={styles.statCard}>
                  <span className={styles.statLabel}>Payout Success Rate</span>
                  <span className={styles.statVal} style={{ color: "#38BDF8" }}>
                    {systemStats.payoutSuccessRate === null
                      ? "—"
                      : `${systemStats.payoutSuccessRate}%`}
                  </span>
                </div>
                <div className={styles.statCard}>
                  <span className={styles.statLabel}>Transfer Volume ({systemStats.totalTransfers} txs)</span>
                  <span className={styles.statVal}>
                    ${systemStats.transferVolumeUsdc.toFixed(2)}
                  </span>
                </div>
              </div>
            )}

            {isContractOwner && (
              <div className={styles.statCard} style={{ marginBottom: 24, textAlign: "left" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <span className={styles.statLabel}>Delegated Admin Wallets ({adminAddresses.length})</span>
                  {isAdminUser && (
                    <span style={{ fontSize: 12, color: "#10B981" }}>Owner Access</span>
                  )}
                </div>
                <form onSubmit={handleAddAdmin} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <input
                    type="text"
                    placeholder="0x... Admin wallet address"
                    value={newAdminInput}
                    onChange={(e) => setNewAdminInput(e.target.value)}
                    disabled={adminTxPending}
                    style={{
                      flex: 1,
                      padding: "8px 12px",
                      borderRadius: 8,
                      border: "1px solid rgba(255,255,255,0.12)",
                      background: "rgba(255,255,255,0.04)",
                      color: "inherit",
                      fontSize: 13
                    }}
                  />
                  <button
                    type="submit"
                    disabled={adminTxPending}
                    className={styles.loginBtn}
                    style={{ width: "auto", padding: "8px 16px" }}
                  >
                    {adminTxPending ? "Submitting..." : "Add Admin"}
                  </button>
                </form>
                {adminAddresses.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {adminAddresses.map((addr) => (
                      <div
                        key={addr}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "6px 10px",
                          borderRadius: 6,
                          background: "rgba(255,255,255,0.03)",
                          fontSize: 12
                        }}
                      >
                        <span style={{ fontFamily: "var(--font-mono)" }}>
                          {addr.slice(0, 8)}...{addr.slice(-6)}
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(addr);
                              toast.success("Admin address copied");
                            }}
                            style={{
                              color: "#94A3B8",
                              background: "transparent",
                              border: "none",
                              cursor: "pointer",
                              fontSize: 12
                            }}
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            disabled={adminTxPending}
                            onClick={() => handleRemoveAdmin(addr)}
                            style={{
                              color: "#EF4444",
                              background: "transparent",
                              border: "none",
                              cursor: "pointer",
                              fontSize: 12
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Filter Tabs */}
            <div className={styles.filterTabs}>
              <button 
                className={`${styles.tabBtn} ${filterStatus === "ALL" ? styles.tabBtnActive : ""}`}
                onClick={() => setFilterStatus("ALL")}
              >
                All Submissions ({totalCount})
              </button>
              <button 
                className={`${styles.tabBtn} ${filterStatus === "PENDING" ? styles.tabBtnActive : ""}`}
                onClick={() => setFilterStatus("PENDING")}
                style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
              >
                <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: "#F59E0B" }} />
                Pending Vetting ({pendingCount})
              </button>
              <button 
                className={`${styles.tabBtn} ${filterStatus === "APPROVED" ? styles.tabBtnActive : ""}`}
                onClick={() => setFilterStatus("APPROVED")}
                style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
              >
                <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: "#10B981" }} />
                Active Nodes ({approvedCount})
              </button>
              <button 
                className={`${styles.tabBtn} ${filterStatus === "REJECTED" ? styles.tabBtnActive : ""}`}
                onClick={() => setFilterStatus("REJECTED")}
                style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
              >
                <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: "#EF4444" }} />
                Rejected & Refunded ({rejectedCount})
              </button>
            </div>

            <div className={styles.applicantsList}>
              {isLoadingList ? (
                <div className={styles.emptyCard}>
                  <Loader2 size={32} className={styles.spin} />
                  <span>Querying on-chain registry state and resolving IPFS schemas...</span>
                </div>
              ) : applicants.length === 0 ? (
                <div className={styles.emptyCard}>
                  <ShieldAlert size={24} className={styles.emptyIcon} />
                  <span>No applications found in the deployed smart contract.</span>
                </div>
              ) : filteredApplicants.length === 0 ? (
                <div className={styles.emptyCard}>
                  <ShieldAlert size={24} className={styles.emptyIcon} />
                  <span>No {filterStatus.toLowerCase()} applications found.</span>
                </div>
              ) : (
                filteredApplicants.map((app) => (
                  <div key={app.address} className={styles.applicantCard}>
                    <div className={styles.cardHeaderRow}>
                      <div>
                        <h3 className={styles.storeTitle}>{app.storeName || `Booth ${app.address.slice(0, 6)}...${app.address.slice(-4)}`}</h3>
                        <span className={styles.submittedDate}>
                          Account Address: <code className={styles.codeText}>{app.address}</code>
                        </span>
                      </div>
                      
                      {app.status === "PENDING" && (
                        <span className={`${styles.statusBadge} ${styles.badgePending}`}>Pending Review</span>
                      )}
                      {app.status === "APPROVED" && (
                        <span className={`${styles.statusBadge} ${styles.badgeApproved}`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: "#10B981" }} />
                          Active Booth
                        </span>
                      )}
                      {app.status === "REJECTED" && (
                        <span className={`${styles.statusBadge} ${styles.badgeRejected}`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: "#EF4444" }} />
                          Rejected
                        </span>
                      )}
                    </div>

                    <div className={styles.detailsGrid}>
                      <div className={styles.detailBlock}>
                        <span className={styles.detailLabel}>Owner</span>
                        <span className={styles.detailValue}>{app.ownerName || "Private (see Neon DB)"}</span>
                      </div>
                      <div className={styles.detailBlock}>
                        <span className={styles.detailLabel}>Email</span>
                        <span className={styles.detailValue}>{app.email || "Private (see Neon DB)"}</span>
                      </div>
                      <div className={styles.detailBlock}>
                        <span className={styles.detailLabel}>Address</span>
                        <span className={styles.detailValue}>{app.addressText || "Unavailable"}</span>
                      </div>
                      <div className={styles.detailBlock}>
                        <span className={styles.detailLabel}>Coordinates</span>
                        <span className={styles.detailValue}>{app.coordinates || "Unavailable"}</span>
                      </div>
                      <div className={styles.detailBlock}>
                        <span className={styles.detailLabel}>On-Chain Collateral</span>
                        <span className={styles.detailValue} style={{ color: "#10B981", fontWeight: 700 }}>
                          {app.collateral} USDC
                        </span>
                      </div>
                      <div className={styles.detailBlock}>
                        <span className={styles.detailLabel}>IPFS Metadata Hash</span>
                        <span className={styles.detailValue}>
                          <a 
                            href={`https://ipfs.io/ipfs/${app.ipfsHash}`} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className={styles.ipfsLink}
                          >
                            {app.ipfsHash.slice(0, 16)}...
                          </a>
                        </span>
                      </div>
                    </div>

                    {app.description && (
                      <div className={styles.descriptionBlock}>
                        <span className={styles.detailLabel}>Store Description</span>
                        <p className={styles.descriptionText}>{app.description}</p>
                      </div>
                    )}

                    {app.status === "PENDING" && (
                      <div className={styles.actionRow}>
                        <button 
                          className={`${styles.actionBtn} ${styles.btnApprove}`}
                          onClick={() => handleReview(app.address, 1)}
                          disabled={(walletAddress !== null && !isAdminUser) || !registryAddress || txPending !== null || isConnecting}
                        >
                          <Check size={14} />
                          <span>Approve & Add to Directory</span>
                        </button>
                        <button 
                          className={`${styles.actionBtn} ${styles.btnReject}`}
                          onClick={() => handleReview(app.address, 2)}
                          disabled={(walletAddress !== null && !isAdminUser) || !registryAddress || txPending !== null || isConnecting}
                        >
                          <X size={14} />
                          <span>Reject & Refund Stake</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
