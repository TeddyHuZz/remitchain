import * as SecureStore from 'expo-secure-store';

const LEGACY_TXS_KEY = 'remitchain_custom_txs';
const CHUNK_SIZE = 1800;
const MAX_STORED_TXS = 100;

function keyForAddress(address: string): string {
  const normalized = address.trim().toLowerCase().replace(/^0x/, '').slice(0, 16);
  return `remitchain_txs_${normalized || 'default'}`;
}

export async function loadStoredTxs<T>(address: string): Promise<T[]> {
  try {
    const baseKey = keyForAddress(address);
    const countRaw = await SecureStore.getItemAsync(`${baseKey}_count`);
    const count = countRaw ? Number.parseInt(countRaw, 10) : 0;

    if (Number.isFinite(count) && count > 0) {
      const chunks = await Promise.all(
        Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${baseKey}_${i}`))
      );
      if (chunks.every((c) => typeof c === 'string')) {
        const parsed = JSON.parse(chunks.join(''));
        if (Array.isArray(parsed)) return parsed as T[];
      }
    }

    const legacy = await SecureStore.getItemAsync(LEGACY_TXS_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        await saveStoredTxs(address, parsed as T[]);
        return parsed as T[];
      }
    }
  } catch {}
  return [];
}

export async function saveStoredTxs<T>(address: string, txs: T[]): Promise<void> {
  const baseKey = keyForAddress(address);
  const payload = JSON.stringify(txs.slice(0, MAX_STORED_TXS));
  const newCount = Math.max(1, Math.ceil(payload.length / CHUNK_SIZE));

  const prevCountRaw = await SecureStore.getItemAsync(`${baseKey}_count`).catch(() => null);
  const prevCount = prevCountRaw ? Number.parseInt(prevCountRaw, 10) : 0;

  await Promise.all(
    Array.from({ length: newCount }, (_, i) =>
      SecureStore.setItemAsync(`${baseKey}_${i}`, payload.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE))
    )
  );
  await SecureStore.setItemAsync(`${baseKey}_count`, String(newCount));

  if (Number.isFinite(prevCount) && prevCount > newCount) {
    await Promise.all(
      Array.from({ length: prevCount - newCount }, (_, i) =>
        SecureStore.deleteItemAsync(`${baseKey}_${newCount + i}`).catch(() => {})
      )
    );
  }
}
