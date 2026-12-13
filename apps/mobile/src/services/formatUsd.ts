const usdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// Display-only USD format: "--" for invalid, "<$0.01" for dust, never "-$0.00".
export function formatUsd(value: string | number, signed = false): string {
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!Number.isFinite(n)) return '--';
  if (n === 0) return '$0.00';
  if (Math.abs(n) < 0.005) return '<$0.01';
  const body = `$${usdFormatter.format(Math.abs(n))}`;
  if (n < 0) return `-${body}`;
  return signed ? `+${body}` : body;
}

// Floors to 6 decimals (USDC precision) as a plain string.
export const floor6 = (n: number): string => (Math.floor(n * 1e6) / 1e6).toFixed(6);

// Splits a live balance after the cents so the accruing digits can be drawn muted.
export function splitTicking(value: number): { main: string; tail: string } {
  if (!Number.isFinite(value) || value <= 0) return { main: '$0.00', tail: '' };
  const [intPart, dec] = floor6(value).split('.');
  return {
    main: `$${Number(intPart).toLocaleString('en-US')}.${dec.slice(0, 2)}`,
    tail: dec.slice(2),
  };
}
