import { keccak256, toBytes } from 'viem';

export function getUserVaultKey(username: string, method: 'passkey' | 'google' = 'passkey'): string {
  const normalized = username.trim().toLowerCase();
  const hash = keccak256(toBytes(normalized)).slice(2, 18);
  return method === 'google' ? `remitchain_vault_google_${hash}` : `remitchain_vault_${hash}`;
}

export function getSimulatedCloudBackupKey(email: string): string {
  const normalized = email.trim().toLowerCase();
  const hash = keccak256(toBytes(normalized)).slice(2, 18);
  return `REMITECHAIN_SIMULATED_CLOUD_BACKUP_${hash}`;
}
