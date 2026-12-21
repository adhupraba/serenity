# Serenity MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Serenity — a no-build, vanilla HTML/CSS/JS + Three.js sanctuary with a lantern-harbor hub and five procedural 3D stops (Stillwater, Cloudfield, Hush, The Quiet Garden, Silent Ink), each with pointer micro-interactions, looped Web Audio music with procedural fallbacks, and continuous mist transitions.

**Architecture:** One `index.html` keeps a single Three.js renderer (`js/stage.js`) and one Web Audio engine (`js/audio/engine.js`) alive. A hash router (`js/router.js`) resolves `#/` and `#/<stopId>`; `js/transition.js` runs a mist-veil scene swap while `js/main.js` coordinates UI, audio and rAF. Stops are ES modules registered in `js/scenes/manifest.js` following one scene contract.

**Tech Stack:** HTML5, CSS custom properties, vanilla ES2022 modules, vendored three.js r170 (`three.module.min.js`), Web Audio API, Node built-in test runner (`node --test`) and a dependency-free headless-Chrome (CDP) harness using system `/usr/bin/google-chrome`.

**Spec:** `docs/superpowers/specs/2026-12-21-serenity-design.md` — read it; it is the authority. This plan argues from it.

## Global Constraints

- Raw HTML/CSS/vanilla JS ES2022 modules only. No framework, bundler, TypeScript, CSS preprocessor or npm runtime dependency. three.js **r170** is vendored at `vendor/three/three.module.min.js` (self-contained, 691,648 bytes at time of writing) and mapped as bare `"three"` through an import map. No three addons/examples.
- All 3D is procedural code (no Blender, no glTF/OBJ/downloaded models, no runtime image/network assets). Everything is same-origin/local; no runtime request leaves the origin.
- Stop ids, in manifest order: `stillwater`, `cloudfield`, `hush`, `quietgarden`, `silentink`. Routes: `#/` (hub) and `#/<stopId>`. Unknown hash → hub (replacing hash with `#/`).
- Audio: Web Audio API only; tracks loop gaplessly via `fetch` → `decodeAudioData` → `AudioBufferSourceNode.loop = true`; **nothing plays before a user gesture**. Prefs keys: `serenity.sound` (`'on'|'off'`, default `'on'`), `serenity.motion` (`'auto'|'calm'`, default `'auto'`, i.e. calm-motion off). Procedural fallback beds: `pond`, `air`, `ember`, `wind`, `bell`.
- Fonts self-hosted: **Instrument Serif** (display) and **DM Sans** (UI sans), woff2 + OFL license files in `fonts/`. No font CDN.
- Scene contract (spec §7.3, as revised): `createScene(env)` returns `{ scene, camera, enter(), update(dt, elapsed), resize(w,h,dpr,quality), setQuality?(q), setReducedMotion?(b), pointerMove(nx,ny,vx,vy), pointerPress(nx,ny), pointerLeave?(), wheel?(delta,nx,ny), diagnostics(), dispose(), palette, portalPosition?(id), setHovered?(id), getHovered?() }`.
  - `env = { width, height, dpr, quality, coarsePointer, rng, timeOfDay, isReducedMotion(), getTimeScale(), sfx(name) }`.
  - Scenes `import * as THREE from 'three'`, helpers from `../util/math.js` and `../util/shaders.js`. Scenes never touch the renderer size, rAF loop, AudioContext, or DOM outside their module.
- Visual rules: low saturation, low contrast, soft edges, no neon/pure white/pure black. Every visible element class reacts to the pointer (spec §7.17): proximity, motion wake, and press layers, always settling home; amplitudes small and slow.
- Pointer rules: `pointerPress` fires on **release within 10 CSS px** of press start (drag = wake only, no press, no navigation). `wheel` is forwarded only when `coarsePointer === false`. Touch/pen gets the default camera composition; scenes must look complete without wheel.
- Reduced motion (spec §7.14): no camera drift/bob/parallax/sway/wheel move; ambient life ≈ half amplitude/speed; particle auto-motion ≤ 25% count and slow; wake/proximity reduced to faint brightness/opacity; press responses kept but smaller; transitions 350 ms plain fade; breathing halo static with cycling caption.
- Performance budgets (spec §8): 60 fps target, ≤ ~150 draw calls per scene at tier 2, DPR caps 2 / 1.5 / 1 for tiers 2 / 1 / 0, no per-frame allocations in `update()`, full `dispose()`. Quality tiers never rise within a session.
- Accessibility (spec §7.14): landmarks, real `<button>`/`<a>`, visible `:focus-visible`, `aria-live` `#live` announcements, focus to `#stop-title` on enter, AA contrast on translucent scrims, popovers close on `Esc` and return focus.
- Zero console errors and zero page errors in browser checks; unit tests clean under `node --test tests/unit/`. Headless checks run with `node tests/browser/run.mjs ...` (system Chrome + SwiftShader; `--eval` expressions may return Promises and are awaited). Screenshots go under `/tmp/opencode/screenshots/` (never commit them).
- Every test command's `Expected:` output must be observed before a task is reported done.

## Review Focus

1. **Rapid / overlapping stop switches** (clicking two stops inside one transition, hash edited mid-veil): single-flight queue, exactly one scene alive, one veil, one audio source, no stuck `state: 'transitioning'` — pinned in Task 8 (`transition.js` queue tests) and Task 15 scenario `rapid-switches`.
2. **Press-and-drag misfires**: a drag > 10 px starting on water or on a hub lantern must NOT emit a press, chime or navigation; release within 10 px must — pinned in Task 4 (pointer logic in `stage.js`), Task 8 (`main.js` wiring) and Task 15 scenarios `stop-interaction-<id>` and `mobile-touch` (drag check).
3. **Unknown hash or failing scene module**: lands on hub with a calm notice, never a blank screen, no unhandled rejection — pinned in Task 2 router tests, Task 8 error path/`transition.test.mjs`, and Task 15 scenario `unknown-hash`.
4. **Missing, 404, slow or undecodable audio track**: procedural bed fades in within ~1.2 s, no silence, no unhandled rejection; real track replaces bed if it arrives before fade-in ends — pinned in Task 5 (`engine.js` race/fallback) and Task 15 scenario `audio-toggle-and-fallback`.
5. **Tab hidden during drift-off / any stop**: rAF pauses, audio context suspends, drift countdown pauses (not cancelled, not expired) and everything resumes on return — pinned in Task 4 visibility logic, Task 7 `rituals.js`, and Task 15 scenario `hidden-tab-pause`.

## Execution Model (controller notes, background only)

- Tasks 1–8 run sequentially on the integration branch (`serenity-mvp`). Tasks 9–14 are file-disjoint (five scene modules + music assets/manifest credits) and may run in parallel in isolated git worktrees cut from the Task 8 commit (`.worktrees/scene-<id>`, `.worktrees/music`), each on its own branch; merge them sequentially into the integration branch. Task 15 runs after all merges. Reviewers are read-only on the task diff.

---

### Task 1: Scaffold, vendored dependencies, fonts, and static shell

**Files:**
- Create: `index.html`, `package.json`, `js/main.js` (placeholder), `css/base.css`, `css/veil.css` (stub), `css/hub.css` (stub), `css/hud.css` (stub), `css/rituals.css` (stub)
- Create: `vendor/three/three.module.min.js`, `vendor/three/LICENSE`, `vendor/three/VERSION`
- Create: `fonts/instrument-serif-latin.woff2`, `fonts/dm-sans-latin.woff2`, `fonts/OFL-InstrumentSerif.txt`, `fonts/OFL-DMSans.txt`
- Test: `tests/unit/shell.test.mjs`

**Interfaces:**
- Produces: the canonical DOM ids every later task binds to, the `three` import map, the `--hue` / `--veil-a` / `--veil-b` CSS variables on `<body>`, `data-view`, `data-quality`, `data-webgl` body datasets, `#atmosphere`, `#sleep-dim`, `#veil`, `#stage` layers, and every HUD/ritual/help element listed below.

- [ ] **Step 1: Download and vendor three.js r170**
  - `curl -fsSL -o vendor/three/three.module.min.js https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js`
  - `curl -fsSL -o vendor/three/LICENSE https://raw.githubusercontent.com/mrdoob/three.js/r170/LICENSE`
  - `printf '0.170.0\n' > vendor/three/VERSION`
  - Verify: file > 600,000 bytes, contains `const t="170"`, contains no `from"./` or `from'./` import, and `grep -c WebGLRenderer` ≥ 1.

- [ ] **Step 2: Download and self-host the two fonts**
  - Fetch `https://fonts.googleapis.com/css2?family=Instrument+Serif&family=DM+Sans:wght@300..600&display=swap` with a Chrome UA to get the latin woff2 URLs; download to `fonts/instrument-serif-latin.woff2` and `fonts/dm-sans-latin.woff2` (if the DM Sans axis query fails, use `family=DM+Sans:wght@300;400;500` and pick the 400 latin file + document it).
  - Licenses: `https://raw.githubusercontent.com/google/fonts/main/ofl/instrumentserif/OFL.txt` → `fonts/OFL-InstrumentSerif.txt`; `.../ofl/dmsans/OFL.txt` → `fonts/OFL-DMSans.txt`.
  - Verify both woff2 files start with the bytes `wOF2` and are non-empty.

- [ ] **Step 3: Create `package.json`**

```json
{
  "name": "serenity",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "description": "A quiet collection of calm places to linger in.",
  "scripts": {
    "serve": "python3 -m http.server 8080",
    "test": "node --test tests/unit/",
    "smoke": "node tests/browser/run.mjs"
  }
}
```

No `dependencies`/`devDependencies` keys.

- [ ] **Step 4: Create `index.html`** with exactly this structure (attributes may be added, ids/roles must not change):

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Serenity — a place to linger</title>
  <meta name="description" content="Serenity — a quiet collection of calm places to linger in.">
  <meta name="theme-color" content="#0E1626">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='9' fill='%23F2C48D'/%3E%3C/svg%3E">
  <link rel="stylesheet" href="./css/base.css">
  <link rel="stylesheet" href="./css/veil.css">
  <link rel="stylesheet" href="./css/hub.css">
  <link rel="stylesheet" href="./css/rituals.css">
  <link rel="stylesheet" href="./css/hud.css">
  <script type="importmap">{ "imports": { "three": "./vendor/three/three.module.min.js" } }</script>
</head>
<body data-view="hub" data-quality="2" data-webgl="on">
  <canvas id="stage" aria-hidden="true"></canvas>
  <div id="atmosphere" aria-hidden="true"></div>
  <div id="sleep-dim" aria-hidden="true"></div>
  <div id="veil" aria-hidden="true"></div>

  <header id="hud-top">
    <a id="brand" href="#/">Serenity</a>
    <div class="hud-actions">
      <button id="sound-toggle" type="button" aria-pressed="true"><span class="sound-dot" aria-hidden="true"></span><span id="sound-label">Sound on</span></button>
      <button id="help-toggle" type="button" aria-haspopup="dialog" aria-controls="help" aria-label="Help and settings">?</button>
    </div>
  </header>

  <main id="hub">
    <h1 id="hub-title">Serenity</h1>
    <p class="tagline">a place to linger</p>
    <p id="hub-hint" class="hub-hint">choose a light</p>
    <nav class="stops" aria-label="Calming stops"><ul id="stop-list"></ul></nav>
    <div id="hub-label" hidden aria-hidden="true"><strong id="hub-label-title"></strong><span id="hub-label-line"></span></div>
  </main>

  <section id="stop-hud" aria-label="Current place" hidden>
    <div id="intro-card" hidden aria-hidden="true"><h2 id="intro-title"></h2><p id="intro-line"></p></div>
    <div class="stop-meta">
      <h1 id="stop-title" tabindex="-1"></h1>
      <p id="stop-line"></p>
    </div>
    <div id="ritual-bar" role="toolbar" aria-label="Rituals">
      <button id="breathe-toggle" type="button" aria-pressed="false">Breathe</button>
      <button id="drift-toggle" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="drift-menu">Drift off</button>
      <span id="drift-status" aria-hidden="true"></span>
      <a id="next-stop" href="#/">Next</a>
    </div>
  </section>

  <div id="drift-menu" popover="auto" role="dialog" aria-label="Drift off timer">
    <p class="menu-title">drift off after</p>
    <div class="menu-options" role="radiogroup" aria-label="Drift off after">
      <button type="button" role="radio" aria-checked="true" data-minutes="0">Off</button>
      <button type="button" role="radio" aria-checked="false" data-minutes="5">5 min</button>
      <button type="button" role="radio" aria-checked="false" data-minutes="10">10 min</button>
      <button type="button" role="radio" aria-checked="false" data-minutes="15">15 min</button>
      <button type="button" role="radio" aria-checked="false" data-minutes="30">30 min</button>
    </div>
  </div>

  <div id="breathe-halo" aria-hidden="true" hidden>
    <div class="halo-rings"><span class="halo-ring halo-ring-a"></span><span class="halo-ring halo-ring-b"></span><span class="halo-core"></span></div>
    <p id="breathe-caption">breathe in</p>
  </div>

  <div id="help" popover="auto" role="dialog" aria-labelledby="help-title">
    <div class="help-head"><h2 id="help-title">A little help</h2><button id="help-close" type="button" aria-label="Close help">×</button></div>
    <section aria-labelledby="help-keys-title">
      <h3 id="help-keys-title">Keys</h3>
      <dl class="keys">
        <div><dt>Esc</dt><dd>back to Serenity</dd></div>
        <div><dt>M</dt><dd>sound on / off</dd></div>
        <div><dt>B</dt><dd>breathe</dd></div>
        <div><dt>1–9</dt><dd>choose a stop</dd></div>
        <div><dt>?</dt><dd>this panel</dd></div>
      </dl>
    </section>
    <section aria-labelledby="help-motion-title">
      <h3 id="help-motion-title">Motion</h3>
      <button id="calm-motion-toggle" type="button" role="switch" aria-checked="false"><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span><span>Calm motion</span></button>
    </section>
    <section aria-labelledby="help-sound-title">
      <h3 id="help-sound-title">Sounds</h3>
      <ul id="credits-list"></ul>
      <p><a href="./CREDITS.md">All credits</a></p>
    </section>
    <p class="help-about">Serenity is a quiet place to linger. Nothing here needs doing.</p>
  </div>

  <div id="wake-hint" hidden role="status">tap to wake</div>
  <div id="live" class="sr-only" aria-live="polite"></div>
  <noscript><div class="noscript">Serenity needs JavaScript to come alive.</div></noscript>
  <script type="module" src="./js/main.js"></script>
</body>
</html>
```

- [ ] **Step 5: Write `css/base.css`** — the shared visual foundation:
  - `@font-face` rules: `"Instrument Serif"` 400 normal from `../fonts/instrument-serif-latin.woff2`; `"DM Sans"` weight range `300 600` normal from `../fonts/dm-sans-latin.woff2`; both `font-display: swap`.
  - `:root` tokens (exact names): `--font-display: "Instrument Serif", "Iowan Old Style", Georgia, "Times New Roman", serif`; `--font-sans: "DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; `--ink: #f4efe6`; `--ink-dim: rgba(244,239,230,.74)`; `--ink-faint: rgba(244,239,230,.48)`; `--scrim: rgba(12,18,28,.46)`; `--scrim-strong: rgba(12,18,28,.66)`; `--line: rgba(255,255,255,.14)`; `--hue: #8FA6C4`; `--veil-a: #0E1626`; `--veil-b: #263A5C`; `--radius-pill: 999px`; `--radius-card: 18px`; `--ease-soft: cubic-bezier(0.22, 1, 0.36, 1)`; `--dur-ui: .5s`; `--safe-top: env(safe-area-inset-top, 0px)`; `--safe-bottom: env(safe-area-inset-bottom, 0px)`.
  - Reset (`box-sizing: border-box`, margins 0), `html, body { height: 100% }`, `body { overflow: hidden; background: #0E1626; color: var(--ink); font-family: var(--font-sans); -webkit-font-smoothing: antialiased; }`, base `font-size: 16px`, `h1 { font-family: var(--font-display); font-weight: 400; }`.
  - Layers: `#stage { position: fixed; inset: 0; width: 100%; height: 100%; display: block; z-index: 0; touch-action: none; }`; `#atmosphere { position: fixed; inset: 0; z-index: 10; pointer-events: none; }` with `::before` soft vignette (`radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(6,10,18,.42) 100%)`) and `::after` fine grain (inline SVG `feTurbulence` data-URI, `opacity: .05`, `background-size: 180px 180px`); `#sleep-dim { position: fixed; inset: 0; z-index: 30; pointer-events: none; background: #050a12; opacity: 0; }`; `#veil` positioned in veil.css.
  - Overlay containers pass pointer events through to the canvas: `#hub, #stop-hud, #hud-top, #ritual-bar, #hub-label, #breathe-halo { pointer-events: none; }` and all their interactive children (`a, button`) get `pointer-events: auto`.
  - Shared component styles: `.pill`-style frosted controls for `#hud-top a, #hud-top button, #ritual-bar button, #ritual-bar a` (backdrop-filter blur(14px), background var(--scrim), 1px solid var(--line), color var(--ink), border-radius var(--radius-pill), min-height 40px, padding 0 16px, font: 500 0.9rem var(--font-sans), transition background/color/border-color .4s var(--ease-soft)); `:focus-visible { outline: 2px solid rgba(255,255,255,.85); outline-offset: 3px; border-radius: 8px; }`; `.sr-only` utility; `[hidden] { display: none !important; }`; `button { cursor: pointer; }`.
  - No-WebGL fallback: `body[data-webgl="off"] { background: radial-gradient(120% 90% at 50% 18%, var(--veil-b) 0%, var(--veil-a) 72%); transition: background 1s var(--ease-soft); }`, `body[data-webgl="off"] #atmosphere::after { opacity: .08; }`; `.noscript` message styled.

- [ ] **Step 6: Create stubs** — `css/veil.css`, `css/hub.css`, `css/hud.css`, `css/rituals.css` each containing only a one-line comment (`/* Filled in Task 7. */`); `js/main.js` containing only `// Serenity bootstrap — implemented in Task 8.` and no error.

