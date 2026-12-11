"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Storefront as Store,
  Check,
  MapPin,
  CurrencyDollar as DollarSign,
  Envelope as Mail,
  User,
  Wallet,
  SpinnerGap as Loader2,
  Warning as AlertTriangle,
  X
} from "@phosphor-icons/react";
import { createWalletClient, createPublicClient, custom, http, parseUnits, formatUnits } from "viem";
import { polygonAmoy } from "viem/chains";
import {
  BOOTH_REGISTRY_ABI,
  CIRCLE_AMOY_USDC_ADDRESS,
  ERC20_ABI,
  MOCK_USDC_ABI,
  REMITTANCE_ESCROW_ABI,
} from "@repo/contracts-sdk";
import { toast } from "sonner";
import {
  WalletControls,
  useEip6963Wallet,
  ensurePolygonAmoyChain,
  getAmoyGasOverrides,
} from "../components/WalletControls";
import styles from "./page.module.css";

export default function BoothApplication() {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txStep, setTxStep] = useState<string>("");
  const [formSuccess, setFormSuccess] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Form input states
  const [storeName, setStoreName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [coordinates, setCoordinates] = useState("");
  const [collateral, setCollateral] = useState("");
  const [description, setDescription] = useState("");

  const [existingBooth, setExistingBooth] = useState<{
    ipfsHash: string;
    collateral: number;
    status: "PENDING" | "APPROVED" | "REJECTED";
    submittedAt: number;
  } | null>(null);
  const [checkingExisting, setCheckingExisting] = useState(false);
  const [exitRequestedAt, setExitRequestedAt] = useState(0);
  const [stats, setStats] = useState({ payouts: 0, volume: 0, commissions: 0 });
  const [verificationCode, setVerificationCode] = useState("");
  const [orderIdInput, setOrderIdInput] = useState("");
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [payoutAmountInput, setPayoutAmountInput] = useState("50");
  const [usdcBalance, setUsdcBalance] = useState<string | null>(null);
  const [isClaimingFaucet, setIsClaimingFaucet] = useState(false);

  const registryAddress = process.env.NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS;
  const escrowAddress = process.env.NEXT_PUBLIC_REMITTANCE_ESCROW_ADDRESS;
  const usdcAddress = process.env.NEXT_PUBLIC_USDC_ADDRESS || CIRCLE_AMOY_USDC_ADDRESS;
  const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL || "https://rpc-amoy.polygon.technology/";
  const isMockUsdc =
    usdcAddress.toLowerCase() !== CIRCLE_AMOY_USDC_ADDRESS.toLowerCase() &&
    process.env.NEXT_PUBLIC_ENABLE_TESTNET_FAUCET !== "false";

  const handleAccountReset = useCallback((nextAddress: string | null) => {
    setFormError(null);
    if (!nextAddress) {
      setExistingBooth(null);
      setExitRequestedAt(0);
      setStats({ payouts: 0, volume: 0, commissions: 0 });
    }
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
    if (walletAddress && existingBooth?.status === "APPROVED") {
      const key = `remitchain_merchant_stats_${walletAddress.toLowerCase()}`;
      const stored = localStorage.getItem(key);
      if (stored) {
        try {
          setStats(JSON.parse(stored));
        } catch {
          // fallback
        }
      } else {
        setStats({ payouts: 0, volume: 0, commissions: 0 });
      }
    }
  }, [walletAddress, existingBooth?.status]);

  const checkExistingBooth = useCallback(async () => {
    if (!walletAddress || !registryAddress) {
      setExistingBooth(null);
      return;
    }
    setCheckingExisting(true);
    try {
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      const [ipfsHash, collateralRaw, statusNum, submittedAtRaw] = await publicClient.readContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "booths",
        args: [walletAddress as `0x${string}`]
      });

      const submittedAt = Number(submittedAtRaw);
      if (submittedAt > 0) {
        const statusMap = ["PENDING", "APPROVED", "REJECTED"] as const;
        const boothStatus = statusMap[statusNum] || "PENDING";
        setExistingBooth({
          ipfsHash,
          collateral: Number(formatUnits(collateralRaw, 6)),
          status: boothStatus,
          submittedAt: submittedAt * 1000
        });
        const exitTs = await publicClient.readContract({
          address: registryAddress as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "exitRequestedAt",
          args: [walletAddress as `0x${string}`]
        });
        setExitRequestedAt(Number(exitTs));

        if (boothStatus === "APPROVED") {
          const payoutsRes = await fetch(`/api/payouts?booth=${walletAddress}`).catch(() => null);
          if (payoutsRes?.ok) {
            const data = await payoutsRes.json();
            if (data.configured) {
              setStats({
                payouts: Number(data.payouts ?? 0),
                volume: Number(data.volume ?? 0),
                commissions: Number(data.commissions ?? 0)
              });
            }
          }
        }
      } else {
        setExistingBooth(null);
        setExitRequestedAt(0);
      }
    } catch (e) {
      console.error("Failed to check existing booth", e);
    } finally {
      setCheckingExisting(false);
    }
  }, [walletAddress, registryAddress, rpcUrl]);

  // Check for existing booth application on-chain
  useEffect(() => {
    checkExistingBooth();
  }, [checkExistingBooth]);

  const loadUsdcBalance = useCallback(async () => {
    if (!walletAddress) {
      setUsdcBalance(null);
      return;
    }
    try {
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl),
      });
      const raw = await publicClient.readContract({
        address: usdcAddress as `0x${string}`,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [walletAddress as `0x${string}`],
      });
      setUsdcBalance(Number(formatUnits(raw, 6)).toFixed(2));
    } catch {
      setUsdcBalance(null);
    }
  }, [walletAddress, usdcAddress, rpcUrl]);

  useEffect(() => {
    loadUsdcBalance();
  }, [loadUsdcBalance]);

  const watchMockUsdc = useCallback(async () => {
    if (!provider || !isMockUsdc) return;
    try {
      await provider.request({
        method: "wallet_watchAsset",
        params: {
          type: "ERC20",
          options: {
            address: usdcAddress,
            symbol: "USDC",
            decimals: 6,
          },
        },
      });
    } catch {
    }
  }, [provider, isMockUsdc, usdcAddress]);

  useEffect(() => {
    if (!walletAddress || !provider || !isMockUsdc || typeof window === "undefined") return;
    const key = `remitchain_watched_${walletAddress.toLowerCase()}_${usdcAddress.toLowerCase()}`;
    if (sessionStorage.getItem(key) === "1") return;
    sessionStorage.setItem(key, "1");
    watchMockUsdc();
  }, [walletAddress, provider, isMockUsdc, usdcAddress, watchMockUsdc]);

  const handleClaimFaucet = async () => {
    if (!walletAddress || !isMockUsdc) return;
    setIsClaimingFaucet(true);
    setFormError(null);
    try {
      const apiRes = await fetch("/api/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: walletAddress }),
      }).catch(() => null);

      if (apiRes?.ok) {
        const data = (await apiRes.json()) as {
          minted?: boolean;
          configured?: boolean;
          alreadyFunded?: boolean;
        };
        if (data.minted) {
          toast.success("Claimed 1,000,000 MockUSDC");
          await loadUsdcBalance();
          return;
        }
        if (data.alreadyFunded) {
          toast.info("Wallet already has sufficient Test USDC");
          return;
        }
      }

      if (!provider) return;
      await ensureCorrectChain();
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl),
      });
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider),
      });
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: usdcAddress as `0x${string}`,
        abi: MOCK_USDC_ABI,
        functionName: "faucet",
        args: [],
        account: walletAddress as `0x${string}`,
        ...gasOverrides,
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      toast.success("Claimed 1,000 MockUSDC");
      await loadUsdcBalance();
    } catch (e: any) {
      setFormError(e?.shortMessage || e?.message || "Failed to claim MockUSDC.");
    } finally {
      setIsClaimingFaucet(false);
    }
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error("Geolocation is not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoordinates(`${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`);
        toast.success("Coordinates filled from your device location");
      },
      () => {
        toast.error("Location permission denied. Enter latitude, longitude manually.");
      }
    );
  };

  const ensureCorrectChain = async () => {
    await ensurePolygonAmoyChain(provider);
  };

  const connectWallet = async () => {
    setFormError(null);
    await connectWithProvider();
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walletAddress) {
      await connectWallet();
      return;
    }
    if (!registryAddress) {
      setFormError("BoothRegistry smart contract address is not configured. Please check your .env.local file.");
      return;
    }
    const coordParts = coordinates.split(",").map((part) => parseFloat(part.trim()));
    if (coordParts.length !== 2 || !Number.isFinite(coordParts[0]) || !Number.isFinite(coordParts[1])) {
      setFormError("Please enter valid coordinates in 'latitude, longitude' format (e.g. -6.2088, 106.8456).");
      return;
    }
    if (!storeName || !ownerName || !email || !address || !coordinates || !collateral) return;

    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(false);

    try {
      await ensureCorrectChain();
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });

      setTxStep("Signing metadata upload authorization...");
      const timestamp = Date.now();
      const pinSignature = await walletClient.signMessage({
        account: walletAddress as `0x${string}`,
        message: `RemitChain Booth Pin:${walletAddress.toLowerCase()}:${timestamp}`
      });

      setTxStep("Uploading metadata details to IPFS...");
      const ipfsResponse = await fetch("/api/ipfs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: walletAddress,
          signature: pinSignature,
          timestamp,
          metadata: {
            storeName,
            address,
            coordinates,
            description
          }
        })
      });

      if (!ipfsResponse.ok) {
        const errorData = await ipfsResponse.json();
        throw new Error(errorData.error || "Failed to upload store details to IPFS.");
      }

      const { ipfsHash } = await ipfsResponse.json();
      setTxStep(`IPFS Upload complete! Hash: ${ipfsHash.slice(0, 8)}...`);

      await fetch("/api/merchants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: walletAddress,
          signature: pinSignature,
          timestamp,
          merchant: {
            storeName,
            ownerName,
            email,
            address,
            coordinates,
            ipfsHash
          }
        })
      }).catch(() => {});

      const collateralAmount = parseUnits(collateral, 6);

      setTxStep("Requesting USDC collateral allowance...");
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const approveTxHash = await walletClient.writeContract({
        address: usdcAddress as `0x${string}`,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [registryAddress as `0x${string}`, collateralAmount],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });
      
      setTxStep("Confirming USDC allowance transaction on-chain...");
      await publicClient.waitForTransactionReceipt({ hash: approveTxHash });

      setTxStep("Registering booth on-chain...");
      const applyTxHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "applyForBooth",
        args: [ipfsHash, collateralAmount],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });

      setTxStep("Confirming booth registration on-chain...");
      await publicClient.waitForTransactionReceipt({ hash: applyTxHash });

      setFormSuccess(true);
      // Reset inputs
      setStoreName("");
      setOwnerName("");
      setEmail("");
      setAddress("");
      setCoordinates("");
      setCollateral("");
      setDescription("");

      // Query contract immediately to transition view to awaiting compliance dashboard
      await checkExistingBooth();
    } catch (err: any) {
      setFormError(err.message || "An unexpected transaction error occurred.");
    } finally {
      setIsSubmitting(false);
      setTxStep("");
    }
  };

  const handleRequestExit = async () => {
    if (!walletAddress || !registryAddress) return;
    setIsSubmitting(true);
    setFormError(null);
    setTxStep("Submitting 24h exit cooldown request...");
    try {
      await ensureCorrectChain();
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "requestExit",
        args: [],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      await checkExistingBooth();
      toast.success("Exit requested. You can reclaim your stake after the 24h cooldown.");
    } catch (err: any) {
      setFormError(err.message || "Failed to request exit.");
    } finally {
      setIsSubmitting(false);
      setTxStep("");
    }
  };

  const handleCancel = async () => {
    if (!walletAddress || !registryAddress) return;
    setIsSubmitting(true);
    setFormError(null);
    setTxStep("Requesting collateral release from smart contract...");
    try {
      await ensureCorrectChain();
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });
      
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "cancelApplication",
        args: [],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });

      setTxStep("Confirming collateral withdrawal on-chain...");
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      
      setExistingBooth(null);
      toast.success("Application cancelled. Collateral stake returned to your wallet.");
    } catch (err: any) {
      setFormError(err.message || "Failed to cancel application.");
    } finally {
      setIsSubmitting(false);
      setTxStep("");
    }
  };

  const handleVerifyTransfer = () => {
    if (!verificationCode.trim()) {
      toast.error("Please enter a customer pickup code.");
      return;
    }
    setShowVerifyModal(true);
  };

  const confirmVerifyTransfer = async () => {
    const amount = parseFloat(payoutAmountInput);
    if (isNaN(amount) || amount <= 0) {
      toast.error("Please enter a valid payout amount.");
      return;
    }
    if (!walletAddress || !escrowAddress || !orderIdInput.trim()) {
      toast.error("Connect your booth wallet, configure NEXT_PUBLIC_REMITTANCE_ESCROW_ADDRESS, and enter the Escrow Order ID.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    setTxStep("Claiming escrowed USDC on-chain...");
    try {
      await ensureCorrectChain();
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider)
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl)
      });

      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: escrowAddress as `0x${string}`,
        abi: REMITTANCE_ESCROW_ABI,
        functionName: "claimOrder",
        args: [BigInt(orderIdInput.trim()), verificationCode.trim()],
        account: walletAddress as `0x${string}`,
        ...gasOverrides
      });

      await publicClient.waitForTransactionReceipt({ hash: txHash });

      await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boothAddress: walletAddress,
          orderId: Number(orderIdInput.trim()),
          amountUsdc: amount,
          txHash
        })
      }).catch(() => {});

      const newStats = {
        payouts: stats.payouts + 1,
        volume: stats.volume + amount,
        commissions: stats.commissions + (amount * 0.01)
      };

      setStats(newStats);
      const key = `remitchain_merchant_stats_${walletAddress.toLowerCase()}`;
      localStorage.setItem(key, JSON.stringify(newStats));

      setShowVerifyModal(false);
      setVerificationCode("");
      setOrderIdInput("");
      toast.success(`Code "${verificationCode}" verified on-chain (tx: ${txHash.slice(0, 10)}...).`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to claim escrow order on-chain.";
      setFormError(message);
    } finally {
      setIsSubmitting(false);
      setTxStep("");
    }
  };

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
            <span>RemitChain Booths</span>
          </div>
          <div>
            <WalletControls
              providers={providers}
              selectedDetail={selectedDetail}
              walletAddress={walletAddress}
              isConnecting={isConnecting}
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
                This application is running in Testnet Mode, but `NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS` is not configured in your `.env.local`. Deploy the contract first to unlock on-chain submissions.
              </p>
            </div>
          </div>
        )}

        {checkingExisting ? (
          <section className={styles.formSection}>
            <div className={styles.loadingPanel}>
              <Loader2 size={32} className={styles.spin} />
              <p className={styles.loadingText}>Verifying your wallet's merchant registration status on-chain...</p>
            </div>
          </section>
        ) : existingBooth ? (
          <section className={styles.formSection}>
            <div className={styles.portalHeader}>
              <span className={`${styles.portalStatusBadge} ${
                existingBooth.status === "PENDING" ? styles.badgePending :
                existingBooth.status === "APPROVED" ? styles.badgeApproved : styles.badgeRejected
              }`} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <span style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  backgroundColor:
                    existingBooth.status === "PENDING" ? "#F59E0B" :
                    existingBooth.status === "APPROVED" ? "#10B981" : "#EF4444"
                }} />
                {existingBooth.status === "PENDING" && "Awaiting Vetting"}
                {existingBooth.status === "APPROVED" && "Active Network Booth"}
                {existingBooth.status === "REJECTED" && "Rejected & Refunded"}
              </span>
              <h1 className={styles.sectionTitle} style={{ marginTop: "12px" }}>DePIN Merchant Portal</h1>
              <p className={styles.sectionSubtitle}>
                Operator Address: <code className={styles.codeText}>{walletAddress}</code>
              </p>
            </div>

            {formError && (
              <div className={styles.errorPanel}>
                <AlertTriangle size={20} className={styles.errorIcon} />
                <div>
                  <h4 className={styles.errorTitle}>Action Failed</h4>
                  <p className={styles.errorDesc}>{formError}</p>
                </div>
              </div>
            )}

            {isSubmitting && (
              <div className={styles.pendingPanel}>
                <Loader2 size={24} className={styles.spin} />
                <div>
                  <h4 className={styles.pendingTitle}>Processing Withdrawal...</h4>
                  <p className={styles.pendingDesc}>{txStep}</p>
                </div>
              </div>
            )}

            {existingBooth.status === "PENDING" && (
              <div className={styles.pendingDashboard}>
                <div className={styles.infoRow}>
                  <span>Staked Collateral Escrow:</span>
                  <strong className={styles.infoVal}>{existingBooth.collateral} USDC</strong>
                </div>
                <div className={styles.infoRow}>
                  <span>Submission Date:</span>
                  <strong className={styles.infoVal}>{new Date(existingBooth.submittedAt).toLocaleDateString()}</strong>
                </div>
                <div className={styles.dashboardAlert}>
                  <p>Your physical storefront registration has been recorded on the Polygon Amoy blockchain. Our compliance team is verifying your coordinates and store liquidity reserves.</p>
                </div>
                
                <button 
                  type="button" 
                  className={styles.cancelBtn} 
                  onClick={handleCancel}
                  disabled={isSubmitting}
                >
                  Cancel Application & Reclaim Stake
                </button>
              </div>
            )}

            {existingBooth.status === "APPROVED" && (
              <div className={styles.approvedDashboard}>
                {/* Metrics Cards Grid */}
                <div className={styles.metricsGrid}>
                  <div className={styles.metricCard}>
                    <span className={styles.metricLabel}>Daily Payouts Verified</span>
                    <span className={styles.metricValue}>{stats.payouts}</span>
                  </div>
                  <div className={styles.metricCard}>
                    <span className={styles.metricLabel}>Total Volume Processed</span>
                    <span className={styles.metricValue}>${stats.volume.toFixed(2)} USDC</span>
                  </div>
                  <div className={styles.metricCard}>
                    <span className={styles.metricLabel}>Commissions Earned</span>
                    <span className={styles.metricValue} style={{ color: "#10B981" }}>+${stats.commissions.toFixed(2)} USDC</span>
                  </div>
                </div>

                {/* Simulated payout releases */}
                <div className={styles.consoleSection}>
                  <h3 className={styles.consoleTitle}>Verify Customer Pickup Code</h3>
                  <p className={styles.consoleDesc}>
                    Verify the cross-border transaction code when a customer arrives at your retail storefront to retrieve cash.
                  </p>
                  <div className={styles.consoleInputGroup}>
                    <input 
                      type="text" 
                      className={styles.consoleInput} 
                      placeholder="e.g. TXN-894-Manila" 
                      value={verificationCode}
                      onChange={(e) => setVerificationCode(e.target.value)}
                    />
                    <button 
                      type="button" 
                      className={styles.consoleBtn}
                      onClick={handleVerifyTransfer}
                    >
                      Verify Transfer
                    </button>
                  </div>
                </div>

                <div style={{ marginTop: "8px", borderTop: "1px solid rgba(255, 255, 255, 0.05)", paddingTop: "20px" }}>
                  {exitRequestedAt === 0 ? (
                    <button
                      type="button"
                      className={styles.cancelBtn}
                      onClick={handleRequestExit}
                      disabled={isSubmitting}
                    >
                      Request 24h Exit to Reclaim Stake
                    </button>
                  ) : Date.now() / 1000 < exitRequestedAt + 86400 ? (
                    <button type="button" className={styles.cancelBtn} disabled>
                      Exit Cooldown Active (Unlocks {new Date((exitRequestedAt + 86400) * 1000).toLocaleString()})
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.cancelBtn}
                      onClick={handleCancel}
                      disabled={isSubmitting}
                    >
                      Deactivate Booth & Reclaim Stake
                    </button>
                  )}
                </div>

                {/* Customer Verification Modal */}
                {showVerifyModal && (
                  <div style={{
                    position: "fixed",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: "rgba(0, 0, 0, 0.8)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    zIndex: 9999,
                    backdropFilter: "blur(8px)"
                  }}>
                    <div style={{
                      backgroundColor: "rgba(14, 17, 32, 0.98)",
                      border: "1px solid rgba(153, 69, 255, 0.4)",
                      borderRadius: "16px",
                      padding: "24px",
                      width: "90%",
                      maxWidth: "400px",
                      boxShadow: "0 20px 40px rgba(0,0,0,0.8), 0 0 20px rgba(153, 69, 255, 0.2)",
                      color: "#FFFFFF",
                      display: "flex",
                      flexDirection: "column",
                      gap: "16px"
                    }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <h3 style={{ fontSize: "18px", fontWeight: 800 }}>Confirm Remittance Release</h3>
                        <button 
                          onClick={() => setShowVerifyModal(false)}
                          style={{ background: "transparent", border: "none", color: "#94A3B8", cursor: "pointer" }}
                        >
                          <X size={18} />
                        </button>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: "12px", fontSize: "14px" }}>
                        <div>
                          <span style={{ color: "#94A3B8", display: "block", fontSize: "10px", textTransform: "uppercase" }}>Transaction Pickup Code</span>
                          <strong className="tabular-nums" style={{ fontSize: "14px", color: "#3B82F6" }}>{verificationCode}</strong>
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                          <label htmlFor="modalOrderId" style={{ color: "#94A3B8", fontSize: "10px", textTransform: "uppercase" }}>Escrow Order ID</label>
                          <input
                            id="modalOrderId"
                            type="number"
                            value={orderIdInput}
                            onChange={(e) => setOrderIdInput(e.target.value)}
                            style={{
                              backgroundColor: "rgba(255, 255, 255, 0.05)",
                              border: "1px solid rgba(255, 255, 255, 0.1)",
                              borderRadius: "8px",
                              padding: "10px",
                              color: "#FFFFFF",
                              fontSize: "14px",
                              outline: "none"
                            }}
                            placeholder="e.g. 1"
                          />
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                          <label htmlFor="modalPayoutAmount" style={{ color: "#94A3B8", fontSize: "10px", textTransform: "uppercase" }}>Payout Amount (USDC)</label>
                          <input 
                            id="modalPayoutAmount"
                            type="number" 
                            value={payoutAmountInput}
                            onChange={(e) => setPayoutAmountInput(e.target.value)}
                            style={{
                              backgroundColor: "rgba(255, 255, 255, 0.05)",
                              border: "1px solid rgba(255, 255, 255, 0.1)",
                              borderRadius: "8px",
                              padding: "10px",
                              color: "#FFFFFF",
                              fontSize: "14px",
                              outline: "none"
                            }}
                            placeholder="e.g. 50"
                          />
                        </div>

                        <div style={{ borderTop: "1px solid rgba(255,255,255,0.06)", paddingTop: "12px", display: "flex", flexDirection: "column", gap: "4px" }}>
                          <span style={{ color: "#94A3B8", fontSize: "10px", textTransform: "uppercase" }}>Calculated Commissions (1% Fee)</span>
                          <strong style={{ fontSize: "15px", color: "#10B981" }}>
                            +${(parseFloat(payoutAmountInput || "0") * 0.01).toFixed(2)} USDC
                          </strong>
                        </div>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginTop: "8px" }}>
                        <button 
                          onClick={() => setShowVerifyModal(false)}
                          style={{
                            backgroundColor: "rgba(255, 255, 255, 0.05)",
                            color: "#FFFFFF",
                            border: "1px solid rgba(255, 255, 255, 0.1)",
                            borderRadius: "8px",
                            padding: "10px",
                            fontWeight: 600,
                            cursor: "pointer"
                          }}
                        >
                          Cancel
                        </button>
                        <button 
                          onClick={confirmVerifyTransfer}
                          style={{
                            backgroundColor: "#2563EB",
                            color: "#FFFFFF",
                            border: "none",
                            borderRadius: "8px",
                            padding: "10px",
                            fontWeight: 700,
                            cursor: "pointer"
                          }}
                        >
                          Confirm Release
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {existingBooth.status === "REJECTED" && (
              <div className={styles.rejectedDashboard}>
                <div className={styles.rejectedAlert}>
                  <p>Your application did not satisfy compliance vetting. Your locked 10 USDC collateral deposit has been refunded to your wallet address.</p>
                </div>
                <div className={styles.infoRow}>
                  <span>Escrow Refund Status:</span>
                  <strong style={{ color: "#EF4444" }}>COLLATERAL REFUNDED</strong>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className={styles.formSection}>
            <div className={styles.sectionHeader}>
              <h1 className={styles.sectionTitle}>Partner Booth Application</h1>
              <p className={styles.sectionSubtitle}>
                Register your retail storefront to serve as a local cross-border withdrawal node and earn commissions on cash-out transactions.
              </p>
            </div>

            {formSuccess && (
              <div className={styles.successPanel}>
                <Check size={20} className={styles.successIcon} />
                <div>
                  <h4 className={styles.successTitle}>Application Registered!</h4>
                  <p className={styles.successDesc}>
                    Your collateral stake has been locked in escrow and your booth has been registered on-chain. Admin approval will activate your node in the physical map.
                  </p>
                </div>
              </div>
            )}

            {formError && (
              <div className={styles.errorPanel}>
                <AlertTriangle size={20} className={styles.errorIcon} />
                <div>
                  <h4 className={styles.errorTitle}>Transaction Failed</h4>
                  <p className={styles.errorDesc}>{formError}</p>
                </div>
              </div>
            )}

            {isSubmitting && (
              <div className={styles.pendingPanel}>
                <Loader2 size={24} className={styles.spin} />
                <div>
                  <h4 className={styles.pendingTitle}>Transaction Processing...</h4>
                  <p className={styles.pendingDesc}>{txStep}</p>
                </div>
              </div>
            )}

            {isMockUsdc && walletAddress && (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 16px",
                  borderRadius: 12,
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  marginBottom: 16,
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <span style={{ color: "#94A3B8" }}>Testnet MockUSDC: </span>
                  <strong style={{ fontFamily: "var(--font-mono)" }}>
                    {usdcBalance !== null ? `${usdcBalance} USDC` : "Loading..."}
                  </strong>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={watchMockUsdc}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 8,
                      border: "1px solid rgba(255,255,255,0.14)",
                      background: "transparent",
                      color: "#E2E8F0",
                      fontSize: 12,
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    Import Token
                  </button>
                  <button
                    type="button"
                    onClick={handleClaimFaucet}
                    disabled={isClaimingFaucet}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 8,
                      border: "1px solid rgba(16, 185, 129, 0.35)",
                      background: "rgba(16, 185, 129, 0.12)",
                      color: "#10B981",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {isClaimingFaucet ? "Claiming..." : "Claim Test USDC"}
                  </button>
                </div>
              </div>
            )}

            <form className={styles.applyForm} onSubmit={handleApply}>
              <div className={styles.formGrid}>
                <div className={styles.formField}>
                  <label className={styles.fieldLabel}>Storefront Name</label>
                  <div className={styles.inputIconWrapper}>
                    <Store size={14} className={styles.inputIcon} />
                    <input 
                      type="text" 
                      className={styles.formInput} 
                      placeholder="e.g. Sari-Sari Store Central"
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                </div>

                <div className={styles.formField}>
                  <label className={styles.fieldLabel}>Owner / Legal Representative</label>
                  <div className={styles.inputIconWrapper}>
                    <User size={14} className={styles.inputIcon} />
                    <input 
                      type="text" 
                      className={styles.formInput} 
                      placeholder="e.g. Maria Santos"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                </div>

                <div className={styles.formField}>
                  <label className={styles.fieldLabel}>Contact Email Address</label>
                  <div className={styles.inputIconWrapper}>
                    <Mail size={14} className={styles.inputIcon} />
                    <input 
                      type="email" 
                      className={styles.formInput} 
                      placeholder="e.g. owner@store.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                </div>

                <div className={styles.formField}>
                  <label className={styles.fieldLabel}>Collateral Deposit Commitment (USDC)</label>
                  <div className={styles.inputIconWrapper}>
                    <DollarSign size={14} className={styles.inputIcon} />
                    <input 
                      type="number" 
                      className={styles.formInput} 
                      placeholder="Minimum 10 USDC"
                      min="10"
                      value={collateral}
                      onChange={(e) => setCollateral(e.target.value)}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                </div>

                <div className={styles.formField} style={{ gridColumn: "span 2" }}>
                  <label className={styles.fieldLabel}>Physical Store Address</label>
                  <div className={styles.inputIconWrapper}>
                    <MapPin size={14} className={styles.inputIcon} />
                    <input 
                      type="text" 
                      className={styles.formInput} 
                      placeholder="e.g. Jl. Sudirman No. 12, Jakarta, Indonesia"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                </div>

                <div className={styles.formField}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label className={styles.fieldLabel}>Geographical Coordinates (Latitude, Longitude)</label>
                    <button
                      type="button"
                      onClick={handleUseCurrentLocation}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "#3B82F6",
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      Use current location
                    </button>
                  </div>
                  <div className={styles.inputIconWrapper}>
                    <MapPin size={14} className={styles.inputIcon} />
                    <input 
                      type="text" 
                      className={styles.formInput} 
                      placeholder="e.g. -6.2088, 106.8456"
                      value={coordinates}
                      onChange={(e) => setCoordinates(e.target.value)}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                </div>

                <div className={styles.formField} style={{ gridColumn: "span 2" }}>
                  <label className={styles.fieldLabel}>Store Description & Operating Hours</label>
                  <textarea 
                    className={styles.formTextarea} 
                    placeholder="Describe your general store layout, regular cash flow, operating hours, and why you would be a reliable cashout merchant."
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              <button 
                type="submit" 
                className={styles.submitBtn} 
                disabled={isSubmitting || !registryAddress}
              >
                {!walletAddress ? "Connect Wallet to Submit" : isSubmitting ? "Processing..." : "Submit On-Chain Application"}
              </button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
