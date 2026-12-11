"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Wallet, SpinnerGap as Loader2, ArrowsLeftRight, SignOut } from "@phosphor-icons/react";
import { parseGwei } from "viem";
import { toast } from "sonner";

const DISCONNECTED_KEY = "remitchain_wallet_disconnected";
const PROVIDER_RDNS_KEY = "remitchain_wallet_rdns";

export interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

export interface EIP6963ProviderDetail {
  info: EIP6963ProviderInfo;
  provider: any;
}

export async function getAmoyGasOverrides(publicClient: {
  estimateFeesPerGas: () => Promise<{ maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint }>;
}) {
  const minPriority = parseGwei("30");
  const minMaxFee = parseGwei("60");
  try {
    const fees = await publicClient.estimateFeesPerGas();
    const maxPriorityFeePerGas =
      fees.maxPriorityFeePerGas && fees.maxPriorityFeePerGas > minPriority
        ? fees.maxPriorityFeePerGas
        : minPriority;
    const maxFeePerGas =
      fees.maxFeePerGas && fees.maxFeePerGas > maxPriorityFeePerGas
        ? fees.maxFeePerGas
        : maxPriorityFeePerGas + minPriority;
    return { maxPriorityFeePerGas, maxFeePerGas };
  } catch {
    return { maxPriorityFeePerGas: minPriority, maxFeePerGas: minMaxFee };
  }
}

export async function ensurePolygonAmoyChain(provider: any) {
  if (!provider) return;
  const chainIdHex = "0x13882";
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  } catch (switchError: any) {
    if (switchError?.code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainIdHex,
            chainName: "Polygon Amoy Testnet",
            nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
            rpcUrls: ["https://rpc-amoy.polygon.technology/"],
            blockExplorerUrls: ["https://amoy.polygonscan.com/"],
          },
        ],
      });
    } else {
      throw switchError;
    }
  }
}

export function useEip6963Wallet(onAccountReset?: (address: string | null) => void) {
  const [providers, setProviders] = useState<EIP6963ProviderDetail[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<EIP6963ProviderDetail | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const onAccountResetRef = useRef(onAccountReset);
  onAccountResetRef.current = onAccountReset;

  useEffect(() => {
    if (typeof window === "undefined") return;

    const map = new Map<string, EIP6963ProviderDetail>();

    const onAnnounce = (event: Event) => {
      const customEvent = event as CustomEvent<EIP6963ProviderDetail>;
      const detail = customEvent.detail;
      if (!detail?.info?.rdns || !detail.provider) return;
      map.set(detail.info.rdns, detail);
      setProviders(Array.from(map.values()));
    };

    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    const fallbackTimer = setTimeout(() => {
      if (map.size === 0 && (window as any).ethereum) {
        map.set("legacy.window.ethereum", {
          info: {
            uuid: "legacy-window-ethereum",
            name: "Browser Wallet",
            icon: "",
            rdns: "legacy.window.ethereum",
          },
          provider: (window as any).ethereum,
        });
        setProviders(Array.from(map.values()));
      }
    }, 150);

    return () => {
      clearTimeout(fallbackTimer);
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || providers.length === 0) return;
    if (sessionStorage.getItem(DISCONNECTED_KEY) === "1") return;
    if (selectedDetail) return;

    const savedRdns = sessionStorage.getItem(PROVIDER_RDNS_KEY);
    const candidate = savedRdns
      ? providers.find((p) => p.info.rdns === savedRdns)
      : providers.length === 1
        ? providers[0]
        : null;

    if (!candidate) return;

    candidate.provider
      .request({ method: "eth_accounts" })
      .then((accounts: string[]) => {
        if (accounts && accounts.length > 0) {
          setSelectedDetail(candidate);
          setWalletAddress(accounts[0] ?? null);
          onAccountResetRef.current?.(accounts[0] ?? null);
        }
      })
      .catch(() => {});
  }, [providers, selectedDetail]);

  useEffect(() => {
    const activeProvider = selectedDetail?.provider;
    if (!activeProvider) return;

    const handleAccountsChanged = (accounts: string[]) => {
      const next = accounts && accounts.length > 0 ? (accounts[0] ?? null) : null;
      if (next) {
        sessionStorage.removeItem(DISCONNECTED_KEY);
      }
      setWalletAddress(next);
      onAccountResetRef.current?.(next);
    };

    activeProvider.on?.("accountsChanged", handleAccountsChanged);
    return () => {
      activeProvider.removeListener?.("accountsChanged", handleAccountsChanged);
    };
  }, [selectedDetail]);

  const connectWithProvider = useCallback(async (detail?: EIP6963ProviderDetail) => {
    const target = detail ?? providers[0];
    if (!target) {
      toast.error("No Web3 wallet extension detected.");
      return;
    }
    setIsConnecting(true);
    try {
      await ensurePolygonAmoyChain(target.provider);
      const accounts = (await target.provider.request({
        method: "eth_requestAccounts",
      })) as string[];
      const next = accounts[0] ?? null;
      sessionStorage.removeItem(DISCONNECTED_KEY);
      sessionStorage.setItem(PROVIDER_RDNS_KEY, target.info.rdns);
      setSelectedDetail(target);
      setWalletAddress(next);
      onAccountResetRef.current?.(next);
    } catch (err: any) {
      if (err?.code !== 4001) {
        toast.error(err?.message || "Failed to connect wallet.");
      }
    } finally {
      setIsConnecting(false);
    }
  }, [providers]);

  const switchAccountInCurrent = useCallback(async () => {
    if (!selectedDetail) return;
    setIsConnecting(true);
    try {
      await selectedDetail.provider
        .request({
          method: "wallet_revokePermissions",
          params: [{ eth_accounts: {} }],
        })
        .catch(() => {});

      await selectedDetail.provider
        .request({
          method: "wallet_requestPermissions",
          params: [{ eth_accounts: {} }],
        })
        .catch(() => {});

      const accounts = (await selectedDetail.provider.request({
        method: "eth_requestAccounts",
      })) as string[];
      const next = accounts[0] ?? null;
      if (next) {
        sessionStorage.removeItem(DISCONNECTED_KEY);
        setWalletAddress(next);
        onAccountResetRef.current?.(next);
        if (walletAddress && next.toLowerCase() === walletAddress.toLowerCase()) {
          toast.info(`Same ${selectedDetail.info.name} account selected.`);
        }
      }
    } catch (err: any) {
      if (err?.code !== 4001) {
        toast.error(err?.message || "Failed to switch account.");
      }
    } finally {
      setIsConnecting(false);
    }
  }, [selectedDetail, walletAddress]);

  const disconnect = useCallback(async () => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem(DISCONNECTED_KEY, "1");
      sessionStorage.removeItem(PROVIDER_RDNS_KEY);
    }
    if (selectedDetail?.provider) {
      await selectedDetail.provider
        .request({
          method: "wallet_revokePermissions",
          params: [{ eth_accounts: {} }],
        })
        .catch(() => {});
    }
    setSelectedDetail(null);
    setWalletAddress(null);
    onAccountResetRef.current?.(null);
    toast.success("Wallet disconnected");
  }, [selectedDetail]);

  return {
    providers,
    selectedDetail,
    provider: selectedDetail?.provider ?? null,
    walletAddress,
    isConnecting,
    connectWithProvider,
    switchAccountInCurrent,
    disconnect,
  };
}