- [ ] **Step 7: Write `tests/unit/shell.test.mjs`** (node:test, imports `node:test`, `node:assert/strict`, `node:fs`, `node:path`, `node:url`). Assertions:
  - Reading `index.html`: every id exists: `stage, atmosphere, sleep-dim, veil, hud-top, brand, sound-toggle, sound-label, help-toggle, hub, hub-title, hub-hint, stop-list, hub-label, hub-label-title, hub-label-line, stop-hud, intro-card, intro-title, intro-line, stop-title, stop-line, ritual-bar, breathe-toggle, drift-toggle, drift-status, next-stop, drift-menu, breathe-halo, breathe-caption, help, help-close, calm-motion-toggle, credits-list, wake-hint, live`; exactly 5 `role="radio"` buttons in `drift-menu` with `data-minutes` `0,5,10,15,30`; `body` has `data-view="hub"`, `data-quality="2"`, `data-webgl="on"`; import map JSON maps `three` to `./vendor/three/three.module.min.js`.
  - `vendor/three/three.module.min.js` exists, size > 600000, no relative `from` imports, contains `WebGLRenderer`; `vendor/three/VERSION` trimmed equals `0.170.0`.
  - Each CSS link target exists; `css/base.css` references `../fonts/instrument-serif-latin.woff2` and `../fonts/dm-sans-latin.woff2`, both exist and start with bytes `wOF2`; OFL files exist non-empty.
  - `package.json` has `type: "module"` and no `dependencies`/`devDependencies` keys.
  - No `http://` or `https://` substring in `href=`/`src=` attributes of `index.html` except none are needed (the favicon is a `data:` URI).

- [ ] **Step 8: Run tests and commit**
  - Run: `node --test tests/unit/` → Expected: all tests pass (shell test + anything existing), 0 failures.
  - `git add -A && git commit -m "chore: scaffold Serenity shell, vendor Three.js r170 and fonts"`.

---

### Task 2: Utilities, preferences, manifest, and router

**Files:**
- Create: `js/util/math.js`, `js/util/dom.js`, `js/util/shaders.js`, `js/prefs.js`, `js/scenes/manifest.js`, `js/router.js`
- Test: `tests/unit/math.test.mjs`, `tests/unit/prefs.test.mjs`, `tests/unit/manifest.test.mjs`, `tests/unit/router.test.mjs`

**Interfaces:**
- Produces (exact exports later tasks import):
  - `js/util/math.js`: `clamp(v, min, max)`, `lerp(a, b, t)`, `smoothstep(e0, e1, x)`, `damp(current, target, lambda, dt)` (= `lerp(current, target, 1 - Math.exp(-lambda * dt))`), `easeInOutSine(t)`, `easeInOutCubic(t)`, `easeOutCubic(t)`, `hashString(str)` (32-bit uint), `mulberry32(seed)` (returns `() => number` in [0,1)), `createRng(seedString)` (= `mulberry32(hashString(seedString))`), `TAU = Math.PI * 2`.
  - `js/util/dom.js`: `$(sel, root = document)`, `$$(sel, root = document)`, `prefersReducedMotion(mm = globalThis.matchMedia)` (false when `mm` missing), `formatTime(seconds)` → `'MM:SS'` with minutes not wrapped at 60 (`3580` → `'59:40'`, `3600` → `'60:00'`), `setHidden(node, hidden)` (toggles `hidden`), `on(target, type, fn, opts)` returning an unsubscribe function.
  - `js/util/shaders.js` (no top-level `three` import; takes `THREE` as first arg): `GLSL_NOISE_2D` (declares `float hash21(vec2 p)`, `float vnoise(vec2 p)`, `float fbm(vec2 p)`), `GLSL_NOISE_3D` (declares `float hash31(vec3 p)`, `float vnoise3(vec3 p)`, `float fbm3(vec3 p)`), `createCanvasTexture(THREE, width, height, draw, { srgb = true } = {})` → `THREE.CanvasTexture` (calls `draw(ctx, width, height)`, sets `colorSpace = THREE.SRGBColorSpace` when `srgb`, `needsUpdate = true`), `createGlowTexture(THREE, size = 128)` → `THREE.CanvasTexture` radial white glow (stops: 0 → rgba(255,255,255,1), 0.25 → alpha .6, 0.6 → alpha .15, 1 → alpha 0, fill full square so bilinear expansion gives soft additive sprites).
  - `js/prefs.js`: `PREF_KEYS = { sound: 'serenity.sound', motion: 'serenity.motion' }`; `createPrefs(storage)` → `{ soundOn(), setSoundOn(bool), calmMotion(), setCalmMotion(bool) }`. Defaults: sound `true`, calm `false`. Stored values `'on'`/`'off'`, `'calm'`/`'auto'`. All storage access in try/catch; missing/throwing storage yields defaults and no throw.
  - `js/scenes/manifest.js`: `HUB`, `STOPS` (frozen, order below), `getStop(id)`, `nextStop(id)` (wraps; unknown/null id → first stop), `stopIndex(id)` (-1 when missing).
  - `js/router.js`: `parseHash(hash, stops)` → `{ view: 'hub', unknown?: true }` or `{ view: 'stop', stop }`; `routeHref(route)` → `'#/'` or `'#/<id>'` (accepts stop object or id string); `createRouter({ win = globalThis.window, stops = STOPS } = {})` → `{ start(), onChange(fn), current(), go(route, { origin = null } = {}), dispose() }`.

- [ ] **Step 1: Write `js/util/math.js`** implementing the exact functions above. `smoothstep` clamps `t = clamp((x - e0) / (e1 - e0), 0, 1)` and returns `t * t * (3 - 2 * t)`; `easeInOutSine(t) = -(Math.cos(Math.PI * t) - 1) / 2`; `easeInOutCubic(t) = t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3) / 2`; `easeOutCubic(t) = 1 - Math.pow(1 - t, 3)`; `hashString` = FNV-1a 32-bit (`Math.imul(hash ^ code, 16777619) >>> 0`); `mulberry32` standard.

- [ ] **Step 2: Write `js/util/dom.js` and `js/util/shaders.js`** per the interfaces. `createCanvasTexture`/`createGlowTexture` must not reference `document` at module top level (only inside the function via `document.createElement('canvas')`).

- [ ] **Step 3: Write `js/prefs.js`** per the interface.

- [ ] **Step 4: Write `js/scenes/manifest.js`** with exactly these entries (field order: id, title, line, hue, veil, timeOfDay, module, bed, audio):

```js
export const HUB = Object.freeze({
  id: 'hub', title: 'Serenity', line: 'a place to linger',
  hue: '#E8C9A0', veil: ['#0E1626', '#263A5C'],
});

export const STOPS = Object.freeze([
  { id: 'stillwater', title: 'Stillwater', line: 'a pond that holds the evening', hue: '#8FA6C4', veil: ['#EFE2D8', '#C9D3E3'], timeOfDay: true, module: './stillwater.js', bed: 'pond', audio: { src: './audio/stillwater.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'cloudfield', title: 'Cloudfield', line: 'the sky, breathing slowly', hue: '#E9BFA8', veil: ['#F4DFD2', '#CDBFDF'], timeOfDay: false, module: './cloudfield.js', bed: 'air', audio: { src: './audio/cloudfield.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'hush', title: 'Hush', line: 'a small fire under an enormous night', hue: '#F2C48D', veil: ['#0E1626', '#22355A'], timeOfDay: false, module: './hush.js', bed: 'ember', audio: { src: './audio/hush.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'quietgarden', title: 'The Quiet Garden', line: 'sand, stone, and slow wind', hue: '#C9A27E', veil: ['#F3E7D3', '#C9D3BA'], timeOfDay: false, module: './quietgarden.js', bed: 'wind', audio: { src: './audio/quietgarden.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'silentink', title: 'Silent Ink', line: 'colour thinking out loud', hue: '#8FB3B8', veil: ['#EFE9DC', '#7C93AE'], timeOfDay: false, module: './silentink.js', bed: 'bell', audio: { src: './audio/silentink.mp3', title: null, artist: null, license: null, source: null } },
]);
```

  - `getStop(id)` returns the stop or `null`. `stopIndex(id)` returns index or `-1`. `nextStop(id)` returns `STOPS[(stopIndex(id) + 1) % STOPS.length]` (so unknown/null id → `STOPS[0]`, last → first).

- [ ] **Step 5: Write `js/router.js`** per the interface with this exact behavior:
  - `parseHash`: trim leading `#`, strip one trailing `/`; `''` or `'/'` → `{ view: 'hub' }`; `'<id>'` where `getStop(id)` exists → `{ view: 'stop', stop }`; anything else → `{ view: 'hub', unknown: true }`.
  - `routeHref`: hub → `'#/'`; stop → `'#/' + stop.id`.
  - `createRouter`:
    - `current()` → parse of `win.location.hash` plus `hash`.
    - `start()`: attach `hashchange` listener on `win`, emit initial route to listeners with meta `{ origin: null, reason: 'init' }` (do not replace an unknown hash before this emit), if route is unknown replace hash with `'#/'` (via `win.history.replaceState(null, '', win.location.pathname + win.location.search + '#/')` when available, else `win.location.hash = '#/'`), return the initial route.
    - `go(route, { origin = null } = {})`: compute `href`; target hash is `href`; if `win.location.hash !== href`, set `win.location.hash = href`; emit route to listeners with meta `{ origin, reason: 'go' }` unless the last emitted hash already equals the resulting hash (prevents duplicates). The browser's async `hashchange` for that same hash must not emit again.
    - `hashchange` listener: parse current hash; if unknown → emit `{ view: 'hub', unknown: true }` with `{ origin: null, reason: 'pop' }` and replace hash with `'#/'`; else if hash differs from last emitted hash → emit with `{ origin: null, reason: 'pop' }`.
    - `onChange(fn)`: register, return unsubscribe function. `dispose()` removes the window listener and clears listeners.

- [ ] **Step 6: Write unit tests**
  - `tests/unit/math.test.mjs`: `clamp(5, 0, 3) === 3`; `clamp(-1, 0, 3) === 0`; `lerp(2, 6, 0.25) === 3`; `smoothstep(0, 1, -1) === 0`, `(0,1,2) === 1`, `(0,1,0.5) === 0.5`; `damp` halves distance consistency: `damp(damp(0, 10, 2, 0.1), 10, 2, 0.1)` close to `damp(0, 10, 2, 0.2)` (within 1e-9); easing endpoint/mid values (`easeInOutSine(0.5) === 0.5`, `easeInOutCubic(0.5) === 0.5`, `easeOutCubic(0.5) === 0.875`, all `f(0) === 0`, `f(1) === 1`); `mulberry32(42)` yields identical sequences across two calls, all values in `[0, 1)`; `hashString('stillwater')` equals `hashString('stillwater')` and is an integer `0..2**32-1`; `createRng('x')` repeats.
  - `tests/unit/prefs.test.mjs`: memory storage fake (`getItem/setItem` over a `Map`): defaults `soundOn() === true`, `calmMotion() === false`; `setSoundOn(false)` stores `'off'` under `serenity.sound` and reads back false; `setCalmMotion(true)` stores `'calm'` under `serenity.motion`; fresh prefs over the same storage keep values; `createPrefs(undefined)` and a throwing storage (`getItem`/`setItem` throw) return defaults and never throw.
  - `tests/unit/manifest.test.mjs`: 5 stops in exact id order; unique ids; each has non-empty title/line, `hue` matching `/^#[0-9a-f]{6}$/i`, `veil` of length 2 with hex colors, `module === './' + id + '.js'`, `bed` in `['pond','air','ember','wind','bell']`, `audio.src === './audio/' + id + '.mp3'`; only `stillwater` has `timeOfDay === true`; `getStop('hush').title === 'Hush'`; `getStop('nope') === null`; `stopIndex('silentink') === 4`; `nextStop('silentink').id === 'stillwater'`; `nextStop(null).id === 'stillwater'`; `STOPS`/`HUB` are frozen.
  - `tests/unit/router.test.mjs`: build a `fakeWindow(initialHash)` helper with `location: { pathname: '/', search: '', hash }` whose `hash` setter queues a microtask `hashchange` event (fire via `await Promise.resolve()`), `history.replaceState`, `addEventListener/removeEventListener`. Cases: `parseHash('', STOPS).view === 'hub'`, `parseHash('#/', STOPS).view === 'hub'` and no `unknown`, `parseHash('#/hush', STOPS).stop.id === 'hush'`, `parseHash('#/hush/', STOPS).stop.id === 'hush'`, `parseHash('#/nope', STOPS)` → `{ view: 'hub', unknown: true }`, `parseHash('#hush', STOPS).unknown === true`; `routeHref({ view: 'hub' }) === '#/'`, `routeHref({ view: 'stop', stop: getStop('hush') }) === '#/hush'`; `start()` emits `init` once; `go({ view: 'stop', stop })` sets hash `#/hush`, emits once with `reason: 'go'` and given `origin`, and the queued `hashchange` echo emits nothing; external hash change emits once with `reason: 'pop'`, `origin: null`; unknown hash on `hashchange` → emitted route `{ view: 'hub', unknown: true }` and hash replaced with `#/`; `onChange` unsubscribe stops delivery; `dispose()` removes the listener.

- [ ] **Step 7: Run tests and commit**
  - Run: `node --test tests/unit/` → Expected: all pass, 0 failures.
  - `git add -A && git commit -m "feat: add utilities, preferences, stop manifest and hash router"`.

---

### Task 3: Headless-Chrome test harness and scene probe

**Files:**
- Create: `tests/browser/cdp.mjs`, `tests/browser/server.mjs`, `tests/browser/run.mjs`, `tests/browser/probe.html`, `tests/browser/probe.js`
- Create: `tests/browser/README.md` (short usage notes)

**Interfaces:**
- Produces:
  - `tests/browser/server.mjs`: `createStaticServer(rootDir)` → Promise `{ url, port, close() }` (Node `http`, serves files with correct MIME for `.html .js .mjs .css .json .woff2 .mp3 .ogg .svg .png .txt .md`, `404` otherwise, listens on `127.0.0.1` port 0, path traversal guarded).
  - `tests/browser/cdp.mjs`: `launchChrome({ width = 1440, height = 900, autoplayOk = false, reducedMotion = false, mobile = false, noWebgl = false, headless = true } = {})` → Promise `{ wsUrl, close() }` (spawns Chrome with a temp profile dir under `/tmp/opencode/chrome-profile-*`; binary from `process.env.SERENITY_CHROME || '/usr/bin/google-chrome'`; flags: `--headless=new --no-sandbox --disable-dev-shm-usage --hide-scrollbars --mute-audio --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --window-size=W,H --user-data-dir=<tmp>`; adds `--autoplay-policy=no-user-gesture-required` when `autoplayOk`, `--force-prefers-reduced-motion` when `reducedMotion`, `--disable-webgl --disable-webgl2` when `noWebgl`; resolves ws URL from stderr line `DevTools listening on ws://...`); `openSession(wsUrl, url)` → Promise session `{ send(method, params), events: { on(name, fn) }, close() }` using Node's global `WebSocket` + CDP flattened sessions (`Target.createTarget`, `Target.attachToTarget { flatten: true }`, messages carry `sessionId`).
  - `tests/browser/run.mjs`: exports `runCheck(options)` and when executed directly runs the CLI.
    - CLI options: `--path "/"` (path+hash+query appended to the server origin, default `/`), `--out <png>` (optional screenshot path), `--width 1440`, `--height 900`, `--wait-ms 1200` (fixed settle delay after load / after `--wait-for`), `--wait-for "<js expr>"` (poll every 100 ms until truthy), `--timeout-ms 15000`, `--eval "<js expr>"` (repeatable; evaluated in order after the wait, `awaitPromise: true`, `returnByValue: true`), `--autoplay-ok`, `--reduced-motion`, `--mobile` (sets device metrics 390×844, deviceScaleFactor 2, mobile true, touch emulation on), `--no-webgl`, `--report <path>` (optional JSON report file).
    - `runCheck(options)` → report `{ ok, path, url, title, evals: [values], errors: [strings], consoleErrors: [strings], failedRequests: [{ url, status? }], screenshot: <path|null> }`. `ok` is false when: any page exception (`Runtime.exceptionThrown` / window error), any `console.error`, any `Log.entryAdded` of level error, any `--eval` threw, or `--wait-for` timed out. HTTP failures (`responseReceived` status ≥ 400 and `Network.loadingFailed`) go into `failedRequests` but do not by themselves fail `ok`. Prints the JSON report to stdout and a one-line summary to stderr; CLI exits 1 when `!ok`.
  - Probe (`probe.html` + `probe.js`): mounts any scene module in isolation with a real `THREE.WebGLRenderer` so scene tasks can be developed and screenshotted without the app shell. Query params: `scene` (`hub` or a stop id, default `hub`), `tod` (`dawn|day|dusk|night`, else stop.timeOfDay ? `'dusk'` : `null`), `quality` (`0|1|2`, default `2`), `reduced=1`, `coarse=1`. Global `window.__probe = { ready, errors, scene, diagnostics(), picked }`; `diagnostics()` returns `{ scene, width, height, frames, drawCalls, triangles, sfxCount, lastSfx, picked, hovered, ...handle.diagnostics() }`.

- [ ] **Step 1: Write `tests/browser/server.mjs`** per the interface. Export only; no side effects on import.

- [ ] **Step 2: Write `tests/browser/cdp.mjs`** per the interface. Steps: `spawn` Chrome with `stdio: ['ignore', 'ignore', 'pipe']`, parse stderr for the ws URL (reject after 10 s with captured stderr), kill process group + remove temp dir on `close()`. `openSession`: create a target, attach (`flatten: true`), enable `Runtime`, `Page`, `Log`, `Network`; helpers to evaluate `{ expression, awaitPromise: true, returnByValue: true }` on the session; collect events for the caller. Screenshot via `Page.captureScreenshot { format: 'png' }` → write file.

- [ ] **Step 3: Write `tests/browser/run.mjs`** per the interface. Sequence: start static server on repo root (`path.resolve(import.meta.dirname, '../..')`), launch Chrome, open session on `server.url + path`, enable event collection before navigation (open target at `about:blank`, attach, enable domains, then `Page.navigate`), wait for load + optional `--wait-for` (poll `evaluate` wrapped in try/catch, treat throws as falsy), wait `--wait-ms`, run each `--eval` sequentially, capture screenshot if `--out` (create parent dirs), close everything in `finally`, build report. Handle signals so Chrome is always killed.

