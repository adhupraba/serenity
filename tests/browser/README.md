# Headless-Chrome browser checks
Dependency-free CDP harness using Node's global `WebSocket`/`fetch` (Node 22+) and system Chrome
(`/usr/bin/google-chrome`, override with `SERENITY_CHROME`). Profiles and screenshots
go under `/tmp/opencode/` (never in the repo).

## Run a check

```sh
node tests/browser/run.mjs --path "/" --eval "document.title" \
  --eval "(() => { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); })()" \
  --out /tmp/opencode/screenshots/x.png
```

JSON report goes to stdout, a one-line summary to stderr; exit 1 when `ok` is false.
`runCheck(options)` is exported from `run.mjs` (no side effects on import).
Flags: `--path "/"`, `--out <png>`, `--width 1440`, `--height 900`, `--wait-ms 1200`,
`--wait-for "<js expr>"` (polled every 100 ms), `--timeout-ms 15000`, `--eval "<js expr>"`
(repeatable, awaited in order), `--autoplay-ok`, `--reduced-motion`, `--mobile` (390x844,
DPR 2, touch emulation), `--no-webgl`, `--report <path>`. Desktop runs use CDP
`Emulation.setDeviceMetricsOverride` (DPR 1) so viewport/screenshots are exactly `--width` × `--height`.
Report shape: `{ ok, path, url, title, evals, errors, consoleErrors, failedRequests,
screenshot }`. `ok` is false on page exceptions, `console.error`, non-network `Log`
errors, failed or timed-out `--eval`, timed-out `--wait-for`, or screenshot failure.
HTTP failures go only into `failedRequests` (`{ url, status? }`) and do not fail `ok`.

## Audio unlock with real gestures

`node tests/browser/gesture-unlock.mjs [--report <path>]` uses **trusted** CDP input
(`Input.dispatchTouchEvent` under mobile emulation and `Input.dispatchMouseEvent`) with the
default autoplay policy (not `--autoplay-ok`): it must unlock and start a `track` stop from (1) a
mobile touch tap on a hub chip, (2) a mobile touch tap on the "Tap for sound" pill on a
deep-linked stop, and (3) a desktop mouse click on a hub chip. This catches activation-timing
regressions (touch `pointerdown` fires before user activation; `pointerup`/`touchend`/`click`
grant it) that the acceptance suite — which runs with `--autoplay-ok` — cannot see.

## Scene probe
`tests/browser/probe.html?scene=stillwater&tod=dusk&quality=2&reduced=1&coarse=1`
(`scene` defaults to `hub`; `tod` is `dawn|day|dusk|night`; `quality` 0–2). Mounts one
scene with a real `THREE.WebGLRenderer`; exposes
`window.__probe = { ready, errors, scene, diagnostics(), picked }`. `diagnostics()`
returns `{ scene, width, height, frames, drawCalls, triangles, sfxCount, lastSfx,
picked, hovered, ...scene.diagnostics() }`.

## Chrome flags

Headless WebGL2 is true with `--headless=new --no-sandbox --disable-dev-shm-usage
--hide-scrollbars --mute-audio --use-gl=angle --use-angle=swiftshader --enable-webgl
--enable-unsafe-swiftshader --ignore-gpu-blocklist --window-size=W,H
--user-data-dir=/tmp/opencode/chrome-profile-* --remote-debugging-port=0` (plus
`--no-first-run --no-default-browser-check`). `--use-gl=angle` made SwiftShader WebGL2 available.
