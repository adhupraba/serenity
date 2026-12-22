# Serenity

Serenity is a quiet collection of calm places to linger in: a lantern-lit harbor hub and five
procedural 3D stops — **Stillwater**, **Cloudfield**, **Hush**, **The Quiet Garden**, and
**Silent Ink** — each with gentle pointer micro-interactions, looped music with procedural
fallbacks, breathing and drift-off rituals, and soft mist transitions between places.

Nothing here needs doing.

## Quick start

Serve the repository root with any static HTTP server, then open
<http://localhost:8080/>:

```sh
python3 -m http.server 8080
# or
npm run serve
```

A static server is required because the app is made of native ES modules (`<script type="module">`
and dynamic `import()`); browsers refuse to load module scripts from `file://` URLs. There is no
build step — `npm install` is not needed and there are no runtime dependencies to install.

## No build, no dependencies

- **Raw HTML, CSS, and vanilla ES2022 modules.** No framework, bundler, TypeScript, preprocessor,
  or npm runtime dependency.
- **three.js r170 is vendored** at `vendor/three/three.module.min.js` and mapped to the bare
  `"three"` specifier through an import map in `index.html`.
- **All 3D is procedural code** — no imported models, textures, or runtime image assets.
- **Everything is same-origin.** Fonts are self-hosted, audio files are local, and the page makes no
  network request to any external origin.
- One `index.html`, one persistent Three.js renderer (`js/stage.js`), one Web Audio engine
  (`js/audio/engine.js`), and hash routing (`#/` for the hub, `#/<stopId>` for a stop).

## Project structure

```
serenity/
├── index.html                  # the only page: DOM skeleton, import map, module entry
├── README.md                   # this file
├── CREDITS.md                  # music, font, and three.js licenses + sources
├── package.json                # scripts only (serve/test/smoke/test:gesture); no dependencies
├── css/
│   ├── base.css                # reset, design tokens, typography, a11y helpers, gradients
│   ├── hub.css                 # hub title, stop chips, footer
│   ├── hud.css                 # top bar, stop HUD, intro card, popovers, help
│   ├── rituals.css             # breathing halo, drift-off menu/status, sleep dim
│   └── veil.css                # mist transition veil + reduced-motion variants
├── js/
│   ├── main.js                 # bootstrap: stage, router, UI, audio, rituals, shortcuts
│   ├── router.js               # hash routing (hub + stops, unknown hash -> hub)
│   ├── stage.js                # renderer, resize, rAF loop, pointer/wheel input, visibility
│   ├── quality.js              # device tier + adaptive quality controller
│   ├── transition.js           # single-flight mist-veil scene swap
│   ├── prefs.js                # localStorage preferences (serenity.sound, serenity.motion)
│   ├── ui/
│   │   ├── hud.js              # top bar, stop HUD, intro card, help, idle dim
│   │   ├── hubUI.js            # stop chips built from the manifest, hover label
│   │   ├── rituals.js          # breathing guide + drift-off timer + sleep state
│   │   └── drift-state.js      # pure drift timer helpers
│   ├── audio/
│   │   ├── engine.js           # Web Audio: unlock, gapless loop, crossfade, mute, fallback
│   │   └── beds.js             # procedural fallback ambient beds
│   ├── util/
│   │   ├── math.js             # clamp, damp, seeded RNG, easing
│   │   ├── shaders.js          # shared GLSL noise/fbm helpers
│   │   ├── dom.js              # small DOM helpers
│   │   └── day-time.js         # local-hour time-of-day mapping
│   └── scenes/
│       ├── manifest.js         # ordered stop registry: titles, lines, colors, audio, modules
│       ├── hub.js              # hub scene ("The Harbor": lanterns on still water)
│       ├── hub-layout.js       # pure lantern-slot layout math
│       ├── stillwater.js       # Stillwater scene
│       ├── cloudfield.js       # Cloudfield scene
│       ├── hush.js             # Hush scene
│       ├── quietgarden.js      # The Quiet Garden scene
│       └── silentink.js        # Silent Ink scene
├── audio/                      # one looped track per stop (<stopId>.mp3)
├── fonts/                      # self-hosted Instrument Serif + DM Sans (woff2 + OFL texts)
├── vendor/three/               # vendored three.js r170 module build + LICENSE + VERSION
├── tests/
│   ├── unit/                   # Node built-in test runner unit tests
│   └── browser/                # dependency-free headless-Chrome (CDP) harness, probe, acceptance
└── docs/superpowers/           # design spec and implementation plan
```