- [ ] **Step 4: Write `tests/browser/probe.html` and `tests/browser/probe.js`**
  - HTML: `<canvas id="probe-canvas">`, minimal inline CSS (`html,body{height:100%;margin:0;background:#0b1018;overflow:hidden} #probe-canvas{position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none}`), import map `{ "imports": { "three": "../../vendor/three/three.module.min.js" } }`, `<script type="module" src="./probe.js"></script>`.
  - `probe.js`: read params; import `* as THREE from 'three'`, `{ STOPS, getStop }` from `../../js/scenes/manifest.js`, `{ createRng, clamp, damp }` from `../../js/util/math.js`; dynamic import the scene module (`hub` → `../../js/scenes/hub.js`, else `../../js/scenes/<id>.js`); verify `scene` is `hub` or a known stop id.
    - Create renderer `new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })`; `setPixelRatio(Math.min(devicePixelRatio || 1, 2))`; `setSize(innerWidth, innerHeight, false)`; leave tone mapping at three's default (`NoToneMapping`) and do not override `scene.background`.
    - Build `env = { width: innerWidth, height: innerHeight, dpr: renderer.getPixelRatio(), quality, coarsePointer, rng: createRng(sceneId), timeOfDay: todParam ?? (stop?.timeOfDay ? 'dusk' : null), isReducedMotion: () => reduced, getTimeScale: () => 1, sfx: (name) => { sfx.push(name); } }`.
    - Call factory(env); wire window error/unhandledrejection capture; rAF loop: raw dt clamped to 0.05, `handle.update(dt, elapsed)`, `renderer.render(handle.scene, handle.camera)`, frames++.
    - Pointer: listen to `pointermove`, `pointerdown`, `pointerup`, `pointercancel`, `pointerleave`/`pointerout` on window/canvas. Track the pointer normalized to the canvas (`nx = clientX / innerWidth * 2 - 1`, `ny = -(clientY / innerHeight * 2 - 1)`); smooth position+velocity per frame with `damp(..., 10, dt)` and call `handle.pointerMove(x, y, vx, vy)` every frame while a pointer has been seen. Press: same 10 px release rule as the stage — `pointerdown` (primary, pointerType mouse/pen/touch) records start; movement > 10 px marks drag; `pointerup` within 10 px calls `const r = handle.pointerPress(nx, ny)`; if `typeof r === 'string'` set `picked = r`. Wheel only when `!coarsePointer`: `handle.wheel?.(clamp(e.deltaY / 100, -1, 1), x, y)` (skip when event target is inside `[popover], button, a`). `pointerleave` (window `pointerout` with `relatedTarget === null`) calls `handle.pointerLeave?.()`.
    - Resize: update renderer size/pixel ratio, call `handle.resize(w, h, dpr, quality)`.
    - Flush renderer info into `frames/drawCalls/triangles` from `renderer.info.render`.
    - Set `window.__probe.ready = true` after the first successfully rendered frame; `window.__probe.scene = handle`. Also expose `window.__probe.setPaused?` not needed.

- [ ] **Step 5: Write `tests/browser/README.md`** — 20–40 lines: how to run `node tests/browser/run.mjs --path "/" --eval "document.title" --out /tmp/opencode/screenshots/x.png`, probe usage (`probe.html?scene=stillwater&reduced=1`), flags, report shape.

- [ ] **Step 6: Verify harness**
  - Run: `node tests/browser/run.mjs --path "/" --eval "document.title" --eval "(() => { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); })()" --out /tmp/opencode/screenshots/task3.png`
  - Expected: exit 0; `ok: true`; evals `["Serenity — a place to linger", true]`; `errors: []`; `consoleErrors: []`; screenshot file exists and is a valid PNG (> 5 KB). (If WebGL2 is false, adjust Chrome flags in `cdp.mjs` — e.g. add `--use-gl=angle`, `--enable-webgl`, remove `--disable-gpu` variants — until headless WebGL2 is true, and record the working flag set in `tests/browser/README.md`.)

- [ ] **Step 7: Commit**
  - `git add -A && git commit -m "test: add headless Chrome harness and scene probe page"`.

---

### Task 4: Quality controller and stage

**Files:**
- Create: `js/quality.js`, `js/stage.js`
- Test: `tests/unit/quality.test.mjs`

**Interfaces:**
- Consumes: `js/util/math.js`, `js/quality.js` (internal), bare `three`.
- Produces:
  - `js/quality.js`: `TIERS = [0, 1, 2]`; `pickInitialTier({ coarsePointer = false, hardwareConcurrency = 8, deviceMemory = 8, override = null } = {})`; `dprForTier(tier, devicePixelRatio = 1)`; `createQualityMonitor({ windowSize = 90, thresholdMs = 22, strikesToDrop = 2, initialTier = 2 } = {})` → `{ sample(frameMs), getTier(), setTier(t), reset() }`.
  - `js/stage.js`: `createStage({ canvas, onPressResult = null, onQualityChange = null, onTick = null } = {})` → stage object:
    - state/readers: `available` (boolean, false when WebGL2 unavailable), `renderer` (`THREE.WebGLRenderer | null`), `width()`, `height()`, `dpr()`, `quality()`, `getTimeScale()`, `isReducedMotion()`, `coarsePointer`, `getScene()`, `getPointer()` → `{ x, y, vx, vy, has: boolean }`.
    - lifecycle: `setScene(handle | null, { resetClock = true } = {})`, `setTimeScale(target)`, `setReducedMotion(bool)`, `setQuality(tier)`, `createEnv({ timeOfDay = null, rng = createRng('serenity'), sfx = () => {} } = {})`, `dispose()`.
    - Side effects owned by the stage: `document.body.dataset.quality` kept in sync with the quality tier; DPR/size applied to the renderer; single rAF loop started on creation; all window/canvas listeners attached on creation and removed in `dispose()`.

- [ ] **Step 1: Write `js/quality.js`** with exact logic:
  - `pickInitialTier`: if `override` is one of `0, 1, 2` (number or numeric string parsed to number) return it; else if `coarsePointer || hardwareConcurrency <= 4 || deviceMemory <= 4` return `1`; else return `2`.
  - `dprForTier(tier, dpr)`: tier 2 → `Math.min(dpr, 2)`; tier 1 → `Math.min(dpr, 1.5)`; tier 0 → `1` (never above `dpr`… clamp minimum 0.5 is unnecessary).
  - `createQualityMonitor`: holds `tier = initialTier`, `sum`, `count`, `strikes`. `sample(ms)`: ignore non-finite/negative; add; when `count === windowSize`: `avg = sum / windowSize`; reset sum/count; if `avg > thresholdMs` → `strikes++`; if `strikes >= strikesToDrop && tier > 0` → `tier--`, `strikes = 0`, return `tier`; else if `avg <= thresholdMs` → `strikes = 0`; return `null`. `setTier(t)` sets `tier` and zeroes sum/count/strikes. `reset()` zeroes sum/count/strikes without changing tier.

- [ ] **Step 2: Write `tests/unit/quality.test.mjs`**
  - `pickInitialTier()` → 2; `{ coarsePointer: true }` → 1; `{ hardwareConcurrency: 4 }` → 1; `{ deviceMemory: 4 }` → 1; `{ deviceMemory: 8, hardwareConcurrency: 8 }` → 2; `{ coarsePointer: true, override: 2 }` → 2; `{ override: 0 }` → 0; `{ override: 3 }` → normal default (2) or coarse default; `{ override: '1', coarsePointer: true }` → 1.
  - `dprForTier(2, 3) === 2`, `dprForTier(2, 1.25) === 1.25`, `dprForTier(1, 3) === 1.5`, `dprForTier(0, 3) === 1`.
  - monitor with `{ windowSize: 4, thresholdMs: 22, strikesToDrop: 2, initialTier: 2 }`: 4×30 ms → `null` (one strike, still tier 2); next 4×30 ms → returns `1`; 4×30 → `null`; 4×30 → returns `0`; further 4×30 windows return `null` forever; `getTier() === 0`. A fast window (4×16) between slow windows clears strikes (e.g. 4×30 → null, 4×16 → null, 4×30 → null, 4×30 → returns 1).

- [ ] **Step 3: Write `js/stage.js`** implementing:
  - **Availability:** probe `document.createElement('canvas').getContext('webgl2')`; if falsy or `new THREE.WebGLRenderer(...)` throws → `available = false`, `renderer = null`, body dataset `data-webgl = 'off'`; all methods remain safe no-ops (`setScene` stores nothing, `createEnv` still returns a valid env object, loop not started).
  - **Renderer setup (available):** `new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })`; do not set tone mapping (scenes are authored for default `NoToneMapping`, sRGB output); `setPixelRatio(dprForTier(tier, devicePixelRatio))`; `setSize(w, h, false)`; `body.dataset.webgl = 'on'`, `body.dataset.quality = String(tier)`.
  - **Coarse pointer:** `coarsePointer = matchMedia('(pointer: coarse)').matches`.
  - **Initial tier:** `override = Number(new URLSearchParams(location.search).get('quality'))` (only 0/1/2 valid, else `null`); `tier = pickInitialTier({ coarsePointer, hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory, override })`; `monitor = createQualityMonitor({ initialTier: tier })`.
  - **Size:** `width = window.innerWidth`, `height = window.innerHeight`. `ResizeObserver` on `document.documentElement` or window `resize` (debounced by rAF): update width/height, `renderer.setPixelRatio(dprForTier(tier, devicePixelRatio))`, `renderer.setSize(w, h, false)`, call `handle.resize(w, h, dpr, tier)`.
  - **Loop:** single rAF. `now` from `performance.now()`; if paused/hidden or `last === null` → `rawDt = 0, last = now` else `rawDt = clamp((now - last) / 1000, 0, 0.05), last = now`. `scaleCurrent = damp(scaleCurrent, scaleTarget, 2, rawDt)`; `dt = rawDt * scaleCurrent`; `elapsed += dt`. If a scene handle exists: `handle.update(dt, elapsed)`, then `renderer.render(handle.scene, handle.camera)`, sample `monitor.sample(rawDt * 1000)` only when `rawDt > 0` (after warm-up: skip first 30 frames after `setScene`); if sample returns a new tier `q` → apply tier change (renderer pixel ratio via `dprForTier`, `setSize`, update body dataset, call `handle.resize(...)` then `handle.setQuality?.(q)`, call `onQualityChange?.(q)`). Call `onTick?.(rawDt)` after render.
  - **Visibility:** on `visibilitychange`: when hidden → cancel rAF, set flag so `last = null` on return; when visible → set `last = null` and restart rAF (if not disposed).
  - **Pointer:** window listeners: `pointermove` (update raw target normalized to viewport; mark `has = true`); each frame, if `has`, smooth `x,y` toward raw with `damp(..., 10, rawDt)` and compute `vx,vy` from smoothed delta (damped, clamp each to [-6, 6]); call `handle.pointerMove?.(x, y, vx, vy)` every frame while `has` is true. `pointerdown` **on the canvas** (primary button only; mouse `button === 0`, touch/pen any): record `press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }`. Window `pointermove` with same id: if `Math.hypot(dx, dy) > 10` → `press.moved = true`. Window `pointerup` with same id on canvas-captured press: if `!press.moved` → compute normalized coords of release, call `const r = handle.pointerPress?.(nx, ny)`; if `r != null` call `onPressResult?.(r, { nx, ny, px: e.clientX, py: e.clientY })`. Clear press on `pointerup`/`pointercancel`. Window `pointerup` also ends presses (no press emission when `moved`). Set `canvas.setPointerCapture?.(e.pointerId)` inside try/catch on canvas pointerdown so releases outside still arrive. `pointerout` on `window` with `relatedTarget === null` → `has = false`, `handle.pointerLeave?.()`, reset smoothed pointer toward center? (leave as-is; scenes settle via pointerLeave).
  - **Wheel:** window `wheel` listener `{ passive: true }`: only when `!coarsePointer`, `handle` exists, and `!(e.target instanceof Element && e.target.closest('button, a, [popover]'))` → `handle.wheel?.(clamp(e.deltaY / 100, -1, 1), pointer.x, pointer.y)`.
  - **Scene swapping:** `setScene(handle, { resetClock = true } = {})`: store handle; clear press state; `last = handle && resetClock ? null : last`; reset `elapsed = 0`; for new scene call `handle.setReducedMotion?.(reducedMotion)`? — no: scenes read `env.isReducedMotion()` live; do not call at attach. (Keep only resize/quality forwarding on change.)
  - **Env:** `createEnv({ timeOfDay, rng, sfx })` returns `{ width, height, dpr, quality: tier, coarsePointer, rng, timeOfDay, isReducedMotion: () => reducedMotion, getTimeScale: () => scaleCurrent, sfx }`.
  - **`setTimeScale(target)`** sets `scaleTarget` (clamped ≥ 0). **`setReducedMotion(bool)`** sets flag, calls `handle.setReducedMotion?.(bool)`. **`setQuality(tier)`** forces a tier (clamped 0–2) through the same apply path. **`dispose()`** cancels rAF, removes every listener/observer, disposes the current handle and renderer.

- [ ] **Step 4: Run tests and verify module imports in the browser**
  - Run: `node --test tests/unit/` → Expected: all pass, 0 failures.
  - Run: `node tests/browser/run.mjs --path "/" --eval "import('./js/stage.js').then(m => typeof m.createStage).catch(e => 'ERR ' + e.message)" --eval "import('./js/quality.js').then(m => typeof m.createQualityMonitor)"` → Expected: `["function", "function"]`, `ok: true`.

- [ ] **Step 5: Commit**
  - `git add -A && git commit -m "feat: add quality tiers and WebGL stage with pointer handling"`.

---

### Task 5: Audio engine and procedural fallback beds

**Files:**
- Create: `js/audio/engine.js`, `js/audio/beds.js`
- Test: `tests/unit/audio.test.mjs`

