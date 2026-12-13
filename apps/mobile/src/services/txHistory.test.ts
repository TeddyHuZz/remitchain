import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel, groupByDay, shortHex, txTimeMs } from './txHistory.ts';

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
