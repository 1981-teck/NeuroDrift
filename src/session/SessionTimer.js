import { AUDIO } from '../config/constants.js';

export class SessionTimer {
  constructor({
    now = () => globalThis.performance?.now?.() ?? Date.now(),
    setIntervalFn = (fn, ms) => globalThis.setInterval(fn, ms),
    clearIntervalFn = (id) => globalThis.clearInterval(id),
  } = {}) {
    this._now = now;
    this._setInterval = setIntervalFn;
    this._clearInterval = clearIntervalFn;

    this._interval = null;
    this._mode = 'idle';
    this._totalSecs = 0;
    this._startedAtMs = 0;
    this._deadlineMs = 0;
  }

  stop() {
    if (this._interval !== null) {
      this._clearInterval(this._interval);
      this._interval = null;
    }
    this._mode = 'idle';
    this._totalSecs = 0;
    this._startedAtMs = 0;
    this._deadlineMs = 0;
  }

  getSnapshot() {
    if (this._mode !== 'timed') {
      return {
        mode: this._mode,
        active: this._mode === 'infinite',
        totalSecs: 0,
        elapsed: 0,
        remaining: 0,
      };
    }

    const nowMs = this._now();
    const elapsedMs = Math.max(0, nowMs - this._startedAtMs);
    const remainingMs = Math.max(0, this._deadlineMs - nowMs);

    return {
      mode: 'timed',
      active: remainingMs > 0,
      totalSecs: this._totalSecs,
      elapsed: Math.min(this._totalSecs, Math.floor(elapsedMs / 1000)),
      remaining: Math.min(this._totalSecs, Math.ceil(remainingMs / 1000)),
    };
  }

  start(minutes, { onTick, onEnding, onEnd } = {}) {
    this.stop();

    const mins = parseInt(minutes, 10);
    if (!Number.isFinite(mins) || mins <= 0) {
      this._mode = 'infinite';
      return { mode: 'infinite' };
    }

    this._mode = 'timed';
    this._totalSecs = mins * 60;
    this._startedAtMs = this._now();
    this._deadlineMs = this._startedAtMs + (this._totalSecs * 1000);

    let ended = false;

    const tick = () => {
      if (ended || this._mode !== 'timed') return;

      const snapshot = this.getSnapshot();
      onTick?.({
        remaining: snapshot.remaining,
        total: snapshot.totalSecs,
        elapsed: snapshot.elapsed,
      });

      if (snapshot.remaining <= AUDIO.TIMER_WARNING_SECONDS) {
        onEnding?.({ remaining: snapshot.remaining });
      }

      if (snapshot.remaining <= 0) {
        ended = true;
        this.stop();
        onEnd?.();
      }
    };

    // Render the real initial duration immediately instead of waiting one second.
    tick();
    this._interval = this._setInterval(tick, 1000);

    return { mode: 'timed', totalSecs: this._totalSecs };
  }
}
