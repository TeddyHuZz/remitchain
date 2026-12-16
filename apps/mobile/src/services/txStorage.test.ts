import test from 'node:test';
import assert from 'node:assert/strict';
import { type KeyValueStore, loadStoredTxsWithStore, saveStoredTxsWithStore } from './txStorageChunks.ts';

function createMemoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItemAsync(key: string) {
      return data.get(key) ?? null;
    },
    async setItemAsync(key: string, value: string) {
      data.set(key, value);
    },
    async deleteItemAsync(key: string) {
      data.delete(key);
    },
  };
}

test('saveStoredTxsWithStore chunks payloads over 1800 chars and cleans stale chunks', async () => {
  const store = createMemoryStore();
  const largeList = Array.from({ length: 40 }, (_, i) => ({
    id: `${1700000000000 + i}`,
    hash: `0x${String(i).padStart(64, 'a')}`,
    amount: '25.00',
  }));

  await saveStoredTxsWithStore(store, '0x1234567890abcdef1234567890abcdef12345678', largeList);
  const firstCount = Number(store.data.get('remitchain_txs_1234567890abcdef_count'));
  assert.ok(firstCount > 1);

  const loaded = await loadStoredTxsWithStore(store, '0x1234567890abcdef1234567890abcdef12345678');
  assert.equal(loaded.length, 40);

  await saveStoredTxsWithStore(store, '0x1234567890abcdef1234567890abcdef12345678', [largeList[0]!]);
  assert.equal(store.data.get('remitchain_txs_1234567890abcdef_count'), '1');
  assert.equal(store.data.has('remitchain_txs_1234567890abcdef_1'), false);
});

test('loadStoredTxsWithStore migrates legacy key per wallet', async () => {
  const store = createMemoryStore();
  await store.setItemAsync('remitchain_custom_txs', JSON.stringify([{ id: '1', amount: '10.00' }]));
  const loaded = await loadStoredTxsWithStore<{ id: string; amount: string }>(
    store,
    '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd'
  );
  assert.deepEqual(loaded, [{ id: '1', amount: '10.00' }]);
  assert.equal(store.data.get('remitchain_txs_abcdefabcdefabcd_count'), '1');
});
