import React, { useState, useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View, ActivityIndicator } from 'react-native';
import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_600SemiBold,
} from '@expo-google-fonts/jetbrains-mono';
import { THEME } from './src/config/theme';
import { captureError } from './src/services/sentryService';

if (typeof Promise !== 'undefined') {
  const p = Promise as any;
  const wrapHandler = (original: any, name: string) => {
    return (id: number, error: any) => {
      console.warn(`🔥 [UNHANDLED REJECTION - ${name}]:`, error);
      captureError(error, { source: name });
      if (error && error.stack) {
        console.warn(error.stack);
      }
      if (original) original(id, error);
    };
  };
  if (p._onUnhandled) {
    p._onUnhandled = wrapHandler(p._onUnhandled, 'Promise._onUnhandled');
  }
  if (p._onUnhandledRejection) {
    p._onUnhandledRejection = wrapHandler(p._onUnhandledRejection, 'Promise._onUnhandledRejection');
  }
}

import AuthScreen from './src/screens/AuthScreen';
import WalletSetupScreen from './src/screens/WalletSetupScreen';
import DashboardScreen from './src/screens/DashboardScreen';
import { walletService, WalletState } from './src/services/walletService';
import { AppAlert, AppAlertHost } from './src/components/AppAlert';

type AppScreen = 'loading' | 'auth' | 'setup' | 'dashboard';

export default function App() {
  useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    JetBrainsMono_400Regular,
    JetBrainsMono_600SemiBold,
  });
  const [screen, setScreen] = useState<AppScreen>('loading');
  const [username, setUsername] = useState('');
  const [loginMethod, setLoginMethod] = useState<'passkey' | 'google'>('passkey');
  const [wallet, setWallet] = useState<WalletState | null>(null);

  // Check for existing session on startup
  useEffect(() => {
    const checkSession = async () => {
      const storedWallet = await walletService.getStoredSession();
      if (storedWallet) {
        setWallet(storedWallet);
        setScreen('dashboard');
      } else {
        setScreen('auth');
      }
    };
    checkSession();
  }, []);

  const handleStartSetup = (name: string, method: 'passkey' | 'google') => {
    setUsername(name);
    setLoginMethod(method);
    setScreen('setup');
  };

  const handleSetupSuccess = (walletState: WalletState) => {
    setWallet(walletState);
    setScreen('dashboard');
  };

  const handleSetupError = (error: string) => {
    setScreen('auth');
    AppAlert.alert('Sign In Failed', error || 'Authentication was cancelled or failed.');
  };

  const handleLogout = async () => {
    await walletService.clearWallet();
    setWallet(null);
    setScreen('auth');
    AppAlert.alert('Signed Out', 'You have been signed out safely.');
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      
      {screen === 'loading' && (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#3B82F6" />
        </View>
      )}

      {screen === 'auth' && (
        <AuthScreen onStartSetup={handleStartSetup} onRestoreSuccess={handleSetupSuccess} />
      )}

      {screen === 'setup' && (
        <WalletSetupScreen
          username={username}
          loginMethod={loginMethod}
          onSetupSuccess={handleSetupSuccess}
          onSetupError={handleSetupError}
        />
      )}

      {screen === 'dashboard' && (
        <DashboardScreen
          wallet={wallet!}
          onLogout={handleLogout}
        />
      )}

      <AppAlertHost />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F121D',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
