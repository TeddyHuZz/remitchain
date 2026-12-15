import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CheckCircle, Info, WarningCircle } from 'phosphor-react-native';
import { THEME } from '../config/theme';

type AlertTone = 'success' | 'error' | 'info';

export interface AlertButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

interface AlertPayload {
  title: string;
  message?: string;
  tone: AlertTone;
  buttons?: AlertButton[];
}

type Listener = (payload: AlertPayload) => void;

let listener: Listener | null = null;

function inferTone(title: string): AlertTone {
  const lower = title.toLowerCase();
  if (lower.includes('error') || lower.includes('failed')) return 'error';
  if (lower.includes('claimed') || lower.includes('refunded') || lower.includes('complete') || lower.includes('settled')) {
    return 'success';
  }
  return 'info';
}

export const AppAlert = {
  alert(title: string, message?: string, buttons?: AlertButton[]) {
    listener?.({ title, message, tone: inferTone(title), buttons });
  },
};

const TONE_META: Record<AlertTone, { color: string; bg: string }> = {
  success: { color: THEME.accentMint, bg: THEME.accentMintTint },
  error: { color: THEME.accentDanger, bg: 'rgba(239, 68, 68, 0.12)' },
  info: { color: THEME.accentPrimaryHover, bg: 'rgba(59, 130, 246, 0.14)' },
};

export function AppAlertHost() {
  const [payload, setPayload] = useState<AlertPayload | null>(null);

  useEffect(() => {
    listener = setPayload;
    return () => {
      if (listener === setPayload) listener = null;
    };
  }, []);

  if (!payload) return null;

  const meta = TONE_META[payload.tone];
  const Icon =
    payload.tone === 'success' ? CheckCircle : payload.tone === 'error' ? WarningCircle : Info;
  const buttons = payload.buttons?.length ? payload.buttons : [{ text: 'OK' as const }];

  const handlePress = (btn: AlertButton) => {
    setPayload(null);
    btn.onPress?.();
  };

  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => setPayload(null)}>
      <Pressable style={styles.backdrop} onPress={() => setPayload(null)}>
        <Pressable style={styles.card} onPress={() => {}}>
          <View style={[styles.iconBadge, { backgroundColor: meta.bg }]}>
            <Icon size={24} weight="fill" color={meta.color} />
          </View>
          <Text style={styles.title}>{payload.title}</Text>
          {!!payload.message && <Text style={styles.message}>{payload.message}</Text>}
          <View style={buttons.length > 1 ? styles.buttonRow : styles.buttonSingle}>
            {buttons.map((btn, idx) => (
              <TouchableOpacity
                key={`${btn.text}-${idx}`}
                style={[
                  styles.button,
                  buttons.length > 1 && styles.buttonFlex,
                  btn.style === 'cancel' && styles.buttonCancel,
                  btn.style === 'destructive' && styles.buttonDestructive,
                ]}
                activeOpacity={0.85}
                onPress={() => handlePress(btn)}
              >
                <Text
                  style={[
                    styles.buttonText,
                    btn.style === 'cancel' && styles.buttonCancelText,
                  ]}
                >
                  {btn.text}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 9, 15, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: THEME.bgSurface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.borderActive,
    padding: 24,
    alignItems: 'center',
  },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontFamily: THEME.fontSansBold,
    fontSize: 18,
    color: THEME.textPrimary,
    textAlign: 'center',
    marginBottom: 8,
  },
  message: {
    fontFamily: THEME.fontSans,
    fontSize: 14,
    lineHeight: 20,
    color: THEME.textSecondary,
    textAlign: 'center',
    marginBottom: 20,
  },
  buttonSingle: {
    width: '100%',
  },
  buttonRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
  },
  button: {
    width: '100%',
    backgroundColor: THEME.accentPrimary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  buttonFlex: {
    flex: 1,
    width: undefined,
  },
  buttonCancel: {
    backgroundColor: THEME.bgElevated,
    borderWidth: 1,
    borderColor: THEME.borderActive,
  },
  buttonDestructive: {
    backgroundColor: THEME.accentDanger,
  },
  buttonText: {
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 15,
    color: THEME.textPrimary,
  },
  buttonCancelText: {
    color: THEME.textSecondary,
  },
});
