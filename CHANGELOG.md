# Changelog

All notable changes to NeuroDrift are documented here.

## [3.3.1] - 2026-09-20

### Fixed

- Prevented a delayed Stop cleanup from terminating oscillators created by a fast restart.
- Serialized concurrent audio-engine initialization so callers share one initialization operation.
- Made Auto Sweep activation and cancellation effective during an already-running timed session.
- Kept the displayed beat frequency aligned with the currently scheduled audible beat during sweep operations.
- Changed session timing to use a real deadline instead of counting `setInterval` callbacks, avoiding timer drift when browser callbacks are delayed or throttled.
- Improved startup/lifecycle handling so repeated or rapid user actions do not create overlapping audio sessions.

### Improved

- Reused the visualizer sample buffer instead of reallocating it every animation frame.
- Added automated regression tests for audio lifecycle, concurrent initialization, runtime Auto Sweep behavior, sweep cancellation, and deadline-based session timing.
- Added syntax checks and automated tests to the GitHub Pages workflow before production build/deploy.
- Upgraded the build toolchain from Vite 5.4.21 to Vite 8.3.0 (Rolldown-based build pipeline).
- Updated the dependency lockfile after the toolchain upgrade.

### Verified

The 3.3.1 candidate was validated on Windows before release:

- `npm audit`: 0 vulnerabilities
- `npm audit --omit=dev`: 0 vulnerabilities
- `npm test`: 6/6 passing
- `npm run check`: passing
- `npm run build`: passing
- 10/10 development-browser smoke tests: passing
- production-preview smoke test: passing

### Documented behavior

- Session duration is captured at Start. Changing `Session Time` during an active session intentionally applies to the next session rather than modifying the current deadline.
