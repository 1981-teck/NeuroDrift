import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../src/audio/AudioEngine.js';

function makeParam(initial = 0) {
  return {
    value: initial,
    events: [],
    cancelScheduledValues(t) { this.events.push(['cancel', t]); },
    setValueAtTime(v, t) { this.value = v; this.events.push(['set', v, t]); },
    setTargetAtTime(v, t, tc) { this.value = v; this.events.push(['target', v, t, tc]); },
    linearRampToValueAtTime(v, t) { this.value = v; this.events.push(['ramp', v, t]); },
  };
}

function makeNode() {
  return {
    stopped: 0,
    disconnected: 0,
    frequency: makeParam(440),
    type: 'sine',
    connect() {},
    disconnect() { this.disconnected += 1; },
    start() {},
    stop() { this.stopped += 1; },
  };
}

function makeGain() {
  return {
    gain: makeParam(0),
    connect() {},
  };
}

test('stop cleanup owns the old oscillator pair and cannot kill a fast restart', async () => {
  let scheduled = null;
  const engine = new AudioEngine({
    setTimeoutFn: (fn) => {
      scheduled = fn;
      return 99;
    },
    clearTimeoutFn: () => {},
  });

  const oldLeft = makeNode();
  const oldRight = makeNode();
  engine.oscLeft = oldLeft;
  engine.oscRight = oldRight;
  engine.toneGain = makeGain();
  engine.noiseGain = makeGain();
  engine.ctx = {
    currentTime: 10,
    state: 'running',
    suspend: () => Promise.resolve(),
  };
  engine.isPlaying = true;

  engine.stop();
  assert.equal(engine.oscLeft, null);
  assert.equal(engine.oscRight, null);

  const newLeft = makeNode();
  const newRight = makeNode();
  engine.oscLeft = newLeft;
  engine.oscRight = newRight;
  engine.isPlaying = true; // simulate the restarted session

  scheduled();
  await Promise.resolve();

  assert.equal(oldLeft.stopped, 1);
  assert.equal(oldRight.stopped, 1);
  assert.equal(newLeft.stopped, 0);
  assert.equal(newRight.stopped, 0);
});

test('beat ramp reports the current audible beat and can be cancelled safely', () => {
  const engine = new AudioEngine();
  engine.ctx = { currentTime: 0 };
  engine.oscLeft = makeNode();
  engine.oscRight = makeNode();
  engine.isPlaying = true;
  engine._carrierTone = 200;
  engine._beatHz = 10;
  engine._binaural = true;

  assert.equal(engine.rampBeatTo(1, 10), true);

  engine.ctx.currentTime = 5;
  assert.equal(engine.getCurrentBeatFrequency(), 5.5);

  const held = engine.cancelBeatRamp();
  assert.equal(held, 5.5);
  assert.equal(engine.getCurrentBeatFrequency(), 5.5);
  assert.equal(engine.oscLeft.frequency.value, 197.25);
  assert.equal(engine.oscRight.frequency.value, 202.75);
});

test('concurrent ensureInit calls share one initialization', async () => {
  let contextCount = 0;
  let resolveWorklet;
  const workletGate = new Promise((resolve) => { resolveWorklet = resolve; });

  class FakeAudioContext {
    constructor() {
      contextCount += 1;
      this.currentTime = 0;
      this.state = 'running';
      this.destination = {};
      this.audioWorklet = { addModule: () => workletGate };
    }
    createAnalyser() { return {}; }
    createGain() { return makeGain(); }
    createChannelMerger() { return { connect() {} }; }
    createBiquadFilter() {
      return { connect() {}, frequency: { value: 0 }, Q: { value: 0 }, type: '' };
    }
    close() { return Promise.resolve(); }
    resume() { return Promise.resolve(); }
  }

  class FakeWorkletNode {
    constructor() {
      this.parameters = new Map([['color', makeParam(1)]]);
    }
    connect() {}
  }

  const engine = new AudioEngine({
    AudioContextCtor: FakeAudioContext,
    AudioWorkletNodeCtor: FakeWorkletNode,
  });

  const p1 = engine.ensureInit();
  const p2 = engine.ensureInit();
  assert.equal(contextCount, 1);

  resolveWorklet();
  await Promise.all([p1, p2]);

  assert.equal(contextCount, 1);
  assert.equal(engine._initialized, true);
  assert.ok(engine.mainGain);
  assert.ok(engine.noiseNode);
});
