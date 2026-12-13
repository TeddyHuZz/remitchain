import test from 'node:test';
import assert from 'node:assert/strict';
import { floor6, formatUsd, splitTicking } from './formatUsd.ts';

test('formatUsd uses commas, 2 decimals, dust marker and no signed zero', () => {
  assert.equal(formatUsd('2000'), '$2,000.00');
  assert.equal(formatUsd(999000), '$999,000.00');
  assert.equal(formatUsd(7.5, true), '+$7.50');
  assert.equal(formatUsd(0.002), '<$0.01');
  assert.equal(formatUsd(-0), '$0.00');
  assert.equal(formatUsd('abc'), '--');
  assert.equal(formatUsd(NaN), '--');
});

test('splitTicking floors to USDC precision and splits after the cents', () => {
  assert.deepEqual(splitTicking(2000.194429), { main: '$2,000.19', tail: '4429' });
  assert.deepEqual(splitTicking(0.1999999), { main: '$0.19', tail: '9999' });
  assert.deepEqual(splitTicking(0), { main: '$0.00', tail: '' });
  assert.equal(floor6(1.9999999), '1.999999');
});