interface WalletControlsProps {
  providers: EIP6963ProviderDetail[];
  selectedDetail: EIP6963ProviderDetail | null;
  walletAddress: string | null;
  isConnecting: boolean;
  openSignal?: number;
  onSelectProvider: (detail: EIP6963ProviderDetail) => void;
  onSwitchAccount: () => void;
  onDisconnect: () => void;
  walletDisplayClassName?: string;
  connectBtnClassName?: string;
}

export function WalletControls({
  providers,
  selectedDetail,
  walletAddress,
  isConnecting,
  openSignal,
  onSelectProvider,
  onSwitchAccount,
  onDisconnect,
  walletDisplayClassName,
  connectBtnClassName,
}: WalletControlsProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openSignal && openSignal > 0) {
      setMenuOpen(true);
    }
  }, [openSignal]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const handleConnectClick = () => {
    if (providers.length === 1 && providers[0]) {
      onSelectProvider(providers[0]);
      return;
    }
    setMenuOpen((prev) => !prev);
  };

  return (
    <div
      ref={containerRef}
      style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 8 }}
    >
      {!walletAddress ? (
        <button
          type="button"
          className={connectBtnClassName}
          onClick={handleConnectClick}
          disabled={isConnecting}
        >
          {isConnecting ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />}
          <span>Connect Wallet</span>
        </button>
      ) : (
        <>
          <div className={walletDisplayClassName}>
            {selectedDetail?.info.icon ? (
              <img
                src={selectedDetail.info.icon}
                alt={selectedDetail.info.name}
                style={{ width: 14, height: 14, borderRadius: 3 }}
              />
            ) : (
              <Wallet size={14} />
            )}
            <span>
              {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            disabled={isConnecting}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.05)",
              color: "inherit",
              fontSize: 12,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            <ArrowsLeftRight size={13} />
            <span>Switch</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onDisconnect();
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid rgba(239,68,68,0.3)",
              background: "rgba(239,68,68,0.08)",
              color: "#F87171",
              fontSize: 12,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            <SignOut size={13} />
            <span>Disconnect</span>
          </button>
        </>
      )}

      {menuOpen && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 8px)",
            right: 0,
            minWidth: 230,
            padding: 8,
            borderRadius: 12,
            background: "#0F172A",
            border: "1px solid rgba(255,255,255,0.14)",
            boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
            zIndex: 50,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {walletAddress && selectedDetail && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onSwitchAccount();
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderRadius: 8,
                border: "none",
                background: "rgba(59,130,246,0.15)",
                color: "#93C5FD",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <ArrowsLeftRight size={14} />
              <span>Switch {selectedDetail.info.name} Account</span>
            </button>
          )}
          <div style={{ fontSize: 11, color: "#94A3B8", padding: "4px 8px" }}>
            {walletAddress ? "Or connect another wallet:" : "Select Wallet Extension:"}
          </div>
          {providers.length === 0 ? (
            <div style={{ fontSize: 12, color: "#94A3B8", padding: "6px 8px" }}>
              No EVM wallet extension found.
            </div>
          ) : (
            providers.map((item) => (
              <button
                key={item.info.rdns}
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSelectProvider(item);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "none",
                  background:
                    selectedDetail?.info.rdns === item.info.rdns
                      ? "rgba(255,255,255,0.08)"
                      : "transparent",
                  color: "#F8FAFC",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                {item.info.icon ? (
                  <img
                    src={item.info.icon}
                    alt={item.info.name}
                    style={{ width: 18, height: 18, borderRadius: 4 }}
                  />
                ) : (
                  <Wallet size={16} />
                )}
                <span>{item.info.name}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