**Interfaces:**
- Consumes: nothing from app modules (self-contained Web Audio).
- Produces:
  - `js/audio/engine.js` exports:
    - `MASTER_GAIN = 0.55`, `CROSSFADE_SEC = 2.4`, `TRACK_WAIT_MS = 1200`.
    - `equalPowerGains(t)` → `[Math.cos(t * Math.PI / 2), Math.sin(t * Math.PI / 2)]` (t clamped 0..1): `[oldGain, newGain]`.
    - `equalPowerCurve(steps = 32)` → `Float32Array` of length `steps` containing `Math.sin(i / (steps - 1) * Math.PI / 2)` (fade-in curve; fade-out is the same array reversed).
    - `createAudioEngine({ fetchImpl = globalThis.fetch?.bind(globalThis), Ctx = globalThis.AudioContext || globalThis.webkitAudioContext, createBedImpl = createBed, trackWaitMs = TRACK_WAIT_MS, crossfadeSec = CROSSFADE_SEC, masterGain = MASTER_GAIN } = {})` → engine:
      - readings: `supported`, `unlocked`, `isEnabled()`, `diagnostics()` → `{ supported, unlocked, enabled, context, mode: 'track'|'bed'|'off', stopId, sleeping }`.
      - `unlock()` → Promise<boolean>: creates the AudioContext if needed (on this gesture), calls `resume()`, sets `unlocked`; if a stop is current and enabled and nothing is playing → starts it; resolves true if context running/running-capable. Idempotent.
      - `setEnabled(bool)`: sets desired enabled and ramps master gain to `enabled && !sleeping ? masterGain : 0` over 0.4 s; when enabling with an unplayed current stop → start it; when disabling → fade master to 0 (sources keep running muted at master, or stop after fade — either is fine, but re-enabling must resume the same current stop).
      - `setStop(stop | null)`: Promise. `null` → fade current out over 0.6 s and clear. Same `stop.id` already current → no-op. Otherwise: remember `currentStop = stop`; if not unlocked/context missing or disabled → keep pending and return. Else start new source immediately: (1) kick off `loadTrack(stop)` = `fetchImpl(stop.audio.src)` → `arrayBuffer` → `ctx.decodeAudioData` cached by `src`; if `stop.audio` is missing/null or src missing → skip to bed. (2) Race `loadTrack` against `trackWaitMs`: if track resolves first → start track; if timeout/failure first → start bed (`stop.bed` if valid else `'air'`), and if the track resolves within the next `1200 ms` switch from bed to track with a `1.2 s` equal-power crossfade, otherwise ignore it. (3) Every start uses a fresh per-source gain node (`sourceGain`) ramping 0→1 with `equalPowerCurve` over `fadeSec` (use 1.5 s when nothing was playing, `crossfadeSec` when replacing); the previous source's gain ramps 1→0 with the reversed curve and its nodes are stopped/cleaned after `fadeSec`. Use a monotonically increasing `token` so stale loads/races from superseded stops do nothing.
      - `preload(stop)`: if ctx exists and `stop.audio?.src`, start `loadTrack(stop)` (no playback); no-op when unsupported.
      - `stop({ fadeSec = 0.4 } = {})`: fade current out, cleanup after fade, `currentStop = null`.
      - `sfx(name)`: when ctx exists, unlocked, enabled → synthesize quietly into a shared `sfxGain` node (gain 0.5) connected to master: `'chime'` = three sine partials (freqs f, 2.01f, 3.02f with f = 660 Hz) with gains 0.11/0.035/0.015, exponential decay over 1.8 s; `'crackle'` = band-passed (≈1600 Hz, Q 0.8) white-noise buffer burst (0.45 s) with gain envelope 0.1 → 0.0001 plus two 25 ms noise grains delayed 60–140 ms. Ignore unknown names; never throw if context is closed/suspended.
      - `sleepFade(seconds)`: `sleeping = true`; linear ramp of master gain from its current value to 0 over `seconds`. `wakeFade(seconds)`: `sleeping = false`; ramp master to `enabled ? masterGain : 0` over `seconds`.
      - `setHidden(hidden)`: `ctx.suspend()` when hidden and context exists, `ctx.resume()` when visible again if it was previously running (resume only when unlocked).
      - `dispose()`: stops sources, disconnects nodes, closes context (ignore errors).
    - Audio graph: each source (`AudioBufferSourceNode` with `loop = true` for tracks; bed = `createBedImpl(name, ctx, sourceGain, { rng })` which connects into `sourceGain`) → `sourceGain` → `lowpass` (`BiquadFilterNode`, lowpass, frequency 14000, Q 0.5) → `master` gain → `ctx.destination`. `sfxGain` → `master`.
  - `js/audio/beds.js` exports:
    - `BED_NAMES = ['pond', 'air', 'ember', 'wind', 'bell']`.
    - `createBed(name, ctx, destination, { rng = Math.random } = {})` → `{ stop(fadeSec = 0.8), dispose() }`.
      - Builds an internal `bedGain` (`GainNode`) → connects to `destination`, ramps 0 → its final level (≤ 0.55) over 0.8 s with `setTargetAtTime`/linear ramp. All nodes cleaned on stop after fade; `dispose()` stops immediately and disconnects; safe to call twice.
      - `'pond'`: three detuned sine/triangle oscillators forming a soft pad (e.g. D3 146.83, A3 220, F#4 369.99 Hz with ±3 cent detune), slow LFO on a lowpass (500–1400 Hz, 0.06 Hz), plus looping filtered-noise swells (bandpass ≈ 600 Hz, Q 0.4, gain LFO 0.08 Hz) and a sparse random soft bell sine ping every 9–16 s (freq from `[587.33, 739.99, 880]`, gain 0.05, decay 2.5 s).
      - `'air'`: two-octave warm detuned pad (e.g. C4 261.63 + G4 392 + D5 587.33, low gain) through slow-moving lowpass (0.04 Hz), looping bandpass noise gusts (≈ 900 Hz, Q 0.5, gain LFO 0.05 Hz, depth 0.06).
      - `'ember'`: low sine drone (E2 82.41 + B2 123.47) at very low gain; looping brown-ish filtered noise crackle (bandpass 900 Hz, Q 0.3, low gain) with randomized short gain bursts every 1–4 s (use a small scheduler with `setInterval` ≤ 500 ms that looks ahead and schedules `BufferSource` grains; cleared on stop); plus a gentle hiss (highpass 3000 Hz, gain ≤ 0.02).
      - `'wind'`: looping pink-noise gusts through two bandpass filters (≈ 420 Hz and ≈ 1100 Hz) with slow gain LFOs (0.05–0.09 Hz); plus soft Karplus-Strong-like plucks approximated with triangle/sine oscillators at pentatonic notes `[293.66, 329.63, 369.99, 440, 493.88]` (gain 0.045, decay 1.6 s) scheduled every 5–11 s, and an occasional high chime (`[1174.66, 1318.51, 1567.98]`, gain 0.03) every 14–26 s.
      - `'bell'`: sustained soft chord (A3 220, E4 329.63, C#5 554.37, G#5 830.61 sines at low gain) with slow tremolo (0.07 Hz), plus random bell partials (fundamental from `[440, 554.37, 659.25, 830.61]`, partials at 1×, 2.76×, 5.4× with decreasing gain, 3 s decay) every 4–9 s.
      - All schedulers use `setTimeout`/`setInterval` tracked in an array and cleared on `stop()`/`dispose()`; guard scheduling with `ctx.state !== 'closed'`. Use `rng` for all random choices/seeds (no `Math.random` directly) so beds are deterministic when given a seeded rng. Guard node creation with `try` where the context may be closed during fade-out.

- [ ] **Step 1: Write `js/audio/beds.js`** per the interface.

- [ ] **Step 2: Write `js/audio/engine.js`** per the interface. Structure with small internal helpers (`ensureContext()`, `rampGain(param, value, seconds)`, `startTrack()`, `startBed()`, `fadeOutSource(src, sec)`, `loadTrack(stop)`, `scheduleStop(node, sec)`).

- [ ] **Step 3: Write `tests/unit/audio.test.mjs`**
  - `equalPowerGains(0)` ≈ `[1, 0]`; `equalPowerGains(1)` ≈ `[0, 1]`; for t in `[0, .1, .25, .5, .9, 1]`: `old^2 + new^2 === 1` within 1e-12; out-of-range t clamps.
  - `equalPowerCurve(32)` length 32, first value 0, last value 1, monotonic non-decreasing, equals `Math.sin` formula, squared values of curve[i] + reversed[i] ≈ 1.
  - `BED_NAMES` deep-equals `['pond','air','ember','wind','bell']`.
  - `createAudioEngine({ Ctx: null })`: `supported === false`; `unlocked === false`; `diagnostics()` → `{ supported: false, unlocked: false, enabled: true, context: 'none', mode: 'off', stopId: null, sleeping: false }`; `await engine.setStop(anyStop)`, `preload`, `setEnabled`, `sfx('chime')`, `sleepFade(1)`, `wakeFade(1)`, `setHidden(true)`, `dispose()` all resolve/no-throw.

- [ ] **Step 4: Verify audio in headless Chrome with the probe environment**
  - Run (no real track files yet — this proves the fallback path):
    ```
    node tests/browser/run.mjs --path "/" --autoplay-ok \
      --eval "(async () => { const { createAudioEngine } = await import('./js/audio/engine.js'); const { STOPS } = await import('./js/scenes/manifest.js'); const e = createAudioEngine(); await e.unlock(); await e.setStop(STOPS[0]); await new Promise(r => setTimeout(r, 1700)); const d = e.diagnostics(); e.dispose(); return d; })()"
    ```
  - Expected: `ok: true`; eval result object with `unlocked: true`, `context: 'running'`, `mode: 'bed'`, `stopId: 'stillwater'`, `enabled: true`; `errors: []`. (Requires Chrome's autoplay flag because the eval is not a trusted gesture; the real app still gates on gestures itself.)
  - Also verify the failure path: `--eval` same but with `fetchImpl: () => Promise.reject(new Error('x'))` → still `mode: 'bed'`, no unhandled errors.

- [ ] **Step 5: Commit**
  - `git add -A && git commit -m "feat: add Web Audio engine with gapless loops, crossfades and fallback beds"`.

---

### Task 6: Hub scene — The Harbor

**Files:**
- Create: `js/scenes/hub.js`, `js/scenes/hub-layout.js`
- Test: `tests/unit/hub-layout.test.mjs`

**Interfaces:**
- Consumes: `three`, `../util/math.js` (`clamp, lerp, damp, createRng, TAU`), `../util/shaders.js` (`createGlowTexture, createCanvasTexture, GLSL_NOISE_2D` as needed), `./manifest.js` (`HUB, STOPS`), `./hub-layout.js`.
- Produces:
  - `js/scenes/hub-layout.js` (pure, no three import): `lanternSlots(count)` → array of `count` objects `{ x, z, scale, phase }`: rows of up to 6; for slot index `i`: `row = Math.floor(i / 6)`, `col = i % 6`, `colsInRow = Math.min(6, count - row * 6)`, `t = colsInRow === 1 ? 0.5 : col / (colsInRow - 1)`, `x = (t - 0.5) * (10.5 - row * 1.5)`, `z = 0.6 * Math.cos(t * Math.PI) - row * 3.2`, `scale = 1 - row * 0.18`, `phase = i * 1.37`.
  - `js/scenes/hub.js`: `export default function createHub(env)` returning the scene handle per the contract plus hub-only `portalPosition(id)`, `setHovered(id|null)`, `getHovered()`, `palette: { hue: HUB.hue, veil: HUB.veil }`; `pointerPress(nx, ny)` returns the picked stop id string or `undefined`; `diagnostics()` → `{ id: 'hub', presses, moves, wheels, hovered, lanterns: STOPS.length, reduced, quality }`.

- [ ] **Step 1: Write `js/scenes/hub-layout.js` and `tests/unit/hub-layout.test.mjs`**
  - Tests: `lanternSlots(5)` length 5, all finite, single row (`z = 0.6 * cos(tπ)`), x values ascending from `-5.25` to `+5.25` (`x[0] ≈ -5.25`, `x[4] ≈ 5.25`, `x[2] === 0`), phases `[0, 1.37, 2.74, 4.11, 5.48]`; `lanternSlots(7)` has 7 slots; slots 6+ are a second row with `scale ≈ 0.82` and `z` shifted back by `3.2`; `lanternSlots(1)` → `[{ x: 0, z: 0.6, scale: 1, phase: 0 }]`; `lanternSlots(0)` → `[]`.

- [ ] **Step 2: Write `js/scenes/hub.js`** implementing spec §7.4 and the hub row of §7.17 / 7.5. Requirements:
  - `scene.background = new THREE.Color('#0a1622')` (or a sky dome that covers the frame — the scene must fill the viewport with no black gaps at any aspect ratio from 320×568 to 2560×1440); camera `PerspectiveCamera(42, aspect, 0.1, 80)` at about `(0, 2.3, 8.6)` looking at `(0, 1.3, 0)`. The five lanterns must be readable in the upper-middle band, uncluttered by the DOM title/tagline (upper third) and the stop chips (bottom), on a 1440×900 frame and on 390×844 mobile.
  - **Sky:** gradient dome or large backside sphere/shader from deep blue-green at top to a warm-teal glow at the horizon; faint star field (~180 points, tiny, slow rotation, gentle twinkle) and a soft aurora-like color wash drifting slowly across the upper sky.
  - **Horizon:** two layered low hill silhouettes with soft mist band and a warm-cool horizon glow.
  - **Water:** large dark plane (about 46 × 26) at y = 0 with a custom `ShaderMaterial` (or standard material + generated textures) giving slow horizontal glints/bands, soft fresnel sheen, and a **wake uniform** (pointer world position + decaying strength) that brightens tiny ripples/glints locally; each lantern has an additive reflection streak on the water below it that wobbles.
  - **Lanterns:** one per `STOPS` entry at `lanternSlots(STOPS.length)`; each built from shared geometry (e.g. slightly flattened sphere body with warm `MeshBasicMaterial` tinted toward the stop's `hue` for emissive feel, tiny darker cap, additive glow sprite from `createGlowTexture`) and a smaller inner core sprite; rest pose at slot with slow bob `sin(t*0.6 + phase) * 0.05`, slow yaw, tiny x drift (`±0.12`). Lantern colours stay soft (mix stop `hue` with warm white, not neon).
  - **Micro-interactions (spec §7.17):** lanterns within ~1.8 world units of the pointer's water-plane projection lean/sway toward it (few degrees + small offset, damped spring back); hovered lantern (internal raycast hover or `setHovered` from DOM) brightens body + enlarges glow ~30% and brightens its reflection; water wake glints under the pointer; star twinkle a touch brighter in a soft disc around the pointer's sky direction; ~24 tiny fireflies (Points) drift over the water and scatter lazily within a small radius of the pointer's water projection, resettling.
  - **Press / pick:** `pointerPress(nx, ny)` raycasts from the camera through NDC against the lantern pick volumes (a larger invisible sphere per lantern or the bodies). Hit → `presses++`, return `stop.id`. Miss (water) → drops a soft expanding ripple ring on the water (decays ~4 s), `presses++`, return `undefined`.
  - **Hover:** internal `hoveredId` updated by raycast in `pointerMove` (throttle to every 2nd call or when the pointer moved > 0.01) only when pointer motion is fresh; `setHovered(id)` stores DOM hover id; effective hovered = `domHovered ?? internalHovered`; `getHovered()` returns effective id. Hover state changes the highlight smoothly.
  - **portalPosition(id):** project the lantern's current world position through camera → `{ x, y }` in CSS px using `env.width/env.height` (update width/height in `resize`).
  - **Camera motion:** slow breathing bob (~±0.05 units over ~7 s) and tiny pointer parallax sway (`±0.05` world units, lambda ≈ 2) — both disabled when `env.isReducedMotion()` (and `setReducedMotion` not needed since env reads live). Reduced motion: ambient bob/drift at ~half speed, fireflies ≤ 25% count & no scatter, wake reduced to faint brightness, wheel ignored.
  - **Wheel:** no-op on the hub.
  - **Quality:** `setQuality(q)`/`resize(w,h,dpr,q)` scale star/firefly counts (tier 2: 180 stars / 24 fireflies; tier 1: 120 / 16; tier 0: 70 / 8) and skip glow extras if needed; no post-processing composer. Keep draw calls modest (merge shared geometries; reuse materials).
  - **Update:** everything driven from `update(dt, elapsed)` with `dt` already time-scaled; no allocations inside the loop (preallocate vectors); no per-frame DOM access.
  - **Diagnostics:** increment `presses` on every `pointerPress`, `moves` on `pointerMove`, `wheels` on `wheel`.
  - **dispose():** dispose every geometry, material, texture, and renderer-owned resource created in the module; remove nothing global (no listeners added).

- [ ] **Step 3: Verify the hub with the probe and take screenshots**
  - Run:
    ```
    node tests/browser/run.mjs --path "/tests/browser/probe.html?scene=hub" \
      --wait-for "window.__probe && window.__probe.ready" \
      --eval "window.__probe.diagnostics()" \
      --eval "new Promise(r => setTimeout(() => r(window.__probe.diagnostics()), 800))" \
      --out /tmp/opencode/screenshots/hub.png
    ```
    Expected: `ok: true`; diagnostics `scene: 'hub'`, `frames` > 30, `drawCalls` > 0 and ≤ 150, `lanterns: 5`; screenshot shows sky, hills, water and five visible lanterns.
  - Run with `reduced=1` and `quality=0` variants (screenshots `/tmp/opencode/screenshots/hub-reduced.png`, `hub-q0.png`) → `ok: true`, no errors, scene still complete.
  - Interaction check: `--eval` dispatches `pointermove` to the screen position of the middle lantern, waits 400 ms, evaluates `window.__probe.diagnostics()` → `moves > 0`, `hovered !== null`; then `pointerdown`+`pointerup` at the same spot via `canvas.dispatchEvent(new PointerEvent(...))`? Use `window.dispatchEvent` for move and `probe-canvas.dispatchEvent(new PointerEvent('pointerdown', {...}))` + `window.dispatchEvent(new PointerEvent('pointerup', {...}))` with same `pointerId`, `clientX/Y`, `button: 0`, `bubbles: true` → after 300 ms `picked` equals that stop id and `presses` ≥ 1. Drag check: down on lantern, move 40 px, up → `picked` stays unchanged and `presses` unchanged (only wake moved).

- [ ] **Step 4: Run tests and commit**
  - Run: `node --test tests/unit/` → Expected: all pass (includes hub-layout tests).
  - `git add -A && git commit -m "feat(scene): add The Harbor hub scene with interactive lanterns"`.

---

### Task 7: Shell UI modules and styles

**Files:**
- Create: `js/util/day-time.js`, `js/ui/drift-state.js`, `js/ui/hubUI.js`, `js/ui/hud.js`, `js/ui/rituals.js`
- Create/fill: `css/veil.css`, `css/hub.css`, `css/hud.css`, `css/rituals.css`
- Test: `tests/unit/day-time.test.mjs`, `tests/unit/drift-state.test.mjs`

**Interfaces:**
- Consumes: `js/util/dom.js` (`$, $$, setHidden, formatTime, on`), `js/scenes/manifest.js` (`STOPS, nextStop, stopIndex`), DOM ids from Task 1. Each UI module queries its own elements from `document` inside its factory (no top-level DOM access, so all modules are import-safe in Node).
- Produces:
  - `js/util/day-time.js`: `timeOfDayForHour(hour)` → `'dawn' | 'day' | 'dusk' | 'night'` (floor the value; 5–7 dawn, 8–16 day, 17–19 dusk, 20–4 night).
  - `js/ui/drift-state.js` (pure): `driftPhase(remainingMs)` → `'done'` when `remainingMs <= 0`, `'fading'` when `0 < remainingMs <= 60000`, `'calm'` when `remainingMs > 60000`; `clampTimerMinutes(value, allowed = [0, 5, 10, 15, 30])` → number in `allowed`, else `0` (accepts numeric strings); `nextRemaining(remainingMs, elapsedMs)` → `Math.max(0, remainingMs - elapsedMs)`.
  - `js/ui/hubUI.js`: `createHubUI({ listEl, labelEl, labelTitleEl, labelLineEl, stops, onSelect, onHover })` → `{ showLabel(stop | null, { x, y } = {}), focusStop(id), dispose() }`.
  - `js/ui/hud.js`: `createHud({ stops, actions })` where `actions = { onSoundToggle(), onCalmMotionToggle(checked) }` → `{ setView({ view, stop, nextStop }), showIntroCard(stop), setSoundState(state), openHelp(), closeHelp(), toggleHelp(), isHelpOpen(), setCalmMotion(bool), pauseIdleDim(bool), beginBusy(), endBusy(), announce(text), flashNotice(text), dispose() }`.
  - `js/ui/rituals.js`: `createRituals({ stage, audio, announce, onHaloChange })` → `{ setStop(stop | null), toggleBreathe(force?), isBreathing(), setDriftMinutes(minutes), getDriftMinutes(), stopDrift(), closeDriftMenu(), isDriftMenuOpen(), skipDriftTo(remainingMs), handleVisibility(hidden), wake(), getState(), dispose() }`.
  - CSS files implementing the visual layer for hub, HUD, help popover, rituals, veil, idle dim and reduced-motion variants.

- [ ] **Step 1: Write `js/util/day-time.js` and `js/ui/drift-state.js` with their tests**
  - `tests/unit/day-time.test.mjs`: hours 0 and 4 → `'night'`; 5 and 7 → `'dawn'`; 8 and 16 → `'day'`; 17 and 19 → `'dusk'`; 20 and 23 → `'night'`; 12.5 → `'day'`.
  - `tests/unit/drift-state.test.mjs`: `driftPhase(120000) === 'calm'`, `driftPhase(60001) === 'calm'`, `driftPhase(60000) === 'fading'`, `driftPhase(1) === 'fading'`, `driftPhase(0) === 'done'`, `driftPhase(-5) === 'done'`; `clampTimerMinutes(10) === 10`, `clampTimerMinutes(7) === 0`, `clampTimerMinutes('15') === 15`, `clampTimerMinutes('x') === 0`, `clampTimerMinutes(-5) === 0`; `nextRemaining(5000, 1200) === 3800`, `nextRemaining(500, 1200) === 0`.
  - Run `node --test tests/unit/` → Expected: all pass.

- [ ] **Step 2: Write `js/ui/hubUI.js`**
  - Builds one `<li>` per stop into `listEl`: `<a href="#/<id>" data-stop="<id>" style="--hue: <hue>"><span class="chip-dot" aria-hidden="true"></span><span class="chip-title"><title></span></a>` (use `document.createElement`, not innerHTML with untrusted text; set `aria-label` to `<title> — <line>`; optionally a `title` attribute).
  - Link `click` → `event.preventDefault()`; compute `{ x, y }` from `getBoundingClientRect()` centre; call `onSelect(stop, { x, y })`. Keyboard Enter/Space on the link fires `click` natively → same path.
  - `mouseenter`/`focus` → `onHover(stop.id)`; `mouseleave`/`blur` → `onHover(null)`.
  - `showLabel(stop | null, { x, y } = {})`: hides `labelEl` when `stop` is null; otherwise sets `labelTitleEl.textContent = stop.title`, `labelLineEl.textContent = stop.line`, sets `style.left`/`style.top` clamped inside the viewport (x clamped to `[90, innerWidth - 90]`, y clamped to `[90, innerHeight - 40]`, default `innerWidth / 2, innerHeight * 0.42` when x/y missing), removes `hidden`.
  - `focusStop(id)`: focuses that link if present. `dispose()`: removes listeners.

- [ ] **Step 3: Write `js/ui/hud.js`** implementing this exact behaviour:
  - Queries and owns: `#brand`, `#sound-toggle`, `#sound-label`, `#help-toggle`, `#help`, `#help-close`, `#calm-motion-toggle`, `#credits-list`, `#hub`, `#hub-title`, `#hub-hint`, `#stop-hud`, `#intro-card`, `#intro-title`, `#intro-line`, `#stop-title`, `#stop-line`, `#next-stop`, `#live`, `document.body`, `document.documentElement`.
  - `setView({ view, stop = null, nextStop = null })`: adds `hidden` to `#hub` and removes it from `#stop-hud` for stops (reverse for hub); sets `body.dataset.view = view`; on stops sets `#stop-title.textContent = stop.title`, `#stop-line.textContent = stop.line`, `#next-stop.textContent = 'Next · ' + nextStop.title`, `#next-stop.href = '#/' + nextStop.id`; `#brand` text "Serenity" on hub and "← Serenity" with `aria-label="Back to Serenity"` on stops; `document.title` = `'Serenity — a place to linger'` on hub, `stop.title + ' — Serenity'` on stops. When leaving a stop, hide `#intro-card` and clear its timer.
  - `showIntroCard(stop)`: fills title/line; removes `hidden`; forces reflow (`void card.offsetWidth`); adds class `is-visible` on the next frame; after 3500 ms removes `is-visible` and after a 700 ms fade adds `hidden` again (store both timers; a new call clears old timers). Add `data-state="intro"`? not needed.
  - `setSoundState(state)` with state `'on' | 'off' | 'locked'`: `#sound-toggle.dataset.soundState = state`; `aria-pressed` = `state === 'on' ? 'true' : 'false'`; `#sound-label.textContent` = `'Sound on' | 'Sound off' | 'Tap for sound'`.
  - Help: `#help-toggle` click → `toggleHelp()`; `#help-close` click → `closeHelp()`; `#calm-motion-toggle` click → reads current `aria-checked` (`'true'`/`'false'`), calls `actions.onCalmMotionToggle(next)` (main calls `hud.setCalmMotion(...)` back). `openHelp()`: `showPopover()` in try/catch (fallback `hidden = false`), sets `#help-toggle` `aria-expanded="true"`, pauses idle dim, populates `#credits-list` (from stops with `audio?.title`: `<li><strong>title</strong> — artist <span class="credit-license">(license)</span></li>`, else one `<li>Sounds are woven live in your browser.</li>`), focuses `#help-close`. `closeHelp()`: `hidePopover()` try/catch (fallback `hidden = true`), `aria-expanded="false"`, resumes idle dim unless paused for another reason, focuses `#help-toggle`. `isHelpOpen()` returns whether `#help` matches `:popover-open` (try/catch → `!hidden`). `toggleHelp()`. When help is closed by light-dismiss, a `toggle` event listener on `#help` syncs `aria-expanded`, idle-dim pause and returns focus to `#help-toggle` if focus fell to body.
  - `setCalmMotion(bool)`: `#calm-motion-toggle` `aria-checked` = String(bool), toggles class `is-on` on the button.
  - `beginBusy()`/`endBusy()`: sets/removes `document.body.dataset.transitioning = 'true'`.
  - `announce(text)`: sets `#live.textContent = ''` then `text` (microtask/rAF not required; plain assignment is fine).
  - `flashNotice(text)`: stores original `#hub-hint` text once, sets `#hub-hint.textContent = text`, restores after 6000 ms (clear prior timer).
  - Idle dim: listens to window `pointermove`, `pointerdown`, `keydown`, `focusin` (passive where possible) → removes `body.classList` `is-idle` and restarts a 5000 ms timer; when it fires: skip if paused or if `document.activeElement` is an interactive element inside HUD (`#hud-top, #stop-hud, #help`) — otherwise add `is-idle`. `pauseIdleDim(bool)` keeps a `pauseCount` (multiple reasons: help open, halo on, drift menu open, drift active) and clears `is-idle` while paused > 0. `#sound-toggle` click → `actions.onSoundToggle()`.
  - `dispose()` clears timers and listeners.

- [ ] **Step 4: Write `js/ui/rituals.js`** implementing this exact behaviour:
  - Queries and owns: `#breathe-halo`, `#breathe-caption`, `#breathe-toggle`, `#drift-toggle`, `#drift-menu`, `#drift-status`, `#wake-hint`, `#sleep-dim`, `document.body`.
  - State object: `{ breathing: false, driftMinutes: 0, endsAt: null, remainingMs: 0, sleeping: false, fading: false, hiddenRemaining: null }`. Interval handles: `breatheInterval` (caption swap), `driftInterval` (250 ms).
  - **Breathe:** `toggleBreathe(force)` sets on/off; on: `#breathe-halo.hidden = false`, `aria-pressed="true"`, caption starts `"breathe in"`, caption interval every 4000 ms swaps "breathe in"/"breathe out"; if `stage.isReducedMotion()` (or body `data-calm="on"` for testability) add class `is-still` to the halo; `announce('Breathing guide on. Breathe in… and out, slowly.')`; `onHaloChange(true)`. Off: hides halo, clears interval, `aria-pressed="false"`, removes `is-still`, `onHaloChange(false)`. `setStop(null)` and `setStop(stop)` turn breathing off silently (reset state, hide). Clicking `#breathe-toggle` toggles.
  - **Drift-off menu:** `#drift-toggle` click toggles the popover: open with `showPopover()` try/catch + `aria-expanded="true"`; close with `hidePopover()` + `aria-expanded="false"`; call `onMenuChange?` not needed (main pauses idle dim via `getState().menuOpen`? Keep simple: `isDriftMenuOpen()`; main polls or uses `toggle` listener: rituals exposes `onMenuToggle` via `onHaloChange`? — add `onActivityChange` optional callback param? Interface is fixed: `{ stage, audio, announce, onHaloChange }`. Simpler: main pauses idle dim only for breathing halo and active drift, not for the drift menu; acceptable (5s menu open then dim — popover focus keeps it visible anyway). Drop the "drift menu pauses idle dim" requirement.)
  - `setDriftMinutes(minutes)`: `const m = clampTimerMinutes(minutes)`; clear drift interval & sleep state visuals (call internal reset without announcements); if `m === 0` → `driftMinutes = 0`, status empty, all `[data-minutes]` `aria-checked` reflect selection, return. Else `driftMinutes = m`, `endsAt = performance.now() + m * 60000`, `remainingMs = m * 60000`, close menu, update radios, start 250 ms interval → `tick()`.
  - `tick()`: `now = performance.now()`; `remainingMs = Math.max(0, endsAt - now)`; `phase = driftPhase(remainingMs)`; `#drift-status.textContent = 'drifting off in ' + formatTime(Math.ceil(remainingMs / 1000))`. If phase === `'fading'`: if not yet fading → `fading = true`, `audio.sleepFade(Math.min(60, remainingMs / 1000))`? Pinned: cf. spec — audio fades over the final 60 s; if the chosen timer is ≤ 5 min the fading phase always lasts 60 s maximum. When entering fading: if remainingMs ≥ 60000 call `audio.sleepFade(60)`; else (skipDriftTo) call `audio.sleepFade(remainingMs / 1000)`. Then per tick: `progress = 1 - remainingMs / Math.max(1, fadingTotalMs)`; reduced = `stage.isReducedMotion() || document.body.dataset.calm === 'on'`; `stage.setTimeScale(reduced ? 1 : 1 - 0.88 * progress)`; `#sleep-dim.style.opacity = String(0.15 * progress)`. If phase === `'done'`: clear interval; `sleeping = true`; `fading = false`; `remainingMs = 0`; `#drift-status.textContent = ''`; `stage.setTimeScale(reduced ? 1 : 0.12)`; `#sleep-dim.style.opacity = '0.15'`; `#wake-hint.hidden = false`; `announce('Drifting off.')`.
    - `fadingTotalMs` is captured when entering the fading phase (= remainingMs at that moment, capped at 60000).
  - `skipDriftTo(remainingMs)`: test helper — if no drift is active, start a 5-minute drift first; then set `endsAt = performance.now() + remainingMs`, `remainingMs`, clear `fading/sleeping`, and restart interval so the fading/done logic runs against that remaining time (fadingTotalMs = max(remainingMs, 1) on entering fading).
  - `wake()`: if not (`fading || sleeping || endsAt`) → return. Clear interval; `sleeping = false; fading = false; driftMinutes = 0; endsAt = null; remainingMs = 0`; radios reset to `0`; status empty; `stage.setTimeScale(1)`, `audio.wakeFade(2)`; ramp `#sleep-dim` opacity to 0 over 2 s (set style transition `'opacity 2s linear'`, set opacity `'0'`, then after 2100 ms clear transition); `#wake-hint.hidden = true`; `announce('Awake.')`.
  - `stopDrift()`: silent cleanup (clear interval, reset state, radios to 0, status empty); used by `setStop` and when leaving a stop — also resets time scale (`stage.setTimeScale(1)`), audio (`audio.wakeFade(0.6)`), dim to 0 immediately, hides wake hint, no announcements.
  - `setStop(stop)`: breathe off silently; if drifting/sleeping → immediate reset (no wake announcement) via `stopDrift()`; set `--hue` (from stop.hue or '#E8C9A0') on `#breathe-halo` and `#ritual-bar` style; everything hidden as appropriate.
  - `handleVisibility(hidden)`: if hidden and `endsAt !== null` → `hiddenRemaining = Math.max(0, endsAt - performance.now())`, clear interval; if visible and `hiddenRemaining !== null` → `endsAt = performance.now() + hiddenRemaining`, `hiddenRemaining = null`, restart interval (if hiddenRemaining <= 0 the next tick finishes the drift and shows wake hint while tab is visible).
  - `getState()`: `{ breathing, driftMinutes, remainingMs, sleeping, fading: state.fading, menuOpen: isDriftMenuOpen(), breathing: state.breathing }`.
  - `dispose()`: clear intervals and listeners.

- [ ] **Step 5: Fill the four CSS files** (visual quality is part of the bar — read spec §7.4, §7.12–7.14, §7.17 and the palette rules):
  - `css/veil.css`: `#veil { position: fixed; inset: 0; z-index: 40; pointer-events: none; opacity: 0; visibility: hidden; background: radial-gradient(circle at var(--ox, 50%) var(--oy, 50%), var(--vb, #263A5C) 0%, var(--va, #0E1626) 62%, var(--va, #0E1626) 100%); }` with a `::after` grain layer (inline SVG feTurbulence data URI, `opacity: .10`, `mix-blend-mode: overlay`). `#stage { transition: transform 850ms var(--ease-soft), filter 850ms var(--ease-soft); }` and `html.is-veiling #stage { transform: scale(1.035); filter: brightness(.92); }`; under `@media (prefers-reduced-motion: reduce)` disable the transform/filter/transition. Also `html[data-calm="on"]`? (main sets `body.dataset.calm`; add `body[data-calm="on"] #stage { transition: none; transform: none; filter: none; }`.)
  - `css/hub.css`: `#hub` fixed inset 0, flex column, centered, padding with safe areas; `#hub-title` Instrument Serif `clamp(3.6rem, 10vw, 7.5rem)`, letter-spacing `.015em`, soft warm white with a gentle text-shadow, positioned in the upper-middle; `.tagline` small, letter-spacing `.3em`, lowercase or uppercase (builder's eye), `--ink-dim`; `#hub-hint` tiny, `--ink-faint`, sits above the stop list; `#stop-list` flex wrap centered, gap 14–30px, list-style none, padding 0; chips are quiet text links (color `--ink-dim`, font 500 .95rem sans, padding 8px 6px, no underline) with `.chip-dot` 6px circle in `var(--hue)` with soft glow, hover/focus-visible → color `--ink`, dot scales 1.25 & brightens, transition .4s var(--ease-soft); on narrow screens chips wrap to 2+ rows and keep ≥ 40px tap height; `#hub-label` fixed frosted pill (`background: var(--scrim)`, blur 14px, border 1px solid var(--line), radius var(--radius-pill), padding 8px 16px, flex row gap 10px, align baseline, whitespace nowrap; strong in Instrument Serif 1.05rem; span small `--ink-dim`).
  - `css/hud.css`: `#hud-top` fixed top 0 left 0 right 0, flex space-between, align center, padding `calc(14px + var(--safe-top)) clamp(14px, 3vw, 28px) 0`, z-index 20; `#brand` quiet pill or bare wordmark (Instrument Serif 1.35rem); `#sound-toggle[data-sound-state="off"] .sound-dot { opacity: .35; background: transparent; border: 1px solid var(--ink-faint); }`; `"locked"` → dot pulses slowly (opacity .4→1, 2.4s ease-in-out infinite; disabled under reduced motion); `"on"` → warm light dot. `#stop-hud` fixed inset 0, z-index 15; `.stop-meta` fixed left clamp(16px, 3vw, 32px) bottom `calc(20px + var(--safe-bottom))`, max-width min(70vw, 340px), frosted card (blur 10px, `--scrim` at .38, radius 14px, padding 10px 16px), `#stop-title` Instrument Serif clamp(1.4rem, 2.2vw, 2rem), `#stop-line` .9rem `--ink-dim`; on < 720px place `.stop-meta` above the ritual bar (bottom ~96px) and keep it compact. `#ritual-bar` fixed left 50% bottom `calc(18px + var(--safe-bottom))` translateX(-50%), flex row wrap center, gap 8px, padding 6px, frosted pill (`background: var(--scrim)`, blur 14px, border 1px solid var(--line), radius var(--radius-pill)); buttons/links transparent individual pills (hover background rgba(255,255,255,.08)); `#drift-status` small `--ink-dim` padding 0 8px, `:empty { display: none }`; `#intro-card` fixed left 50% top 44% translate(-50%, -50%) z-index 16, frosted card (radius var(--radius-card), blur 14px, `background: var(--scrim-strong)`, border 1px solid var(--line), max-width min(86vw, 440px), padding 26px 34px 24px, text-align center; `#intro-title` Instrument Serif clamp(2rem, 4vw, 2.6rem), `#intro-line` .95rem `--ink-dim`, letter-spacing .04em); opacity 0 translateY(10px) → `.is-visible` opacity 1 translateY(0), transition .8s var(--ease-soft); pointer-events none. `#help` popover: `position: fixed; inset: 0; margin: auto; width: min(92vw, 430px); max-height: min(84vh, 680px); overflow: auto; background: rgba(14,20,31,.86); backdrop-filter: blur(18px); color: var(--ink); border: 1px solid var(--line); border-radius: var(--radius-card); padding: 22px 24px; z-index: 60;` with `::backdrop { background: rgba(4,8,14,.45); backdrop-filter: blur(3px); }`, headings Instrument Serif/small caps labels, `.keys` rows `display:flex; justify-content: space-between`, `kbd`-like `dt` pills, switch button (`role="switch"` track 40×22 rounded with thumb 16px translating on `.is-on`/`[aria-checked="true"]`, border 1px solid var(--line)), `#credits-list` compact list with muted license text. `body.is-idle` → `#hud-top, #stop-hud .stop-meta, #ritual-bar, #breathe-halo, #hub-hint { opacity: .25; }` transition opacity 1.2s var(--ease-soft) (normal state transition .4s); never dim when focus is inside HUD (rule: `body.is-idle :focus-visible { opacity: 1 }` plus hud.js skipping idle when activeElement is a HUD control); `#wake-hint` fixed bottom 110px center, small letter-spaced `--ink-dim`, fade-in .8s; popover elements not dimmed. Reduced-motion: no pulse/pop animation.
  - `css/rituals.css`: `#breathe-halo` fixed inset 0 z-index 12 flex column align center justify-center, padding-top ~4vh; `.halo-rings` position relative width 220px height 220px display grid place-items center; `.halo-ring-a` absolute 220px circle border 2px solid `color-mix(in srgb, var(--hue) 55%, transparent)` with rgba fallback; `.halo-ring-b` absolute 140px circle background `color-mix(in srgb, var(--hue) 16%, transparent)`; `.halo-core` 46px circle radial-gradient(circle, color-mix(in srgb, var(--hue) 75%, white) 0%, transparent 70%), filter blur(2px), opacity .8; `@keyframes halo-breathe { 0% { transform: scale(.8) } 50% { transform: scale(1.25) } 100% { transform: scale(.8) } }` applied to `.halo-rings` as `halo-breathe 8s ease-in-out infinite`; `#breathe-halo.is-still .halo-rings { animation: none; }`; `#breathe-caption` margin-top 18px, .78rem, letter-spacing .34em, uppercase, `--ink-dim`; under `@media (prefers-reduced-motion: reduce)`: `.halo-rings { animation: none; }` and disable `#sound-toggle` pulse. `#sleep-dim` transition none by default (JS sets opacity inline). `#wake-hint` lives in hud.css.
  - Overlays must let pointer events pass to the canvas everywhere except on real controls (verify: `#hub`, `#stop-hud`, `#ritual-bar`, `#hud-top`, `#hub-label`, `#breathe-halo`, `#intro-card` have `pointer-events: none`; their `a, button` children have `pointer-events: auto`). Respect safe areas. Text contrast ≥ 4.5:1 against its scrim.

- [ ] **Step 6: Verify**
  - `node --test tests/unit/` → all pass (day-time, drift-state + earlier).
  - Static page check (main.js is still the placeholder, so the page shows the hub text only):
    ```
    node tests/browser/run.mjs --path "/" --out /tmp/opencode/screenshots/static-shell.png \
      --eval "getComputedStyle(document.getElementById('stop-hud')).display" \
      --eval "getComputedStyle(document.getElementById('hub-title')).fontFamily.includes('Instrument Serif')" \
      --eval "document.fonts.check('16px \"Instrument Serif\"')" \
      --eval "getComputedStyle(document.getElementById('ritual-bar')).pointerEvents" \
      --eval "[...document.styleSheets].every(s => { try { return [...s.cssRules].length >= 0 } catch { return true } })"
    ```
    Expected: `ok: true`; evals `["none", true, true, "none", true]`; `consoleErrors: []`; screenshot shows a styled dark hub with the serif "Serenity" title, tagline and hint.

- [ ] **Step 7: Commit** — `git add -A && git commit -m "feat(ui): add HUD, hub list, rituals and shell styles"`.

---

### Task 8: Mist transitions, app bootstrap, and integration wiring

**Files:**
- Create: `js/transition.js`, `tests/unit/transition.test.mjs`
- Replace: `js/main.js` (the full orchestrator; remove the placeholder comment)

**Interfaces:**
- Consumes: everything from Tasks 2, 4, 5, 7; hub scene module `js/scenes/hub.js` (Task 6); stop modules resolved dynamically from the manifest.
- Produces:
  - `js/transition.js`: `createTransition({ veilEl, stage, loadScene, shouldReduceMotion, hooks = {} })` → `{ go(route, { origin = null, instant = false, fromVeil = null, toVeil = null } = {}), cancelPending(), isBusy(), currentRoute() }`.
    - `route`: `{ view: 'hub' }` or `{ view: 'stop', stop }`.
    - `loadScene(route)` → Promise of a scene handle or `null` (when the stage is unavailable). `hooks`: `{ beforeCover?(route), onSwap?(prevRoute, route, scene), afterEntered?(route, scene), onError?(route, error) }` — all optional.
  - `window.__serenity` debug API (always present): `{ bootId, get state(), get route(), get sceneId(), get scene(), diagnostics(): { view, webgl, quality, dpr, coarsePointer, reducedMotion, calmMotion, state, route, sceneId, bootId, scene: sceneHandle?.diagnostics?.() ?? null, audio, hud: { sound }, rituals, hovered } }` where `state` is `'loading' | 'transitioning' | 'idle'`, `route` is `'hub'` or a stop id, `audio` is `audio.diagnostics()`, `rituals` is `rituals.getState()`. Page errors and unhandled rejections are collected into an `errors` array included in `diagnostics()`.

- [ ] **Step 1: Write `js/transition.js`** with this exact behaviour:
  - No top-level DOM/WAAPI access (import-safe in Node). Veil animation uses `veilEl.animate(keyframes, options)` when it exists (WAAPI); await the animation's `finished` promise inside try/catch. If `veilEl.animate` is missing, animations resolve immediately.
  - Constants: `COVER_MS = 850`, `REVEAL_MS = 1050`, `REDUCED_MS = 175`, easing `'cubic-bezier(0.22, 1, 0.36, 1)'`.
  - `go(route, opts)`:
    1. If a transition is in flight → store `pending = { route, opts }` (replacing any older pending) and return a promise that resolves when that pending request has been processed (chain it on the same completion mechanism). Never start a second transition concurrently.
    2. If idle and `route` equals the current route (hub === hub; stops by id) → return resolved.
    3. Set busy. `hooks.beforeCover?.(route)`.
    4. If `!instant`: set veil CSS vars `--ox`/`--oy` from `origin.x/y` (px; default 50% / 50% using `'50%'` strings), `--va` = `fromVeil?.[0] ?? '#0E1626'`, `--vb` = `fromVeil?.[1] ?? '#263A5C'`; make `veilEl.hidden = false` / `style.visibility = 'visible'`; if reduced (`shouldReduceMotion()`) animate `opacity [0, 1]` over 175 ms, else animate `clipPath: ['circle(0% at Xpx Ypx)', 'circle(150% at Xpx Ypx)']` and `opacity: [0, 1]` over 850 ms with fill `'forwards'`; set `veilEl.style.opacity = '1'` when done. If not reduced, add class `is-veiling` to `document.documentElement`. If `instant`: make veil visible & opaque immediately with no animation.
    5. While the veil is opaque (for `instant`, directly): `const prev = currentScene; let nextScene = null; try { nextScene = await loadScene(route); } catch (error) { ...rollback: keep prev scene, call hooks.onError?.(route, error), restore CSS var colors of prev? (main's onSwap hasn't run) → then reveal veil if it was shown, clear busy, run pending, resolve; return; }`. On success: `stage.setScene(nextScene, { resetClock: true })` (stage handles null); `hooks.onSwap?.(prevRoute, route, nextScene)`; set `currentRoute = route`, `currentScene = nextScene`; dispose `prev` if it exists and `prev !== nextScene` (wrap in try/catch). Set veil colors to arriving: `--va`/`--vb` from `toVeil` (when provided).
    6. If `!instant`: reveal — remove `is-veiling` after? (keep during reveal; remove at end); if reduced: animate `opacity [1, 0]` 175 ms; else animate `opacity [1, 0]` 1050 ms; after finished set `veilEl.style.opacity = '0'`, `veilEl.style.visibility = 'hidden'`, remove `is-veiling`.
    7. `hooks.afterEntered?.(route, nextScene)`.
    8. Clear busy; if `pending` exists → take it (clear slot), chain `go(pending.route, pending.opts)` and resolve this call after it completes.
    - For `instant`: skip veil cover/reveal and the `is-veiling` class; steps 3, 5, 7 still run.
  - **Reduced/instant veil rule:** `instant` = no veil animation and no `is-veiling`. `shouldReduceMotion()` may be evaluated live at call time.
  - `cancelPending()` drops any queued pending request (resolves its promise). `isBusy()` / `currentRoute()` getters.
  - `veilEl` cleanup in `finally`: if a swap/loader error happened, still bring the veil back to hidden/opacity 0 (reduced or normal reveal as appropriate) and remove `is-veiling`.

- [ ] **Step 2: Write `tests/unit/transition.test.mjs`** with fakes (no real DOM): `makeVeil()` = `{ style: { setProperty() {}, opacity: '', visibility: '', hidden: false }, animate: (kf, opt) => { calls.push({ kf, opt }); return { finished: Promise.resolve(), cancel() {} }; } }`; `makeStage()` = `{ available: true, setScene: (h) => { stageCalls.push(h && h.id); } }`; loader with controllable deferreds; hooks recorder; `shouldReduceMotion` flag. Cases:
  - (a) `go(stopA)` runs hooks in order `beforeCover, onSwap, afterEntered` with `onSwap(prev=null-ish, route, handleA)`, calls `loader` once, calls `setScene(handleA)`, veil animated (cover + reveal calls recorded).
  - (b) deferred A: start `go(A)` (don't resolve loader yet), then `go(B)`, `go(C)` → resolve A's loader, await all → `loader` called for A then C only (never B); final `currentRoute()` is C; `setScene` last arg is handle C; handle A disposed; handle C not disposed; `isBusy() === false`.
  - (c) failing loader for A while on hub: `onError(routeA, error)` called, stage's current scene still the hub handle (no `setScene(null)`), hub handle not disposed, `isBusy() === false`, veil opacity 0/hidden; then `go(B)` with a good loader succeeds.
  - (d) `go` to current route while idle → loader/hooks not called.
  - (e) `shouldReduceMotion = () => true` → cover/reveal animations use 175 ms opacity-only keyframes (no clipPath keyframes).
  - (f) `instant: true` → no `animate` calls, `setScene` and hooks still run.
  - Run `node --test tests/unit/` → all pass.

- [ ] **Step 3: Write `js/main.js`** implementing:
  - Imports: `* as THREE` not needed directly; `createPrefs` from `./prefs.js`; `STOPS, HUB, getStop, nextStop, stopIndex` from `./scenes/manifest.js`; `createRouter, routeHref` from `./router.js`; `createStage` from `./stage.js`; `createAudioEngine` from `./audio/engine.js`; `createTransition` from `./transition.js`; `createHubUI` from `./ui/hubUI.js`; `createHud` from `./ui/hud.js`; `createRituals` from `./ui/rituals.js`; `timeOfDayForHour` from `./util/day-time.js`; `createRng` from `./util/math.js`; `$, on` from `./util/dom.js`.
  - Safe storage wrapper: `let storage = null; try { storage = window.localStorage; storage.getItem('serenity.sound'); } catch { storage = null; }` → `prefs = createPrefs(storage)`.
  - Reduced motion: `mq = window.matchMedia('(prefers-reduced-motion: reduce)')`; `reducedMotion = () => prefs.calmMotion() || mq.matches`; apply: `stage.setReducedMotion(reducedMotion()); document.body.dataset.calm = reducedMotion() ? 'on' : 'off'; hud.setCalmMotion(reducedMotion());` on init, on `mq` change, and on help toggle: `prefs.setCalmMotion(checked)`; recompute; `hud.setCalmMotion(checked && true)` — pinned: after a manual toggle the switch shows the explicit pref (`checked`), and `hud.setCalmMotion(prefs.calmMotion() || mq.matches)`; announce "Calm motion on." / "Calm motion off." (no scene rebuild; stage forwards `setReducedMotion`).
  - Boot: enter `state = 'loading'`; create stage, audio, router, hud, hubUI, rituals, transition in dependency order; wire buttons; subscribe router; call `router.start()`; set `window.__serenity` before starting.
  - `loadScene(route)`: if `!stage.available` → return `null`. If hub → `const mod = await import('./scenes/hub.js'); return mod.default(envFor(null))`. Else `const mod = await import(new URL(stop.module, new URL('./scenes/manifest.js', import.meta.url)).href); return mod.default(envFor(stop))`. `envFor(stop)`: `stage.createEnv({ timeOfDay: stop && stop.timeOfDay ? timeOfDayForHour(new Date().getHours()) : null, rng: createRng(stop ? stop.id : 'hub'), sfx: (name) => audio.sfx(name) })`.
  - `routeOf(routerRoute)`: `routerRoute.view === 'stop' ? { view: 'stop', stop: routerRoute.stop } : { view: 'hub' }`; `veilOf(route)`: stop ? stop.veil : HUB.veil; `hueOf(route)`: stop ? route.stop.hue : HUB.hue; `routeId(route)`: stop id or `'hub'`.
  - Router subscription: `router.onChange((r, meta) => { const route = routeOf(r); const target = route; const fromVeil = currentRouteKey ? veilOf(currentRouteObj) : HUB.veil; if (meta.reason === 'init') { transition.go(target, { instant: true, fromVeil, toVeil: veilOf(target) }); } else { transition.go(target, { origin: meta.origin, fromVeil, toVeil: veilOf(target) }); } })`. For hub → hub (unknown-hash emission while already on hub) transition's same-route rule makes it a no-op.
  - Transition hooks:
    - `beforeCover()`: `hud.beginBusy()`; hide hub label & reset DOM hover (`hubUI.showLabel(null)`).
    - `onSwap(prev, route, scene)`: `hud.setView({ view: route.view, stop: route.stop ?? null, nextStop: stop ? nextStop(stop.id) : null })`; body CSS vars: `document.body.style.setProperty('--hue', hueOf(route))`, `'--veil-a'`/`'--veil-b'` from `veilOf(route)`; `document.body.dataset.stop = route.view === 'stop' ? route.stop.id : ''`; set state vars (`routeKey`, `currentHandle = scene`, `currentStop = route.stop ?? null`); `rituals.setStop(currentStop)`; `audio.setStop(currentStop)`; `hubScene = route.view === 'hub' ? scene : null`? (hub hover polling uses `scene?.getHovered?.()`); focus: stop → `stopTitle.focus({ preventScroll: true })` (the element is in `#stop-hud`), hub → focus `#hub-title` (set `tabindex="-1"` on it at boot so it can receive focus); `hud.announce(...)`: stop → `Entered ${stop.title} — ${stop.line}. ${stopIndex(stop.id) + 1} of ${STOPS.length}.`; hub → `Back at Serenity. Choose a place to linger.`; `syncSound()` (pill state).
    - `afterEntered(route)`: `hud.endBusy()`; if stop → `hud.showIntroCard(route.stop)`; state = `'idle'`.
    - `onError(route)`: `hud.endBusy()`; state = `'idle'`; `hud.flashNotice('that light drifted out of reach'); hud.announce('That place could not be reached. You are back at Serenity.')`; if current route is not hub → `router.go({ view: 'hub' })` (veil transition back, no origin); else keep hub.
    - state: set `'transitioning'` right before calling `transition.go` for non-init navigations, `'idle'` in `afterEntered`; for init set `state = 'transitioning'` then `'idle'`.
  - Hub UI wiring: `createHubUI({ ..., onSelect: (stop, origin) => router.go({ view: 'stop', stop }, { origin }), onHover: (id) => { domHoveredId = id; hubScene?.setHovered?.(id); } })`. Stage `onPressResult: (stopId, { px, py }) => router.go({ view: 'stop', stop: getStop(stopId) }, { origin: { x: px, y: py } })`.
  - Hub hover sync via `onTick` (each frame): if current view is hub and `scene?.getHovered`: compute `hov = scene.getHovered() ?? domHoveredId`; if changed → `hubUI.showLabel(hov ? getStop(hov) : null, position)` where position = `scene.portalPosition?.(hov)` when hov comes from the canvas, else the stored DOM hover origin (chip rect centre captured from the `onHover` callback via `document.querySelector('[data-stop="' + id + '"]').getBoundingClientRect()`), fallback `{ x: innerWidth/2, y: innerHeight*0.42 }`; also update `currentHoveredId` for diagnostics.
  - Sound: `soundEnabled = prefs.soundOn()`; `unlocked = false`; `currentStop = null`; `syncSound()`: `audio.setEnabled(soundEnabled)`; state = `!soundEnabled ? 'off' : (routeKey !== 'hub' && !unlocked ? 'locked' : 'on')`; `hud.setSoundState(state)`. First-gesture unlock: listen `pointerdown` and `keydown` on `window` (capture, passive) once (remove after first success): `audio.unlock().then(ok => { unlocked = true; if (ok && soundEnabled && currentStop) audio.setStop(currentStop); syncSound(); })`. Toggle: `soundEnabled = !soundEnabled; prefs.setSoundOn(soundEnabled); if (soundEnabled && !unlocked) unlockAudio(); if (soundEnabled && unlocked && currentStop) audio.setStop(currentStop); syncSound(); hud.announce(soundEnabled ? 'Sound on.' : 'Sound off.')`.
  - Calm motion: as above; `hud` actions: `{ onSoundToggle: toggleSound, onCalmMotionToggle: (checked) => setCalmMotion(checked) }`.
  - Rituals: `createRituals({ stage, audio, announce: (t) => hud.announce(t), onHaloChange: (on) => { haloOn = on; hud.pauseIdleDim(helpOpen || haloOn || drifting); } })` — simpler: call `hud.pauseIdleDim(haloOn || hud.isHelpOpen() || rituals.getState().fading || rituals.getState().sleeping)` from onTick when it changes (track `lastPause`).
  - Shortcuts: document `keydown`: ignore if `e.metaKey || e.ctrlKey || e.altKey` or target matches `input, textarea, select, [contenteditable]`; `Escape`: if `hud.isHelpOpen()` → `hud.closeHelp()`; else if `rituals.isDriftMenuOpen()` → `rituals.closeDriftMenu()`; else if routeKey !== 'hub' → `router.go({ view: 'hub' }, { origin: null })`; `m`/`M` → toggleSound(); `b`/`B` → if routeKey !== 'hub' → rituals.toggleBreathe(); `?` → hud.toggleHelp(); digits `1`–`9` → if routeKey === 'hub': `const s = STOPS[Number(e.key) - 1]; if (s) { const rect = document.querySelector('[data-stop="' + s.id + '"]')?.getBoundingClientRect(); router.go({ view: 'stop', stop: s }, { origin: rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null }); }`.
  - Visibility: `document.addEventListener('visibilitychange', () => { audio.setHidden(document.hidden); rituals.handleVisibility(document.hidden); })`.
  - Drift wake: window capture `pointerdown`/`keydown` → if `rituals.getState().fading || rituals.getState().sleeping` → `rituals.wake()` (do not stop propagation).
  - Diagnostics capture: `const pageErrors = []; window.addEventListener('error', e => pageErrors.push(String(e.message || e.error || 'error'))); window.addEventListener('unhandledrejection', e => pageErrors.push(String(e.reason?.message || e.reason || 'rejection')));`.
  - Idle-dim pause sync in onTick: `const p = hud.isHelpOpen() || rituals.getState().breathing || rituals.getState().driftMinutes > 0; if (p !== lastPause) { lastPause = p; hud.pauseIdleDim(p); }`.
  - `bootId = Math.random().toString(36).slice(2) + Date.now().toString(36)`.
  - No audio is ever started on the hub: `audio.setStop(null)` on hub swap and never call `setStop(stop)` while `routeKey === 'hub'`.

- [ ] **Step 4: Verify in headless Chrome (hub-only; stop modules land in Task 9–13)**
  - Hub load: `node tests/browser/run.mjs --path "/" --wait-for "window.__serenity && window.__serenity.state === 'idle'" --eval "window.__serenity.diagnostics()" --eval "document.querySelectorAll('#stop-list a').length" --out /tmp/opencode/screenshots/shell-hub.png`
    → Expected: `ok: true`; evals: diagnostics object with `view: 'hub'`, `sceneId: 'hub'`, `webgl: 'on'`, `state: 'idle'`, `audio.context: 'none'`, `reducedMotion: false`, `calmMotion: false`, `errors: []`; second eval `5`; screenshot shows hub scene + title + 5 chips + top bar.
  - Help/settings evals in one run (`--path "/"`, wait idle), with Promises for waits:
    - `(() => { document.getElementById('help-toggle').click(); return document.getElementById('help').matches(':popover-open'); })()` → `true`
    - `document.getElementById('credits-list').children.length >= 1` → `true`
    - `(() => { document.getElementById('calm-motion-toggle').click(); return [window.__serenity.diagnostics().reducedMotion, window.__serenity.diagnostics().calmMotion, localStorage.getItem('serenity.motion'), document.body.dataset.calm]; })()` → `[true, true, 'calm', 'on']`
    - `(() => { document.getElementById('calm-motion-toggle').click(); return [window.__serenity.diagnostics().reducedMotion, localStorage.getItem('serenity.motion')]; })()` → `[false, 'auto']`
    - `(() => { document.getElementById('help-close').click(); return document.getElementById('help').matches(':popover-open'); })()` → `false`
  - Sound toggle on hub: `--path "/" --autoplay-ok` → click `#sound-toggle` → eval returns `[btn.getAttribute('aria-pressed'), document.getElementById('sound-label').textContent]` → `['false', 'Sound off']`; click again → `['true', 'Sound on']`; `window.__serenity.diagnostics().audio.context` stays `'none'`; `localStorage.getItem('serenity.sound')` toggles `'off'`/`'on'`.
  - Reduced-motion emulation: `--reduced-motion --path "/"` → diagnostics `reducedMotion: true`, `calmMotion: false`; calm switch `aria-checked === 'true'`.
  - Keyboard hub: press `2` (dispatch `new KeyboardEvent('keydown', { key: '2', bubbles: true })` on window) → since `cloudfield.js` does not exist yet, expect the calm error path: after ≤ 3 s `state === 'idle'` and `view === 'hub'`, `errors` (captured page errors) empty, and the console has no `console.error` (module fetch failure shows only in `failedRequests`); `#hub-hint` briefly shows the notice text.
  - Unknown hash: `--path "/#/nope" --wait-for "window.__serenity && window.__serenity.state === 'idle'" --eval "location.hash" --eval "window.__serenity.diagnostics().view"` → `"#/"` (or `"#"`) and `"hub"`; `ok: true`.
  - `--path "/#/stillwater"` before scene modules exist → lands on hub (`view: 'hub'`, `state: 'idle'`, no page errors in `errors`, `errors: []`; module fetch 404 may appear in `failedRequests`).
  - `node --test tests/unit/` → all pass.

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: add mist transitions and main app bootstrap"`.

---

### Task 9: Stillwater scene

**Files:**
- Create: `js/scenes/stillwater.js`

**Interfaces:**
- Consumes: scene contract (`env`, hub-style handle minus hub-only methods), `three`, `../util/math.js`, `../util/shaders.js`. `env.timeOfDay ∈ {'dawn','day','dusk','night'}` (fallback `'dusk'`).
- Produces: `export default function createStillwater(env)`; `diagnostics()` → `{ id: 'stillwater', presses, moves, wheels, rings, timeOfDay, reduced, quality }` where `rings` counts currently live ripple rings (0..8) and `presses` increments per press.

- [ ] **Step 1: Implement `js/scenes/stillwater.js`** per spec §7.5 "Stillwater" and §7.17 (Stillwater row). Requirements checklist:
  - Palette by `timeOfDay`: four sets (dawn: peach/pale blue + low warm sun; day: mint/soft blue + diffuse light; dusk: lavender/rose + deep gold horizon; night: indigo + moon + more fireflies). Low saturation; stop's `veil`/`hue` respected for HUD harmony.
  - Sky dome/backdrop gradient covering the full viewport at any aspect; far bank mist band; reeds (instanced or simple blade meshes/planes) and smooth bank stones silhouette; sun/moon with additive glow and a broken reflection path on the water.
  - Water: custom `ShaderMaterial` plane (~40×28) with 3–4 slow directional sine swells (low amplitude, fading with distance to a mirror far field), fresnel-ish gradient sky reflection, soft glints, ripple rings (uniform array or small data-texture; up to 8 live rings from presses + gentle wake trail from pointer motion) distorting normals/glints; pointer-projected swell under cursor.
  - Lily pads (~10–16: notched flattened discs, slightly different green tones, bob ±0.01 and drift slowly in a small radius) and fireflies (Points; tier 2 ≈ 44, tier 1 ≈ 26, tier 0 ≈ 12; blinking sin, slow wander; night adds ~30% more or brighter).
  - Drifting petals (~6) and a few slow lily flowers optional.
  - **Micro-interactions:** (proximity) swell under cursor, reeds bend away from pointer x with damped spring back, fireflies drift away within a small radius and resettle (glow up slightly near pointer), lily pads near pointer nudge/rotate/bob deeper, horizon mist thins slightly near pointer, moon/sun glint path shifts; (motion wake) faint trailing water wake along pointer path fading ~3 s, petals swirl in the wake; (press) expanding concentric ripple rings at press point, up to 8 live, decay ~5 s, `rings` in diagnostics; `presses++`.
  - **Wheel (fine pointers only):** camera lowers toward the waterline by up to 25% over the accumulated wheel range (accumulator clamped 0..1, eased), gentle; ignored in reduced motion.
  - **Reduced motion:** camera at default fixed (no bob/sway/parallax, wheel ignored), water swells/glints at ~half speed & amplitude, fireflies ≤ 25% count and no scatter, ripple rings on press kept but smaller (60%) and fewer (max 4), wake trail reduced to faint glints.
  - Camera: PerspectiveCamera ~48° fov, positioned above water looking across the pond at a gentle eye-level angle (~1.6–2.2 units above water); full default composition must show water (≥ 55% of frame), sun/moon + reflection, lily pads, reeds at edges.
  - Tier scaling + `resize(w,h,dpr,quality)` + `setQuality(q)` handle aspect changes (recompute camera aspect, uniforms resolution); no per-frame allocations; `scene.background` or sky dome covers all; `dispose()` frees every geometry/material/texture.
  - `palette: { hue: '#8FA6C4', veil: ['#EFE2D8', '#C9D3E3'] }`.
  - `pointerLeave()` settles pointer-driven state smoothly (reeds/fireflies/pads relax).

- [ ] **Step 2: Verify with probe + interactions + screenshots**
  - `node tests/browser/run.mjs --path "/tests/browser/probe.html?scene=stillwater&tod=dusk" --wait-for "window.__probe && window.__probe.ready" --wait-ms 1500 --out /tmp/opencode/screenshots/stillwater.png --eval "window.__probe.diagnostics()"` → `ok: true`, `scene: 'stillwater'`, `frames` > 30, `drawCalls` > 0 ≤ 150, `timeOfDay: 'dusk'`; screenshot shows a convincing pond (sky, water, reflection, lily pads, reeds, glow).
  - Interaction eval: move pointer over the lower-middle (water) with several `pointermove` events across 700 ms, then `pointerdown` + `pointerup` (same coords, `pointerId: 7`, `button: 0`) on `#probe-canvas`, then `pointermove` 5×, wheel event 3× with `deltaY: 120`, wait 600 ms → diagnostics: `moves > 0`, `presses === 1`, `rings >= 1`, `wheels === 3`. Drag check: down, move 40 px, up → `presses` unchanged, `rings` unchanged. Screenshot after press: `/tmp/opencode/screenshots/stillwater-ripple.png` shows rings.
  - Variants: `tod=day`, `tod=night`, `reduced=1`, `quality=0` → each `ok: true` and a screenshot (night shows moon + more fireflies; day is mint/soft blue and not washed out).
  - App integration (works once merged with Task 8): `node tests/browser/run.mjs --path "/#/stillwater" --wait-for "window.__serenity && window.__serenity.state === 'idle'" --eval "window.__serenity.diagnostics()"` → `view: 'stop'`, `sceneId: 'stillwater'`, `errors: []`.

- [ ] **Step 3: Commit** — `git add js/scenes/stillwater.js && git commit -m "feat(scene): add Stillwater pond with ripples, fireflies and reeds"`.

---

### Task 10: Cloudfield scene

**Files:**
- Create: `js/scenes/cloudfield.js`

**Interfaces:**
- Consumes: scene contract, `three`, `../util/math.js`, `../util/shaders.js` (`createGlowTexture`, `createCanvasTexture`, noise chunks).
- Produces: `export default function createCloudfield(env)`; `diagnostics()` → `{ id: 'cloudfield', presses, moves, wheels, pulses, clouds, reduced, quality }` (`pulses` increments on each press).

- [ ] **Step 1: Implement `js/scenes/cloudfield.js`** per spec §7.5 "Cloudfield" and §7.17 (Cloudfield row). Requirements checklist:
  - Fixed dawn palette (peach horizon → soft lavender/blue zenith), huge soft sun-glow region, god-ray-like soft streaks.
  - Clouds without textures: clusters of large billboards using procedurally generated soft fbm/puff canvas textures (generate 2–3 variants at 256–512px, depthWrite off, transparent, soft normal/additive blending very gentle) plus a lower sea of overlapping cloud planes with slow noise drift and depth fog. Layered depth: near wisps, mid banks, far sea; sky gradient dome. Nothing should look like hard-edged sprites or grey smoke.
  - Paper lanterns (~7–9, warm soft glow + tiny body) drifting slowly across at varying depth, vanishing into cloud; 3–4 distant soft birds or petals optional.
  - Light motes (~60 Points, tier-scaled 60/36/18) drifting in sunbeams.
  - **Micro-interactions:** (proximity) nearby cloud billboards and mist drift softly aside around pointer (local wake uniform/screen-space falloff, closing behind), sun glow warms slightly toward pointer; (motion wake) tiny curling swirl left in nearest wisps unwinding ~4 s, motes gather in pointer wake then scatter; lanterns rock on their "strings" (small rotation swing) and drift slightly off course when the pointer brushes them, then resume; (press) slow pulse rings through the cloud sea from the press point (brightness/fog ripple moving outward, ~3–4 s) + small upward burst of drifting seeds/light; `pulses++`, `presses++`.
  - **Wheel (fine pointers only):** eases camera down into the cloud sea (fog thickens, horizon rises) over clamped accumulator; ignored in reduced motion.
  - **Reduced motion:** camera fixed, cloud drift at ~half speed/amplitude, motes ≤ 25%, no parting/wake except faint brightness, pulse smaller/slower, lanterns don't rock.
  - Default camera composition: camera above cloud sea (y ≈ 6–8 units) looking slightly down toward horizon; horizon band in upper-middle third; DOM title (upper third) readable over sky (keep sky area calm there).
  - Quality tiers: fewer billboards/motes/lanterns at tier 1/0; `resize`/`setQuality` update camera aspect, resolution uniforms and counts where practical; `scene.background`/dome covers viewport; no per-frame allocations; `dispose()` complete.
  - `palette: { hue: '#E9BFA8', veil: ['#F4DFD2', '#CDBFDF'] }`.

- [ ] **Step 2: Verify**
  - Probe: `--path "/tests/browser/probe.html?scene=cloudfield" --wait-for "window.__probe && window.__probe.ready" --wait-ms 1500 --out /tmp/opencode/screenshots/cloudfield.png --eval "window.__probe.diagnostics()"` → `ok: true`, `scene: 'cloudfield'`, `frames` > 30, `drawCalls` ≤ 150, `clouds` > 0; screenshot shows soft dawn cloudscape (no hard rectangles/black gaps).
  - Interaction eval: moves across the center + press on canvas + wheel ×3 → `moves > 0`, `presses === 1`, `pulses >= 1`, `wheels === 3`; drag > 10px → no new press. Screenshot after press `/tmp/opencode/screenshots/cloudfield-pulse.png`.
  - Variants: `reduced=1`, `quality=0` → `ok: true`.
  - App integration when merged: `#/cloudfield` loads idle with `sceneId: 'cloudfield'`, no errors.

- [ ] **Step 3: Commit** — `git add js/scenes/cloudfield.js && git commit -m "feat(scene): add Cloudfield dawn cloudscape with parting mist and pulse"`.

---

### Task 11: Hush scene

**Files:**
- Create: `js/scenes/hush.js`

**Interfaces:**
- Consumes: scene contract, `three`, `../util/math.js`, `../util/shaders.js`.
- Produces: `export default function createHush(env)`; `diagnostics()` → `{ id: 'hush', presses, moves, wheels, emberBursts, shootingStars, fireDistance, reduced, quality }` (`emberBursts` increments when a press hits the fire; `shootingStars` counts stars launched by presses or ambient; `fireDistance` is the current press-to-fire result — see below for testability: `lastPressTarget: 'fire'|'sky'|'ground'|null` also included).

- [ ] **Step 1: Implement `js/scenes/hush.js`** per spec §7.5 "Hush" and §7.17 (Hush row). Requirements checklist:
  - Night palette: deep indigo sky (`#0E1626`-ish) to slightly lighter blue near horizon, layered low-poly hills (near dark blue-green, far indigo), a silhouetted pine cluster near the cabin, a small cabin silhouette with one warm amber glowing window (`#F2C48D`) and thin chimney smoke.
  - Starfield: ~450 Points (tier-scaled 450/260/140) in a dome, slow rotation, twinkle; occasional ambient shooting star every 20–40 s.
  - Aurora ribbon: one or two long soft shader ribbons (additive, vertical gradient, slow noise undulation, green-teal to violet, low opacity) drifting in the upper sky.
  - Campfire foreground-left (about x ≈ -2.6, z ≈ 1.8 relative to camera focus): low-poly logs (dark brown/grey) + stone ring, flame from 3–4 overlapping soft additive billboards with flicker (procedural flame gradient texture), rising embers (Points, ~36 at tier 2), warm flickering PointLight (or emissive lighting via shader; if PointLight is used keep total lights ≤ 2) warming the nearby ground and the cabin side.
  - **Micro-interactions:** (proximity) aurora bends/brightens softly toward pointer's horizontal side, fire flames and embers lean away from pointer when near the fire (fire warms/brighter when pointer near), stars near pointer twinkle a touch brighter, foreground grass tufts and pine silhouettes lean gently with pointer horizontal motion, chimney smoke curls toward pointer wake; (motion wake) passing quickly near the fire sends a small swirl of embers upward; (press) press near the fire (raycast/plane distance test: within ~1.3 world units of the fire base) → ember burst + `emberBursts++`, `env.sfx('crackle')`, `lastPressTarget = 'fire'`; press on open sky (above horizon line in screen space and not on fire, i.e. NDC y > horizon threshold ~0.05) → single slow shooting star from that spot, `shootingStars++`, `lastPressTarget = 'sky'`; elsewhere → tiny warm ground glow puff, `lastPressTarget = 'ground'`; always `presses++`.
  - **Wheel (fine pointers only):** eases camera slowly up the hill toward the horizon vista (camera rises & tilts up slightly, cabin recedes), clamped; ignored in reduced motion.
  - **Reduced motion:** camera fixed, star rotation/aurora/fire flicker/grass sway at ~half speed & amplitude, embers ≤ 25% and no swirl, no lean reactions except faint brightness, bursts smaller.
  - **Quality tiers:** star/ember counts, aurora layers (2/2/1), billboard counts; default view must show fire, cabin, hills, aurora and stars clearly in 1440×900 and look composed on 390×844 portrait (fire and cabin both visible).
  - `resize`/`setQuality` update camera aspect and uniforms; no per-frame allocations; `dispose()` complete.
  - `palette: { hue: '#F2C48D', veil: ['#0E1626', '#22355A'] }`.

- [ ] **Step 2: Verify**
  - Probe: `--path "/tests/browser/probe.html?scene=hush" --wait-for "window.__probe && window.__probe.ready" --wait-ms 1500 --out /tmp/opencode/screenshots/hush.png --eval "window.__probe.diagnostics()"` → `ok: true`, `scene: 'hush'`, `frames` > 30, `drawCalls` ≤ 150; screenshot shows night landscape, aurora, stars, cabin window, campfire.
  - Interaction eval: pointermove sweep; press on sky area (e.g. x=900,y=200) → `shootingStars` +1, `lastPressTarget === 'sky'`; press on fire (screen position computed by projecting the fire base — scene exposes no projection helper, so locate via probe: press at the fire's visual position in the 1440×900 screenshot, around x≈330,y≈640; verify `lastPressTarget === 'fire'`, `emberBursts >= 1`, `lastSfx === 'crackle'`); drag > 10px → no press; wheel ×3 → `wheels === 3`. Screenshots: `/tmp/opencode/screenshots/hush-firepress.png`.
  - Variants: `reduced=1`, `quality=0` → `ok: true`.
  - App integration when merged: `#/hush` idle with `sceneId: 'hush'`, no errors.

- [ ] **Step 3: Commit** — `git add js/scenes/hush.js && git commit -m "feat(scene): add Hush night camp with aurora, embers and shooting stars"`.

---

### Task 12: The Quiet Garden scene

**Files:**
- Create: `js/scenes/quietgarden.js`

**Interfaces:**
- Consumes: scene contract, `three`, `../util/math.js`, `../util/shaders.js`.
- Produces: `export default function createQuietGarden(env)`; `diagnostics()` → `{ id: 'quietgarden', presses, moves, wheels, chimes, rakeDistance, stones, reduced, quality }` (`chimes` increments on each stone press, `rakeDistance` accumulates pointer distance while over the sand bed, `stones` = count of stones).

- [ ] **Step 1: Implement `js/scenes/quietgarden.js`** per spec §7.5 "The Quiet Garden" and §7.17 (Quiet Garden row). Requirements checklist:
  - Stylized zen garden from an elevated three-quarter view: rectangular pale sand bed (procedural raked line pattern — canvas texture drawn with parallel/circular grooves around stones, warm off-white sand with subtle grain), low wooden border frame, moss patches (soft green low domes/blobs), stacked smooth stones (3 groups of 1–3 stones, generated from lathe/scaled sphere geometry with matte warm-grey materials, soft shadows via directional + hemisphere/ambient light — keep lights ≤ 3), one small Japanese maple (slender trunk/branches from cylinders, muted red-orange leaf clusters as instanced soft quads/points) swaying gently, background fading into warm mist and a soft wall gradient.
  - Dynamic rake trail: a dynamic canvas texture (e.g. 1024×1024 covering the sand bed, or a second overlay canvas for the trail) — pointer moved over the sand bed raycasts to the ground plane and draws a soft, pale-deepened rake groove along the pointer path (smooth stroke, width ~14–22 px, low contrast), which slowly fades back to clean raked sand over ~20 s (either continuous low-alpha fade redraw with periodic texture upload throttled to ≤ 10 Hz, or shader trail mask); `rakeDistance +=` distance moved while over sand (projected world distance or screen px — use world units and assert `> 0`).
  - Falling leaves (~14 instanced quads / Points) and dust motes in warm light; slow cloud shadow drifting across the sand.
  - **Micro-interactions:** (proximity) leaf clusters above pointer rustle/sway; stones near pointer pick up a faint soft highlight; moss patches near pointer raise a small slow pollen puff (≤ 6 puff particles from a shared pool) when brushed; (motion wake) sand rake trail (main wake), leaves on the sand hop/scurry a few cm away from pointer, loose maple leaves let go and spiral down when pointer passes/lingers under clusters, dust motes shift away; (press) clicking a stone raycasts against stone meshes → stone rocks with a small damped wobble, `env.sfx('chime')`, `chimes++`, `lastPressTarget = 'stone'` (include `lastPressTarget` in diagnostics); press on sand → small circular rake swirl + faint dust puff, `lastPressTarget = 'sand'`; always `presses++`.
  - **Wheel (fine pointers only):** eases camera a little lower/closer toward the stones (clamped), ignored in reduced motion.
  - **Reduced motion:** camera fixed; maple sway/leaves/dust/cloud shadow at ~half amplitude/speed; falling leaves & motes ≤ 25%; proximity reactions brightness-only; rake trail half opacity; press wobble smaller; chime unchanged.
  - Warm late-afternoon palette; default composition fills viewport nicely at 1440×900 and 390×844 (bed, stones, maple and border all visible; mobile may crop edges gracefully). `resize`/`setQuality` update camera aspect, textures resolution (optional tier reduction), particle counts; no per-frame allocations in `update()`; mouse raycasts only for pointer-over-bed / press picking (cache vectors); `dispose()` frees geometries, materials, textures, render targets.
  - `palette: { hue: '#C9A27E', veil: ['#F3E7D3', '#C9D3BA'] }`.

- [ ] **Step 2: Verify**
  - Probe: `--path "/tests/browser/probe.html?scene=quietgarden" --wait-for "window.__probe && window.__probe.ready" --wait-ms 1500 --out /tmp/opencode/screenshots/quietgarden.png --eval "window.__probe.diagnostics()"` → `ok: true`, `scene: 'quietgarden'`, `frames` > 30, `drawCalls` ≤ 150, `stones` ≥ 3; screenshot shows an elevated zen garden with sand grooves, stones, maple, leaves.
  - Interaction eval: pointermove sweep across the sand (e.g. 12 moves across the bed over ~800 ms) → `moves > 0`, `rakeDistance > 0`; press on a stone (find its screen position from the screenshot coordinates; embed a dev-only `window.__probe.scene` no — simply press where a stone is visible) → `presses === 1`, `chimes >= 1`, `lastSfx === 'chime'`, `lastPressTarget === 'stone'`; drag > 10px → no press; wheel ×3 → `wheels === 3`. Screenshots: before/after rake `/tmp/opencode/screenshots/quietgarden-rake.png`.
  - Variants: `reduced=1`, `quality=0` → `ok: true`.
  - App integration when merged: `#/quietgarden` idle with `sceneId: 'quietgarden'`, no errors.

- [ ] **Step 3: Commit** — `git add js/scenes/quietgarden.js && git commit -m "feat(scene): add The Quiet Garden with raked sand, stones and chimes"`.

---

### Task 13: Silent Ink scene

**Files:**
- Create: `js/scenes/silentink.js`

**Interfaces:**
- Consumes: scene contract, `three`, `../util/math.js`, `../util/shaders.js`.
- Produces: `export default function createSilentInk(env)`; `diagnostics()` → `{ id: 'silentink', presses, moves, wheels, blooms, ribbons, reduced, quality }` (`blooms` increments per press).

- [ ] **Step 1: Implement `js/scenes/silentink.js`** per spec §7.5 "Silent Ink" and §7.17 (Silent Ink row). Requirements checklist:
  - Abstract ivory-dark "paper" space (soft warm ivory background `#EFE9DC`-adjacent with subtle vignette/grain feeling — not pure white) holding large slowly morphing ribbons of ink-blue, jade, soft gold, and blush; ribbons are curved strips (procedural `BufferGeometry` strip or tube with additive/normal soft shader showing colour gradient along length, soft alpha edges, translucent layering) flowing in 3D like silk/diluted ink; 5–7 ribbons at varied depth and scale.
  - Backdrop: full-screen domain-warped fbm fluid/paper gradient in muted paper tones with subtle darkening at edges (shader plane or dome; must cover the whole viewport at all aspects).
  - Bokeh specks (~40, tier-scaled 40/24/12) drifting slowly; soft additive glow sprites.
  - **Micro-interactions:** (proximity) whole ink field bends around pointer like water around a finger (shader warp uniform near pointer: 2D flow displacement around pointer NDC with small radius; ribbons curl toward/away as the pointer moves); ribbon ends nearest the pointer stretch slightly toward it and relax; nearby bokeh brighten; (motion wake) bokeh trail in pointer wake, brightening/drifting before dispersing; a very soft bloom of current accent colour follows pointer path briefly and dissolves (no hard cursor dot — soft trail only); (press) "ink bloom" at press point: soft radial colour expansion dispersing over ~4 s (shader ripple + ring/particles); `blooms++`, `presses++`; if press lands near a ribbon's projected screen band, tint the bloom with that ribbon's colour (`lastBloomColor` in diagnostics, default accent ink-blue).
  - **Wheel (fine pointers only):** eases camera forward through the ink field (clamped, subtle), ignored in reduced motion.
  - **Reduced motion:** camera fixed; ribbon flow/bokeh drift at ~half speed & amplitude, bokeh ≤ 25%; warp/wake faint brightness only; bloom smaller/slower.
  - Colour slowly cycles through the stop palette over ~60–90 s. Default view must look rich and balanced at 1440×900 and still composed at 390×844 portrait; DOM text (ritual bar, titles) sits on scrims so light scene is fine.
  - `resize`/`setQuality` update camera aspect/resolution uniforms and particle/ribbon counts where appropriate; no per-frame allocations; `dispose()` complete.
  - `palette: { hue: '#8FB3B8', veil: ['#EFE9DC', '#7C93AE'] }`.

- [ ] **Step 2: Verify**
  - Probe: `--path "/tests/browser/probe.html?scene=silentink" --wait-for "window.__probe && window.__probe.ready" --wait-ms 1500 --out /tmp/opencode/screenshots/silentink.png --eval "window.__probe.diagnostics()"` → `ok: true`, `scene: 'silentink'`, `frames` > 30, `drawCalls` ≤ 150, `ribbons` ≥ 5; screenshot shows flowing colour ribbons on a soft paper field.
  - Interaction eval: sweep pointer + press + wheel ×3 → `moves > 0`, `presses === 1`, `blooms >= 1`, `wheels === 3`; drag > 10px → no press. Screenshot after press `/tmp/opencode/screenshots/silentink-bloom.png`.
  - Variants: `reduced=1`, `quality=0` → `ok: true`.
  - App integration when merged: `#/silentink` idle with `sceneId: 'silentink'`, no errors.

- [ ] **Step 3: Commit** — `git add js/scenes/silentink.js && git commit -m "feat(scene): add Silent Ink with flowing ribbons, colour trail and ink blooms"`.

---

### Task 14: Royalty-free music tracks and credits

**Files:**
- Create: `audio/stillwater.mp3`, `audio/cloudfield.mp3`, `audio/hush.mp3`, `audio/quietgarden.mp3`, `audio/silentink.mp3`
- Create: `CREDITS.md`
- Modify: `js/scenes/manifest.js` (fill `audio.title/artist/license/source` for each stop)

**Interfaces:**
- Produces: five license-cleared looping tracks decoded by the audio engine (`fetch` → `decodeAudioData`), with credits recorded in `CREDITS.md` and manifest audio metadata (`title`, `artist`, `license`, `source` non-null strings).

- [ ] **Step 1: Source five royalty-free instrumental tracks** (one per stop mood, spec §7.11)
  - Moods: Stillwater — soft piano + warm pad, watery calm; Cloudfield — airy pads + soft bells; Hush — low warm night pad, fire/crickets ambience or dark ambient; Quiet Garden — koto/harp/plucks, wind chimes, gentle; Silent Ink — minimal ambient keys / bell partials.
  - Sources to try: Free Music Archive (CC0/CC-BY filters), OpenGameArt (CC0), Wikimedia Commons (CC0/CC-BY), Incompetech (CC-BY 4.0), Pixabay (Pixabay Content License; verify redistribution terms), archive.org CC0 collections. Skip NC/ND/unclear licenses. Verify each license on the actual source page and record the exact URL.
  - Prefer instrumental, slow, no sudden loud transients, 2–6 minutes, downloadable as mp3/ogg/wav/flac.

- [ ] **Step 2: Prepare and bundle the files**
  - Convert/normalize with ffmpeg: `ffmpeg -i in -ac 2 -ar 44100 -c:a libmp3lame -b:a 112k -af "loudnorm=I=-18:TP=-2:LRA=11,afade=t=in:st=0:d=1.5,afade=t=out:st=<dur-3>:d=3" audio/<id>.mp3` (adjust for source length; keep ≤ 6 MB per file; trim leading/trailing silence; make head/tail compatible for looping — fade tails are acceptable). If libmp3lame is unavailable in this ffmpeg build, use `-c:a mp3` or another mp3 encoder available, and record the command used.
  - Verify each with `ffprobe -v error -show_entries format=duration,bit_rate,size -of json audio/<id>.mp3`: duration 120–360 s, size ≤ 6,000,000 bytes, mono/stereo, 44.1 kHz.
  - Confirm decode + loop seam: decode each file with ffmpeg and compare RMS of first and last second (≈ within 6 dB after fades) — write a tiny `tests/unit/audio-files.test.mjs`? Optional; at least record the checks in the report with the commands and output.

- [ ] **Step 3: Fill manifest credits and write `CREDITS.md`**
  - For each stop, set `audio: { src, title, artist, license, source }` with real values (e.g. `license: 'CC BY 4.0'`, `source: 'https://…'`). Keep manifest test passing (`audio.src === './audio/' + id + '.mp3'`).
  - `CREDITS.md`: sections for Music tracks (table: stop, title, artist, license with link, source, modifications e.g. "trimmed, loudness-normalized, faded"), Fonts (Instrument Serif — OFL, DM Sans — OFL with repo links + local license files), three.js r170 (MIT, local vendor license). If any stop ships with only its procedural bed (no verified license found), say so explicitly there and leave `audio.title/artist/license/source` as `null` for that stop only with an added `enabled: false`? No — keep the manifest's `audio.src` as is if the file is absent? Pinned rule: every stop must ship a bundled track; if after genuine effort a specific mood can't be licensed, pick a different verified-license track from the candidate sources rather than shipping silence; only if **no** track for a stop could be licensed at all, record the gap in the report and `CREDITS.md` and set that stop's `audio.enabled = false` (engine treats `audio.enabled === false` like no audio → bed). (Engine change only if needed: the engine already falls back on fetch 404, so an absent file naturally → bed; avoid touching engine unless necessary.)
  - Add an ffmpeg-independent `tests/unit/audio-files.test.mjs`: for every stop with non-null `audio.title`, the file `audio/<id>.mp3` exists, size > 50 KB and ≤ 6,000,000 bytes, and `audio.license/source/artist` are non-empty strings; every stop has either all audio metadata non-null or all null (with Credits explaining fallback).

- [ ] **Step 4: Verify audio in headless Chrome**
  - For each stop id run:
    ```
    node tests/browser/run.mjs --path "/#/<id>" --autoplay-ok --wait-for "window.__serenity && window.__serenity.state === 'idle'" \
      --eval "(async () => { window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); await new Promise(r => setTimeout(r, 2500)); return window.__serenity.diagnostics().audio; })()"
    ```
    (Wait: after the pointerdown unlock, main calls `audio.setStop(currentStop)`; give it 2.5 s to finish loading the track.) Expected: `unlocked: true`, `context: 'running'`, `enabled: true`, `mode: 'track'`, `stopId: '<id>'`, and manifest metadata non-null for that stop. If the result is `'bed'`, investigate (path `./audio/<id>.mp3` relative to index.html, decode error, file format).
  - Run `node --test tests/unit/` → all pass.
  - `git add -A && git commit -m "feat(audio): add royalty-free looping music tracks and credits"`.

---

### Task 15: Browser acceptance suite and README

**Files:**
- Create: `tests/browser/acceptance.mjs` (exports `runAcceptance(options)` and CLI), `README.md`
- Modify: `tests/browser/README.md` (only if flags changed)

**Interfaces:**
- Consumes: `runCheck` from `tests/browser/run.mjs`; `window.__serenity` diagnostics API; manifest; all tasks.
- Produces: `node tests/browser/acceptance.mjs --report /tmp/opencode/acceptance.json` → JSON `{ ok, passed: n, failed: n, scenarios: [{ name, ok, details, report? }], screenshots: [...] }`, exit code 1 when `!ok`.

- [ ] **Step 1: Write `tests/browser/acceptance.mjs`** with these scenarios (each prints name, ok, concise detail; saves screenshots under `/tmp/opencode/screenshots/acceptance/`):
  1. `hub-load`: path `/`, wait idle → `ok`, diagnostics `view === 'hub'`, `sceneId === 'hub'`, `webgl === 'on'`, `document.querySelectorAll('#stop-list a').length === 5`, `audio.context === 'none'`, `errors.length === 0`, 5 chips have hrefs `#/stillwater` … `#/silentink` in order.
  2. `stop-direct-<id>` (×5): path `/#/<id>`, `--autoplay-ok`, wait idle → diagnostics `view === 'stop'`, `sceneId === id`, `document.title === '<Title> — Serenity'`, `#stop-title` text equals title, `#stop-line` equals line, doc activeElement id `stop-title`, hub hidden, stop-hud visible, `scene.id === id`, `scene` diagnostics have `presses`, `moves`, `wheels`; screenshot each.
  3. `stop-interaction-<id>` (×5, can combine with 2 in one run using evals): synthetic pointermove sweep + press on canvas (choose per-scene press coordinates: stillwater center-lower water (720, 620); cloudfield center (760, 470); hush fire (330, 640) — verify the fire press via `lastPressTarget` or fall back to sky (900, 200) for `shootingStars`; quietgarden sand center (760, 520) for rake + `rakeDistance > 0`; silentink center (720, 420)) + wheel ×3; wait 500 ms → `presses === 1`, `moves > 0`, `wheels === 3`, scene-specific effect counter ≥ 1 (`rings`, `pulses`, `emberBursts` or `shootingStars`, `rakeDistance > 0`, `blooms`). Drag check within same run afterwards: pointerdown, move 40 px, pointerup → `presses` still 1. (Synthetic events: `pointermove` on `window`; `pointerdown`/`pointerup` on `#stage` with `pointerId`, `pointerType: 'mouse'`, `button: 0`, `buttons: 1/0`, `clientX/Y`, `bubbles: true`.)
  4. `hub-to-stop-transition`: path `/`, wait idle, capture `window.__serenity.bootId`; click `#stop-list a[data-stop="stillwater"]`; wait until `state === 'idle' && view === 'stop'` (max 6 s) → `bootId` unchanged (no reload), `sceneId === 'stillwater'`, `audio.mode` is `'bed'` or `'track'` after gesture (click counts as gesture only if trusted; in headless `element.click()` is untrusted but still triggers our own pointerdown listeners? — no: `click()` fires only a `click` event, not pointerdown, so audio remains off unless we dispatch pointerdown first; the scenario dispatches pointerdown/up on the link position, or dispatches pointerdown on window before clicking, then asserts audio mode after 2 s is `'track'` or `'bed'` and not `'off'`), screenshot after arrival.
  5. `stop-to-stop-next`: on a stop, click `#next-stop` → wait idle → route is the next stop id (test wrap: load `#/silentink`, click next → `stillwater`).
  6. `back-forward`: from hub navigate to hush via chip; `history.back()` → hub; `history.forward()` → hush; `Escape` → hub; assert bootId unchanged and final view hub.
  7. `unknown-hash`: path `/#/nope`, wait idle → view hub, no page errors, `location.hash === '#/'` (or `'#/'` equivalent), hub rendered.
  8. `rapid-switches`: on a stop, trigger `#next-stop` click 3 times in quick succession (every 120 ms) → wait up to 12 s for idle → exactly one of the stops active, `state === 'idle'`, `errors.length === 0`, `body.dataset.view === 'stop'`, veil not visible (`#veil` opacity 0 / not animating), audio diagnostics `stopId` equals active scene id.
  9. `keyboard`: path `/`, Tab until first stop link focused, press Enter (dispatch keydown Enter on the link → native click; use `el.click()` after focusing) → stillwater; focus is on `#stop-title`; press `b` (KeyboardEvent on window) → `rituals.breathing === true`, `#breathe-halo` not hidden; press `b` again → off; press `m` → sound state off; press `m` → on; press `?` → help popover open; press `Escape` → help closed and focus on `#help-toggle`; press `Escape` again → hub. Press `2` on hub → navigates to `cloudfield`.
  10. `reduced-motion`: run with `--reduced-motion` path `/#/stillwater` with `--autoplay-ok`, wait idle → diagnostics `reducedMotion === true`, `calmMotion === false`, scene present; navigate next → transitions still complete (state idle), no errors. Manual calm toggle: path `/`, click help, click `#calm-motion-toggle` → diagnostics `reducedMotion === true`, `calmMotion === true`, `document.body.dataset.calm === 'on'`, localStorage `serenity.motion === 'calm'`.
  11. `audio-toggle-and-fallback`: (a) with tracks present: path `/#/stillwater`, `--autoplay-ok`, dispatch pointerdown/up on window, wait 2.5 s → `audio.mode === 'track'` (if any stops ship without track metadata, accept `'bed'` for those and report); click `#sound-toggle` → after 600 ms `audio.enabled === false`; click again → `true`; (b) fallback: path `/#/stillwater` with a deliberately broken track? (covered by Task 5 probe check) — here assert when diagnostics audio mode is `bed` it is never `off` after unlock.
  12. `hidden-tab-pause`: on a stop with audio unlocked & drift active (select drift 5 min via UI: click `#drift-toggle`, click `[data-minutes="5"]`), then use CDP `Page.setWebLifecycleState`? Simplest headless-verifiable: dispatch `visibilitychange` after overriding `document.hidden` getter to true (via `Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })` then `document.dispatchEvent(new Event('visibilitychange'))`), wait 1.5 s, read `audio.context === 'suspended'` and drift `remainingMs` unchanged vs before (within 50 ms tolerance), then restore hidden=false + dispatch → context `'running'` again and remaining decreases. (If headless Chrome reports visibilityState differently, rely on our own dispatched event + overridden getter used by main/audio/rituals.)
  13. `mobile-touch`: run with `--mobile` (390×844), path `/#/stillwater`, `--autoplay-ok`, wait idle → screenshot; `innerWidth === 390`; `#stop-list` chips count 5 and first chip bounding box is within viewport on hub (navigate hub first for this check); pointer events with `pointerType: 'touch'`: drag 50 px on canvas → `presses` unchanged; tap (down+up same coords) → `presses` +1. Also `#ritual-bar` buttons inside viewport (`getBoundingClientRect().right <= innerWidth`, `bottom <= innerHeight`).
  14. `no-webgl`: run with `--no-webgl`, path `/`, wait idle → `webgl === 'off'`, `view === 'hub'`, 5 chips; click chip stillwater (with pointerdown gesture + click) → view stop, `sceneId: 'stillwater'`? (No scene created; main's route is still the stop; diagnostics scene null; `document.body.dataset.webgl === 'off'`, gradient background computed style not `none`), no page errors; audio still runs after gesture (`audio.mode !== 'off'` if tracks/beds started). Screenshot.
  15. `drift-off-ui`: on `/#/hush`, click `#drift-toggle` → `#drift-menu` open; click `[data-minutes="5"]` → menu closed, `#drift-status` text matches `/drifting off in 0[45]:\d\d/`, `rituals.driftMinutes === 5`; press `Escape` (shortcut Esc on a stop goes hub) → after arriving at hub, `rituals.driftMinutes === 0` and `#drift-status` empty. Also test via eval `window.__serenity.scene` not needed; for fade logic, call the rituals state only via UI — verify via `window.__serenity.diagnostics().rituals`.
  16. `unknown-scene-module` error path is covered by the Task 8 transition unit test; no browser scenario needed here.

  - Scenario harness: sequential `runCheck` calls with `--eval` scripts returning JSON values; parse `evals` to assert. Screenshots for key scenarios saved. Report written to `--report` path if given; stdout prints compact summary lines; exit 1 when any scenario fails.

- [ ] **Step 2: Write `README.md`** — what Serenity is (2–3 lines), quick start (`python3 -m http.server 8080` or `npm run serve` → `http://localhost:8080/`), why a static server is needed (ES modules), no-build/no-dependencies statement, project structure map, how to add a new stop (create `js/scenes/<id>.js` following the contract with spec §7.3 + §7.17 link, add manifest entry with title/line/hue/veil/bed/audio/module, add `audio/<id>.mp3` + credits, add optional bed name in `js/audio/beds.js` — or reuse an existing bed, refresh → new lantern appears), controls & shortcuts, accessibility/reduced-motion notes, audio & credits (`CREDITS.md`), testing (`node --test tests/unit/`, `node tests/browser/run.mjs ...`, `node tests/browser/acceptance.mjs`), browser support, debug API `window.__serenity.diagnostics()`, known limitations (wheel camera move is fine-pointer only; tracks loaded per stop from local files; no backend).

- [ ] **Step 3: Run the full suite and fix failures**
  - `node --test tests/unit/` → all pass.
  - `node tests/browser/acceptance.mjs --report /tmp/opencode/acceptance.json` → `ok: true`, 0 failed. If a scenario fails, fix the product/test cause in a focused commit (do not weaken assertions to pass; if a genuine environment limitation appears, record it with evidence in the report and in the README).
  - Commit — `git add -A && git commit -m "test: add browser acceptance suite and README"`.

---

## Final Verification Checklist (run before the final whole-branch review)

1. `node --test tests/unit/` → Expected: every test passes, 0 failures, no unhandled warnings.
2. `node tests/browser/acceptance.mjs --report /tmp/opencode/acceptance.json` → Expected: `"ok": true`, `"failed": 0`; report file exists.
3. `node tests/browser/run.mjs --path "/" --wait-for "window.__serenity && window.__serenity.state === 'idle'" --eval "window.__serenity.diagnostics()"` → Expected: `ok: true`, `errors: []`, `consoleErrors: []`, `view: "hub"`.
4. `git status --porcelain` → Expected: empty (no untracked screenshots/reports inside the repo).
5. `grep -rn "https\?://" index.html css js --include="*.html" --include="*.css" --include="*.js"` → Expected: only comment text or none; no runtime asset URLs (imports are relative; three import map is local).
6. Every stop has a non-null manifest audio credit and an `audio/<id>.mp3` file, or a documented fallback in `CREDITS.md`.
7. `ls audio fonts vendor/three` → expected files present; `CREDITS.md` and `README.md` exist and mention every bundled track, font and license.