## How to add a new stop

Stops are data plus one module. The hub (its lanterns and stop chips), `Next` links, title, hash
route, and HUD are all driven from `js/scenes/manifest.js`, so no shell changes are needed.

1. **Create `js/scenes/<id>.js`** — default-export a `createScene(env)` factory that follows the
   scene contract in the spec:
   [`docs/superpowers/specs/2026-12-21-serenity-design.md`](docs/superpowers/specs/2026-12-21-serenity-design.md)
   §7.3 (contract) and §7.17 (the Breeze micro-interaction principle: proximity, motion wake, and
   press layers that always settle home). It should return `scene`, `camera`, `enter()`,
   `update(dt, elapsed)`, `resize(w, h, dpr, quality)`, `pointerMove()`, `pointerPress()`,
   optional `pointerLeave()` / `wheel()` / `setQuality()` / `setReducedMotion()`,
   `diagnostics()`, `dispose()`, and `palette`. Import `three` as `'three'`; scenes never touch the
   renderer size, rAF loop, AudioContext, or DOM outside their module.
2. **Add a manifest entry** to `STOPS` in `js/scenes/manifest.js`, with:
   - `id` (used in the route `#/<id>`, module filename, track filename, and diagnostics)
   - `title` and `line` (chip label, intro card, stop HUD, document title)
   - `hue` (hex) and `veil: [fromColor, toColor]` (hex pair for the HUD accent and mist veil)
   - `timeOfDay` (`true` only if the scene wants `dawn|day|dusk|night` from the local hour)
   - `module: './<id>.js'` (resolved relative to `js/scenes/manifest.js`)
   - `bed`: one of the procedural fallback beds (`pond`, `air`, `ember`, `wind`, `bell`)
   - `audio`: `{ src: './audio/<id>.mp3', title, artist, license, source }` — for a bed-only stop
     either keep this object with all four credit fields set to `null`
     (`audio: { src: './audio/<id>.mp3', title: null, artist: null, license: null, source: null }`)
     or set `audio: null`; both are accepted (spec §7.10)
3. **Add the track and its credits** — place the looped audio file at `audio/<id>.mp3` and record
   title, artist, license, and source URL in `CREDITS.md` (required for CC BY tracks). It also
   appears in the Help panel automatically. If no track is available, use one of the bed-only
   `audio` shapes above and the procedural bed plays instead.
4. **Optional: add or reuse a bed** — reuse an existing bed name, or add a new one to `BED_NAMES`
   and `createBed` in `js/audio/beds.js`.
5. Refresh `/#/`. A new lantern appears in the hub, a new chip appears in the stop list, and the
   new stop is reachable by click/tap, hash, or digit shortcut (`1`–`9` in manifest order).

Stop order in `STOPS` is the manifest order used for hub lanterns, digit shortcuts, and `Next`
wrapping. Note that `tests/unit/manifest.test.mjs` pins the five launch stops in exact order,
`tests/unit/audio-files.test.mjs` checks each bundled track's file and credits, and
`tests/unit/shell.test.mjs` checks the DOM shell — update those test expectations when adding a
stop. If more than six stops exist, `hub-layout.js` wraps lanterns onto a second row automatically.

## Controls & shortcuts

**Pointer / touch**
- Move the pointer (or drag on touch) to wake and stir the scene. Every stop reacts to proximity
  and motion; reactions settle back home when you rest or leave.
- **Press or tap** (released within 10 CSS px of where it started) for the local press response:
  water ripples, cloud pulse, ember burst or shooting star, sand swirl or stone chime, ink bloom.
  A drag longer than 10 px is wake only — it never fires a press or navigates.
- **Wheel / trackpad** (fine pointers only) gently moves the camera in the stops. Touch and pen get
  each stop's default composition and all pointer wake/press interactions.
- On the hub, click/tap a stop chip or a lantern to enter that stop.

**Keyboard**
- `Tab` / `Shift+Tab` move through controls; hub chips are real links, stop controls are real
  buttons/links with visible focus rings. Entering a stop moves focus to `#stop-title`.
