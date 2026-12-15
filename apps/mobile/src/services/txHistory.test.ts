import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOnChainTxs, dayLabel, groupByDay, shortHex, txTimeMs } from './txHistory.ts';

const now = new Date(2026, 11, 13, 18, 0).getTime();
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();

test('txTimeMs reads explicit time, then a Date.now() id, else undefined', () => {
  assert.equal(txTimeMs({ id: 'x', timeMs: 5 }), 5);
  assert.equal(txTimeMs({ id: String(at(13, 9)) }), at(13, 9));
  assert.equal(txTimeMs({ id: '0xabc-in-1' }), undefined);
});

test('dayLabel names today and yesterday, dates otherwise', () => {
  assert.equal(dayLabel(at(13, 1), now), 'Today');
  assert.equal(dayLabel(at(12, 23), now), 'Yesterday');
  assert.equal(dayLabel(at(10, 12), now), 'Dec 10, 2026');
});

test('groupByDay sorts newest first and puts untimed rows under Earlier', () => {
  const sections = groupByDay(
    [
      { id: 'old', timeMs: at(12, 8) },
      { id: 'block-only' },
      { id: 'new', timeMs: at(13, 17) },
      { id: 'mid', timeMs: at(13, 9) },
    ],
    now
  );
  assert.deepEqual(
    sections.map((s) => [s.title, s.data.map((t) => t.id)]),
    [['Today', ['new', 'mid']], ['Yesterday', ['old']], ['Earlier', ['block-only']]]
  );
});

test('shortHex shortens addresses and hashes only', () => {
  assert.equal(shortHex('0x2C33b40A9A7c19aaaaaaaaaaaaaaaaaaC42a12f28166798e'), '0x2C33…798e');
  assert.equal(shortHex('Yield Vault (4.5% APY)'), 'Yield Vault (4.5% APY)');
});

const USER = '0x1111111111111111111111111111111111111111';
const FAMILY = '0x2222222222222222222222222222222222222222';
const VAULT = '0x3333333333333333333333333333333333333333';
const ESCROW = '0x4444444444444444444444444444444444444444';

test('classifyOnChainTxs reconstructs yield_deposit, yield_withdraw, split, and escrow across devices', () => {
  const classified = classifyOnChainTxs(
    [
      {
        id: 'tx1:0',
        hash: '0xaaa1',
        from: USER,
        to: VAULT,
        amountUsdc: 25,
        timestamp: 'Block #100',
        timeMs: 1000,
      },
      {
        id: 'tx2:0',
        hash: '0xaaa2',
        from: VAULT,
        to: USER,
        amountUsdc: 10.5,
        timestamp: 'Block #101',
        timeMs: 2000,
      },
      {
        id: 'tx3:0',
        hash: '0xaaa3',
        from: USER,
        to: FAMILY,
        amountUsdc: 80,
        timestamp: 'Block #102',
        timeMs: 3000,
      },
      {
        id: 'tx3:2',
        hash: '0xaaa3',
        from: USER,
        to: VAULT,
        amountUsdc: 20,
        timestamp: 'Block #102',
        timeMs: 3000,
      },
      {
        id: 'tx4:0',
        hash: '0xaaa4',
        from: USER,
        to: ESCROW,
        amountUsdc: 50,
        timestamp: 'Block #103',
        timeMs: 4000,
      },
      {
        id: 'tx5:0',
        hash: '0xaaa5',
        from: FAMILY,
        to: USER,
        amountUsdc: 12,
        timestamp: 'Block #104',
        timeMs: 5000,
      },
    ],
    {
      smartAccountAddress: USER.toLowerCase(),
      yieldVaultAddress: VAULT,
      escrowAddress: ESCROW,
    }
  );

  assert.equal(classified.length, 5);
  assert.deepEqual(
    classified.map((c) => [c.type, c.amount, c.recipientOrSender]),
    [
      ['yield_deposit', '25.00', 'Yield Vault'],
      ['yield_withdraw', '10.50', 'Yield Vault'],
      ['split', '100.00', 'Split: $80.00 to 0x2222…2222, $20.00 to Yield Vault'],
      ['send', '50.00', 'Booth Escrow'],
      ['receive', '12.00', FAMILY],
    ]
  );
});

test('classifyOnChainTxs ignores zero-address vault and escrow placeholders', () => {
  const classified = classifyOnChainTxs(
    [
      {
        id: 'tx1:0',
        hash: '0xbbb1',
        from: USER,
        to: '0x0000000000000000000000000000000000000000',
        amountUsdc: 5,
        timestamp: 'Block #10',
      },
    ],
    {
      smartAccountAddress: USER,
      yieldVaultAddress: '0x0000000000000000000000000000000000000000',
      escrowAddress: '0x0000000000000000000000000000000000000000',
    }
  );

  assert.equal(classified[0].type, 'send');
});
