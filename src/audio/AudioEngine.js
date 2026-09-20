import { AUDIO } from '../config/constants.js';

export class AudioEngine {
  constructor({
    AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
    AudioWorkletNodeCtor = globalThis.AudioWorkletNode,
    setTimeoutFn = (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeoutFn = (id) => globalThis.clearTimeout(id),
  } = {}) {
    this._AudioContextCtor = AudioContextCtor;
    this._AudioWorkletNodeCtor = AudioWorkletNodeCtor;
    this._setTimeout = setTimeoutFn;
    this._clearTimeout = clearTimeoutFn;

    this.ctx = null;

    this.mainGain = null;   // master volume
    this.mixBus = null;     // sums tone + noise

    this.toneGain = null;
    this.noiseGain = null;

    this.analyser = null;
    this.merger = null;

    this.oscLeft = null;
    this.oscRight = null;

    this.noiseNode = null;  // AudioWorkletNode
    this.noiseFilter = null;

    this.isPlaying = false;

    this._carrierTone = 200;
    this._beatHz = 6.0;
    this._binaural = true;
    this._beatVolume = 0.35;

    this._initialized = false;
    this._initPromise = null;
    this._startPromise = null;
    this._lifecycleToken = 0;
    this._pendingStop = null;
    this._beatAutomation = null;
  }

  async ensureInit() {
    if (this._initialized) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = this._initialize();
    try {
      await this._initPromise;
    } finally {
      this._initPromise = null;
    }
  }

  async _initialize() {
    if (!this._AudioContextCtor) {
      throw new Error('Web Audio API is not supported by this browser.');
    }
    if (!this._AudioWorkletNodeCtor) {
      throw new Error('AudioWorklet is not supported by this browser.');
    }

    const ctx = new this._AudioContextCtor();
    this.ctx = ctx;

    try {
      // Best-effort: request stereo at the destination when supported.
      try {
        ctx.destination.channelCount = 2;
        ctx.destination.channelCountMode = 'explicit';
        ctx.destination.channelInterpretation = 'speakers';
      } catch (_) {}

      await ctx.audioWorklet.addModule(
        new URL('./worklets/colored-noise-processor.js', import.meta.url)
      );

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.85;

      this.mainGain = ctx.createGain();
      this.mainGain.gain.value = 0.33;

      this.mixBus = ctx.createGain();
      this.mixBus.gain.value = 1.0;

      this._configureStereoNode(this.mixBus);
      this._configureStereoNode(this.mainGain);

      // IMPORTANT: analyser is a parallel tap, not part of the audible path.
      this.mixBus.connect(this.mainGain);
      this.mainGain.connect(ctx.destination);
      this.mainGain.connect(this.analyser);

      this.toneGain = ctx.createGain();
      this.toneGain.gain.value = this._getTargetToneGain();
      this._configureStereoNode(this.toneGain);
      this.toneGain.connect(this.mixBus);

      this.noiseGain = ctx.createGain();
      this.noiseGain.gain.value = 0.0;
      this._configureStereoNode(this.noiseGain);
      this.noiseGain.connect(this.mixBus);

      this.merger = ctx.createChannelMerger(2);
      this.merger.connect(this.toneGain);

      this.noiseNode = new this._AudioWorkletNodeCtor(ctx, 'colored-noise', {
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });

      this.noiseFilter = ctx.createBiquadFilter();
      this.noiseFilter.type = 'lowpass';
      this.noiseFilter.frequency.value = AUDIO.NOISE_LP_FREQ;
      this.noiseFilter.Q.value = AUDIO.NOISE_LP_Q;

      this.noiseNode.connect(this.noiseFilter);
      this.noiseFilter.connect(this.noiseGain);

      // Default: pink.
      this.setNoiseColor(1.0, true);
      this._initialized = true;
    } catch (error) {
      try { await ctx.close?.(); } catch (_) {}
      this._resetGraphReferences();
      throw error;
    }
  }

  _configureStereoNode(node) {
    if (!node) return;
    try {
      node.channelCount = 2;
      node.channelCountMode = 'explicit';
      node.channelInterpretation = 'speakers';
    } catch (_) {}
  }

  _resetGraphReferences() {
    this.ctx = null;
    this.mainGain = null;
    this.mixBus = null;
    this.toneGain = null;
    this.noiseGain = null;
    this.analyser = null;
    this.merger = null;
    this.oscLeft = null;
    this.oscRight = null;
    this.noiseNode = null;
    this.noiseFilter = null;
    this._initialized = false;
  }

  async resumeIfNeeded() {
    await this.ensureInit();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  getAnalyser() {
    return this.analyser;
  }

  async start(options) {
    if (this.isPlaying) return true;
    if (this._startPromise) return this._startPromise;

    const token = ++this._lifecycleToken;
    this._startPromise = this._startInternal(options, token);

    try {
      return await this._startPromise;
    } finally {
      this._startPromise = null;
    }
  }

  async _startInternal({ master, noiseVol, noiseColor, carrierTone, beatHz, binaural, beatVol }, token) {
    await this.resumeIfNeeded();

    // A stop request may have arrived while initialization/resume was pending.
    if (token !== this._lifecycleToken) return false;
    if (this.isPlaying) return true;

    // If a previous session is still inside its fade-out cleanup window,
    // terminate those old oscillators before creating the new pair.
    this._finishPendingStopCleanup();

    this._carrierTone = Number(carrierTone);
    this._beatHz = Number(beatHz);
    this._binaural = Boolean(binaural);
    this._beatVolume = Math.min(1, Math.max(0, Number(beatVol)));
    this._beatAutomation = null;

    this.oscLeft = this.ctx.createOscillator();
    this.oscRight = this.ctx.createOscillator();
    this.oscLeft.type = 'sine';
    this.oscRight.type = 'sine';

    this._applyRouting(true);
    this._applyFrequencies(0.001, true);

    const now = this.ctx.currentTime;

    this.mainGain.gain.cancelScheduledValues(now);
    this.mainGain.gain.setValueAtTime(this.mainGain.gain.value, now);
    this.mainGain.gain.setTargetAtTime(Number(master), now, 0.05);

    this.toneGain.gain.cancelScheduledValues(now);
    this.toneGain.gain.setValueAtTime(0, now);
    this.toneGain.gain.linearRampToValueAtTime(this._getTargetToneGain(), now + AUDIO.FADE_IN_TIME);

    this.noiseGain.gain.cancelScheduledValues(now);
    this.noiseGain.gain.setValueAtTime(0, now);
    this.noiseGain.gain.linearRampToValueAtTime(Number(noiseVol), now + AUDIO.FADE_IN_TIME + 0.3);

    this.setNoiseColor(noiseColor, false);

    this.oscLeft.start();
    this.oscRight.start();
    this.isPlaying = true;
    return true;
  }

  stop() {
    // Invalidate a start that may still be awaiting initialization/resume.
    this._lifecycleToken += 1;

    if (!this.isPlaying || !this.ctx) return;

    const now = this.ctx.currentTime;
    try {
      this.toneGain.gain.cancelScheduledValues(now);
      this.toneGain.gain.setTargetAtTime(0, now, AUDIO.FADE_OUT_TIME);

      this.noiseGain.gain.cancelScheduledValues(now);
      this.noiseGain.gain.setTargetAtTime(0, now, AUDIO.FADE_OUT_TIME);
    } catch (_) {}

    this._beatHz = this.getCurrentBeatFrequency();
    this._beatAutomation = null;
    this.isPlaying = false;

    // Detach the active references immediately. The delayed callback owns only
    // this old pair, so a fast restart cannot accidentally stop the new pair.
    const nodes = { left: this.oscLeft, right: this.oscRight };
    this.oscLeft = null;
    this.oscRight = null;

    this._scheduleStopCleanup(nodes);
  }

  _scheduleStopCleanup(nodes) {
    this._finishPendingStopCleanup();

    const pending = { nodes, timer: null };
    pending.timer = this._setTimeout(() => {
      this._cleanupOscillatorPair(pending.nodes);
      if (this._pendingStop === pending) this._pendingStop = null;

      if (!this.isPlaying && this.ctx && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    }, Math.floor(AUDIO.FADE_OUT_TIME * 1000 + 250));

    this._pendingStop = pending;
  }

  _finishPendingStopCleanup() {
    if (!this._pendingStop) return;
    this._clearTimeout(this._pendingStop.timer);
    this._cleanupOscillatorPair(this._pendingStop.nodes);
    this._pendingStop = null;
  }

  _cleanupOscillatorPair({ left, right } = {}) {
    const safeStopDisconnect = (node) => {
      if (!node) return;
      try { node.stop?.(); } catch (_) {}
      try { node.disconnect?.(); } catch (_) {}
    };
    safeStopDisconnect(left);
    safeStopDisconnect(right);
  }

  setMasterVolume(v) {
    if (!this.mainGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.mainGain.gain.setTargetAtTime(Number(v), now, 0.08);
  }

  setNoiseVolume(v) {
    if (!this.noiseGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.noiseGain.gain.setTargetAtTime(Number(v), now, 0.1);
  }

  setBeatVolume(v) {
    this._beatVolume = Math.min(1, Math.max(0, Number(v)));
    if (!this.toneGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.toneGain.gain.setTargetAtTime(this._getTargetToneGain(), now, 0.08);
  }

  setNoiseColor(color, immediate = false) {
    if (!this.noiseNode || !this.ctx) return;
    const c = Math.min(1, Math.max(0, Number(color)));
    const param = this.noiseNode.parameters.get('color');
    if (!param) return;

    const now = this.ctx.currentTime;
    if (immediate) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(c, now);
    } else {
      param.setTargetAtTime(c, now, AUDIO.COLOR_PARAM_TC);
    }
  }

  setCarrierTone(hz) {
    this.cancelBeatRamp();
    this._carrierTone = Number(hz);
    this._applyFrequencies(0.15);
  }

  setBeatFrequency(hz) {
    this.cancelBeatRamp();
    this._beatHz = Number(hz);
    this._applyFrequencies(0.15);
  }

  setBinauralMode(enabled) {
    this.cancelBeatRamp();
    this._binaural = Boolean(enabled);

    if (this.toneGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.toneGain.gain.setTargetAtTime(this._getTargetToneGain(), now, 0.1);
    }

    this._applyRouting(false);
    this._applyFrequencies(0.15);
  }

  getCurrentBeatFrequency() {
    if (!this._beatAutomation || !this.ctx) return this._beatHz;

    const { startTime, endTime, startBeat, targetBeat } = this._beatAutomation;
    const now = this.ctx.currentTime;

    if (now <= startTime) return startBeat;
    if (now >= endTime) return targetBeat;

    const progress = (now - startTime) / (endTime - startTime);
    return startBeat + ((targetBeat - startBeat) * progress);
  }

  cancelBeatRamp() {
    const currentBeat = this.getCurrentBeatFrequency();
    this._beatAutomation = null;
    this._beatHz = currentBeat;

    if (!this.ctx || !this.oscLeft || !this.oscRight) return currentBeat;

    const now = this.ctx.currentTime;
    const { leftHz, rightHz } = this._frequencyPair(currentBeat);

    for (const [param, value] of [
      [this.oscLeft.frequency, leftHz],
      [this.oscRight.frequency, rightHz],
    ]) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(value, now);
    }

    return currentBeat;
  }

  rampBeatTo(targetHz, durationSeconds) {
    if (!this.ctx || !this.oscRight || !this.oscLeft || !this.isPlaying) return false;

    const target = Number(targetHz);
    const duration = Number(durationSeconds);
    if (!Number.isFinite(target) || !Number.isFinite(duration) || duration <= 0) return false;

    const startBeat = this.cancelBeatRamp();
    const now = this.ctx.currentTime;
    const { leftHz: leftTarget, rightHz: rightTarget } = this._frequencyPair(target);

    this.oscLeft.frequency.linearRampToValueAtTime(leftTarget, now + duration);
    this.oscRight.frequency.linearRampToValueAtTime(rightTarget, now + duration);

    this._beatAutomation = {
      startTime: now,
      endTime: now + duration,
      startBeat,
      targetBeat: target,
    };

    return true;
  }

  _getTargetToneGain() {
    return this._binaural ? this._beatVolume : (this._beatVolume * AUDIO.MONAURAL_COMP);
  }

  _frequencyPair(beat = this._beatHz) {
    const effectiveBeat = this._binaural ? Number(beat) : 0;
    const half = effectiveBeat * 0.5;
    return {
      leftHz: Math.max(0.1, this._carrierTone - half),
      rightHz: Math.max(0.1, this._carrierTone + half),
    };
  }

  _applyRouting(force = false) {
    if (!this.oscLeft || !this.oscRight) return;
    try {
      this.oscLeft.disconnect();
      this.oscRight.disconnect();

      if (this._binaural) {
        this.oscLeft.connect(this.merger, 0, 0);
        this.oscRight.connect(this.merger, 0, 1);
      } else {
        this.oscLeft.connect(this.toneGain);
        this.oscRight.connect(this.toneGain);
      }
    } catch (error) {
      if (force) throw error;
    }
  }

  _applyFrequencies(ramp = 0.15, force = false) {
    if (!this.oscLeft || !this.oscRight || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const { leftHz, rightHz } = this._frequencyPair();

      for (const [param, value] of [
        [this.oscLeft.frequency, leftHz],
        [this.oscRight.frequency, rightHz],
      ]) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.setTargetAtTime(value, now, ramp);
      }
    } catch (error) {
      if (force) throw error;
    }
  }
}