- `Esc` closes an open popover (Help, Drift off) and returns focus to its button; otherwise it
  returns you to the hub from a stop.
- `M` toggles sound on/off.
- `B` toggles the breathing guide on a stop.
- `?` opens/closes the Help panel (shortcuts, Calm-motion switch, credits, about).
- `1`–`9` on the hub chooses that stop from manifest order.
- The `← Serenity` brand link and `Next · <stop>` link (wraps from the last stop to the first) are
  regular links.

**HUD & rituals**
- Top bar: brand/back link, sound pill (`Sound on` / `Sound off` / `Tap for sound`), and `?` Help.
- Intro card fades in on entering a stop; the persistent title/line sits bottom-left.
- Ritual bar: `Breathe`, `Drift off` (Off / 5 / 10 / 15 / 30 min countdown, fades audio and slows the
  scene in the last minute, tap/key wakes it, leaving the stop cancels it), and `Next · <stop>`.
- Browser Back/Forward work; unknown hashes such as `#/nope` fall back to `#/`.

## Accessibility & reduced motion

- Semantic landmarks (`header`, `main`, `section`, `nav`) and real interactive elements; the
  canvas is `aria-hidden="true"` and purely atmospheric.
- On entering a stop, `document.title` updates and focus moves to `#stop-title`; `#live` is an
  `aria-live="polite"` region announcing stop entries, returns, ritual changes, and sound/calm
  toggles.
- Visible `:focus-visible` rings, HUD idle-dim never reduces a focused control below usable
  contrast, and popovers close on `Esc` (and outside click) and restore focus to their trigger.
- **Reduced motion** applies when the OS `prefers-reduced-motion: reduce` matches, or when the
  **Calm motion** switch in Help is on (persisted in `localStorage` as `serenity.motion = 'calm'`).
  In reduced motion: transitions are short plain fades, camera drift/parallax/sway/wheel moves are
  off, ambient life runs at roughly half amplitude/speed, particle auto-motion is cut to ≤ 25% and
  slowed, pointer proximity/wake is reduced to faint brightness/opacity, press responses remain but
  smaller, and the breathing halo stays static with a cycling caption.
- **Sound** defaults on; nothing plays until your first pointer or key gesture. Touch input is
  handled on tap release (`pointerup`/`touchend`/`click`), where mobile browsers grant audio
  activation — tapping a hub stop or the "Tap for sound" pill starts its music immediately. On a
  deep-linked stop the pill reads "Tap for sound"; tapping it (or pressing `M`) unlocks audio and
  keeps sound on. On iOS 17+ the app declares a playback audio session so the hardware ring/silent
  switch does not mute the music. The preference is persisted in `localStorage` as
  `serenity.sound = 'on'|'off'`.

## Audio & credits

- Web Audio API only. Tracks load from local files in `audio/<id>.mp3`, are decoded with
  `decodeAudioData`, and loop gaplessly with `AudioBufferSourceNode.loop = true`; stops crossfade
  over 2.4 s.
- If a track is missing, slow, or fails to decode, a procedurally synthesized bed (`pond`, `air`,
  `ember`, `wind`, `bell` in `js/audio/beds.js`) starts at ~1.2 s after the swap and fades in over
  ~1.5 s so a stop is never silent; a late-arriving track replaces the bed only if it arrives
  within the next ~1.2 s window.
- Only a small bounded cache of decoded tracks is kept in memory (roughly the current and previous
  track); revisiting an earlier stop re-fetches and re-decodes its local MP3.
- Sound off fades the master output to silence; hidden tabs suspend the AudioContext and pause the
  drift countdown until you return.
- Full music, font, and three.js licenses and source URLs are in [`CREDITS.md`](CREDITS.md). The
  Help panel lists the currently bundled tracks and links to `CREDITS.md`.

## Testing

