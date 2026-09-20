import { AUDIO } from '../config/constants.js';
import { PRESETS } from '../config/presets.js';
import {
  updateBrainwaveUI,
  updateToneUI,
  updateNoiseColorUI,
  updateMasterUI,
  updateNoiseVolUI,
  updateBeatVolUI,
  setTimerBadge,
  setToggleButton,
} from '../ui/render.js';
import { SessionTimer } from '../session/SessionTimer.js';
import { AudioEngine } from '../audio/AudioEngine.js';
import { Visualizer } from '../visual/Visualizer.js';
import { state } from './state.js';

export class AppController {
  constructor(ui, {
    engine = new AudioEngine(),
    timer = new SessionTimer(),
    visualizer = new Visualizer(ui.canvas),
  } = {}) {
    this.ui = ui;
    this.engine = engine;
    this.timer = timer;
    this.visualizer = visualizer;
    this._transitioning = false;
  }

  initUI() {
    updateBrainwaveUI(this.ui, this.ui.freqSlider.value);
    updateToneUI(this.ui, this.ui.toneSlider.value);
    updateNoiseColorUI(this.ui);
    updateMasterUI(this.ui);
    updateBeatVolUI(this.ui);
    updateNoiseVolUI(this.ui);

    setToggleButton(this.ui.sweepBtn, state.autoSweep, 'Auto Sweep: ON', 'Auto Sweep: OFF');
    setToggleButton(this.ui.binauralBtn, state.binaural, 'Binaural: ON', 'Binaural: OFF');

    setTimerBadge(this.ui, 'READY', { active: false, ending: false });
    this.visualizer.renderStatic();
  }

  async togglePlay() {
    if (this._transitioning) return;

    this._transitioning = true;
    this.ui.startBtn.disabled = true;

    try {
      if (!state.isPlaying) await this._startSession();
      else this._stopSession();
    } catch (error) {
      console.error('Unable to change audio session state:', error);
      this.timer.stop();
      try { this.engine.stop(); } catch (_) {}
      try { this.visualizer.stop(); } catch (_) {}
      state.isPlaying = false;
      this.ui.startBtn.innerHTML = '<span>Start Session</span>';
      this.ui.startBtn.classList.remove('playing');
      setTimerBadge(this.ui, 'AUDIO ERROR', { active: false, ending: true });
    } finally {
      this.ui.startBtn.disabled = false;
      this._transitioning = false;
    }
  }

  async _startSession() {
    const ui = this.ui;

    const master = Number(ui.masterSlider.value);
    const beatVol = Number(ui.beatVolSlider.value);
    const noiseVol = Number(ui.noiseVolSlider.value);
    const noiseColor = Number(ui.noiseColorSlider.value);
    const carrierTone = Number(ui.toneSlider.value);
    const beatHz = Number(ui.freqSlider.value);
    const binaural = state.binaural;

    const started = await this.engine.start({
      master,
      noiseVol,
      noiseColor,
      carrierTone,
      beatHz,
      binaural,
      beatVol,
    });
    if (!started) return;

    state.isPlaying = true;

    ui.startBtn.innerHTML = '<span>Stop Session</span>';
    ui.startBtn.classList.add('playing');

    const timerMins = parseInt(ui.timerSlider.value, 10);
    if (!Number.isFinite(timerMins) || timerMins <= 0) {
      setTimerBadge(ui, '∞ INFINITE', { active: true, ending: false });
    }

    this.visualizer.start(this.engine.getAnalyser());

    const timerResult = this.timer.start(ui.timerSlider.value, {
      onTick: ({ remaining, total }) => {
        const m = Math.floor(remaining / 60);
        const s = remaining % 60;
        setTimerBadge(ui, `${m}:${String(s).padStart(2, '0')}`, {
          active: true,
          ending: remaining <= AUDIO.TIMER_WARNING_SECONDS,
        });

        // The audio engine is the source of truth for an active sweep.
        // This keeps UI and audible frequency synchronized.
        if (state.autoSweep && total > 0 && !state.isUserInteracting) {
          const currentBeat = this.engine.getCurrentBeatFrequency();
          updateBrainwaveUI(ui, currentBeat);
          ui.freqSlider.value = String(currentBeat);
        }
      },
      onEnd: () => this.togglePlay(),
    });

    if (timerResult.mode === 'timed') this._rescheduleAutoSweep();
  }

