import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Clipboard,
  Platform,
  Linking,
  ScrollView,
  Modal,
  Share,
  KeyboardAvoidingView,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import * as Haptics from 'expo-haptics';
import {
  House,
  Storefront,
  ClockCounterClockwise,
  ChartLineUp,
  UserCircle,
  Copy,
  CheckCircle,
  Lightning,
  CloudCheck,
  MagnifyingGlass,
  ArrowsClockwise,
  ArrowUpRight,
  GitFork,
  Clock,
  X,
} from 'phosphor-react-native';
import { isAddress } from 'viem';
import { CIRCLE_AMOY_USDC_ADDRESS, computeIdrEstimate } from '@repo/contracts-sdk';
import { WEB3_CONFIG } from '../config/env';
import { THEME } from '../config/theme';
import { AppAlert } from '../components/AppAlert';
import { registerPushToken } from '../services/pushService';
import { fetchDailyIdrRate, formatIdr, DailyIdrRate } from '../services/fxService';
import { walletService, WalletState } from '../services/walletService';
import BoothsTab from './BoothsTab';
import { BoothInfo, fetchRegisteredBooths, getCachedBooths } from '../services/boothService';
import HistoryTab, { TxItem } from './HistoryTab';
import { loadStoredTxs, saveStoredTxs } from '../services/txStorage';
import ProfileTab from './ProfileTab';
import YieldTab from './YieldTab';

interface DashboardScreenProps {
  wallet: WalletState;
  onLogout: () => void;
}

type TabType = 'dashboard' | 'booths' | 'history' | 'yield' | 'profile';

const cashOutKeyForWallet = (address: string) =>
  `remitchain_active_cashout_${address.trim().toLowerCase().replace(/^0x/, '').slice(0, 16) || 'default'}`;

