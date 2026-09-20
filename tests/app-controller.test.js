import test from 'node:test';
import assert from 'node:assert/strict';
import { AppController } from '../src/app/AppController.js';
import { state } from '../src/app/state.js';

function classList() {
  const values = new Set();
  return {
    add: (v) => values.add(v),
    remove: (v) => values.delete(v),
    toggle: (v, force) => {
      if (force) values.add(v);
      else values.delete(v);
    },
    contains: (v) => values.has(v),
  };
}

function element(value = '') {
  return {
    value,
    textContent: '',
    innerHTML: '',
    disabled: false,
    classList: classList(),
    setAttribute(name, value_) { this[name] = value_; },
  };
}

function makeUI() {
  return {
    canvas: {},
    sweepBtn: element(),
    binauralBtn: element(),
    startBtn: element(),
    freqSlider: element('10'),
    freqVal: element(),
    freqType: element(),
    presetBtns: [],
  };
}

test('Auto Sweep can be enabled and disabled during an active timed session', () => {
  const calls = [];
  const ui = makeUI();
  const engine = {
    getCurrentBeatFrequency: () => 10,
    rampBeatTo: (target, seconds) => {
      calls.push(['ramp', target, seconds]);
      return true;
    },
    cancelBeatRamp: () => {
      calls.push(['cancel']);
      return 7.5;
    },
  };
  const timer = {
    getSnapshot: () => ({ mode: 'timed', remaining: 30 }),
  };
  const visualizer = {};

  const app = new AppController(ui, { engine, timer, visualizer });
  state.isPlaying = true;
  state.autoSweep = false;
  state.binaural = true;
  state.isUserInteracting = false;

  app.toggleAutoSweep();
  assert.equal(state.autoSweep, true);
  assert.deepEqual(calls[0], ['ramp', 1, 30]);

  app.toggleAutoSweep();
  assert.equal(state.autoSweep, false);
  assert.deepEqual(calls[1], ['cancel']);
  assert.equal(Number(ui.freqSlider.value), 7.5);

  state.isPlaying = false;
  state.autoSweep = false;
  state.binaural = true;
});