  _stopSession() {
    this.timer.stop();
    this.engine.stop();

    state.isPlaying = false;
    this.ui.startBtn.innerHTML = '<span>Start Session</span>';
    this.ui.startBtn.classList.remove('playing');

    setTimerBadge(this.ui, 'READY', { active: false, ending: false });

    this.visualizer.stop();
    this.visualizer.renderStatic();
  }

  applyPreset(key, btnEl) {
    const p = PRESETS[key];
    if (!p) return;

    const ui = this.ui;
    ui.freqSlider.value = String(p.freq);
    ui.toneSlider.value = String(p.tone);
    ui.noiseVolSlider.value = String(p.noiseVol ?? 0);
    ui.noiseColorSlider.value = String(p.noiseColor ?? 1);

    if (p.beatVol != null && ui.beatVolSlider) {
      ui.beatVolSlider.value = String(p.beatVol);
    }

    updateBrainwaveUI(ui, p.freq);
    updateToneUI(ui, p.tone);
    updateNoiseVolUI(ui);
    updateNoiseColorUI(ui);
    updateBeatVolUI(ui);

    ui.presetBtns.forEach((b) => b.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');

    if (state.isPlaying) {
      this.engine.setCarrierTone(p.tone);
      this.engine.setBeatFrequency(p.freq);
      this.engine.setNoiseVolume(p.noiseVol ?? 0);
      this.engine.setNoiseColor(p.noiseColor ?? 1);
      if (p.beatVol != null) this.engine.setBeatVolume(p.beatVol);
      this._rescheduleAutoSweep();
    }
  }

  setUserInteracting(v) {
    state.isUserInteracting = Boolean(v);
  }

  onFreqChange(val) {
    updateBrainwaveUI(this.ui, val);
    if (state.isPlaying) {
      this.engine.setBeatFrequency(val);
      this._rescheduleAutoSweep();
    }
    this.ui.presetBtns.forEach((b) => b.classList.remove('active'));
  }

  onToneChange(val) {
    updateToneUI(this.ui, val);
    if (state.isPlaying) {
      this.engine.setCarrierTone(val);
      this._rescheduleAutoSweep();
    }
  }

  onNoiseColorChange(val) {
    updateNoiseColorUI(this.ui);
    if (state.isPlaying) this.engine.setNoiseColor(val);
  }

  onMasterChange(val) {
    updateMasterUI(this.ui);
    if (state.isPlaying) this.engine.setMasterVolume(val);
  }

  onBeatVolChange(val) {
    updateBeatVolUI(this.ui);
    if (state.isPlaying) this.engine.setBeatVolume(val);
  }

  onNoiseVolChange(val) {
    updateNoiseVolUI(this.ui);
    if (state.isPlaying) this.engine.setNoiseVolume(val);
  }

  toggleAutoSweep() {
    state.autoSweep = !state.autoSweep;
    setToggleButton(this.ui.sweepBtn, state.autoSweep, 'Auto Sweep: ON', 'Auto Sweep: OFF');

    if (!state.isPlaying) return;

    if (state.autoSweep) {
      this._rescheduleAutoSweep();
    } else {
      const currentBeat = this.engine.cancelBeatRamp();
      if (Number.isFinite(currentBeat)) {
        this.ui.freqSlider.value = String(currentBeat);
        updateBrainwaveUI(this.ui, currentBeat);
      }
    }
  }

  toggleBinaural() {
    state.binaural = !state.binaural;
    setToggleButton(this.ui.binauralBtn, state.binaural, 'Binaural: ON', 'Binaural: OFF');

    if (state.isPlaying) {
      this.engine.setBinauralMode(state.binaural);
      this._rescheduleAutoSweep();
    }
  }

  _rescheduleAutoSweep() {
    if (!state.isPlaying || !state.autoSweep || !state.binaural) return false;

    const snapshot = this.timer.getSnapshot();
    if (snapshot.mode !== 'timed' || snapshot.remaining <= 0) return false;

    const currentBeat = this.engine.getCurrentBeatFrequency();
    if (!Number.isFinite(currentBeat) || currentBeat <= 1) return false;

    return this.engine.rampBeatTo(1, snapshot.remaining);
  }
}
