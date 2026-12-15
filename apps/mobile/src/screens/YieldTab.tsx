import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  ScrollView,
  Linking,
  Modal,
} from 'react-native';
import { ArrowsClockwise, ArrowUpRight, CheckCircle } from 'phosphor-react-native';
import { walletService, WalletState } from '../services/walletService';
import { TxItem } from './HistoryTab';
import { THEME } from '../config/theme';
import { AppAlert } from '../components/AppAlert';
import { floor6, formatUsd, splitTicking } from '../services/formatUsd';

interface YieldTabProps {
  wallet: WalletState;
  walletBalance: string;
  onTransactionComplete: (tx: TxItem) => void;
  onRefreshBalance: () => void;
}

export default function YieldTab({ wallet, walletBalance, onTransactionComplete, onRefreshBalance }: YieldTabProps) {
  // Yield data from on-chain
  const [yieldTotal, setYieldTotal] = useState('0.00');
  const [yieldPrincipal, setYieldPrincipal] = useState('0.00');
  const [yieldInterest, setYieldInterest] = useState('0.000000');
  const [apyBps, setApyBps] = useState(450);
  const [isLoadingYield, setIsLoadingYield] = useState(false);

  // Form inputs
  const [activeAction, setActiveAction] = useState<'deposit' | 'withdraw'>('deposit');
  const [amount, setAmount] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [txProgress, setTxProgress] = useState('');

  // Success modal
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [lastTxHash, setLastTxHash] = useState('');
  const [lastTxType, setLastTxType] = useState<'deposit' | 'withdraw'>('deposit');
  const [lastTxAmount, setLastTxAmount] = useState('');

  // Real-time ticking display (numbers, formatted at render)
  const [displayBalance, setDisplayBalance] = useState(0);
  const [displayInterest, setDisplayInterest] = useState(0);
  const tickIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Fetch yield balance on mount and when address changes
  useEffect(() => {
    fetchYieldBalance();
  }, [wallet.smartAccountAddress]);

  // Real-time yield ticker, updates every second to show interest accruing
  useEffect(() => {
    if (tickIntervalRef.current) {
      clearInterval(tickIntervalRef.current);
    }

    const principal = parseFloat(yieldPrincipal);
    const baseTotal = parseFloat(yieldTotal);
    if (!(principal > 0) || !(baseTotal > 0)) {
      setDisplayBalance(baseTotal || 0);
      setDisplayInterest(parseFloat(yieldInterest) || 0);
      return;
    }

    const perSecondYield = (principal * (apyBps / 10000)) / 31_536_000;
    let tickedBalance = baseTotal;

    setDisplayBalance(tickedBalance);
    setDisplayInterest(tickedBalance - principal);

    tickIntervalRef.current = setInterval(() => {
      tickedBalance += perSecondYield;
      setDisplayBalance(tickedBalance);
      setDisplayInterest(tickedBalance - principal);
    }, 1000);

    return () => {
      if (tickIntervalRef.current) {
        clearInterval(tickIntervalRef.current);
      }
    };
  }, [yieldTotal, yieldPrincipal, apyBps, yieldInterest]);

  const fetchYieldBalance = async () => {
    setIsLoadingYield(true);
    try {
      const data = await walletService.getYieldBalance(wallet.smartAccountAddress, wallet.isSimulated);
      setYieldTotal(data.total);
      setYieldPrincipal(data.principal);
      setYieldInterest(data.interest);
      setApyBps(data.apyBps);
    } catch (e) {
      console.warn("Failed to fetch yield balance:", e);
    } finally {
      setIsLoadingYield(false);
    }
  };

  const apyPercent = (apyBps / 100).toFixed(1);

  const handleDeposit = async () => {
    if (!amount.trim() || parseFloat(amount) <= 0) {
      AppAlert.alert("Error", "Please enter a valid USDC amount.");
      return;
    }
    if (parseFloat(amount) > parseFloat(walletBalance)) {
      AppAlert.alert("Insufficient Balance", `You only have ${formatUsd(walletBalance)} USDC available.`);
      return;
    }

    setIsProcessing(true);
    try {
      const result = await walletService.depositToYield(
        amount.trim(),
        (status) => setTxProgress(status)
      );

      const tx: TxItem = {
        id: Date.now().toString(),
        type: 'yield_deposit',
        amount: amount.trim(),
        recipientOrSender: `Yield Vault (${apyPercent}% APY)`,
        timestamp: new Date().toLocaleString([], {
          month: 'short', day: 'numeric', year: 'numeric',
          hour: '2-digit', minute: '2-digit',
        }),
        status: 'success',
        hash: result.txHash,
        gasSaved: result.gasSaved,
      };
      onTransactionComplete(tx);

      setLastTxHash(result.txHash);
      setLastTxType('deposit');
      setLastTxAmount(amount.trim());
      setShowSuccessModal(true);
      setAmount('');

      // Refresh both balances
      await Promise.all([fetchYieldBalance(), onRefreshBalance()]);
    } catch (e: any) {
      AppAlert.alert("Deposit Failed", e.message || "Failed to deposit to yield vault.");
    } finally {
      setIsProcessing(false);
      setTxProgress('');
    }
  };

  const handleWithdraw = async () => {
    const withdrawAmount = amount.trim();
    if (!withdrawAmount || parseFloat(withdrawAmount) <= 0) {
      AppAlert.alert("Error", "Please enter a valid USDC amount.");
      return;
    }
    // Check against the live vault balance, not the last fetched one
    if (parseFloat(withdrawAmount) > displayBalance) {
      AppAlert.alert("Insufficient Yield Balance", `You only have ${formatUsd(displayBalance)} USDC in the vault.`);
      return;
    }

    setIsProcessing(true);
    try {
      const result = await walletService.withdrawFromYield(
        withdrawAmount,
        (status) => setTxProgress(status)
      );

      const tx: TxItem = {
        id: Date.now().toString(),
        type: 'yield_withdraw',
        amount: withdrawAmount,
        recipientOrSender: 'Yield Vault → Wallet',
        timestamp: new Date().toLocaleString([], {
          month: 'short', day: 'numeric', year: 'numeric',
          hour: '2-digit', minute: '2-digit',
        }),
        status: 'success',
        hash: result.txHash,
        gasSaved: result.gasSaved,
      };
      onTransactionComplete(tx);

      setLastTxHash(result.txHash);
      setLastTxType('withdraw');
      setLastTxAmount(withdrawAmount);
      setShowSuccessModal(true);
      setAmount('');

      // Refresh both balances
      await Promise.all([fetchYieldBalance(), onRefreshBalance()]);
    } catch (e: any) {
      AppAlert.alert("Withdrawal Failed", e.message || "Failed to withdraw from yield vault.");
    } finally {
      setIsProcessing(false);
      setTxProgress('');
    }
  };

  const principalNum = parseFloat(yieldPrincipal) || 0;
  const yearlyEarning = (principalNum * apyBps) / 10000;
  const earnings = [
    { label: 'Per day', value: yearlyEarning / 365 },
    { label: 'Per month', value: yearlyEarning / 12 },
    { label: 'Per year', value: yearlyEarning },
  ];

  const isTicking = principalNum > 0;
  const balanceParts = splitTicking(displayBalance);
  const interestParts = splitTicking(displayInterest);
  const isDeposit = activeAction === 'deposit';

  return (
    <ScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      {/* Vault balance */}
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Text style={styles.cardTitle}>Vault balance</Text>
          <Text style={styles.apyText}>{apyPercent}% APY</Text>
        </View>

        <View
          style={styles.balanceRow}
          accessible
          accessibilityLabel={`Vault balance ${floor6(displayBalance)} USDC`}
        >
          {isLoadingYield ? (
            <ActivityIndicator size="small" color={THEME.textSecondary} />
          ) : (
            <>
              <Text style={styles.balanceMain}>{balanceParts.main}</Text>
              {isTicking && <Text style={styles.balanceTail}>{balanceParts.tail}</Text>}
              <Text style={styles.balanceUnit}>USDC</Text>
            </>
          )}
        </View>

        <View style={styles.ledger}>
          <View style={styles.ledgerRow}>
            <Text style={styles.ledgerLabel}>Principal</Text>
            <Text style={styles.ledgerValue}>{formatUsd(yieldPrincipal)}</Text>
          </View>
          <View style={styles.ledgerRow}>
            <Text style={styles.ledgerLabel}>Interest earned</Text>
            <View style={styles.inlineFigure}>
              <Text style={[styles.ledgerValue, styles.positive]}>+{interestParts.main}</Text>
              {isTicking && <Text style={styles.ledgerTail}>{interestParts.tail}</Text>}
            </View>
          </View>
        </View>

        <TouchableOpacity
          onPress={fetchYieldBalance}
          style={styles.refreshButton}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Refresh vault balance from chain"
        >
          <ArrowsClockwise size={16} color={THEME.textMuted} />
          <Text style={styles.refreshText}>Refresh from chain</Text>
        </TouchableOpacity>
      </View>

      {/* Estimated earnings */}
      {principalNum > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Estimated earnings</Text>
          <View style={styles.ledgerTight}>
            {earnings.map((row) => (
              <View key={row.label} style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>{row.label}</Text>
                <Text style={[styles.ledgerValue, styles.positive]}>{formatUsd(row.value, true)}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.caption}>
            At {apyPercent}% APY on {formatUsd(principalNum)} principal
          </Text>
        </View>
      )}

      {/* Deposit / withdraw */}
      <View style={styles.card}>
        <View style={styles.segment}>
          {(['deposit', 'withdraw'] as const).map((key) => {
            const active = activeAction === key;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.segmentItem, active && styles.segmentItemActive]}
                onPress={() => setActiveAction(key)}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {key === 'deposit' ? 'Deposit' : 'Withdraw'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.fieldHeader}>
          <Text style={styles.fieldLabel}>Amount</Text>
          <Text style={styles.fieldMeta}>
            {isDeposit
              ? `Available ${formatUsd(walletBalance)}`
              : `In vault ${formatUsd(displayBalance)}`}
          </Text>
        </View>

        {isProcessing ? (
          <View style={styles.processing}>
            <ActivityIndicator size="small" color={THEME.textSecondary} />
            <Text style={styles.processingText}>{txProgress}</Text>
          </View>
        ) : (
          <>
            <View style={styles.inputWrap}>
              <TextInput
                style={styles.input}
                placeholder="0.00"
                placeholderTextColor={THEME.textMuted}
                value={amount}
                onChangeText={setAmount}
                keyboardType="numeric"
                accessibilityLabel={isDeposit ? 'USDC amount to deposit' : 'USDC amount to withdraw'}
              />
              <Text style={styles.inputUnit}>USDC</Text>
              <TouchableOpacity
                style={styles.maxButton}
                onPress={() => setAmount(isDeposit ? walletBalance : floor6(displayBalance))}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Use maximum amount"
              >
                <Text style={styles.maxText}>Max</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.primaryButton}
              onPress={isDeposit ? handleDeposit : handleWithdraw}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonText}>
                {isDeposit ? 'Deposit to vault' : 'Withdraw to wallet'}
              </Text>
            </TouchableOpacity>
          </>
        )}

        <Text style={styles.caption}>
          {isDeposit ? 'No gas fee. Approval and deposit are sent as one transaction' : 'No gas fee'}
        </Text>
      </View>

      {/* How it works (quiet, no card) */}
      <View style={styles.howSection}>
        <Text style={styles.howTitle}>How it works</Text>
        {[
          'Deposit USDC into the Yield Vault smart contract on Polygon',
          `Your balance earns ${apyPercent}% APY, calculated on-chain from block timestamps`,
          'Withdraw anytime. Principal and interest go back to your wallet',
        ].map((text, i) => (
          <View key={i} style={styles.howRow}>
            <Text style={styles.howNum}>{i + 1}</Text>
            <Text style={styles.howText}>{text}</Text>
          </View>
        ))}
      </View>

      {/* Success modal */}
      <Modal
        visible={showSuccessModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowSuccessModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <CheckCircle size={40} color={THEME.accentMint} weight="regular" />
            <Text style={styles.modalTitle}>
              {lastTxType === 'deposit' ? 'Deposit complete' : 'Withdrawal complete'}
            </Text>
            <Text style={styles.modalAmount}>{formatUsd(lastTxAmount)} USDC</Text>

            <View style={styles.modalLedger}>
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>Type</Text>
                <Text style={styles.modalValue}>
                  {lastTxType === 'deposit' ? 'Wallet to vault' : 'Vault to wallet'}
                </Text>
              </View>
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>Gas fee</Text>
                <Text style={styles.modalValue}>Sponsored</Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => Linking.openURL(`https://amoy.polygonscan.com/tx/${lastTxHash}`)}
              activeOpacity={0.8}
              accessibilityRole="link"
            >
              <View style={styles.inlineFigure}>
                <Text style={styles.primaryButtonText}>View on explorer</Text>
                <ArrowUpRight size={16} color="#FFFFFF" style={styles.buttonIcon} />
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => setShowSuccessModal(false)}
              activeOpacity={0.7}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const mono = { fontFamily: THEME.fontMono, fontVariant: ['tabular-nums' as const] };

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 8,
    paddingBottom: 32,
  },

  // Card shell shared by every section
  card: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    padding: 20,
    marginBottom: 16,
  },
  cardTitle: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
  },
  caption: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 12,
    textAlign: 'center',
  },

  // Vault balance
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  apyText: {
    ...mono,
    color: THEME.textSecondary,
    fontSize: 13,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    minHeight: 48,
    marginTop: 8,
  },
  balanceMain: {
    ...mono,
    color: THEME.textPrimary,
    fontSize: 36,
    lineHeight: 44,
  },
  balanceTail: {
    ...mono,
    color: THEME.textMuted,
    fontSize: 20,
  },
  balanceUnit: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 14,
    marginLeft: 8,
  },

  // Passbook-style rows
  ledger: {
    marginTop: 16,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    paddingTop: 4,
  },
  ledgerTight: {
    marginTop: 8,
  },
  ledgerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 36,
  },
  ledgerLabel: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 14,
  },
  ledgerValue: {
    ...mono,
    color: THEME.textPrimary,
    fontSize: 14,
  },
  ledgerTail: {
    ...mono,
    color: THEME.textMuted,
    fontSize: 11,
  },
  positive: {
    color: THEME.accentMint,
  },
  inlineFigure: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  refreshButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    height: 32,
    marginTop: 8,
  },
  refreshText: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginLeft: 8,
  },

  // Deposit / withdraw
  segment: {
    flexDirection: 'row',
    backgroundColor: THEME.bgCanvas,
    borderRadius: 12,
    padding: 4,
  },
  segmentItem: {
    flex: 1,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segmentItemActive: {
    backgroundColor: THEME.bgElevated,
    borderColor: THEME.borderActive,
  },
  segmentText: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 14,
  },
  segmentTextActive: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSansSemiBold,
  },
  fieldHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: 20,
    marginBottom: 8,
  },
  fieldLabel: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
  },
  fieldMeta: {
    ...mono,
    color: THEME.textMuted,
    fontSize: 12,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    backgroundColor: THEME.bgCanvas,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingLeft: 16,
    paddingRight: 8,
  },
  input: {
    ...mono,
    flex: 1,
    height: 52,
    color: THEME.textPrimary,
    fontSize: 18,
  },
  inputUnit: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginRight: 8,
  },
  maxButton: {
    height: 36,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: THEME.bgElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  maxText: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
  },
  primaryButton: {
    height: 48,
    width: '100%',
    marginTop: 16,
    borderRadius: 12,
    backgroundColor: THEME.accentPrimary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 15,
  },
  buttonIcon: {
    marginLeft: 8,
  },
  processing: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 116,
  },
  processingText: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginTop: 12,
  },

  // How it works, quiet section without a card
  howSection: {
    paddingHorizontal: 4,
    paddingTop: 8,
  },
  howTitle: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginBottom: 8,
  },
  howRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 4,
  },
  howNum: {
    ...mono,
    width: 20,
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 20,
  },
  howText: {
    flex: 1,
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    lineHeight: 20,
  },

  // Success modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(6, 9, 15, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    alignItems: 'center',
    backgroundColor: THEME.bgSurface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    padding: 24,
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 17,
    marginTop: 12,
  },
  modalAmount: {
    ...mono,
    color: THEME.textPrimary,
    fontSize: 28,
    lineHeight: 36,
    marginTop: 4,
  },
  modalLedger: {
    width: '100%',
    marginTop: 16,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    paddingTop: 4,
  },
  modalValue: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSans,
    fontSize: 14,
  },
  secondaryButton: {
    height: 44,
    width: '100%',
    marginTop: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 14,
  },
});
