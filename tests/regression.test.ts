import assert from 'node:assert/strict';
import {
  calcTrimmedKataTotal,
  computeTwoSecondConsensus,
  isJudgeInputActive,
  JUDGE_INPUT_EXPIRY_MS,
} from '../src/utils/judgeSync';
import { calcKataTotal, resolveKataOutcome } from '../src/utils/tournament';
import { toAuthEmail, toE164Phone } from '../src/lib/firebase';
import type { JudgePointTap } from '../src/types';

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`  PASS: ${name}`);
}

console.log('Running regression tests...');

runTest('4.5-second expiry boundary and clock-skew tolerance', () => {
  const now = 50_000;
  assert.equal(isJudgeInputActive(now - 4499, now, JUDGE_INPUT_EXPIRY_MS), true);
  assert.equal(isJudgeInputActive(now - 4500, now, JUDGE_INPUT_EXPIRY_MS), false);
  assert.equal(isJudgeInputActive(now - 5000, now, JUDGE_INPUT_EXPIRY_MS), false);
  assert.equal(isJudgeInputActive(now + 9500, now, JUDGE_INPUT_EXPIRY_MS), true);
  assert.equal(isJudgeInputActive(now + 10_500, now, JUDGE_INPUT_EXPIRY_MS), false);
});

runTest('consensus rejects inputs outside the active 2s window', () => {
  const t0 = 10_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'aka', points: 1, createdAt: t0 },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 2, side: 'aka', points: 1, createdAt: t0 + 2500 },
  ];
  assert.equal(computeTwoSecondConsensus(taps, 2000, t0 + 2600).length, 0);
});

runTest('consensus rejects opposite competitors (aka vs ao)', () => {
  const t0 = 10_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'aka', points: 1, createdAt: t0 },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 2, side: 'ao', points: 1, createdAt: t0 + 500 },
  ];
  assert.equal(computeTwoSecondConsensus(taps, JUDGE_INPUT_EXPIRY_MS, t0 + 600).length, 0);
});

runTest('consensus rejects duplicate taps from the same judge slot', () => {
  const t0 = 10_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 3, side: 'ao', points: 2, createdAt: t0 },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 3, side: 'ao', points: 2, createdAt: t0 + 400 },
  ];
  assert.equal(computeTwoSecondConsensus(taps, JUDGE_INPUT_EXPIRY_MS, t0 + 600).length, 0);
});

runTest('mixed-point same-side consensus picks highest point value and latest tap per slot', () => {
  const t0 = 20_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'ao', points: 1, createdAt: t0 },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'ao', points: 3, createdAt: t0 + 250 },
    { id: '3', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 4, side: 'ao', points: 1, createdAt: t0 + 700 },
  ];
  const events = computeTwoSecondConsensus(taps, JUDGE_INPUT_EXPIRY_MS, t0 + 900);
  assert.equal(events.length, 1);
  assert.equal(events[0].side, 'ao');
  assert.equal(events[0].points, 3);
  assert.deepEqual(events[0].judgeSlots, [1, 4]);
  assert.deepEqual(events[0].breakdown, [
    { judgeSlot: 1, points: 3 },
    { judgeSlot: 4, points: 1 },
  ]);
});

runTest('expired inputs never contribute to consensus even if previously matching', () => {
  const t0 = 10_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'aka', points: 3, createdAt: t0 },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 4, side: 'aka', points: 3, createdAt: t0 + 800 },
  ];
  // Check at t0 + 4600: first tap expired (4600ms old), only tap #2 remains active
  assert.equal(computeTwoSecondConsensus(taps, JUDGE_INPUT_EXPIRY_MS, t0 + 4600).length, 0);
});

runTest('Kata 5-judge identical scores drop exactly two entries', () => {
  const res = calcTrimmedKataTotal([8.0, 8.0, 8.0, 8.0, 8.0]);
  assert.equal(res.droppedIndices.size, 2);
  assert.equal(res.trimmedTotal, 24.0);
  assert.equal(calcKataTotal([8.0, 8.0, 8.0, 8.0, 8.0]), 24.0);
});

runTest('Kata tie-breaker resolves via full sum when trimmed totals match', () => {
  // Both trimmed totals = 8.0 + 8.0 + 8.0 = 24.0
  // Aka full sum = 7.5 + 8 + 8 + 8 + 9.0 = 40.5; Ao full sum = 7.0 + 8 + 8 + 8 + 8.5 = 39.5
  const outcome = resolveKataOutcome([7.5, 8.0, 8.0, 8.0, 9.0], [7.0, 8.0, 8.0, 8.0, 8.5]);
  assert.equal(outcome.winnerSide, 'aka');
  assert.ok(outcome.tieBreakMethod?.includes('Full Sum'));
});

runTest('Phone normalization strips formatting without losing leading country digits', () => {
  assert.equal(toE164Phone('98765 43210'), '+919876543210');
  assert.equal(toAuthEmail('(+91) 98765-43210'), '919876543210@phone.kaai.local');
  assert.equal(toE164Phone(''), '');
});

console.log('All regression tests passed.');
process.exit(0);