export default function DashboardScreen({ wallet, onLogout }: DashboardScreenProps) {
  const [activeTab, setActiveTab] = useState<TabType>('dashboard');
  const [copied, setCopied] = useState(false);
  
  // Send transaction inputs
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [txProgress, setTxProgress] = useState('');
  
  const [isSplit, setIsSplit] = useState(false);
  const [isCashOut, setIsCashOut] = useState(false);
  const [pickupCode, setPickupCode] = useState('');
  const [splitRatio, setSplitRatio] = useState(80);
  const [booths, setBooths] = useState<BoothInfo[]>(() => getCachedBooths());
  const [boothsLoading, setBoothsLoading] = useState(false);
  const [showBoothPicker, setShowBoothPicker] = useState(false);
  const [boothSearch, setBoothSearch] = useState('');
  const [manualBoothInput, setManualBoothInput] = useState(false);

  const [recentTx, setRecentTx] = useState<{
    hash: string;
    saved: string;
    amount: string;
    recipient: string;
    isSplit?: boolean;
    splitRatio?: number;
    pickupCode?: string;
    recipientSavings?: string;
    amountFamily?: string;
    amountSavings?: string;
    estimatedIdr?: number;
  } | null>(null);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [fxRate, setFxRate] = useState<DailyIdrRate | null>(null);
  const [fxLoading, setFxLoading] = useState(true);
  const autoFaucetRequestedRef = useRef(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [isRefunding, setIsRefunding] = useState(false);
  const [copiedPickup, setCopiedPickup] = useState(false);
  const [yieldSummary, setYieldSummary] = useState<{
    total: string;
    principal: string;
    interest: string;
    apyBps: number;
  }>({
    total: '0.00',
    principal: '0.00',
    interest: '0.00',
    apyBps: 450,
  });
  const [activeCashOut, setActiveCashOut] = useState<{
    orderId?: number;
    pickupCode: string;
    boothAddress: string;
    amountUsdc: string;
    netIdr?: number;
    expiresAt: number;
    txHash: string;
  } | null>(null);

  const loadFxRate = () => {
    setFxLoading(true);
    fetchDailyIdrRate()
      .then(setFxRate)
      .catch(() => {})
      .finally(() => setFxLoading(false));
  };

  // Custom transactions submitted in this session
  const [customTxs, setCustomTxs] = useState<TxItem[]>([]);



  // Real USDC balance state
  const [balance, setBalance] = useState('0.00');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Load stored data on mount
  useEffect(() => {
    loadStoredData();
    loadFxRate();
  }, []);

  useEffect(() => {
    fetchBalance();
    registerPushToken(wallet.eoaAddress, (msg) => walletService.signMessage(msg)).catch(() => {});
  }, [wallet.smartAccountAddress, wallet.eoaAddress, wallet.isSimulated]);

  useEffect(() => {
    if (!showTransferModal || !isCashOut || booths.length > 0) return;
    let active = true;
    setBoothsLoading(true);
    fetchRegisteredBooths()
      .then((list) => {
        if (active) setBooths(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setBoothsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showTransferModal, isCashOut, booths.length]);

  const loadStoredData = async () => {
    try {
      const storedTxs = await loadStoredTxs<TxItem>(wallet.smartAccountAddress);
      setCustomTxs(storedTxs);
      const storedCashOut = await SecureStore.getItemAsync(cashOutKeyForWallet(wallet.smartAccountAddress));
      if (storedCashOut) {
        const parsed = JSON.parse(storedCashOut);
        if (parsed && typeof parsed.expiresAt === 'number' && parsed.pickupCode) {
          setActiveCashOut(parsed);
        } else {
          await SecureStore.deleteItemAsync(cashOutKeyForWallet(wallet.smartAccountAddress));
        }
      }
    } catch (e) {
      console.warn("Failed to load stored session data:", e);
    }
  };

  const fetchBalance = async () => {
    setIsRefreshing(true);
    try {
      const [bal, ySummary] = await Promise.all([
        walletService.getUSDCBalance(wallet.smartAccountAddress, wallet.isSimulated),
        walletService.getYieldBalance(wallet.smartAccountAddress, wallet.isSimulated).catch(() => null),
      ]);
      setBalance(bal);
      if (ySummary) {
        setYieldSummary(ySummary);
      }
      if (activeCashOut) {
        const onChainOrder = await walletService
          .getActiveCashOutOrder(wallet.smartAccountAddress, activeCashOut.pickupCode)
          .catch(() => null);
        if (onChainOrder) {
          if (onChainOrder.status !== 0) {
            setActiveCashOut(null);
            await SecureStore.deleteItemAsync(cashOutKeyForWallet(wallet.smartAccountAddress)).catch(() => {});
          } else {
            const updated = {
              ...activeCashOut,
              orderId: onChainOrder.orderId,
              expiresAt: onChainOrder.expiresAt || activeCashOut.expiresAt,
            };
            setActiveCashOut(updated);
            await SecureStore.setItemAsync(cashOutKeyForWallet(wallet.smartAccountAddress), JSON.stringify(updated)).catch(() => {});
          }
        }
      }
      if (
        !wallet.isSimulated &&
        !autoFaucetRequestedRef.current &&
        WEB3_CONFIG.API_URL &&
        WEB3_CONFIG.USDC_ADDRESS.toLowerCase() !== CIRCLE_AMOY_USDC_ADDRESS.toLowerCase() &&
        parseFloat(bal) === 0
      ) {
        autoFaucetRequestedRef.current = true;
        const res = await fetch(`${WEB3_CONFIG.API_URL.replace(/\/$/, '')}/api/faucet`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: wallet.smartAccountAddress }),
        }).catch(() => null);
        if (res?.ok) {
          const data = (await res.json()) as { minted?: boolean };
          if (data.minted) {
            const updatedBal = await walletService.getUSDCBalance(
              wallet.smartAccountAddress,
              wallet.isSimulated
            );
            setBalance(updatedBal);
          }
        }
      }
    } catch (e) {
      console.warn("Failed to fetch balance:", e);
    } finally {
      setIsRefreshing(false);
    }
  };

  const copyAddress = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    try {
      Clipboard.setString(wallet.smartAccountAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };



  const generatePickupCode = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 8; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return `REMIT-${code}`;
  };

  const handleRefundExpiredCashOut = async () => {
    if (!activeCashOut || isRefunding) return;
    setIsRefunding(true);
    try {
      let targetOrderId = activeCashOut.orderId;
      if (targetOrderId == null) {
        const onChainOrder = await walletService.getActiveCashOutOrder(
          wallet.smartAccountAddress,
          activeCashOut.pickupCode
        );
        if (onChainOrder) {
          if (onChainOrder.status !== 0) {
            setActiveCashOut(null);
            await SecureStore.deleteItemAsync('remitchain_active_cashout').catch(() => {});
            AppAlert.alert('Order Settled', 'This cash-out order has already been claimed or refunded.');
            await fetchBalance();
            return;
          }
          targetOrderId = onChainOrder.orderId;
        }
      }
      if (targetOrderId == null) {
        throw new Error('Could not locate order ID on-chain.');
      }
      await walletService.refundExpiredEscrowOrder(targetOrderId);
      setActiveCashOut(null);
      await SecureStore.deleteItemAsync('remitchain_active_cashout').catch(() => {});
      await fetchBalance();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      AppAlert.alert('USDC Refunded', 'Expired escrow funds have been returned to your smart wallet.');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Refund failed.';
      AppAlert.alert('Refund Failed', msg);
    } finally {
      setIsRefunding(false);
    }
  };

  const handleSelectBooth = (boothAddress: string) => {
    const generatedCode = generatePickupCode();
    setRecipient(boothAddress);
    setIsSplit(false);
    setIsCashOut(true);
    setManualBoothInput(false);
    setShowBoothPicker(false);
    setPickupCode(generatedCode);
    setActiveTab('dashboard');
    setShowTransferModal(true);
  };

  const handleClaimFaucet = async () => {
    setIsRefreshing(true);
    try {
      const res = await walletService.claimMockUsdcFaucet();
      const faucetTx: TxItem = {
        id: Date.now().toString(),
        type: 'faucet',
        amount: '1000.00',
        recipientOrSender: wallet.smartAccountAddress,
        timestamp: new Date().toLocaleString([], {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        status: 'success',
        hash: res.txHash,
        gasSaved: res.gasSaved,
      };
      const updatedTxs = [faucetTx, ...customTxs];
      setCustomTxs(updatedTxs);
      await saveStoredTxs(wallet.smartAccountAddress, updatedTxs).catch(() => {});
      await fetchBalance();
      AppAlert.alert("Faucet Claimed", "1,000 MockUSDC minted to your Smart Account.");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Faucet claim failed.";
      AppAlert.alert("Error", msg);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSendTransfer = async () => {
    const parsedAmount = parseFloat(amount.trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      AppAlert.alert("Error", "Please enter a valid positive USDC amount.");
      return;
    }
    if (!isAddress(recipient.trim())) {
      AppAlert.alert("Error", isCashOut ? "Please select a valid booth." : "Please enter a valid 0x recipient address.");
      return;
    }
    if (isCashOut && !pickupCode.trim()) {
      AppAlert.alert("Error", "Please enter a pickup code for the merchant cash-out.");
      return;
    }

    setIsSending(true);
    setRecentTx(null);

    try {
      let result;
      let savedTx: TxItem;

      if (isSplit) {
        const pctFamily = splitRatio;
        const pctSavings = 100 - splitRatio;
        const amountFamily = ((parseFloat(amount) * pctFamily) / 100).toFixed(2);
        const amountSavings = ((parseFloat(amount) * pctSavings) / 100).toFixed(2);

        result = await walletService.simulateGaslessSplitTransfer(
          recipient.trim(),
          amount.trim(),
          pctFamily,
          pctSavings,
          (status) => setTxProgress(status)
        );

        savedTx = {
          id: Date.now().toString(),
          type: 'split',
          amount: amount.trim(),
          recipientOrSender: `Split: $${amountFamily} to Family, $${amountSavings} to Yield Vault`,
          timestamp: new Date().toLocaleString([], {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          status: 'success',
          hash: result.txHash,
          gasSaved: result.gasSaved,
        };

        setRecentTx({
          hash: result.txHash,
          saved: result.gasSaved,
          amount: amount.trim(),
          recipient: recipient.trim(),
          isSplit: true,
          splitRatio: pctFamily,
          recipientSavings: `Your Yield Vault (${(yieldSummary.apyBps / 100).toFixed(2)}% APY)`,
          amountFamily,
          amountSavings,
          estimatedIdr: fxRate
            ? computeIdrEstimate(parseFloat(amountFamily), fxRate.rate, false).netIdr
            : undefined,
        });

      } else if (isCashOut) {
        result = await walletService.createCashOutOrder(
          recipient.trim(),
          amount.trim(),
          pickupCode.trim(),
          86400,
          (status) => setTxProgress(status)
        );

        savedTx = {
          id: Date.now().toString(),
          type: 'send',
          amount: amount.trim(),
          recipientOrSender: `Booth Escrow (${pickupCode.trim()})`,
          timestamp: new Date().toLocaleString([], {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          status: 'success',
          hash: result.txHash,
          gasSaved: result.gasSaved,
        };

        const computedNetIdr = fxRate
          ? computeIdrEstimate(parsedAmount, fxRate.rate, true).netIdr
          : undefined;
        const cashOutOrder = {
          orderId: result.orderId,
          pickupCode: pickupCode.trim(),
          boothAddress: recipient.trim(),
          amountUsdc: amount.trim(),
          netIdr: computedNetIdr,
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          txHash: result.txHash,
        };
        setActiveCashOut(cashOutOrder);
        SecureStore.setItemAsync(cashOutKeyForWallet(wallet.smartAccountAddress), JSON.stringify(cashOutOrder)).catch(() => {});

        setRecentTx({
          hash: result.txHash,
          saved: result.gasSaved,
          amount: amount.trim(),
          recipient: recipient.trim(),
          isSplit: false,
          pickupCode: pickupCode.trim(),
          estimatedIdr: computedNetIdr,
        });
      } else {
        result = await walletService.simulateGaslessTransfer(
          recipient.trim(),
          amount.trim(),
          (status) => setTxProgress(status)
        );

        savedTx = {
          id: Date.now().toString(),
          type: 'send',
          amount: amount.trim(),
          recipientOrSender: recipient.trim(),
          timestamp: new Date().toLocaleString([], {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          status: 'success',
          hash: result.txHash,
          gasSaved: result.gasSaved,
        };

        setRecentTx({
          hash: result.txHash,
          saved: result.gasSaved,
          amount: amount.trim(),
          recipient: recipient.trim(),
          isSplit: false,
          estimatedIdr: fxRate
            ? computeIdrEstimate(parsedAmount, fxRate.rate, false).netIdr
            : undefined,
        });
      }

      const updatedTxs = [savedTx, ...customTxs];
      setCustomTxs(updatedTxs);
      try {
        await saveStoredTxs(wallet.smartAccountAddress, updatedTxs);
      } catch (e) {
        console.warn("Failed to persist custom transaction:", e);
      }

      setShowTransferModal(false);
      setShowReceiptModal(true);
      setRecipient('');
      setAmount('');
      await fetchBalance();
    } catch (e: any) {
      AppAlert.alert("Transaction Failed", e.message || "Failed to submit transaction.");
    } finally {
      setIsSending(false);
    }
  };

  const renderActiveTabContent = () => {
    switch (activeTab) {
      case 'booths':
        return (
          <BoothsTab
            onSelectBooth={handleSelectBooth}
          />
        );
      case 'history':
        return (
          <HistoryTab
            customTxs={customTxs}
            smartAccountAddress={wallet.smartAccountAddress}
            isSimulated={wallet.isSimulated}
          />
        );
      case 'yield':
        return (
          <YieldTab
            wallet={wallet}
            walletBalance={balance}
            onTransactionComplete={(tx: TxItem) => {
              const updatedTxs = [tx, ...customTxs];
              setCustomTxs(updatedTxs);
              saveStoredTxs(wallet.smartAccountAddress, updatedTxs).catch(() => {});
            }}
            onRefreshBalance={fetchBalance}
          />
        );
      case 'profile':
        return <ProfileTab wallet={wallet} onLogout={onLogout} />;
      case 'dashboard':
      default: {
        const numericBalance = parseFloat(balance || '0');
        const formattedBalance = Number.isFinite(numericBalance)
          ? numericBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : balance;
        const formatExpiryRemaining = (expiresAt: number) => {
          const diffMs = Math.max(0, expiresAt - Date.now());
          const hrs = Math.floor(diffMs / 3600000);
          const mins = Math.floor((diffMs % 3600000) / 60000);
          return `in ${hrs} h ${mins} min`;
        };

        return (
          <ScrollView
            style={styles.tabContent}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            <View style={styles.balanceContainer}>
              <View style={styles.balanceHeader}>
                <Text style={styles.balanceLabel}>Balance</Text>
                <TouchableOpacity onPress={fetchBalance} disabled={isRefreshing} style={styles.heroRefreshBtn} activeOpacity={0.7}>
                  {isRefreshing ? (
                    <ActivityIndicator size="small" color={THEME.accentPrimaryHover} />
                  ) : (
                    <ArrowsClockwise size={18} weight="regular" color={THEME.textSecondary} />
                  )}
                </TouchableOpacity>
              </View>
              <View style={styles.balanceBody}>
                <Text style={styles.balanceAmount}>
                  ${formattedBalance} <Text style={styles.currency}>USDC</Text>
                </Text>
                <Text style={styles.usdEquivalent}>
                  {fxRate
                    ? `≈ ${formatIdr(numericBalance * fxRate.rate)}`
                    : fxLoading
                    ? 'Fetching Chainlink IDR rate...'
                    : `≈ $${formattedBalance} USD`}
                </Text>
                {fxRate && (
                  <Text style={styles.fxMetaText}>
                    1 USD ≈ {formatIdr(fxRate.rate)} · Chainlink, {fxRate.date}
                  </Text>
                )}
              </View>
              <View style={styles.heroBadgesRow}>
                <View style={styles.gasBadge}>
                  <Text style={styles.gasBadgeText}>Gas sponsored</Text>
                </View>
                <View style={[styles.syncBadge, !wallet.isCloudSynced && styles.syncBadgeLocal]}>
                  {wallet.isCloudSynced && <CloudCheck size={12} weight="duotone" color={THEME.accentMint} />}
                  <Text style={[styles.syncBadgeText, !wallet.isCloudSynced && styles.syncBadgeTextLocal]}>
                    {wallet.isCloudSynced ? 'Cloud synced' : 'Local vault'}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.quickActionGrid}>
              <TouchableOpacity
                style={styles.quickActionTile}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setIsSplit(false);
                  setIsCashOut(false);
                  setShowTransferModal(true);
                }}
                activeOpacity={0.75}
              >
                <ArrowUpRight size={18} weight="bold" color={THEME.accentPrimaryHover} />
                <Text style={styles.quickActionLabel}>Send</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickActionTile}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setIsSplit(true);
                  setIsCashOut(false);
                  setShowTransferModal(true);
                }}
                activeOpacity={0.75}
              >
                <GitFork size={18} weight="bold" color={THEME.accentPrimaryHover} />
                <Text style={styles.quickActionLabel}>Split</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickActionTile}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setIsSplit(false);
                  setIsCashOut(true);
                  if (!pickupCode) {
                    setPickupCode(generatePickupCode());
                  }
                  setShowTransferModal(true);
                }}
                activeOpacity={0.75}
              >
                <Storefront size={18} weight="regular" color={THEME.accentPrimaryHover} />
                <Text style={styles.quickActionLabel}>Cash out</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickActionTile}
                onPress={handleClaimFaucet}
                disabled={isRefreshing}
                activeOpacity={0.75}
              >
                <Lightning size={18} weight="fill" color={THEME.accentMint} />
                <Text style={styles.quickActionLabel}>Faucet</Text>
              </TouchableOpacity>
            </View>

            {activeCashOut && (() => {
              const isExpired = activeCashOut.expiresAt <= Date.now();
              return (
                <View style={styles.activeCashOutCard}>
                  <View style={styles.activeCashOutHeader}>
                    <Text style={styles.activeCashOutTitle}>Active cash-out</Text>
                    <View style={[styles.escrowStatusPill, isExpired && styles.escrowStatusPillExpired]}>
                      <Text style={[styles.escrowStatusText, isExpired && styles.escrowStatusTextExpired]}>
                        {isExpired ? 'Expired' : 'Locked in escrow'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.pickupCodeHighlightBox}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickupCodeHighlightLabel}>Pickup code</Text>
                      <Text style={styles.pickupCodeHighlightValue}>{activeCashOut.pickupCode}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.pickupCopyIconBtn}
                      onPress={() => {
                        Clipboard.setString(activeCashOut.pickupCode);
                        setCopiedPickup(true);
                        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                        setTimeout(() => setCopiedPickup(false), 2000);
                      }}
                      activeOpacity={0.7}
                    >
                      {copiedPickup ? (
                        <CheckCircle size={18} weight="fill" color={THEME.accentMint} />
                      ) : (
                        <Copy size={18} weight="regular" color={THEME.textSecondary} />
                      )}
                    </TouchableOpacity>
                  </View>

                  <View style={styles.cashOutDetailsList}>
                    <View style={styles.cashOutDetailRow}>
                      <Text style={styles.cashOutDetailLabel}>Booth</Text>
                      <Text style={styles.cashOutDetailValueMono}>
                        {activeCashOut.boothAddress.slice(0, 6)}...{activeCashOut.boothAddress.slice(-4)}
                      </Text>
                    </View>
                    <View style={styles.cashOutDetailRow}>
                      <Text style={styles.cashOutDetailLabel}>Locked</Text>
                      <Text style={styles.cashOutDetailValue}>{activeCashOut.amountUsdc} USDC</Text>
                    </View>
                    {typeof activeCashOut.netIdr === 'number' && (
                      <View style={styles.cashOutDetailRow}>
                        <Text style={styles.cashOutDetailLabel}>Cash at booth</Text>
                        <Text style={[styles.cashOutDetailValue, { color: THEME.accentMint }]}>
                          {formatIdr(activeCashOut.netIdr)}
                        </Text>
                      </View>
                    )}
                    <View style={styles.cashOutDetailRow}>
                      <Text style={styles.cashOutDetailLabel}>Expires</Text>
                      <Text style={styles.cashOutDetailValue}>
                        {isExpired ? 'Expired' : formatExpiryRemaining(activeCashOut.expiresAt)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.cashOutActionRow}>
                    {isExpired ? (
                      <TouchableOpacity
                        style={styles.shareCodeBtn}
                        onPress={handleRefundExpiredCashOut}
                        disabled={isRefunding}
                        activeOpacity={0.8}
                      >
                        {isRefunding ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.shareCodeBtnText}>Refund USDC</Text>
                        )}
                      </TouchableOpacity>
                    ) : (
                      <>
                        <TouchableOpacity
                          style={styles.shareCodeBtn}
                          onPress={() => {
                            Share.share({
                              message: `RemitChain cash-out pickup code: ${activeCashOut.pickupCode} (${activeCashOut.amountUsdc} USDC)`,
                            }).catch(() => {});
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.shareCodeBtnText}>Share code</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.explorerOutlineBtn}
                          onPress={() => setShowQrModal(true)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.explorerOutlineBtnText}>Show QR</Text>
                        </TouchableOpacity>
                      </>
                    )}
                    <TouchableOpacity
                      style={styles.explorerOutlineBtn}
                      onPress={() => Linking.openURL(`https://amoy.polygonscan.com/tx/${activeCashOut.txHash}`)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.explorerOutlineBtnText}>Explorer</Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.cashOutHintText}>
                    {isExpired
                      ? 'This order expired without being claimed. Tap Refund USDC to return the locked funds to your smart wallet.'
                      : 'Give this code to whoever collects the cash. If nobody collects it before it expires, you can refund it to your wallet.'}
                  </Text>
                </View>
              );
            })()}

            <View style={styles.savingsSummaryCard}>
              <View style={styles.savingsSummaryLeft}>
                <Text style={styles.savingsLabel}>Savings</Text>
                <Text style={styles.savingsAmount}>
                  ${Number(yieldSummary.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                  <Text style={styles.savingsCurrency}>USDC</Text>
                </Text>
                <Text style={styles.savingsEarnedText}>
                  +${Number(yieldSummary.interest || 0).toFixed(2)} earned · {(yieldSummary.apyBps / 100).toFixed(2)}% APY
                </Text>
              </View>
              <TouchableOpacity
                style={styles.savingsDepositBtn}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setActiveTab('yield');
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.savingsDepositBtnText}>Deposit</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.recentActivitySection}>
              <View style={styles.recentActivityHeader}>
                <Text style={styles.recentActivityTitle}>Recent activity</Text>
                <TouchableOpacity onPress={() => setActiveTab('history')} activeOpacity={0.7}>
                  <Text style={styles.recentActivitySeeAll}>See all</Text>
                </TouchableOpacity>
              </View>
              {customTxs.length === 0 ? (
                <Text style={styles.recentActivityEmpty}>
                  No recent transactions yet. Send USDC or claim the faucet to get started.
                </Text>
              ) : (
                customTxs.slice(0, 2).map((tx) => {
                  const isPositive = tx.type === 'receive' || tx.type === 'faucet' || tx.type === 'yield_withdraw';
                  const title =
                    tx.type === 'faucet'
                      ? 'Testnet faucet claim'
                      : tx.type === 'yield_deposit'
                      ? 'Yield vault deposit'
                      : tx.type === 'yield_withdraw'
                      ? 'Yield vault withdraw'
                      : tx.type === 'receive'
                      ? `Received from ${tx.recipientOrSender.slice(0, 6)}...${tx.recipientOrSender.slice(-4)}`
                      : `Sent to ${tx.recipientOrSender.slice(0, 6)}...${tx.recipientOrSender.slice(-4)}`;
                  return (
                    <TouchableOpacity
                      key={tx.id}
                      style={styles.recentActivityRow}
                      onPress={() => setActiveTab('history')}
                      activeOpacity={0.75}
                    >
                      <View style={styles.recentActivityIconWrap}>
                        <Clock size={16} weight="regular" color={THEME.accentWarning} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.recentActivityRowTitle} numberOfLines={1}>{title}</Text>
                        <Text style={styles.recentActivityRowMeta} numberOfLines={1}>
                          {tx.timestamp} · {tx.status === 'success' ? 'Confirmed' : tx.status}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.recentActivityRowAmount,
                          isPositive && { color: THEME.accentMint },
                        ]}
                      >
                        {isPositive ? '+' : '-'}{tx.amount}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
          </ScrollView>
        );
      }
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        {activeTab === 'dashboard' && (
          <View style={styles.header}>
            <View style={styles.headerTextWrap}>
              <Text style={styles.headerTitle} numberOfLines={1}>@{wallet.username}</Text>
              <Text style={styles.headerSubtitle}>
                Polygon smart account ·{' '}
                <Text style={{ color: wallet.isSimulated ? THEME.accentWarning : THEME.accentMint, fontWeight: '600' }}>
                  {wallet.isSimulated ? 'Simulation' : 'Live Amoy'}
                </Text>
              </Text>
            </View>
            <TouchableOpacity style={styles.headerAddressPill} onPress={copyAddress} activeOpacity={0.7}>
              <Text style={styles.headerAddressText}>
                {wallet.smartAccountAddress.slice(0, 6)}...{wallet.smartAccountAddress.slice(-4)}
              </Text>
              {copied ? (
                <CheckCircle size={14} weight="fill" color={THEME.accentMint} />
              ) : (
                <Copy size={14} weight="regular" color={THEME.textSecondary} />
              )}
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.mainContainer}>
          {renderActiveTabContent()}
        </View>

        <View style={styles.tabBar}>
          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setActiveTab('dashboard');
            }}
            activeOpacity={0.7}
          >
            <House size={22} weight={activeTab === 'dashboard' ? 'fill' : 'regular'} color={activeTab === 'dashboard' ? THEME.accentPrimaryHover : THEME.textMuted} />
            <Text style={[styles.tabLabel, activeTab === 'dashboard' && styles.tabActiveText]}>Dashboard</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setActiveTab('booths');
            }}
            activeOpacity={0.7}
          >
            <Storefront size={22} weight={activeTab === 'booths' ? 'fill' : 'regular'} color={activeTab === 'booths' ? THEME.accentPrimaryHover : THEME.textMuted} />
            <Text style={[styles.tabLabel, activeTab === 'booths' && styles.tabActiveText]}>Booths</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setActiveTab('history');
            }}
            activeOpacity={0.7}
          >
            <ClockCounterClockwise size={22} weight={activeTab === 'history' ? 'fill' : 'regular'} color={activeTab === 'history' ? THEME.accentPrimaryHover : THEME.textMuted} />
            <Text style={[styles.tabLabel, activeTab === 'history' && styles.tabActiveText]}>History</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setActiveTab('yield');
            }}
            activeOpacity={0.7}
          >
            <ChartLineUp size={22} weight={activeTab === 'yield' ? 'fill' : 'regular'} color={activeTab === 'yield' ? THEME.accentPrimaryHover : THEME.textMuted} />
            <Text style={[styles.tabLabel, activeTab === 'yield' && styles.tabActiveText]}>Yield</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setActiveTab('profile');
            }}
            activeOpacity={0.7}
          >
            <UserCircle size={22} weight={activeTab === 'profile' ? 'fill' : 'regular'} color={activeTab === 'profile' ? THEME.accentPrimaryHover : THEME.textMuted} />
            <Text style={[styles.tabLabel, activeTab === 'profile' && styles.tabActiveText]}>Profile</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Modal
        visible={showTransferModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowTransferModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.sheetOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TouchableOpacity
            style={styles.sheetBackdrop}
            activeOpacity={1}
            onPress={() => setShowTransferModal(false)}
          />
          <View style={styles.sheetContainer}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle}>
                  {isSplit ? 'Split Remittance' : isCashOut ? 'Booth Cash-Out' : 'Send USDC'}
                </Text>
                <Text style={styles.sheetSubtitle}>
                  {isSplit
                    ? 'Divide your transfer automatically between family and savings.'
                    : isCashOut
                    ? 'Lock USDC in escrow and generate a pickup code for cash collection.'
                    : 'Transfer USDC directly to any smart wallet with zero gas fees.'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.sheetCloseBtn}
                onPress={() => {
                  setShowBoothPicker(false);
                  setShowTransferModal(false);
                }}
                activeOpacity={0.7}
              >
                <X size={18} weight="bold" color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.splitToggleContainer}>
              <TouchableOpacity
                style={[styles.splitToggleButton, !isSplit && !isCashOut && styles.splitToggleButtonActive]}
                onPress={() => { setIsSplit(false); setIsCashOut(false); setShowBoothPicker(false); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.splitToggleText, !isSplit && !isCashOut && styles.splitToggleTextActive]}>
                  Single
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.splitToggleButton, isSplit && styles.splitToggleButtonActive]}
                onPress={() => { setIsSplit(true); setIsCashOut(false); setShowBoothPicker(false); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.splitToggleText, isSplit && styles.splitToggleTextActive]}>
                  Split
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.splitToggleButton, isCashOut && styles.splitToggleButtonActive]}
                onPress={() => {
                  setIsSplit(false);
                  setIsCashOut(true);
                  setShowBoothPicker(false);
                  if (!pickupCode) setPickupCode(generatePickupCode());
                }}
                activeOpacity={0.7}
              >
                <Text style={[styles.splitToggleText, isCashOut && styles.splitToggleTextActive]}>
                  Cash-Out
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {isSending ? (
                <View style={styles.loadingContainer}>
                  <ActivityIndicator size="small" color="#2563EB" />
                  <Text style={styles.progressText}>{txProgress}</Text>
                </View>
              ) : isCashOut && showBoothPicker ? (
                <View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                    <Text style={{ color: THEME.textPrimary, fontFamily: THEME.fontSansSemiBold, fontSize: 15 }}>
                      Select Cash-Out Booth
                    </Text>
                    <TouchableOpacity onPress={() => setShowBoothPicker(false)} activeOpacity={0.7}>
                      <Text style={{ color: THEME.accentPrimaryHover, fontFamily: THEME.fontSansSemiBold, fontSize: 13 }}>
                        Back
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <TextInput
                    style={styles.input}
                    placeholder="Search booth name or location..."
                    placeholderTextColor="#64748B"
                    value={boothSearch}
                    onChangeText={setBoothSearch}
                  />

                  {boothsLoading ? (
                    <View style={{ paddingVertical: 28, alignItems: 'center' }}>
                      <ActivityIndicator size="small" color={THEME.accentPrimaryHover} />
                      <Text style={{ color: THEME.textSecondary, marginTop: 8, fontSize: 13 }}>Loading booths...</Text>
                    </View>
                  ) : (
                    (() => {
                      const q = boothSearch.trim().toLowerCase();
                      const filtered = booths.filter(
                        (b) =>
                          !q ||
                          b.name.toLowerCase().includes(q) ||
                          b.location.toLowerCase().includes(q) ||
                          b.address.toLowerCase().includes(q)
                      );
                      if (filtered.length === 0) {
                        return (
                          <Text style={{ color: THEME.textSecondary, textAlign: 'center', paddingVertical: 24, fontSize: 13 }}>
                            No approved booths found.
                          </Text>
                        );
                      }
                      return filtered.map((b) => {
                        const isSelected = recipient.trim().toLowerCase() === b.address.toLowerCase();
                        return (
                          <TouchableOpacity
                            key={b.id}
                            onPress={() => {
                              Haptics.selectionAsync().catch(() => {});
                              setRecipient(b.address);
                              setShowBoothPicker(false);
                              setBoothSearch('');
                            }}
                            activeOpacity={0.75}
                            style={{
                              backgroundColor: THEME.bgElevated,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: isSelected ? THEME.accentPrimaryHover : THEME.borderSubtle,
                              padding: 12,
                              marginBottom: 8,
                            }}
                          >
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Text style={{ color: THEME.textPrimary, fontFamily: THEME.fontSansSemiBold, fontSize: 14, flex: 1 }} numberOfLines={1}>
                                {b.name}
                              </Text>
                              <Text style={{ color: THEME.accentMint, fontFamily: THEME.fontMonoSemiBold, fontSize: 12 }}>
                                ${b.collateralUsdc.toLocaleString('en-US', { maximumFractionDigits: 0 })} liq
                              </Text>
                            </View>
                            <Text style={{ color: THEME.textSecondary, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                              {b.location}
                            </Text>
                            <Text style={{ color: THEME.textMuted, fontFamily: THEME.fontMono, fontSize: 11, marginTop: 4 }}>
                              {b.address.slice(0, 10)}...{b.address.slice(-6)}
                            </Text>
                          </TouchableOpacity>
                        );
                      });
                    })()
                  )}
                </View>
              ) : (
                <View>
                  {!isSplit ? (
                    <View>
                      {isCashOut && !manualBoothInput ? (
                        (() => {
                          const selectedBooth = booths.find(
                            (b) => b.address.toLowerCase() === recipient.trim().toLowerCase()
                          );
                          return (
                            <View style={{ marginBottom: 10 }}>
                              <TouchableOpacity
                                style={[
                                  styles.input,
                                  {
                                    marginBottom: 4,
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                  },
                                ]}
                                onPress={() => {
                                  Haptics.selectionAsync().catch(() => {});
                                  setShowBoothPicker(true);
                                }}
                                activeOpacity={0.75}
                              >
                                <View style={{ flex: 1, paddingRight: 8 }}>
                                  <Text
                                    style={{
                                      color: recipient ? THEME.textPrimary : '#64748B',
                                      fontFamily: recipient ? THEME.fontSansSemiBold : THEME.fontSans,
                                      fontSize: 14,
                                    }}
                                    numberOfLines={1}
                                  >
                                    {selectedBooth
                                      ? selectedBooth.name
                                      : recipient
                                      ? `${recipient.slice(0, 10)}...${recipient.slice(-6)}`
                                      : 'Select a cash-out booth'}
                                  </Text>
                                  {selectedBooth && (
                                    <Text style={{ color: THEME.textSecondary, fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                                      {selectedBooth.location}
                                    </Text>
                                  )}
                                </View>
                                <Text style={{ color: THEME.accentPrimaryHover, fontFamily: THEME.fontSansSemiBold, fontSize: 12 }}>
                                  {recipient ? 'Change' : 'Choose'}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => setManualBoothInput(true)}
                                activeOpacity={0.7}
                                style={{ alignSelf: 'flex-end', paddingVertical: 2 }}
                              >
                                <Text style={{ color: THEME.textSecondary, fontSize: 11 }}>
                                  Enter address manually
                                </Text>
                              </TouchableOpacity>
                            </View>
                          );
                        })()
                      ) : (
                        <View>
                          <TextInput
                            style={styles.input}
                            placeholder={isCashOut ? "Approved Booth Address (0x...)" : "Recipient Smart Wallet Address"}
                            placeholderTextColor="#64748B"
                            value={recipient}
                            onChangeText={setRecipient}
                            autoCapitalize="none"
                          />
                          {isCashOut && (
                            <TouchableOpacity
                              onPress={() => setManualBoothInput(false)}
                              activeOpacity={0.7}
                              style={{ alignSelf: 'flex-end', marginTop: -6, marginBottom: 8 }}
                            >
                              <Text style={{ color: THEME.accentPrimaryHover, fontSize: 11 }}>
                                Choose from booth list
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                      {isCashOut && (
                        <View
                          style={[
                            styles.input,
                            {
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            },
                          ]}
                        >
                          <Text
                            style={{
                              color: THEME.textPrimary,
                              fontFamily: THEME.fontMonoSemiBold,
                              fontSize: 14,
                            }}
                          >
                            {pickupCode}
                          </Text>
                          <TouchableOpacity
                            onPress={() => {
                              Haptics.selectionAsync().catch(() => {});
                              setPickupCode(generatePickupCode());
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={{ color: THEME.accentPrimaryHover, fontSize: 12, fontWeight: '600' }}>
                              New Code
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  ) : (
                    <View style={styles.splitInputGroup}>
                      <TextInput
                        style={styles.input}
                        placeholder="Family Recipient Address (starts with 0x...)"
                        placeholderTextColor="#64748B"
                        value={recipient}
                        onChangeText={setRecipient}
                        autoCapitalize="none"
                      />
                      <View
                        style={[
                          styles.input,
                          {
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            backgroundColor: THEME.bgElevated,
                          },
                        ]}
                      >
                        <View>
                          <Text style={{ color: THEME.textPrimary, fontFamily: THEME.fontSansSemiBold, fontSize: 13 }}>
                            Your Yield Vault
                          </Text>
                          <Text style={{ color: THEME.textSecondary, fontSize: 11, marginTop: 2 }}>
                            Auto-saved in the same gasless transaction
                          </Text>
                        </View>
                        <Text style={{ color: THEME.accentMint, fontFamily: THEME.fontMonoSemiBold, fontSize: 12 }}>
                          {(yieldSummary.apyBps / 100).toFixed(2)}% APY
                        </Text>
                      </View>

                      <Text style={styles.ratioSectionLabel}>Choose Split Ratio</Text>
                      <View style={styles.ratioContainer}>
                        <TouchableOpacity
                          style={[styles.ratioButton, splitRatio === 80 && styles.ratioButtonActive]}
                          onPress={() => setSplitRatio(80)}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.ratioText, splitRatio === 80 && styles.ratioTextActive]}>
                            80/20 Split
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.ratioButton, splitRatio === 70 && styles.ratioButtonActive]}
                          onPress={() => setSplitRatio(70)}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.ratioText, splitRatio === 70 && styles.ratioTextActive]}>
                            70/30 Split
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.ratioButton, splitRatio === 50 && styles.ratioButtonActive]}
                          onPress={() => setSplitRatio(50)}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.ratioText, splitRatio === 50 && styles.ratioTextActive]}>
                            50/50 Split
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                    {['10', '50', '100'].map((preset) => (
                      <TouchableOpacity
                        key={preset}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setAmount(preset);
                        }}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 8,
                          backgroundColor: amount === preset ? THEME.accentPrimary : THEME.bgElevated,
                          borderWidth: 1,
                          borderColor: amount === preset ? THEME.accentPrimaryHover : THEME.borderSubtle,
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={{ color: THEME.textPrimary, fontSize: 12, fontWeight: '600' }}>${preset}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={styles.amountInputContainer}>
                    <TextInput
                      style={styles.amountInput}
                      placeholder={isSplit ? "Total USDC Amount to Split" : "USDC Amount"}
                      placeholderTextColor="#64748B"
                      value={amount}
                      onChangeText={setAmount}
                      keyboardType="numeric"
                    />
                    <TouchableOpacity style={styles.maxButton} onPress={() => setAmount(balance)} activeOpacity={0.6}>
                      <Text style={styles.maxButtonText}>MAX</Text>
                    </TouchableOpacity>
                  </View>

                  {isSplit && amount.trim() !== '' && !isNaN(parseFloat(amount)) && (
                    <Text style={styles.breakdownText}>
                      This sends ${(parseFloat(amount) * splitRatio / 100).toFixed(2)} USDC to Family and ${(parseFloat(amount) * (100 - splitRatio) / 100).toFixed(2)} USDC to Savings in a single atomic transaction.
                    </Text>
                  )}

                  {(() => {
                    if (!fxRate) {
                      return (
                        <TouchableOpacity
                          onPress={loadFxRate}
                          activeOpacity={0.7}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 10,
                            borderRadius: 10,
                            backgroundColor: THEME.bgElevated,
                            borderWidth: 1,
                            borderColor: THEME.borderSubtle,
                            marginBottom: 10,
                          }}
                        >
                          <Text style={{ color: THEME.textSecondary, fontSize: 12 }}>
                            {fxLoading
                              ? 'Fetching Chainlink USD/IDR rate...'
                              : 'Chainlink USD/IDR rate unavailable (tap to retry)'}
                          </Text>
                        </TouchableOpacity>
                      );
                    }

                    const parsed = parseFloat(amount);
                    const hasAmount = !isNaN(parsed) && parsed > 0;
                    const usdcForRecipient = isSplit && hasAmount ? (parsed * splitRatio) / 100 : parsed;
                    const estimate = hasAmount
                      ? computeIdrEstimate(usdcForRecipient, fxRate.rate, isCashOut && !isSplit)
                      : null;

                    return (
                      <View style={{
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 10,
                        backgroundColor: THEME.bgElevated,
                        borderWidth: 1,
                        borderColor: THEME.borderSubtle,
                        marginBottom: 10,
                      }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ color: THEME.textSecondary, fontSize: 11 }}>
                            Chainlink USD/IDR ({fxRate.date})
                          </Text>
                          <Text style={{ color: THEME.textPrimary, fontSize: 12, fontWeight: '600' }}>
                            1 USD ≈ {formatIdr(fxRate.rate)}
                          </Text>
                        </View>
                        {estimate && (
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                            <Text style={{ color: THEME.textSecondary, fontSize: 12 }}>
                              {isCashOut && !isSplit ? 'Est. Net Cash-Out' : isSplit ? 'Family Receives' : 'Est. Recipient Value'}
                            </Text>
                            <Text style={{ color: THEME.accentMint, fontSize: 15, fontWeight: '700' }}>
                              ≈ {formatIdr(estimate.netIdr)}
                            </Text>
                          </View>
                        )}
                      </View>
                    );
                  })()}

                  <View style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 8,
                    backgroundColor: THEME.accentMintTint,
                    marginBottom: 12,
                  }}>
                    <Text style={{ color: THEME.textSecondary, fontSize: 12 }}>
                      {isCashOut ? 'Escrow + booth fee: 1.50%' : 'Bank wire: ~$6.50'}
                    </Text>
                    <Text style={{ color: THEME.accentMint, fontSize: 12, fontWeight: '700' }}>
                      {isCashOut ? '$0.00 gas' : 'RemitChain: $0.00 gas'}
                    </Text>
                  </View>

                  <TouchableOpacity style={styles.sendButton} onPress={handleSendTransfer} activeOpacity={0.8}>
                    <Text style={styles.sendButtonText}>
                      {isSplit ? "Send Split Remittance" : isCashOut ? "Lock USDC in Booth Escrow" : "Send Gasless USDC"}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {activeCashOut && (
        <Modal
          visible={showQrModal}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setShowQrModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Cash-Out Pickup QR</Text>
              <Text style={styles.modalSub}>
                Show this code at the booth to collect {typeof activeCashOut.netIdr === 'number' ? formatIdr(activeCashOut.netIdr) : `${activeCashOut.amountUsdc} USDC`}.
              </Text>
              <View style={styles.qrBox}>
                <Image
                  source={{
                    uri: `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(activeCashOut.pickupCode)}`,
                  }}
                  style={styles.qrImage}
                />
              </View>
              <Text style={styles.qrCodeLabel}>{activeCashOut.pickupCode}</Text>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={() => setShowQrModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalPrimaryBtnText}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* High-Fidelity Transaction Success Modal */}
      {recentTx && (
        <Modal
          visible={showReceiptModal}
          transparent={true}
          animationType="slide"
          onRequestClose={() => {
            setShowReceiptModal(false);
            setRecentTx(null);
          }}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.successIconCircle}>
                <Text style={styles.successIconCheck}>✓</Text>
              </View>

              <Text style={styles.modalTitle}>Remittance Sent</Text>
              <Text style={styles.modalAmount}>${recentTx.amount} USDC</Text>
              {recentTx.estimatedIdr ? (
                <Text style={{ color: THEME.accentMint, fontSize: 14, fontWeight: '600', marginBottom: 12 }}>
                  Est. Payout: ≈ {formatIdr(recentTx.estimatedIdr)}
                </Text>
              ) : null}

              {recentTx.isSplit ? (
                <View style={styles.modalDetails}>
                  <View style={styles.modalDetailRow}>
                    <Text style={styles.modalDetailLabel}>To Family ({recentTx.splitRatio ?? splitRatio}%)</Text>
                    <Text style={styles.modalDetailValue} numberOfLines={1} ellipsizeMode="middle">
                      {recentTx.recipient}
                    </Text>
                  </View>
                  <Text style={styles.modalSplitSubText}>Amount: ${recentTx.amountFamily} USDC</Text>

                  <View style={styles.modalDetailRow}>
                    <Text style={styles.modalDetailLabel}>To Savings ({100 - (recentTx.splitRatio ?? splitRatio)}%)</Text>
                    <Text style={styles.modalDetailValue} numberOfLines={1} ellipsizeMode="middle">
                      {recentTx.recipientSavings}
                    </Text>
                  </View>
                  <Text style={styles.modalSplitSubText}>Amount: ${recentTx.amountSavings} USDC</Text>

                  <View style={styles.modalDetailRow}>
                    <Text style={styles.modalDetailLabel}>Status</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <CheckCircle size={14} weight="fill" color={THEME.accentMint} />
                      <Text style={styles.modalDetailStatus}>Completed (Batch)</Text>
                    </View>
                  </View>

                  {recentTx.saved && (
                    <View style={styles.modalDetailRow}>
                      <Text style={styles.modalDetailLabel}>Gas Fee</Text>
                      <Text style={styles.modalDetailSavings}>Sponsored ({recentTx.saved})</Text>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.modalDetails}>
                  <View style={styles.modalDetailRow}>
                    <Text style={styles.modalDetailLabel}>Recipient</Text>
                    <Text style={styles.modalDetailValue} numberOfLines={1} ellipsizeMode="middle">
                      {recentTx.recipient}
                    </Text>
                  </View>

                  {recentTx.pickupCode && (
                    <View style={styles.modalDetailRow}>
                      <Text style={styles.modalDetailLabel}>Pickup Code</Text>
                      <Text style={styles.modalDetailValue}>{recentTx.pickupCode}</Text>
                    </View>
                  )}

                  <View style={styles.modalDetailRow}>
                    <Text style={styles.modalDetailLabel}>Status</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <CheckCircle size={14} weight="fill" color={THEME.accentMint} />
                      <Text style={styles.modalDetailStatus}>Completed</Text>
                    </View>
                  </View>

                  {recentTx.saved && (
                    <View style={styles.modalDetailRow}>
                      <Text style={styles.modalDetailLabel}>Gas Fee</Text>
                      <Text style={styles.modalDetailSavings}>Sponsored ({recentTx.saved})</Text>
                    </View>
                  )}
                </View>
              )}

              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={() => {
                  Linking.openURL(`https://amoy.polygonscan.com/tx/${recentTx.hash}`);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.modalPrimaryBtnText}>View on Explorer ↗</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSecondaryBtn}
                onPress={() => {
                  setShowReceiptModal(false);
                  setRecentTx(null);
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.modalSecondaryBtnText}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#06090F',
  },
  content: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 20,
    marginTop: 10,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  headerTextWrap: {
    flex: 1,
  },
  headerAddressPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.bgSurface,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  headerAddressText: {
    fontSize: 11,
    color: THEME.textPrimary,
    fontFamily: THEME.fontMono,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '500',
  },
  mainContainer: {
    flex: 1,
    paddingHorizontal: 20,
  },
  tabContent: {
    flex: 1,
  },
  card: {
    backgroundColor: '#0D131F',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#1E293B',
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 11,
    color: '#94A3B8',
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  badge: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  badgeMock: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.25)',
  },
  badgeLive: {
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
  },
  badgeText: {
    fontSize: 10,
    color: '#94A3B8',
    fontWeight: '700',
  },
  addressPill: {
    backgroundColor: '#06090F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1E293B',
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  addressPillText: {
    fontSize: 14,
    color: '#F1F5F9',
    fontWeight: '600',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    flex: 1,
    marginRight: 10,
  },
  addressPillIcon: {
    fontSize: 14,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gasBadge: {
    backgroundColor: 'rgba(99, 102, 241, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.25)',
  },
  gasBadgeText: {
    color: '#3B82F6',
    fontSize: 11,
    fontWeight: '700',
  },
  cloudBackupText: {
    color: '#10B981',
    fontSize: 11,
    fontWeight: '700',
  },
  balanceContainer: {
    backgroundColor: '#0D131F',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#1E293B',
    marginBottom: 14,
  },
  balanceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    marginBottom: 10,
  },
  balanceLabel: {
    fontSize: 12,
    color: '#94A3B8',
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  refreshButton: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(99, 102, 241, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.2)',
  },
  refreshButtonText: {
    fontSize: 11,
    color: '#3B82F6',
    fontWeight: '700',
  },
  balanceBody: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  balanceAmount: {
    fontSize: 32,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  currency: {
    fontSize: 20,
    color: '#3B82F6',
    fontWeight: '700',
  },
  usdEquivalent: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 8,
  },
  actionTab: {
    flex: 1,
    backgroundColor: '#0D131F',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTabIcon: {
    fontSize: 18,
    marginBottom: 4,
  },
  actionTabText: {
    fontSize: 10,
    color: '#F1F5F9',
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  sendCard: {
    backgroundColor: '#0D131F',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#1E293B',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  sendTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  sendDescription: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 16,
    marginBottom: 14,
    fontWeight: '500',
  },
  input: {
    backgroundColor: '#06090F',
    borderRadius: 10,
    height: 48,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#1E293B',
    marginBottom: 10,
    fontWeight: '500',
  },
  amountInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#06090F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1E293B',
    marginBottom: 14,
    height: 48,
    paddingRight: 8,
  },
  amountInput: {
    flex: 1,
    height: 48,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  maxButton: {
    backgroundColor: 'rgba(99, 102, 241, 0.15)',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.25)',
  },
  maxButtonText: {
    color: '#3B82F6',
    fontSize: 11,
    fontWeight: '600',
  },
  sendButton: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    height: 48,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  sendButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  loadingContainer: {
    alignItems: 'center',
    paddingVertical: 20,
  },
  progressText: {
    color: '#94A3B8',
    fontSize: 13,
    marginTop: 10,
    fontWeight: '500',
  },
  receiptContainer: {
    marginTop: 14,
    padding: 14,
    backgroundColor: '#06090F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.2)',
  },
  receiptHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#10B981',
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  receiptLabel: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 2,
    fontWeight: '600',
  },
  receiptHash: {
    fontSize: 12,
    color: '#F1F5F9',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    marginBottom: 6,
    textDecorationLine: 'underline',
  },
  receiptSavings: {
    fontSize: 11,
    color: '#10B981',
    fontWeight: '700',
  },
  tabBar: {
    flexDirection: 'row',
    height: 60,
    backgroundColor: '#0D131F',
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
    paddingBottom: Platform.OS === 'ios' ? 12 : 6,
    paddingTop: 6,
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  tabIcon: {
    fontSize: 18,
    color: '#64748B',
  },
  tabLabel: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '700',
    marginTop: 2,
  },
  tabActiveText: {
    color: '#3B82F6',
  },
  scrollContent: {
    paddingBottom: 24,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(7, 9, 19, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#0D131F',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#1E293B',
    padding: 24,
    width: '100%',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  successIconCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  successIconCheck: {
    color: '#10B981',
    fontSize: 24,
    fontWeight: '600',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  modalAmount: {
    fontSize: 28,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 20,
  },
  modalDetails: {
    backgroundColor: '#06090F',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
    padding: 14,
    width: '100%',
    marginBottom: 20,
  },
  modalDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  modalDetailLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  modalDetailValue: {
    fontSize: 12,
    color: '#F1F5F9',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontWeight: '600',
    maxWidth: '60%',
  },
  modalDetailStatus: {
    fontSize: 12,
    color: '#10B981',
    fontWeight: '700',
  },
  modalDetailSavings: {
    fontSize: 11,
    color: '#10B981',
    fontWeight: '700',
  },
  modalSplitSubText: {
    fontSize: 11,
    color: '#94A3B8',
    alignSelf: 'flex-start',
    paddingLeft: 12,
    marginBottom: 8,
    marginTop: -4,
    fontWeight: '500',
  },
  splitToggleContainer: {
    flexDirection: 'row',
    backgroundColor: '#06090F',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1E293B',
    padding: 3,
    marginBottom: 12,
  },
  splitToggleButton: {
    flex: 1,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 6,
  },
  splitToggleButtonActive: {
    backgroundColor: '#2563EB',
  },
  splitToggleText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '700',
  },
  splitToggleTextActive: {
    color: '#FFFFFF',
  },
  splitInputGroup: {
    gap: 0,
  },
  ratioSectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
    marginBottom: 8,
    marginTop: 4,
  },
  ratioContainer: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  ratioButton: {
    flex: 1,
    height: 34,
    backgroundColor: '#06090F',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1E293B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  ratioButtonActive: {
    borderColor: '#2563EB',
    backgroundColor: 'rgba(99, 102, 241, 0.1)',
  },
  ratioText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '700',
  },
  ratioTextActive: {
    color: '#3B82F6',
  },
  breakdownText: {
    fontSize: 11,
    color: '#10B981',
    lineHeight: 16,
    marginBottom: 12,
    fontWeight: '600',
    backgroundColor: 'rgba(16, 185, 129, 0.08)',
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.15)',
  },
  modalPrimaryBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    height: 44,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  modalPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalSecondaryBtn: {
    height: 40,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalSecondaryBtnText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '700',
  },
  heroRefreshBtn: {
    padding: 4,
  },
  fxMetaText: {
    fontSize: 11,
    color: THEME.textMuted,
    marginTop: 6,
  },
  heroBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.accentMintTint,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
  },
  syncBadgeLocal: {
    backgroundColor: 'rgba(100, 116, 139, 0.12)',
    borderColor: THEME.borderSubtle,
  },
  syncBadgeText: {
    color: THEME.accentMint,
    fontSize: 11,
    fontWeight: '700',
  },
  syncBadgeTextLocal: {
    color: THEME.textSecondary,
  },
  quickActionGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  quickActionTile: {
    flex: 1,
    backgroundColor: THEME.bgSurface,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  quickActionTileActive: {
    backgroundColor: THEME.accentPrimary,
    borderColor: THEME.accentPrimaryHover,
  },
  quickActionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.textSecondary,
  },
  quickActionLabelActive: {
    color: '#FFFFFF',
  },
  activeCashOutCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.3)',
    marginBottom: 14,
  },
  activeCashOutHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  activeCashOutTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  escrowStatusPill: {
    backgroundColor: THEME.bgElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  escrowStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.textSecondary,
  },
  pickupCodeHighlightBox: {
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  pickupCodeHighlightLabel: {
    fontSize: 11,
    color: THEME.textMuted,
    marginBottom: 4,
  },
  pickupCodeHighlightValue: {
    fontSize: 20,
    fontWeight: '700',
    color: THEME.textPrimary,
    fontFamily: THEME.fontMonoSemiBold,
    letterSpacing: 1,
  },
  pickupCopyIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: THEME.bgSurface,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cashOutDetailsList: {
    gap: 8,
    marginBottom: 14,
  },
  cashOutDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cashOutDetailLabel: {
    fontSize: 12,
    color: THEME.textMuted,
  },
  cashOutDetailValue: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  cashOutDetailValueMono: {
    fontSize: 12,
    fontFamily: THEME.fontMono,
    color: THEME.textPrimary,
  },
  cashOutActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  shareCodeBtn: {
    flex: 1,
    backgroundColor: THEME.accentPrimary,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareCodeBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  explorerOutlineBtn: {
    flex: 1,
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  explorerOutlineBtnText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  cashOutHintText: {
    fontSize: 11,
    color: THEME.textMuted,
    lineHeight: 16,
  },
  savingsSummaryCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    marginBottom: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  savingsSummaryLeft: {
    flex: 1,
  },
  savingsLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
    color: THEME.textSecondary,
    marginBottom: 4,
  },
  savingsAmount: {
    fontSize: 22,
    fontWeight: '700',
    color: THEME.textPrimary,
    fontFamily: THEME.fontMonoSemiBold,
  },
  savingsCurrency: {
    fontSize: 12,
    color: THEME.accentPrimaryHover,
    fontWeight: '700',
  },
  savingsEarnedText: {
    fontSize: 12,
    color: THEME.accentMint,
    marginTop: 4,
    fontWeight: '600',
  },
  savingsDepositBtn: {
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  savingsDepositBtnText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  recentActivitySection: {
    marginBottom: 24,
  },
  recentActivityHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  recentActivityTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  recentActivitySeeAll: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.accentPrimaryHover,
  },
  recentActivityEmpty: {
    fontSize: 12,
    color: THEME.textMuted,
    lineHeight: 18,
  },
  recentActivityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  recentActivityIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recentActivityRowTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  recentActivityRowMeta: {
    fontSize: 11,
    color: THEME.textMuted,
    marginTop: 2,
  },
  recentActivityRowAmount: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: THEME.fontMonoSemiBold,
    color: THEME.textPrimary,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  sheetContainer: {
    backgroundColor: THEME.bgSurface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: '88%',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: THEME.borderSubtle,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 3,
  },
  sheetSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: THEME.textSecondary,
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  escrowStatusPillExpired: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  escrowStatusTextExpired: {
    color: THEME.accentWarning,
  },
  modalSub: {
    fontSize: 13,
    color: THEME.textSecondary,
    textAlign: 'center',
    marginBottom: 16,
  },
  qrBox: {
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 12,
    marginBottom: 14,
  },
  qrImage: {
    width: 180,
    height: 180,
  },
  qrCodeLabel: {
    fontSize: 18,
    fontWeight: '600',
    fontFamily: THEME.fontMonoSemiBold,
    color: THEME.textPrimary,
    letterSpacing: 1,
    marginBottom: 18,
  },
});
