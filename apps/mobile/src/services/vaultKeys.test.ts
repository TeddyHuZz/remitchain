import test from 'node:test';
import assert from 'node:assert/strict';
import { getSimulatedCloudBackupKey, getUserVaultKey } from './vaultKeys.ts';

const VALID_SECURESTORE_KEY = /^[a-zA-Z0-9._-]+$/;

test('getUserVaultKey produces deterministic SecureStore-safe keys for emails', () => {
  const keyA = getUserVaultKey('KeeWenFei@gmail.com');
  const keyB = getUserVaultKey('  keewenfei@gmail.com  ');
  assert.equal(keyA, keyB);
  assert.match(keyA, VALID_SECURESTORE_KEY);
  assert.notEqual(keyA, getUserVaultKey('other@gmail.com'));
});

test('getSimulatedCloudBackupKey strips @ and produces SecureStore-safe keys', () => {
  const key = getSimulatedCloudBackupKey('user+tag@gmail.com');
  assert.match(key, VALID_SECURESTORE_KEY);
  assert.equal(key.includes('@'), false);
  assert.equal(key, getSimulatedCloudBackupKey('USER+TAG@GMAIL.COM'));
});
