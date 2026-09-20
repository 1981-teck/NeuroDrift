[![NeuroDrift](https://img.shields.io/badge/Launch-Live%20App-brightgreen)](https://1981-teck.github.io/NeuroDrift)
# NeuroDrift Ultimate (Browser)

NeuroDrift is a browser-based Web Audio application for binaural beats and continuously morphable noise (White → Pink).

Current release: **3.3.1**

## Features

- Brainwave Frequency control
- Carrier Tone control
- Noise Color control (White → Pink)
- Master Volume control
- Noise Volume control
- Session Time control
- Auto Sweep to 1 Hz across a timed session
- Binaural Mode toggle
- Sleep / Meditate / Focus presets
- Realtime visualizer

## Session behavior

`Session Time` is captured when a session starts. Changing the control while a session is already running does **not** alter the active session deadline; the new value applies to the next session after Stop/Start.

Auto Sweep is meaningful for timed sessions. It can be enabled or disabled while a timed session is running, and the audio ramp is updated accordingly.

## Development

Requirements: a Node.js version supported by Vite 8.

```bash
npm ci
npm run dev
```

## Verification

Run the automated tests and syntax checks before building:

```bash
npm test
npm run check
npm run build
```

For dependency auditing:

```bash
npm audit
npm audit --omit=dev
```

Release 3.3.1 was validated with:

- 6/6 automated tests passing
- syntax checks passing
- production build passing
- 0 vulnerabilities reported by `npm audit`
- 0 runtime vulnerabilities reported by `npm audit --omit=dev`
- development-browser smoke tests passing
- production-preview smoke tests passing

See [CHANGELOG.md](CHANGELOG.md) for release details.

## Build / production preview

```bash
npm run build
npm run preview
```

## GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions**, then push to `main`.

The Pages workflow installs dependencies with `npm ci`, runs the automated tests and syntax checks, builds the production bundle, and deploys only after those gates pass.

## License

NeuroDrift is released under the [MIT License](LICENSE).
