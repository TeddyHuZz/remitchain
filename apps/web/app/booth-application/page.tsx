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
  X,
} from "@phosphor-icons/react";
import {
  createWalletClient,
  createPublicClient,
  custom,
  http,
  parseUnits,
  formatUnits,
  keccak256,
  toBytes,
} from "viem";
import { polygonAmoy } from "viem/chains";
import {
  BOOTH_REGISTRY_ABI,
  CIRCLE_AMOY_USDC_ADDRESS,
  ERC20_ABI,
  MOCK_USDC_ABI,
  REMITTANCE_ESCROW_ABI,
  computeIdrEstimate,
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
  const [suggestedCoords, setSuggestedCoords] = useState<{
    coords: string;
    label: string;
  } | null>(null);
  const [isGeocoding, setIsGeocoding] = useState(false);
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
  const [usdToIdrRate, setUsdToIdrRate] = useState<number | null>(null);
  const [cashCounted, setCashCounted] = useState(false);
  const [boothOrders, setBoothOrders] = useState<
    Array<{
      id: number;
      sender: string;
      amountUsdc: number;
      pickupCodeHash: string;
      expiresAt: number;
      status: number;
    }>
  >([]);

  const registryAddress = process.env.NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS;
  const escrowAddress = process.env.NEXT_PUBLIC_REMITTANCE_ESCROW_ADDRESS;
  const usdcAddress =
    process.env.NEXT_PUBLIC_USDC_ADDRESS || CIRCLE_AMOY_USDC_ADDRESS;
  const rpcUrl =
    process.env.NEXT_PUBLIC_RPC_URL || "https://rpc-amoy.polygon.technology/";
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
        transport: http(rpcUrl),
      });
      const [ipfsHash, collateralRaw, statusNum, submittedAtRaw] =
        await publicClient.readContract({
          address: registryAddress as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "booths",
          args: [walletAddress as `0x${string}`],
        });

      const submittedAt = Number(submittedAtRaw);
      if (submittedAt > 0) {
        const statusMap = ["PENDING", "APPROVED", "REJECTED"] as const;
        const boothStatus = statusMap[statusNum] || "PENDING";
        setExistingBooth({
          ipfsHash,
          collateral: Number(formatUnits(collateralRaw, 6)),
          status: boothStatus,
          submittedAt: submittedAt * 1000,
        });
        const exitTs = await publicClient.readContract({
          address: registryAddress as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "exitRequestedAt",
          args: [walletAddress as `0x${string}`],
        });
        setExitRequestedAt(Number(exitTs));

        if (boothStatus === "APPROVED") {
          const payoutsRes = await fetch(
            `/api/payouts?booth=${walletAddress}`,
          ).catch(() => null);
          if (payoutsRes?.ok) {
            const data = await payoutsRes.json();
            if (data.configured) {
              setStats({
                payouts: Number(data.payouts ?? 0),
                volume: Number(data.volume ?? 0),
                commissions: Number(data.commissions ?? 0),
              });
            }
          }

          fetch("/api/fx-rate")
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { rate?: number } | null) => {
              if (data && typeof data.rate === "number" && data.rate > 0) {
                setUsdToIdrRate(data.rate);
              }
            })
            .catch(() => {});

          if (escrowAddress) {
            try {
              const nextOrderId = await publicClient.readContract({
                address: escrowAddress as `0x${string}`,
                abi: REMITTANCE_ESCROW_ABI,
                functionName: "nextOrderId",
              });
              const total = Number(nextOrderId) - 1;
              if (total > 0) {
                const startId = Math.max(1, total - 49);
                const ids = Array.from(
                  { length: total - startId + 1 },
                  (_, i) => startId + i,
                );
                const orderResults = await publicClient.multicall({
                  contracts: ids.map((id) => ({
                    address: escrowAddress as `0x${string}`,
                    abi: REMITTANCE_ESCROW_ABI,
                    functionName: "orders" as const,
                    args: [BigInt(id)] as const,
                  })),
                });
                const mine = ids
                  .map((id, idx) => {
                    const entry = orderResults[idx];
                    if (!entry || entry.status !== "success") return null;
                    const [
                      sender,
                      booth,
                      amount,
                      pickupCodeHash,
                      expiresAt,
                      orderStatus,
                    ] = entry.result;
                    if (booth.toLowerCase() !== walletAddress.toLowerCase())
                      return null;
                    return {
                      id,
                      sender,
                      amountUsdc: Number(formatUnits(amount, 6)),
                      pickupCodeHash,
                      expiresAt: Number(expiresAt),
                      status: Number(orderStatus),
                    };
                  })
                  .filter((o): o is NonNullable<typeof o> => o !== null)
                  .reverse();
                setBoothOrders(mine);
              } else {
                setBoothOrders([]);
              }
            } catch {
              setBoothOrders([]);
            }
          }
        }
      } else {
        setExistingBooth(null);
        setExitRequestedAt(0);
        setBoothOrders([]);
      }
    } catch (e) {
      console.error("Failed to check existing booth", e);
    } finally {
      setCheckingExisting(false);
    }
  }, [walletAddress, registryAddress, escrowAddress, rpcUrl]);

  // Check for existing booth application on-chain
  useEffect(() => {
    checkExistingBooth();
  }, [checkExistingBooth]);

  useEffect(() => {
    if (!walletAddress || existingBooth?.status !== "APPROVED") return;
    const timer = setInterval(() => {
      checkExistingBooth();
    }, 15000);
    return () => clearInterval(timer);
  }, [walletAddress, existingBooth?.status, checkExistingBooth]);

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
    } catch {}
  }, [provider, isMockUsdc, usdcAddress]);

  useEffect(() => {
    if (
      !walletAddress ||
      !provider ||
      !isMockUsdc ||
      typeof window === "undefined"
    )
      return;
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
      setFormError(
        e?.shortMessage || e?.message || "Failed to claim MockUSDC.",
      );
    } finally {
      setIsClaimingFaucet(false);
    }
  };

  const lookupCoordinatesFromAddress = useCallback(
    async (queryText: string, signal?: AbortSignal) => {
      const trimmed = queryText.trim();
      if (trimmed.length < 6) return null;
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`,
        { signal, headers: { Accept: "application/json" } },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const first = data[0];
      if (!first?.lat || !first?.lon) return null;
      const latNum = Number(first.lat);
      const lonNum = Number(first.lon);
      if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return null;
      return {
        coords: `${latNum.toFixed(4)}, ${lonNum.toFixed(4)}`,
        label: first.display_name || trimmed,
      };
    },
    [],
  );

  useEffect(() => {
    const trimmed = address.trim();
    if (trimmed.length < 8) {
      setSuggestedCoords(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsGeocoding(true);
      try {
        const match = await lookupCoordinatesFromAddress(
          trimmed,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setSuggestedCoords(match);
          if (match && !coordinates.trim()) {
            setCoordinates(match.coords);
          }
        }
      } catch {
      } finally {
        if (!controller.signal.aborted) {
          setIsGeocoding(false);
        }
      }
    }, 800);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [address, lookupCoordinatesFromAddress]);

  const handleFindFromAddress = async () => {
    if (address.trim().length < 6) {
      toast.error("Enter a physical store address first.");
      return;
    }
    setIsGeocoding(true);
    try {
      const match = await lookupCoordinatesFromAddress(address);
      if (!match) {
        toast.error("Could not find coordinates for that address.");
        return;
      }
      setSuggestedCoords(match);
      setCoordinates(match.coords);
      toast.success("Coordinates suggested from address");
    } catch {
      toast.error("Address lookup failed.");
    } finally {
      setIsGeocoding(false);
    }
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error("Geolocation is not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoordinates(
          `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`,
        );
        toast.success("Coordinates filled from your device location");
      },
      () => {
        toast.error(
          "Location permission denied. Enter latitude, longitude manually.",
        );
      },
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
      setFormError(
        "BoothRegistry smart contract address is not configured. Please check your .env.local file.",
      );
      return;
    }
    const coordParts = coordinates
      .split(",")
      .map((part) => parseFloat(part.trim()));
    if (
      coordParts.length !== 2 ||
      !Number.isFinite(coordParts[0]) ||
      !Number.isFinite(coordParts[1])
    ) {
      setFormError(
        "Please enter valid coordinates in 'latitude, longitude' format (e.g. -6.2088, 106.8456).",
      );
      return;
    }
    if (
      !storeName ||
      !ownerName ||
      !email ||
      !address ||
      !coordinates ||
      !collateral
    )
      return;

    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(false);

    try {
      await ensureCorrectChain();
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider),
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl),
      });

      setTxStep("Signing metadata upload authorization...");
      const timestamp = Date.now();
      const pinSignature = await walletClient.signMessage({
        account: walletAddress as `0x${string}`,
        message: `RemitChain Booth Pin:${walletAddress.toLowerCase()}:${timestamp}`,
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
            description,
          },
        }),
      });

      if (!ipfsResponse.ok) {
        const errorData = await ipfsResponse.json();
        throw new Error(
          errorData.error || "Failed to upload store details to IPFS.",
        );
      }

      const { ipfsHash } = await ipfsResponse.json();
      setTxStep(`IPFS upload complete (${ipfsHash.slice(0, 8)}...)`);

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
            ipfsHash,
          },
        }),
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
        ...gasOverrides,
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
        ...gasOverrides,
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
        transport: custom(provider),
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl),
      });
      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "requestExit",
        args: [],
        account: walletAddress as `0x${string}`,
        ...gasOverrides,
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      await checkExistingBooth();
      toast.success(
        "Exit requested. You can reclaim your stake after the 24h cooldown.",
      );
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
        transport: custom(provider),
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl),
      });

      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: registryAddress as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "cancelApplication",
        args: [],
        account: walletAddress as `0x${string}`,
        ...gasOverrides,
      });

      setTxStep("Confirming collateral withdrawal on-chain...");
      await publicClient.waitForTransactionReceipt({ hash: txHash });

      setExistingBooth(null);
      toast.success(
        "Application cancelled. Collateral stake returned to your wallet.",
      );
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

  const formatIdrAmount = (usdc: number) => {
    if (!usdToIdrRate) return null;
    const netIdr = computeIdrEstimate(usdc, usdToIdrRate, true).netIdr;
    return `Rp ${netIdr.toLocaleString("en-US")}`;
  };

  const formatExpiry = (expiresAt: number) => {
    const remainingSec = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
    const hours = Math.floor(remainingSec / 3600);
    const mins = Math.floor((remainingSec % 3600) / 60);
    return `${hours}h ${String(mins).padStart(2, "0")}m`;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const pendingOrders = boothOrders.filter(
    (o) => o.status === 0 && o.expiresAt > nowSec,
  );
  const claimedOrders = boothOrders.filter((o) => o.status === 1);
  const awaitingIdrTotal = usdToIdrRate
    ? pendingOrders.reduce(
        (sum, o) =>
          sum + computeIdrEstimate(o.amountUsdc, usdToIdrRate, true).netIdr,
        0,
      )
    : 0;

  let codeHash: string | null = null;
  if (verificationCode.trim()) {
    try {
      codeHash = keccak256(toBytes(verificationCode.trim()));
    } catch {
      codeHash = null;
    }
  }
  const matchedOrder = codeHash
    ? (pendingOrders.find(
        (o) => o.pickupCodeHash.toLowerCase() === codeHash!.toLowerCase(),
      ) ?? null)
    : null;

  const executeClaimOrder = async (
    targetOrderId: number,
    targetAmountUsdc: number,
  ) => {
    if (!walletAddress || !escrowAddress || !verificationCode.trim()) {
      toast.error("Connect your booth wallet and enter a pickup code.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    setTxStep("Claiming escrowed USDC on-chain...");
    try {
      await ensureCorrectChain();
      const walletClient = createWalletClient({
        chain: polygonAmoy,
        transport: custom(provider),
      });
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(rpcUrl),
      });

      const gasOverrides = await getAmoyGasOverrides(publicClient);
      const txHash = await walletClient.writeContract({
        address: escrowAddress as `0x${string}`,
        abi: REMITTANCE_ESCROW_ABI,
        functionName: "claimOrder",
        args: [BigInt(targetOrderId), verificationCode.trim()],
        account: walletAddress as `0x${string}`,
        ...gasOverrides,
      });

      await publicClient.waitForTransactionReceipt({ hash: txHash });

      await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boothAddress: walletAddress,
          orderId: targetOrderId,
          amountUsdc: targetAmountUsdc,
          txHash,
        }),
      }).catch(() => {});

      const newStats = {
        payouts: stats.payouts + 1,
        volume: stats.volume + targetAmountUsdc,
        commissions: stats.commissions + targetAmountUsdc * 0.01,
      };
      setStats(newStats);
      const key = `remitchain_merchant_stats_${walletAddress.toLowerCase()}`;
      localStorage.setItem(key, JSON.stringify(newStats));

      const claimedCode = verificationCode.trim();
      setShowVerifyModal(false);
      setVerificationCode("");
      setOrderIdInput("");
      setCashCounted(false);
      toast.success(
        `Order #${targetOrderId} claimed on-chain (${claimedCode})`,
      );
      await checkExistingBooth();
    } catch (err: any) {
      setFormError(
        err?.shortMessage ||
          err?.message ||
          "Failed to claim escrow order on-chain.",
      );
    } finally {
      setIsSubmitting(false);
      setTxStep("");
    }
  };

  const confirmVerifyTransfer = async () => {
    const amount = parseFloat(payoutAmountInput);
    if (isNaN(amount) || amount <= 0) {
      toast.error("Please enter a valid payout amount.");
      return;
    }
    if (!orderIdInput.trim()) {
      toast.error("Please enter the Escrow Order ID.");
      return;
    }
    await executeClaimOrder(Number(orderIdInput.trim()), amount);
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
            <img
              src="/logo.png"
              alt="RemitChain Logo"
              className={styles.logoImage}
            />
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

      <main
        className={
          existingBooth?.status === "APPROVED"
            ? `${styles.mainContent} ${styles.mainContentDesk}`
            : styles.mainContent
        }
      >
        {!registryAddress && (
          <div className={styles.warningPanel}>
            <AlertTriangle size={20} className={styles.warningIcon} />
            <div>
              <h4 className={styles.warningTitle}>
                Smart Contract Address Missing
              </h4>
              <p className={styles.warningDesc}>
                This application is running in Testnet Mode, but
                `NEXT_PUBLIC_BOOTH_REGISTRY_ADDRESS` is not configured in your
                `.env.local`. Deploy the contract first to enable on-chain
                submissions.
              </p>
            </div>
          </div>
        )}

        {checkingExisting ? (
          <section className={styles.formSection}>
            <div className={styles.loadingPanel}>
              <Loader2 size={32} className={styles.spin} />
              <p className={styles.loadingText}>
                Verifying your wallet’s merchant registration status on-chain…
              </p>
            </div>
          </section>
        ) : existingBooth ? (
          <section className={styles.formSection}>
            <div className={styles.portalHeader}>
              <span
                className={`${styles.portalStatusBadge} ${
                  existingBooth.status === "PENDING"
                    ? styles.badgePending
                    : existingBooth.status === "APPROVED"
                      ? styles.badgeApproved
                      : styles.badgeRejected
                }`}
                style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    backgroundColor:
                      existingBooth.status === "PENDING"
                        ? "var(--accent-amber)"
                        : existingBooth.status === "APPROVED"
                          ? "var(--accent-emerald)"
                          : "var(--accent-danger)",
                  }}
                />
                {existingBooth.status === "PENDING" && "Awaiting Vetting"}
                {existingBooth.status === "APPROVED" && "Active Network Booth"}
                {existingBooth.status === "REJECTED" && "Rejected & Refunded"}
              </span>
              <h1 className={styles.sectionTitle} style={{ marginTop: "12px" }}>
                {existingBooth.status === "APPROVED"
                  ? "Cash-out desk"
                  : "DePIN Merchant Portal"}
              </h1>
              <p className={styles.sectionSubtitle}>
                Operator Address:{" "}
                <code className={styles.codeText}>{walletAddress}</code>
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
                  <h4 className={styles.pendingTitle}>
                    Processing Withdrawal...
                  </h4>
                  <p className={styles.pendingDesc}>{txStep}</p>
                </div>
              </div>
            )}

            {existingBooth.status === "PENDING" && (
              <div className={styles.pendingDashboard}>
                <div className={styles.infoRow}>
                  <span>Staked Collateral Escrow:</span>
                  <strong className={styles.infoVal}>
                    {existingBooth.collateral} USDC
                  </strong>
                </div>
                <div className={styles.infoRow}>
                  <span>Submission Date:</span>
                  <strong className={styles.infoVal}>
                    {new Date(existingBooth.submittedAt).toLocaleDateString()}
                  </strong>
                </div>
                <div className={styles.dashboardAlert}>
                  <p>
                    Your physical storefront registration has been recorded on
                    the Polygon Amoy blockchain. Our compliance team is
                    verifying your coordinates and store liquidity reserves.
                  </p>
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
                <div className={styles.deskKpiGrid}>
                  <div className={styles.deskKpiCard}>
                    <span className={styles.deskKpiLabel}>Awaiting pickup</span>
                    <span className={styles.deskKpiValue}>
                      {pendingOrders.length}{" "}
                      {pendingOrders.length === 1 ? "order" : "orders"}
                    </span>
                    <span className={styles.deskKpiSub}>
                      {usdToIdrRate
                        ? `Have Rp ${awaitingIdrTotal.toLocaleString("en-US")} cash ready`
                        : "On-chain escrow queue"}
                    </span>
                  </div>
                  <div className={styles.deskKpiCard}>
                    <span className={styles.deskKpiLabel}>
                      Payouts completed
                    </span>
                    <span className={styles.deskKpiValue}>{stats.payouts}</span>
                    <span className={styles.deskKpiSub}>Verified on-chain</span>
                  </div>
                  <div className={styles.deskKpiCard}>
                    <span className={styles.deskKpiLabel}>
                      Volume processed
                    </span>
                    <span className={styles.deskKpiValue}>
                      ${stats.volume.toFixed(2)}
                    </span>
                    <span className={styles.deskKpiSub}>USDC, all time</span>
                  </div>
                  <div className={styles.deskKpiCard}>
                    <span className={styles.deskKpiLabel}>
                      Commission earned
                    </span>
                    <span
                      className={styles.deskKpiValue}
                      style={{ color: "var(--accent-emerald)" }}
                    >
                      +${stats.commissions.toFixed(2)}
                    </span>
                    <span className={styles.deskKpiSub}>
                      USDC, estimated at 1%
                    </span>
                  </div>
                </div>

                <div className={styles.deskMainGrid}>
                  <div className={styles.deskCard}>
                    <div className={styles.deskCardHeader}>
                      <h3 className={styles.deskCardTitle}>
                        Verify customer pickup
                      </h3>
                      <div className={styles.stepPills}>
                        <span
                          className={`${styles.stepPill} ${verificationCode.trim() ? styles.stepPillDone : styles.stepPillActive}`}
                        >
                          1 Code
                        </span>
                        <span
                          className={`${styles.stepPill} ${matchedOrder ? styles.stepPillActive : ""}`}
                        >
                          2 Review
                        </span>
                        <span
                          className={`${styles.stepPill} ${matchedOrder && cashCounted ? styles.stepPillDone : ""}`}
                        >
                          3 Claim
                        </span>
                      </div>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <label
                        style={{
                          fontSize: 13,
                          color: "var(--text-description)",
                        }}
                      >
                        Customer pickup code, shown in their RemitChain app
                      </label>
                      <div className={styles.codeInputRow}>
                        <input
                          type="text"
                          className={styles.codeInput}
                          placeholder="REMIT-XXXXXXXX"
                          value={verificationCode}
                          onChange={(e) => {
                            setVerificationCode(e.target.value.toUpperCase());
                            setCashCounted(false);
                          }}
                        />
                        <button
                          type="button"
                          className={styles.secondaryActionBtn}
                          onClick={async () => {
                            try {
                              const text = await navigator.clipboard.readText();
                              if (text) {
                                setVerificationCode(text.trim().toUpperCase());
                                setCashCounted(false);
                              }
                            } catch {
                              toast.error(
                                "Clipboard access denied. Paste manually.",
                              );
                            }
                          }}
                        >
                          Paste
                        </button>
                      </div>
                    </div>

                    {matchedOrder ? (
                      <>
                        <div className={styles.matchedReceiptBox}>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 6,
                              color: "var(--accent-emerald)",
                              fontSize: 13,
                              fontWeight: 600,
                            }}
                          >
                            <Check size={15} />
                            <span>
                              Order #{matchedOrder.id} found and still pending
                            </span>
                          </div>
                          <div>
                            <div
                              style={{
                                fontSize: 12,
                                color: "var(--text-description)",
                                marginBottom: 4,
                              }}
                            >
                              Hand over in cash
                            </div>
                            <div className={styles.cashHeroAmount}>
                              {formatIdrAmount(matchedOrder.amountUsdc) ??
                                `${matchedOrder.amountUsdc.toFixed(2)} USDC`}
                            </div>
                          </div>
                          <div className={styles.receiptDivider} />
                          <div className={styles.receiptRow}>
                            <span>Customer sent</span>
                            <span className={styles.receiptRowVal}>
                              {matchedOrder.amountUsdc.toFixed(2)} USDC
                            </span>
                          </div>
                          <div className={styles.receiptRow}>
                            <span>Platform fee (0.5%)</span>
                            <span className={styles.receiptRowVal}>
                              -{(matchedOrder.amountUsdc * 0.005).toFixed(3)}{" "}
                              USDC
                            </span>
                          </div>
                          <div className={styles.receiptRow}>
                            <span>You receive on-chain</span>
                            <span
                              className={styles.receiptRowVal}
                              style={{ color: "var(--accent-emerald)" }}
                            >
                              {(matchedOrder.amountUsdc * 0.995).toFixed(3)}{" "}
                              USDC
                            </span>
                          </div>
                          <div className={styles.receiptRow}>
                            <span>Your commission (1%)</span>
                            <span className={styles.receiptRowVal}>
                              ≈ {(matchedOrder.amountUsdc * 0.01).toFixed(2)}{" "}
                              USDC
                            </span>
                          </div>
                          <div className={styles.receiptRow}>
                            <span>Sender</span>
                            <span className={styles.receiptRowVal}>
                              {matchedOrder.sender.slice(0, 6)}...
                              {matchedOrder.sender.slice(-4)}
                            </span>
                          </div>
                          <div className={styles.receiptRow}>
                            <span>Order expires</span>
                            <span className={styles.receiptRowVal}>
                              in {formatExpiry(matchedOrder.expiresAt)}
                            </span>
                          </div>
                        </div>

                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            fontSize: 13,
                            color: "var(--text-subtle)",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={cashCounted}
                            onChange={(e) => setCashCounted(e.target.checked)}
                            style={{
                              width: 16,
                              height: 16,
                              accentColor: "var(--primary-indigo)",
                            }}
                          />
                          <span>
                            I have counted out{" "}
                            {formatIdrAmount(matchedOrder.amountUsdc) ??
                              `${matchedOrder.amountUsdc.toFixed(2)} USDC`}{" "}
                            in cash for this customer
                          </span>
                        </label>

                        <div style={{ display: "flex", gap: 10 }}>
                          <button
                            type="button"
                            className={styles.submitBtn}
                            style={{ flex: 1, marginTop: 0 }}
                            disabled={!cashCounted || isSubmitting}
                            onClick={() =>
                              executeClaimOrder(
                                matchedOrder.id,
                                matchedOrder.amountUsdc,
                              )
                            }
                          >
                            {isSubmitting
                              ? "Claiming..."
                              : `Confirm and claim ${(matchedOrder.amountUsdc * 0.995).toFixed(3)} USDC`}
                          </button>
                          <button
                            type="button"
                            className={styles.secondaryActionBtn}
                            onClick={() => {
                              setVerificationCode("");
                              setCashCounted(false);
                            }}
                          >
                            Clear
                          </button>
                        </div>
                      </>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 12,
                        }}
                      >
                        <div className={styles.dashboardAlert}>
                          <p>
                            {verificationCode.trim()
                              ? "No pending order matched that pickup code automatically. You can still claim manually by entering the Order ID."
                              : "Enter the customer's REMIT-XXXXXXXX pickup code above to verify the on-chain escrow order and cash payout amount."}
                          </p>
                        </div>
                        <div style={{ display: "flex", gap: 10 }}>
                          <button
                            type="button"
                            className={styles.consoleBtn}
                            style={{ flex: 1 }}
                            onClick={handleVerifyTransfer}
                          >
                            Claim Manually by Order ID
                          </button>
                          {verificationCode && (
                            <button
                              type="button"
                              className={styles.secondaryActionBtn}
                              onClick={() => setVerificationCode("")}
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      Claiming is final. The escrow contract checks
                      keccak256(code) on-chain before releasing USDC.
                    </p>
                  </div>

                  <div className={styles.deskCard}>
                    <div className={styles.deskCardHeader}>
                      <h3 className={styles.deskCardTitle}>Awaiting pickup</h3>
                      <span className={styles.stepPill}>
                        {pendingOrders.length}
                      </span>
                    </div>

                    {pendingOrders.length === 0 ? (
                      <div className={styles.dashboardAlert}>
                        <p>
                          No pending cash-out orders assigned to your booth
                          right now.
                        </p>
                      </div>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        {pendingOrders.map((order) => {
                          const isMatched = matchedOrder?.id === order.id;
                          const expiresSoon =
                            order.expiresAt - nowSec < 4 * 3600;
                          return (
                            <button
                              key={order.id}
                              type="button"
                              className={`${styles.orderItem} ${isMatched ? styles.orderItemMatched : ""}`}
                              onClick={() => {
                                setOrderIdInput(String(order.id));
                                setPayoutAmountInput(
                                  order.amountUsdc.toFixed(2),
                                );
                                setShowVerifyModal(true);
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  width: "100%",
                                }}
                              >
                                <strong
                                  style={{
                                    fontSize: 14,
                                    color: "var(--foreground)",
                                  }}
                                >
                                  Order #{order.id}
                                </strong>
                                <span
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: isMatched
                                      ? "var(--accent-emerald)"
                                      : expiresSoon
                                        ? "var(--accent-amber)"
                                        : "var(--text-description)",
                                  }}
                                >
                                  {isMatched
                                    ? "Matched"
                                    : expiresSoon
                                      ? "Expires soon"
                                      : "Pending"}
                                </span>
                              </div>
                              <div
                                className={styles.receiptRowVal}
                                style={{ fontSize: 13 }}
                              >
                                {order.amountUsdc.toFixed(2)} USDC
                                {formatIdrAmount(order.amountUsdc)
                                  ? ` · ${formatIdrAmount(order.amountUsdc)}`
                                  : ""}
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: "var(--text-muted)",
                                }}
                              >
                                Expires in {formatExpiry(order.expiresAt)}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <p
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        lineHeight: 1.5,
                      }}
                    >
                      Orders appear here as soon as a customer locks USDC for
                      your booth. Expired orders are refunded to the sender.
                    </p>
                  </div>
                </div>

                <div className={styles.deskBottomGrid}>
                  <div className={styles.deskCard}>
                    <div className={styles.deskCardHeader}>
                      <h3 className={styles.deskCardTitle}>Recent payouts</h3>
                    </div>
                    {claimedOrders.length === 0 ? (
                      <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
                        Completed on-chain cash-outs will appear here once
                        claimed.
                      </p>
                    ) : (
                      <div>
                        {claimedOrders.slice(0, 5).map((order) => (
                          <div key={order.id} className={styles.payoutRow}>
                            <div>
                              <div
                                style={{
                                  fontSize: 14,
                                  fontWeight: 600,
                                  color: "var(--foreground)",
                                }}
                              >
                                Order #{order.id} ·{" "}
                                {order.amountUsdc.toFixed(2)} USDC
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: "var(--text-muted)",
                                }}
                              >
                                {formatIdrAmount(order.amountUsdc)
                                  ? `${formatIdrAmount(order.amountUsdc)} handed out`
                                  : "Claimed on-chain"}
                              </div>
                            </div>
                            <span
                              style={{
                                fontSize: 12,
                                color: "var(--accent-emerald)",
                                fontFamily: "var(--font-mono)",
                              }}
                            >
                              Claimed
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className={styles.deskCard}>
                    <div className={styles.deskCardHeader}>
                      <h3 className={styles.deskCardTitle}>Booth settings</h3>
                    </div>
                    <div className={styles.receiptRow}>
                      <span>Collateral stake</span>
                      <span className={styles.receiptRowVal}>
                        {existingBooth.collateral} USDC
                      </span>
                    </div>
                    <div className={styles.receiptRow}>
                      <span>Registry status</span>
                      <span
                        style={{
                          color: "var(--accent-emerald)",
                          fontWeight: 600,
                        }}
                      >
                        Approved
                      </span>
                    </div>
                    {exitRequestedAt === 0 ? (
                      <button
                        type="button"
                        className={styles.cancelBtn}
                        onClick={handleRequestExit}
                        disabled={isSubmitting}
                      >
                        Request 24h exit and reclaim stake
                      </button>
                    ) : Date.now() / 1000 < exitRequestedAt + 86400 ? (
                      <button
                        type="button"
                        className={styles.cancelBtn}
                        disabled
                      >
                        Exit cooldown active (available{" "}
                        {new Date(
                          (exitRequestedAt + 86400) * 1000,
                        ).toLocaleString()}
                        )
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.cancelBtn}
                        onClick={handleCancel}
                        disabled={isSubmitting}
                      >
                        Deactivate booth & reclaim stake
                      </button>
                    )}
                    <p
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        lineHeight: 1.5,
                      }}
                    >
                      Your booth stops receiving new orders. Your stake is
                      released after the 24-hour cooldown.
                    </p>
                  </div>
                </div>

                {/* Customer Verification Modal */}
                {showVerifyModal && (
                  <div
                    style={{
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
                    }}
                  >
                    <div
                      style={{
                        backgroundColor: "var(--card-bg)",
                        border: "1px solid var(--card-border-active)",
                        borderRadius: "16px",
                        padding: "24px",
                        width: "90%",
                        maxWidth: "400px",
                        color: "var(--foreground)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "16px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <h3 style={{ fontSize: "18px", fontWeight: 600 }}>
                          Confirm Remittance Release
                        </h3>
                        <button
                          onClick={() => setShowVerifyModal(false)}
                          style={{
                            background: "transparent",
                            border: "none",
                            color: "var(--text-description)",
                            cursor: "pointer",
                          }}
                        >
                          <X size={18} />
                        </button>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "12px",
                          fontSize: "14px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px",
                          }}
                        >
                          <label
                            htmlFor="modalPickupCode"
                            style={{
                              color: "var(--text-description)",
                              fontSize: "11px",
                            }}
                          >
                            Transaction pickup code
                          </label>
                          <input
                            id="modalPickupCode"
                            type="text"
                            value={verificationCode}
                            onChange={(e) =>
                              setVerificationCode(e.target.value.toUpperCase())
                            }
                            style={{
                              backgroundColor: "rgba(255, 255, 255, 0.05)",
                              border: "1px solid var(--card-border)",
                              borderRadius: "8px",
                              padding: "10px",
                              color: "var(--primary-hover)",
                              fontFamily: "var(--font-mono)",
                              fontSize: "14px",
                              outline: "none",
                            }}
                            placeholder="REMIT-XXXXXXXX"
                          />
                        </div>

                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px",
                          }}
                        >
                          <label
                            htmlFor="modalOrderId"
                            style={{
                              color: "var(--text-description)",
                              fontSize: "11px",
                            }}
                          >
                            Escrow order ID
                          </label>
                          <input
                            id="modalOrderId"
                            type="number"
                            value={orderIdInput}
                            onChange={(e) => setOrderIdInput(e.target.value)}
                            style={{
                              backgroundColor: "rgba(255, 255, 255, 0.05)",
                              border: "1px solid var(--card-border)",
                              borderRadius: "8px",
                              padding: "10px",
                              color: "var(--foreground)",
                              fontSize: "14px",
                              outline: "none",
                            }}
                            placeholder="e.g. 1"
                          />
                        </div>

                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px",
                          }}
                        >
                          <label
                            htmlFor="modalPayoutAmount"
                            style={{
                              color: "var(--text-description)",
                              fontSize: "11px",
                            }}
                          >
                            Payout amount (USDC)
                          </label>
                          <input
                            id="modalPayoutAmount"
                            type="number"
                            value={payoutAmountInput}
                            onChange={(e) =>
                              setPayoutAmountInput(e.target.value)
                            }
                            style={{
                              backgroundColor: "rgba(255, 255, 255, 0.05)",
                              border: "1px solid var(--card-border)",
                              borderRadius: "8px",
                              padding: "10px",
                              color: "var(--foreground)",
                              fontSize: "14px",
                              outline: "none",
                            }}
                            placeholder="e.g. 50"
                          />
                        </div>

                        <div
                          style={{
                            borderTop: "1px solid var(--card-border)",
                            paddingTop: "12px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "4px",
                          }}
                        >
                          <span
                            style={{
                              color: "var(--text-description)",
                              fontSize: "11px",
                            }}
                          >
                            Calculated commission (1% fee)
                          </span>
                          <strong
                            style={{
                              fontSize: "15px",
                              color: "var(--accent-emerald)",
                            }}
                          >
                            +$
                            {(
                              parseFloat(payoutAmountInput || "0") * 0.01
                            ).toFixed(2)}{" "}
                            USDC
                          </strong>
                        </div>
                      </div>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          gap: "12px",
                          marginTop: "8px",
                        }}
                      >
                        <button
                          onClick={() => setShowVerifyModal(false)}
                          style={{
                            backgroundColor: "rgba(255, 255, 255, 0.05)",
                            color: "var(--foreground)",
                            border: "1px solid var(--card-border)",
                            borderRadius: "8px",
                            padding: "10px",
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          onClick={confirmVerifyTransfer}
                          style={{
                            backgroundColor: "var(--primary-indigo)",
                            color: "var(--foreground)",
                            border: "none",
                            borderRadius: "8px",
                            padding: "10px",
                            fontWeight: 700,
                            cursor: "pointer",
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
                  <p>
                    Your application did not satisfy compliance vetting. Your
                    locked 10 USDC collateral deposit has been refunded to your
                    wallet address.
                  </p>
                </div>
                <div className={styles.infoRow}>
                  <span>Escrow Refund Status:</span>
                  <strong style={{ color: "var(--accent-danger)" }}>
                    Collateral refunded
                  </strong>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className={styles.formSection}>
            <div className={styles.sectionHeader}>
              <h1 className={styles.sectionTitle}>Partner Booth Application</h1>
              <p className={styles.sectionSubtitle}>
                Register your retail storefront to serve as a local cross-border
                withdrawal node and earn commissions on cash-out transactions.
              </p>
            </div>

            {formSuccess && (
              <div className={styles.successPanel}>
                <Check size={20} className={styles.successIcon} />
                <div>
                  <h4 className={styles.successTitle}>
                    Application Registered
                  </h4>
                  <p className={styles.successDesc}>
                    Your collateral stake has been locked in escrow and your
                    booth has been registered on-chain. Admin approval will
                    activate your node in the physical map.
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
                  <h4 className={styles.pendingTitle}>
                    Transaction Processing...
                  </h4>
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
                  <span style={{ color: "var(--text-description)" }}>
                    Testnet MockUSDC:{" "}
                  </span>
                  <strong style={{ fontFamily: "var(--font-mono)" }}>
                    {usdcBalance !== null ? `${usdcBalance} USDC` : "Loading…"}
                  </strong>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={watchMockUsdc}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 8,
                      border: "1px solid var(--card-border-active)",
                      background: "transparent",
                      color: "var(--text-subtle)",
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
                      border: "1px solid var(--accent-emerald-border)",
                      background: "var(--accent-emerald-bg)",
                      color: "var(--accent-emerald)",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {isClaimingFaucet ? "Claiming…" : "Claim Test USDC"}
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
                  <label className={styles.fieldLabel}>
                    Owner / Legal Representative
                  </label>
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
                  <label className={styles.fieldLabel}>
                    Contact Email Address
                  </label>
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
                  <label className={styles.fieldLabel}>
                    Collateral Deposit Commitment (USDC)
                  </label>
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

                <div
                  className={styles.formField}
                  style={{ gridColumn: "span 2" }}
                >
                  <label className={styles.fieldLabel}>
                    Physical Store Address
                  </label>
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

                <div
                  className={styles.formField}
                  style={{ gridColumn: "span 2" }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      flexWrap: "wrap",
                    }}
                  >
                    <label className={styles.fieldLabel}>
                      Coordinates (Latitude, Longitude)
                    </label>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 10 }}
                    >
                      <button
                        type="button"
                        onClick={handleFindFromAddress}
                        disabled={isGeocoding}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "var(--accent-emerald)",
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        {isGeocoding ? "Looking up…" : "Find from address"}
                      </button>
                      <button
                        type="button"
                        onClick={handleUseCurrentLocation}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "var(--primary-hover)",
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        Use current location
                      </button>
                    </div>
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
                  {suggestedCoords &&
                    suggestedCoords.coords !== coordinates.trim() && (
                      <button
                        type="button"
                        onClick={() => setCoordinates(suggestedCoords.coords)}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "var(--accent-emerald)",
                          fontSize: 12,
                          textAlign: "left",
                          cursor: "pointer",
                          padding: 0,
                          marginTop: 4,
                        }}
                      >
                        Use suggested: {suggestedCoords.coords}
                      </button>
                    )}
                </div>

                <div
                  className={styles.formField}
                  style={{ gridColumn: "span 2" }}
                >
                  <label className={styles.fieldLabel}>
                    Store Description & Operating Hours
                  </label>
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
                {!walletAddress
                  ? "Connect Wallet to Submit"
                  : isSubmitting
                    ? "Processing..."
                    : "Submit On-Chain Application"}
              </button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
