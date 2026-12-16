import * as SecureStore from 'expo-secure-store';
import { loadStoredTxsWithStore, saveStoredTxsWithStore } from './txStorageChunks';

export async function loadStoredTxs<T>(address: string): Promise<T[]> {
  return loadStoredTxsWithStore<T>(SecureStore, address);
}

export async function saveStoredTxs<T>(address: string, txs: T[]): Promise<void> {
  return saveStoredTxsWithStore<T>(SecureStore, address, txs);
}