```sh
# Unit tests (Node built-in test runner; all tests should pass)
node --test tests/unit/
npm test

# One headless-Chrome browser check (system Chrome + SwiftShader)
node tests/browser/run.mjs --path "/" \
  --wait-for "window.__serenity && window.__serenity.state === 'idle'" \
  --eval "window.__serenity.diagnostics()" \
  --out /tmp/opencode/screenshots/hub.png

# Full browser acceptance suite (sequential; writes JSON report and screenshots)
node tests/browser/acceptance.mjs --report /tmp/opencode/acceptance.json

# Audio unlock with REAL trusted gestures and the default autoplay policy
# (mobile touch tap, deep-link pill tap, desktop mouse click)
node tests/browser/gesture-unlock.mjs   # or: npm run test:gesture
```

The browser harness is dependency-free (CDP over Node's built-in `WebSocket`/`fetch`, so it
requires Node 22+; tested on newer Node) and uses `/usr/bin/google-chrome` by default (override with
`SERENITY_CHROME`). Reports and screenshots go under `/tmp/opencode/` and are never committed. See
[`tests/browser/README.md`](tests/browser/README.md) for harness flags and the scene probe page.
`npm run smoke` runs the default one-shot check.

The acceptance suite covers hub load, direct load and pointer interaction (press, sweep, wheel,
drag-vs-press) for every stop, hub-to-stop transitions without reload, `Next` wrapping, history
back/forward and `Esc`, unknown hashes, rapid overlapping switches, keyboard flow and shortcuts,
reduced-motion emulation and the live Calm-motion toggle, audio unlock/toggle and per-stop track
playback, hidden-tab suspension and drift pause/resume, mobile 390×844 layout and touch
drag/tap/multi-touch behavior, and the no-WebGL gradient fallback.

## Browser support

Targets current evergreen browsers with support for ES2022 modules and import maps, WebGL2, the
Web Audio API, CSS custom properties/`:focus-visible`, and the HTML Popover API — e.g. recent
Chrome/Edge, Firefox 125+, and Safari 17+. JavaScript is required. If WebGL2 cannot start, the app
sets `data-webgl="off"`, hides the canvas (`body[data-webgl="off"] #stage`), paints a soft per-stop
gradient instead that drifts very slowly unless reduced/calm motion is active, notes this in the
Help panel ("visual scenes are resting — your browser couldn't start WebGL."), and keeps routing,
HUD hover labels, rituals, shortcuts, and audio working.

## Debug API

While running, `window.__serenity` exposes a small diagnostics surface for tests and inspection:

```js
window.__serenity.state       // 'loading' | 'transitioning' | 'idle'
window.__serenity.route       // 'hub' | '<stopId>'
window.__serenity.sceneId     // active scene id ('hub' | '<stopId>')
window.__serenity.scene       // active scene handle (or null in no-WebGL fallback)
window.__serenity.bootId      // random id per page load (changes on reload)
window.__serenity.rituals.skipDriftTo(ms) // test helper: jump the drift countdown
window.__serenity.diagnostics()
// { view, webgl, quality, dpr, coarsePointer, reducedMotion, calmMotion,
//   timeScale, state, route, sceneId, bootId, scene, audio, hud: { sound },
//   rituals, hovered, errors }
```

`scene` is the active scene's own `diagnostics()` snapshot (pointer counters, scene-specific effect
counters such as `rings`, `pulses`, `emberBursts`, `rakeDistance`, `blooms`). `audio` reports
`{ supported, unlocked, enabled, context, mode: 'track'|'bed'|'off', stopId, sleeping }`, and
`rituals` reports `{ breathing, driftMinutes, remainingMs, sleeping, fading, menuOpen }`. Append
`?quality=0|1|2` to the URL to force a quality tier.

## Known limitations

- **Wheel camera movement is fine-pointer only.** Touch/pen users do not get wheel camera moves by
  design (so drag-wake never competes with a gesture); every stop is composed to look complete at
  its default camera position.
- **Tracks are local files loaded per stop.** Each stop fetches its own MP3 from `audio/` on
  demand (no streaming, playlist, or external media). Missing or undecodable tracks fall back to
  the procedural bed.
- **No backend.** There are no accounts, sync, analytics, or server-side features; only the two
  sound/calm-motion preferences are stored locally in `localStorage`.
- **No build tooling or package dependencies.** three.js is vendored and pinned at r170; adding a
  stop is source-only (module + manifest entry + audio/credits).
- **3D scenes need WebGL2.** Without it, the gradient fallback keeps the site usable but the
  canvas scenes are unavailable.
