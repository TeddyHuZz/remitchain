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
