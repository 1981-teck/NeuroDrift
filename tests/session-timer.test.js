import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionTimer } from '../src/session/SessionTimer.js';

test('SessionTimer is deadline-based and emits the initial duration immediately', () => {
  let nowMs = 1_000;
  let tickFn = null;
  let cleared = false;
  const ticks = [];
  let ended = 0;

  const timer = new SessionTimer({
    now: () => nowMs,
    setIntervalFn: (fn) => {
      tickFn = fn;
      return 42;
    },
    clearIntervalFn: (id) => {
      assert.equal(id, 42);
      cleared = true;
    },
  });

  const result = timer.start('1', {
    onTick: (snapshot) => ticks.push(snapshot),
    onEnd: () => { ended += 1; },
  });

  assert.deepEqual(result, { mode: 'timed', totalSecs: 60 });
  assert.deepEqual(ticks[0], { remaining: 60, total: 60, elapsed: 0 });

  // Simulate a heavily delayed browser callback: elapsed time still comes
  // from the absolute deadline, not from the number of interval callbacks.
  nowMs = 31_400;
  tickFn();
  assert.deepEqual(ticks.at(-1), { remaining: 30, total: 60, elapsed: 30 });

  nowMs = 61_100;
  tickFn();
  assert.deepEqual(ticks.at(-1), { remaining: 0, total: 60, elapsed: 60 });
  assert.equal(ended, 1);
  assert.equal(cleared, true);
  assert.equal(timer.getSnapshot().mode, 'idle');
});

test('SessionTimer supports infinite mode without installing an interval', () => {
  let installed = false;
  const timer = new SessionTimer({
    setIntervalFn: () => {
      installed = true;
      return 1;
    },
  });

  assert.deepEqual(timer.start('0'), { mode: 'infinite' });
  assert.equal(installed, false);
  assert.equal(timer.getSnapshot().mode, 'infinite');
});
