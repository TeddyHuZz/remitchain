import { keccak256, toBytes } from 'viem';

export function getUserVaultKey(username: string): string {
  const normalized = username.trim().toLowerCase();
  const hash = keccak256(toBytes(normalized)).slice(2, 18);
  return `remitchain_vault_${hash}`;
}

export function getSimulatedCloudBackupKey(email: string): string {
  const normalized = email.trim().toLowerCase();
  const hash = keccak256(toBytes(normalized)).slice(2, 18);
  return `REMITECHAIN_SIMULATED_CLOUD_BACKUP_${hash}`;
}
