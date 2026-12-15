// Pure helpers for the History tab, kept free of React Native so they can be unit tested.

export type TxType = 'send' | 'receive' | 'faucet' | 'split' | 'yield_deposit' | 'yield_withdraw';

export interface TimedTx {
  id: string;
  timeMs?: number;
}

export const TX_LABELS: Record<TxType, string> = {
  send: 'Sent',
  receive: 'Received',
  split: 'Split sent',
  faucet: 'Faucet',
  yield_deposit: 'Vault deposit',
  yield_withdraw: 'Vault withdrawal',
};

export const isOutgoing = (type: TxType) =>
  type === 'send' || type === 'split' || type === 'yield_deposit';

// Transactions saved by the app use Date.now() as their id, so the id is the time.
export function txTimeMs(tx: TimedTx): number | undefined {
  if (typeof tx.timeMs === 'number' && Number.isFinite(tx.timeMs)) return tx.timeMs;
  if (/^\d{13}$/.test(tx.id)) return Number(tx.id);
  return undefined;
}

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function dayLabel(ms: number, nowMs: number): string {
  const diffDays = Math.round((startOfDay(nowMs) - startOfDay(ms)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function timeLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// Newest first, grouped by calendar day. Rows without a known time go last under "Earlier".
export function groupByDay<T extends TimedTx>(txs: T[], nowMs: number): { title: string; data: T[] }[] {
  const timed = txs
    .map((tx) => ({ tx, ms: txTimeMs(tx) }))
    .sort((a, b) => (b.ms ?? -Infinity) - (a.ms ?? -Infinity));

  const sections: { title: string; data: T[] }[] = [];
  for (const { tx, ms } of timed) {
    const title = ms === undefined ? 'Earlier' : dayLabel(ms, nowMs);
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.data.push(tx);
    else sections.push({ title, data: [tx] });
  }
  return sections;
}

export const shortHex = (value: string) =>
  /^0x[0-9a-fA-F]{40,}$/.test(value) ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;

export interface RawOnChainTransfer {
  id: string;
  hash: string;
  from: string;
  to: string;
  amountUsdc: number;
  timestamp: string;
  timeMs?: number;
}

export interface ClassifiedOnChainTx {
  id: string;
  type: TxType;
  amount: string;
  recipientOrSender: string;
  timestamp: string;
  status: 'success';
  hash: string;
  timeMs?: number;
}

export interface ClassifyOptions {
  smartAccountAddress: string;
  yieldVaultAddress?: string;
  escrowAddress?: string;
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

const normalizeAddress = (address?: string) => (address ?? '').trim().toLowerCase();

const activeContract = (address?: string) => {
  const normalized = normalizeAddress(address);
  return normalized && normalized !== ZERO_ADDRESS ? normalized : '';
};

export function classifyOnChainTxs(
  transfers: RawOnChainTransfer[],
  options: ClassifyOptions
): ClassifiedOnChainTx[] {
  const account = normalizeAddress(options.smartAccountAddress);
  const yieldVault = activeContract(options.yieldVaultAddress);
  const escrow = activeContract(options.escrowAddress);

  const byHash = new Map<string, RawOnChainTransfer[]>();
  for (const transfer of transfers) {
    const key = normalizeAddress(transfer.hash) || transfer.id;
    const group = byHash.get(key);
    if (group) group.push(transfer);
    else byHash.set(key, [transfer]);
  }

  const result: ClassifiedOnChainTx[] = [];

  for (const group of byHash.values()) {
    const outgoing = group.filter((t) => normalizeAddress(t.from) === account);
    const vaultDeposits = yieldVault
      ? outgoing.filter((t) => normalizeAddress(t.to) === yieldVault)
      : [];
    const nonVaultOutgoing = yieldVault
      ? outgoing.filter((t) => normalizeAddress(t.to) !== yieldVault)
      : [];

    if (vaultDeposits.length > 0 && nonVaultOutgoing.length > 0) {
      const familyAmount = nonVaultOutgoing.reduce((sum, t) => sum + t.amountUsdc, 0);
      const vaultAmount = vaultDeposits.reduce((sum, t) => sum + t.amountUsdc, 0);
      const first = group[0];
      result.push({
        id: first.hash || first.id,
        type: 'split',
        amount: (familyAmount + vaultAmount).toFixed(2),
        recipientOrSender: `Split: $${familyAmount.toFixed(2)} to ${shortHex(nonVaultOutgoing[0].to)}, $${vaultAmount.toFixed(2)} to Yield Vault`,
        timestamp: first.timestamp,
        status: 'success',
        hash: first.hash,
        timeMs: first.timeMs,
      });

      const splitIds = new Set([...vaultDeposits, ...nonVaultOutgoing].map((t) => t.id));
      for (const t of group) {
        if (!splitIds.has(t.id)) {
          result.push({
            id: t.id,
            type: 'receive',
            amount: t.amountUsdc.toFixed(2),
            recipientOrSender: t.from,
            timestamp: t.timestamp,
            status: 'success',
            hash: t.hash,
            timeMs: t.timeMs,
          });
        }
      }
      continue;
    }

    for (const t of group) {
      const from = normalizeAddress(t.from);
      const to = normalizeAddress(t.to);
      const isReceive = to === account && from !== account;

      let type: TxType = isReceive ? 'receive' : 'send';
      let recipientOrSender = isReceive ? t.from : t.to;

      if (yieldVault && !isReceive && to === yieldVault) {
        type = 'yield_deposit';
        recipientOrSender = 'Yield Vault';
      } else if (yieldVault && isReceive && from === yieldVault) {
        type = 'yield_withdraw';
        recipientOrSender = 'Yield Vault';
      } else if (escrow && !isReceive && to === escrow) {
        type = 'send';
        recipientOrSender = 'Booth Escrow';
      }

      result.push({
        id: t.id,
        type,
        amount: t.amountUsdc.toFixed(2),
        recipientOrSender,
        timestamp: t.timestamp,
        status: 'success',
        hash: t.hash,
        timeMs: t.timeMs,
      });
    }
  }

  return result;
}
