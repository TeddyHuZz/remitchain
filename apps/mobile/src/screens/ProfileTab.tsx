import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Clipboard,
  Modal,
  TextInput,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Haptics from 'expo-haptics';
import { Copy, CheckCircle, Check } from 'phosphor-react-native';
import { THEME } from '../config/theme';
import { AppAlert } from '../components/AppAlert';
import { backupService } from '../services/backupService';
import { walletService, WalletState } from '../services/walletService';

interface ProfileTabProps {
  wallet: WalletState;
  onLogout: () => void;
}

const backupKeyForWallet = (address: string) =>
  `remitchain_last_backup_${address.trim().toLowerCase().replace(/^0x/, '').slice(0, 16) || 'default'}`;

function formatAddressShort(address: string): string {
  if (!address || address.length < 14) return address;
  return `${address.slice(0, 8)}...${address.slice(-6)}`;
}

function formatBackupDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export default function ProfileTab({ wallet, onLogout }: ProfileTabProps) {
  const [copiedKey, setCopiedKey] = useState<'smart' | 'eoa' | null>(null);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);

  useEffect(() => {
    setLastBackupAt(null);
    SecureStore.getItemAsync(backupKeyForWallet(wallet.smartAccountAddress))
      .then((val) => {
        if (val) setLastBackupAt(val);
      })
      .catch(() => {});
  }, [wallet.smartAccountAddress]);

  const handleBackupToDrive = async () => {
    if (backupPassphrase.trim().length < 8) {
      AppAlert.alert('Passphrase Required', 'Enter at least 8 characters to encrypt your backup.');
      return;
    }
    setIsBackingUp(true);
    try {
      const privKey = await walletService.exportPrivateKeyForBackup();
      const encrypted = backupService.encrypt(privKey, backupPassphrase.trim());
      const session = await backupService.authenticateGoogle(wallet.username);
      const ok = await backupService.uploadBackup(session, encrypted);
      if (!ok) throw new Error('Drive upload failed.');
      const nowIso = new Date().toISOString();
      await SecureStore.setItemAsync(backupKeyForWallet(wallet.smartAccountAddress), nowIso).catch(() => {});
      setLastBackupAt(nowIso);
      setShowBackupModal(false);
      setBackupPassphrase('');
      AppAlert.alert('Backup Complete', 'Your AES-256-GCM encrypted wallet backup is saved to Google Drive.');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Backup failed.';
      AppAlert.alert('Backup Error', msg);
    } finally {
      setIsBackingUp(false);
    }
  };

  const copyText = (text: string, keyType: 'smart' | 'eoa') => {
    Clipboard.setString(text);
    Haptics.selectionAsync().catch(() => {});
    setCopiedKey(keyType);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleConfirmSignOut = () => {
    AppAlert.alert(
      'Sign out?',
      wallet.isCloudSynced
        ? 'You can sign back in anytime with your Google account.'
        : 'Make sure your wallet is backed up before signing out.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out', style: 'destructive', onPress: onLogout },
      ]
    );
  };

  const isBackedUp = wallet.isCloudSynced || Boolean(lastBackupAt);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.pageTitle}>Profile</Text>

      <View style={styles.identityCard}>
        <View style={styles.avatarCircle}>
          <Text style={styles.avatarText}>{wallet.username.slice(0, 2).toUpperCase()}</Text>
        </View>
        <View style={styles.identityInfo}>
          <Text style={styles.usernameText} numberOfLines={1}>@{wallet.username}</Text>
          <Text style={styles.authMethodText}>
            {wallet.isCloudSynced ? 'Signed in with Google' : 'Signed in with passkey'}
          </Text>
          <View style={styles.identityPillsRow}>
            <View style={styles.activeAccountPill}>
              <Text style={styles.activeAccountPillText}>Smart account active</Text>
            </View>
            <View style={styles.networkPill}>
              <Text style={styles.networkPillText}>
                {wallet.isSimulated ? 'Simulation' : 'Testnet'}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.backupCard}>
        <View style={styles.backupHeaderRow}>
          <Text style={styles.backupTitle}>Wallet backup</Text>
          <View style={[styles.backupStatusBadge, !isBackedUp && styles.backupStatusBadgePending]}>
            {isBackedUp && <Check size={12} weight="bold" color={THEME.accentMint} />}
            <Text style={[styles.backupStatusText, !isBackedUp && styles.backupStatusTextPending]}>
              {isBackedUp ? 'Up to date' : 'Not backed up'}
            </Text>
          </View>
        </View>

        <Text style={styles.backupDescription}>
          {lastBackupAt ? (
            <>
              Last backed up <Text style={styles.backupDateBold}>{formatBackupDate(lastBackupAt)}</Text> to Google Drive, encrypted with your passphrase.
            </>
          ) : wallet.isCloudSynced ? (
            'Your wallet is synced with your Google account. No manual backup required.'
          ) : (
            'Back up your smart account key to Google Drive, encrypted with your passphrase.'
          )}
        </Text>

        {!wallet.isCloudSynced && (
          <>
            <TouchableOpacity
              style={styles.backupPrimaryBtn}
              onPress={() => setShowBackupModal(true)}
              activeOpacity={0.8}
            >
              <Text style={styles.backupPrimaryBtnText}>Back up now</Text>
            </TouchableOpacity>

            <Text style={styles.backupFootnote}>
              RemitChain can&apos;t recover your passphrase. Without it, a backup can&apos;t restore your wallet, so keep it somewhere safe.
            </Text>
          </>
        )}
      </View>

      <Text style={styles.sectionHeader}>Wallet addresses</Text>

      <View style={styles.addressCard}>
        <View style={styles.addressCardText}>
          <Text style={styles.addressCardTitle}>Smart wallet</Text>
          <Text style={styles.addressCardSub}>
            Your RemitChain address. Share it to receive USDC.
          </Text>
          <Text style={styles.addressMono}>{formatAddressShort(wallet.smartAccountAddress)}</Text>
        </View>
        <TouchableOpacity
          style={styles.copyIconBtn}
          onPress={() => copyText(wallet.smartAccountAddress, 'smart')}
          activeOpacity={0.7}
        >
          {copiedKey === 'smart' ? (
            <CheckCircle size={18} weight="fill" color={THEME.accentMint} />
          ) : (
            <Copy size={18} weight="regular" color={THEME.textSecondary} />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.addressCard}>
        <View style={styles.addressCardText}>
          <Text style={styles.addressCardTitle}>Device owner (EOA)</Text>
          <Text style={styles.addressCardSub}>
            Signs for this phone. Don&apos;t send funds here.
          </Text>
          <Text style={styles.addressMono}>{formatAddressShort(wallet.eoaAddress)}</Text>
        </View>
        <TouchableOpacity
          style={styles.copyIconBtn}
          onPress={() => copyText(wallet.eoaAddress, 'eoa')}
          activeOpacity={0.7}
        >
          {copiedKey === 'eoa' ? (
            <CheckCircle size={18} weight="fill" color={THEME.accentMint} />
          ) : (
            <Copy size={18} weight="regular" color={THEME.textSecondary} />
          )}
        </TouchableOpacity>
      </View>

      <Text style={styles.sectionHeader}>Security and network</Text>

      <View style={styles.securityCard}>
        <View style={styles.securityRow}>
          <View style={styles.securityRowLeft}>
            <Text style={styles.securityRowTitle}>Biometric lock</Text>
            <Text style={styles.securityRowSub}>Face ID or fingerprint</Text>
          </View>
          <View style={styles.statusIndicator}>
            <View style={styles.statusDot} />
            <Text style={styles.statusIndicatorText}>On</Text>
          </View>
        </View>

        <View style={styles.securityDivider} />

        <View style={styles.securityRow}>
          <View style={styles.securityRowLeft}>
            <Text style={styles.securityRowTitle}>Gas sponsorship</Text>
            <Text style={styles.securityRowSub}>Network fees are paid for you</Text>
          </View>
          <View style={styles.statusIndicator}>
            <View style={styles.statusDot} />
            <Text style={styles.statusIndicatorText}>On</Text>
          </View>
        </View>

        <View style={styles.securityDivider} />

        <View style={styles.securityRow}>
          <View style={styles.securityRowLeft}>
            <Text style={styles.securityRowTitle}>Network</Text>
            <Text style={styles.securityRowSub}>
              {wallet.isSimulated ? 'Polygon Amoy (simulation)' : 'Polygon Amoy (testnet)'}
            </Text>
          </View>
          <View style={styles.statusIndicator}>
            <View style={styles.statusDot} />
            <Text style={styles.statusIndicatorText}>Connected</Text>
          </View>
        </View>
      </View>

      <View style={styles.signOutCard}>
        <Text style={styles.signOutTitle}>Sign out</Text>
        <Text style={styles.signOutSub}>
          Signing out clears this phone&apos;s wallet session. Make sure your backup is up to date first.
        </Text>
        <TouchableOpacity style={styles.signOutBtn} onPress={handleConfirmSignOut} activeOpacity={0.8}>
          <Text style={styles.signOutBtnText}>Sign out of RemitChain</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={showBackupModal} transparent animationType="fade" onRequestClose={() => setShowBackupModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Encrypt Wallet Backup</Text>
            <Text style={styles.modalSub}>
              Choose a recovery passphrase (min 8 chars). Your key is encrypted with AES-256-GCM before uploading to Google Drive.
            </Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Recovery passphrase"
              placeholderTextColor={THEME.textMuted}
              secureTextEntry
              value={backupPassphrase}
              onChangeText={setBackupPassphrase}
            />
            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowBackupModal(false)}
                disabled={isBackingUp}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleBackupToDrive}
                disabled={isBackingUp}
              >
                {isBackingUp ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalConfirmBtnText}>Encrypt & Upload</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
    paddingBottom: 32,
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '600',
    color: THEME.textPrimary,
    marginBottom: 16,
  },
  identityCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 14,
  },
  avatarCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: THEME.accentPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  identityInfo: {
    flex: 1,
  },
  usernameText: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 2,
  },
  authMethodText: {
    fontSize: 13,
    color: THEME.textSecondary,
    marginBottom: 10,
  },
  identityPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activeAccountPill: {
    backgroundColor: THEME.accentMintTint,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.28)',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  activeAccountPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.accentMint,
  },
  networkPill: {
    backgroundColor: 'rgba(59, 130, 246, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.28)',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  networkPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.accentPrimaryHover,
  },
  backupCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.35)',
    padding: 18,
    marginBottom: 22,
  },
  backupHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  backupTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  backupStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.accentMintTint,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  backupStatusBadgePending: {
    backgroundColor: THEME.bgElevated,
    borderColor: THEME.borderSubtle,
  },
  backupStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.accentMint,
  },
  backupStatusTextPending: {
    color: THEME.textSecondary,
  },
  backupDescription: {
    fontSize: 13,
    lineHeight: 19,
    color: THEME.textSecondary,
    marginBottom: 14,
  },
  backupDateBold: {
    color: THEME.textPrimary,
    fontWeight: '700',
  },
  backupPrimaryBtn: {
    backgroundColor: THEME.accentPrimary,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  backupPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  backupFootnote: {
    fontSize: 11,
    lineHeight: 16,
    color: THEME.textMuted,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
    color: THEME.textMuted,
    marginBottom: 10,
  },
  addressCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 10,
  },
  addressCardText: {
    flex: 1,
  },
  addressCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 3,
  },
  addressCardSub: {
    fontSize: 12,
    lineHeight: 17,
    color: THEME.textSecondary,
    marginBottom: 8,
  },
  addressMono: {
    fontSize: 13,
    fontFamily: THEME.fontMonoSemiBold,
    color: THEME.textPrimary,
  },
  copyIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  securityCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingHorizontal: 16,
    marginTop: 2,
    marginBottom: 20,
  },
  securityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
  },
  securityRowLeft: {
    flex: 1,
    paddingRight: 12,
  },
  securityRowTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 2,
  },
  securityRowSub: {
    fontSize: 12,
    color: THEME.textSecondary,
  },
  securityDivider: {
    height: 1,
    backgroundColor: THEME.borderSubtle,
  },
  statusIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: THEME.accentMint,
  },
  statusIndicatorText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.accentMint,
  },
  signOutCard: {
    backgroundColor: 'rgba(239, 68, 68, 0.05)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.24)',
    padding: 16,
  },
  signOutTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 4,
  },
  signOutSub: {
    fontSize: 12,
    lineHeight: 17,
    color: THEME.textSecondary,
    marginBottom: 14,
  },
  signOutBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#F87171',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.borderActive,
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
  },
  modalSub: {
    color: THEME.textSecondary,
    fontSize: 13,
    marginBottom: 14,
    lineHeight: 18,
  },
  modalInput: {
    backgroundColor: THEME.bgCanvas,
    borderColor: THEME.borderSubtle,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    color: THEME.textPrimary,
    marginBottom: 16,
  },
  modalActionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: THEME.bgElevated,
    alignItems: 'center',
  },
  modalCancelBtnText: {
    color: THEME.textSecondary,
    fontWeight: '600',
  },
  modalConfirmBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: THEME.accentPrimary,
    alignItems: 'center',
  },
  modalConfirmBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
