import React, { useEffect } from 'react';
import { StyleSheet, Text, View, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle } from 'phosphor-react-native';
import { THEME } from '../config/theme';
import { walletService, WalletState } from '../services/walletService';

interface WalletSetupScreenProps {
  username: string;
  loginMethod: 'passkey' | 'google';
  onSetupSuccess: (walletState: WalletState) => void;
  onSetupError: (error: string) => void;
}

const SETUP_STEPS = [
  'Deriving username and keys',
  'Creating ZeroDev smart account (KERNEL_V3_1)',
  'Enabling gas sponsorship',
];

function resolveStepIndex(status: string): number {
  const lower = status.toLowerCase();
  if (lower.includes('paymaster') || lower.includes('gasless')) {
    return 2;
  }
  if (
    lower.includes('kernel') ||
    lower.includes('smart account') ||
    lower.includes('polygon amoy') ||
    lower.includes('deriving')
  ) {
    return 1;
  }
  return 0;
}

export default function WalletSetupScreen({
  username,
  loginMethod,
  onSetupSuccess,
  onSetupError,
}: WalletSetupScreenProps) {
  const [status, setStatus] = React.useState('Initializing setup...');

  useEffect(() => {
    let active = true;

    const runSetup = async () => {
      try {
        const wallet = await walletService.initializeWallet(username, loginMethod, (msg: string) => {
          if (active) setStatus(msg);
        });
        if (active) onSetupSuccess(wallet);
      } catch (err: any) {
        if (active) onSetupError(err?.message || 'Wallet setup failed.');
      }
    };

    runSetup();

    return () => {
      active = false;
    };
  }, [username, loginMethod]);

  const activeStep = resolveStepIndex(status);
  const progressPercent = activeStep === 0 ? '34%' : activeStep === 1 ? '68%' : '100%';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.brandTitle}>RemitChain</Text>

        <View style={styles.card}>
          <Text style={styles.title}>Setting up your wallet</Text>

          <View style={styles.stepsList}>
            {SETUP_STEPS.map((label, idx) => {
              const isDone = idx < activeStep;
              const isCurrent = idx === activeStep;
              return (
                <View key={label} style={styles.stepRow}>
                  <View style={styles.stepIconBox}>
                    {isDone ? (
                      <CheckCircle size={20} weight="fill" color={THEME.accentMint} />
                    ) : isCurrent ? (
                      <ActivityIndicator size="small" color={THEME.accentPrimaryHover} />
                    ) : (
                      <View style={styles.pendingCircle} />
                    )}
                  </View>
                  <Text
                    style={[
                      styles.stepLabel,
                      isDone && styles.stepLabelDone,
                      isCurrent && styles.stepLabelActive,
                    ]}
                  >
                    {label}
                  </Text>
                </View>
              );
            })}
          </View>

          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: progressPercent }]} />
          </View>

          <Text style={styles.statusText}>{status || 'Please wait...'}</Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bgCanvas,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  brandTitle: {
    fontSize: 28,
    fontWeight: '600',
    color: THEME.textPrimary,
    textAlign: 'center',
    marginBottom: 32,
  },
  card: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    padding: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    color: THEME.textPrimary,
    textAlign: 'center',
    marginBottom: 24,
  },
  stepsList: {
    gap: 16,
    marginBottom: 24,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepIconBox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: THEME.borderActive,
  },
  stepLabel: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: THEME.textMuted,
  },
  stepLabelDone: {
    color: THEME.accentMint,
  },
  stepLabelActive: {
    color: THEME.textPrimary,
    fontWeight: '500',
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    overflow: 'hidden',
    marginBottom: 14,
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
    backgroundColor: THEME.accentPrimary,
  },
  statusText: {
    fontSize: 12,
    color: THEME.textSecondary,
    textAlign: 'center',
  },
});
