import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, measure } from './metrics.mjs';

const targets = { p95Ms: 800, errorPercent: 1, requestsPerSecond: 10 };
function outcome(total, failures, seconds, elapsed = 800) {
  const samples = Array.from({ length: total }, (_, i) => ({ ok: i >= failures, elapsed }));
  return check(measure(samples, seconds), targets).map(({ ok }) => ok);
}

test('values exactly at the limits pass', () => {
  assert.deepEqual(outcome(600, 6, 60), [true, true, true]);
});

test('599 requests in 60 seconds cannot round up to a passing rate', () => {
  assert.deepEqual(outcome(599, 0, 60), [true, true, false]);
});

test('6 failures in 599 requests exceed one percent', () => {
  assert.deepEqual(outcome(599, 6, 50), [true, false, true]);
});

test('a latency regression fails even with no errors', () => {
  assert.deepEqual(outcome(600, 0, 60, 801), [false, true, true]);
});

test('a missing steady state is invalid', () => {
  assert.throws(() => measure([], 60), /steady-state/);
});
