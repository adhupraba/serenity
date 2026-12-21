# Serenity — Design

Date: 2026-12-21
Status: Draft for review

## 1. Intent

**Serenity** is a standalone sanctuary website: a small collection of calm "stops" a
visitor can step into and linger in. It is not a product, portfolio, or content site.
There is nothing to accomplish — the only job of the site is to make someone feel
calm.

A visitor lands on a quiet hub, chooses one of the stops — **Stillwater**,
**Cloudfield**, **Hush**, **The Quiet Garden**, **Silent Ink**, and more later —
and is eased into that world through a soft mist-dissolve. Each stop is a
self-contained procedural 3D atmosphere with its own looping, royalty-free calming
music. Moving between stops never reloads the page: the renderer and audio engine
stay alive, so the transition and the music crossfade are continuous.

The site is built with raw HTML, CSS, and vanilla JavaScript (ES modules) plus
Three.js for 3D. No framework, no bundler, no build step. All 3D is generated in
code (no Blender, no downloaded models). Audio uses the plain Web Audio API.

**Why now:** the person wants a personal calm space that exists as a real website
and can grow over time as new stops are added.

## 2. Goals

- Arriving at the hub immediately feels like part of the same world — quiet,
  warm, low-contrast, alive but never busy.
- Choosing a stop is a smooth, continuous transition: a mist veil blooms, the old
  world dissolves, the new world is already there, and the music crossfades.
- Each of the five launch stops is a distinct, atmospheric procedural Three.js
  scene with its own looping royalty-free music track — and with **tiny pieces
  of pointer interaction everywhere** (the Breeze principle, Section 7.17):
  water, clouds, leaves, fire, ink, stars and lanterns all notice the mouse.
- Lingering is supported: breathing guide, "drift off" timer, sound toggle,
  idle-dimming HUD, time-of-day palette (Stillwater), keyboard shortcuts.
- Adding a new stop later = add one scene module, one manifest entry, one audio
  file (plus credit). The hub, router, HUD, and transitions pick it up with no
  other changes.
- Works on any static file host via hash URLs, fully offline after download
  (Three.js vendored locally, all assets local).
- Accessible: keyboard operable, screen-reader friendly, respects
  `prefers-reduced-motion`, offers a manual calm-motion toggle, degrades
  gracefully without WebGL.

## 3. Non-goals

- No accounts, backend, database, analytics, or server-side code.
- No CMS, comments, feeds, chat, or social features.
- No game mechanics, goals, scores, streaks, or notifications.
- No external 3D asset pipeline (no Blender, no glTF downloads). All geometry is
  procedural Three.js code.
- Not a marketing/landing page for a product; no nav bar of site sections.
- No framework, no bundler, no TypeScript, no CSS preprocessor, no npm runtime
  dependencies.
- No hub music (the hub itself is quiet; music belongs to each stop).

## 4. Anti-goals (failure even if it "works")

- Anything loud, fast, flashy, high-contrast/neon, strobing, or "tech demo" in feel.
- Jarring transitions; loading spinners; layout shift; sudden audio onset or clicks.
- Autoplaying audio before a user gesture; ignoring `prefers-reduced-motion`;
  keyboard traps; invisible focus.
- Cluttered UI or heavy chrome over the scene.
- Heavy battery/GPU use: anything that averages well under 60fps on modest
  hardware, or keeps animating in a hidden tab.
- A stop that is silent or errors out because its music file is missing.

## 5. Constraints

- **Language/stack:** HTML5, CSS (custom properties), vanilla JavaScript
  (ES2022 modules). Three.js pinned and vendored locally in `/vendor/three/`
  (`three.module.min.js` + `three.core.min.js` as required by the pinned
  version, plus `VERSION`). Import map maps `"three"` to the vendored module.
- **No addons required:** cameras are hand-driven; glow is achieved with
  additive sprites/materials and CSS overlays instead of a post-processing
  composer. (Keeps the vendored dependency to core Three only.)
- **Serving:** ES modules need HTTP(S). A static server (e.g.
  `python3 -m http.server`) is documented in README. Routing is hash-based so no
  server rewrites are needed.
- **Audio:** files live in `/audio/`, decoded once via `fetch` +
  `decodeAudioData` and looped gaplessly with `AudioBufferSourceNode.loop`.
  Royalty-free tracks must be license-cleared and credited in `CREDITS.md`.
  A procedural Web Audio ambient bed per stop is the fallback if a track is
  missing or fails to decode.
- **Fonts:** two open-source (OFL) fonts self-hosted in `/fonts/` — a soft
  display serif and a clean UI sans — with their license files. No Google Fonts
  network requests.
- **Browser support:** current Chrome, Firefox, Safari, Edge (desktop + mobile).
  Uses widely supported APIs (WebGL2 with WebGL1 acceptance by Three.js,
  Web Audio, `matchMedia`, `localStorage`). View Transitions API is not relied on.
- **No build step:** files as written are what the browser loads.

## 6. Approaches considered (architecture)

### A. Single continuous world — persistent canvas, vanilla SPA (chosen)

- One `index.html` holds a single Three.js renderer and one Web Audio engine for
  the entire visit. A small vanilla hash router swaps scenes.
- Stops are ES modules registered in a manifest; no page load between stops.
- Transition: mist veil (DOM overlay) blooms, old scene is disposed, new scene
  is activated and rendered, veil clears. Audio crossfades 2.4s.
- Deep links `#/stillwater` work on any static host. Back/forward work.
- **Trade-off:** a small amount of hand-rolled router/scene-lifecycle code.
- **Chosen because:** the two central wishes — *smooth transitions between stops*
  and *each stop's music playing in a loop* — are strongest when the renderer and
  audio engine never die, and the structure makes adding stops trivial.

### B. Multi-page site with cross-document View Transitions (rejected)

- Real HTML page per stop, shared CSS/JS modules, browser View Transitions for
  the hand-off.
- **Rejected because:** every navigation tears down WebGL and audio, so the
  scene must rebuild and music restarts; behavior varies by browser; conflicts
  with "smooth continuous transition."

### C. Independent pages with a plain fade (rejected)

- Self-contained pages + `location.href` with a CSS fade.
- **Rejected because:** abrupt in comparison, music/world restart, code
  duplicated, weakest match for the vision.

## 7. Architecture and file layout

```
serenity/
├── index.html                  # the only page
├── README.md                   # run + add-a-stop instructions
├── CREDITS.md                  # music + font licenses, sources
├── css/
│   ├── base.css                # reset, tokens, typography, a11y helpers, overlays
│   ├── hub.css                 # hub title, stop list, footer
│   ├── hud.css                 # pills, back/next, intro card, popovers, help
│   ├── rituals.css             # breathing halo, drift-off timer, sleep veil
│   └── veil.css                # mist transition veil + reduced-motion variants
├── js/
│   ├── main.js                 # bootstrap: stage, router, UI, audio, global loop
│   ├── router.js               # hash routing (hub + stops), back/forward
│   ├── stage.js                # renderer, resize, rAF loop, visibility, time scale
│   ├── quality.js              # device tier + adaptive quality controller
│   ├── transition.js           # veil orchestration, scene swap, audio handoff
│   ├── ui/
│   │   ├── hud.js              # sound pill, back/next, intro card, idle dim, help
│   │   ├── hubUI.js            # stop links, hover/focus sync with hub lanterns
│   │   └── rituals.js          # breathing guide + drift-off timer + sleep state
│   ├── audio/
│   │   ├── engine.js           # Web Audio: unlock, gapless loop, crossfade, mute
│   │   └── beds.js             # procedural fallback ambient bed per stop
│   ├── util/
│   │   ├── math.js             # clamp, lerp, damp, smoothstep, seeded RNG, easing
│   │   ├── shaders.js          # shared GLSL helpers (noise/fbm) + compile helper
│   │   └── dom.js              # small element/query helpers
│   └── scenes/
│       ├── manifest.js         # ordered stop registry + palettes + audio meta
│       ├── hub.js              # hub scene (lanterns on still water)
│       ├── stillwater.js
│       ├── cloudfield.js
│       ├── hush.js
│       ├── quietgarden.js
│       └── silentink.js
├── audio/                      # one loop per stop (mp3/ogg) + fallback silence-free
├── fonts/                      # OFL display serif + UI sans + license files
├── vendor/three/               # pinned three module build + VERSION
└── docs/superpowers/specs/     # this document
```

### 7.1 `index.html` DOM skeleton

```html
<body data-view="hub" data-quality="2" data-webgl="on">
  <canvas id="stage" aria-hidden="true"></canvas>
  <div id="atmosphere" aria-hidden="true"></div>   <!-- vignette, grain, tint -->
  <div id="veil" aria-hidden="true"></div>        <!-- mist transition -->
  <header id="hud-top">
    <a id="brand" href="#/">Serenity</a>           <!-- doubles as "back to hub" on stops -->
    <button id="sound-toggle" aria-pressed="true">Sound</button>
  </header>
  <main id="hub">
    <h1>Serenity</h1>
    <p class="tagline">a place to linger</p>
    <nav aria-label="Calming stops"><ul id="stop-list"><!-- links from manifest --></ul></nav>
    <p class="hub-hint">choose a light</p>
  </main>
  <section id="stop-hud" hidden>
    <div id="intro-card" aria-hidden="true"><h2>…</h2><p>…</p></div>
    <h1 id="stop-title" tabindex="-1">…</h1>
    <p id="stop-line">…</p>
    <div id="ritual-bar">
      <button id="breathe-toggle" aria-pressed="false">Breathe</button>
      <button id="drift-toggle" aria-haspopup="true" aria-expanded="false">Drift off</button>
      <a id="next-stop" href="#/cloudfield">Next · Cloudfield</a>
    </div>
  </section>
  <div id="breathe-halo" hidden></div>
  <div id="drift-menu" popover>…</div>
  <div id="help" popover>…shortcuts, motion toggle, credits link…</div>
  <button id="help-toggle" aria-label="Help and settings">?</button>
  <div id="live" class="sr-only" aria-live="polite"></div>
  <div id="noscript">Serenity needs JavaScript to come alive.</div>
  <script type="importmap">{ "imports": { "three": "./vendor/three/three.module.min.js" } }</script>
  <script type="module" src="./js/main.js"></script>
</body>
```

The hub stop list is built from the manifest at boot as real `<a>` links, so it is
keyboard and screen-reader navigable even before WebGL starts.

### 7.2 Manifest shape (`js/scenes/manifest.js`)

```js
export const STOPS = [
  {
    id: 'stillwater',
    title: 'Stillwater',
    line: 'a pond that holds the evening',          // intro card + hub label
    hue: '#8FA6C4',                                  // lantern / dot / HUD accent
    veil: ['#EFE2D8', '#C9D3E3'],                    // mist colors for transition
    timeOfDay: true,                                 // dawn|day|dusk|night by local hour
    module: './stillwater.js',                       // dynamic import()
    bed: 'pond',                                     // procedural fallback key
    audio: {
      src: '../audio/stillwater.mp3',
      title: '…', artist: '…', license: 'CC0 1.0', source: 'https://…',
    },
  },
  // cloudfield, hush, quietgarden, silentink …
];
export const HUB = { id: 'hub', hue: '#E8C9A0', veil: ['#101828', '#263A5C'] };
```

`audio` may be `null` (procedural bed only). Additional fields are optional and
ignored by the shell.

### 7.3 Scene module contract

Every scene module (`hub.js`, `stillwater.js`, …) default-exports a factory:

```js
export default function createScene(env) {
  // env = { THREE, width, height, dpr, quality: 0|1|2, coarsePointer: bool,
  //         rng: () => number, timeOfDay: 'dawn'|'day'|'dusk'|'night'|null,
  //         isReducedMotion: () => bool, getTimeScale: () => number,
  //         sfx: (name: 'chime'|'crackle') => void }
  return {
    scene, camera,             // THREE.Scene, THREE.Camera owned by the scene

    enter(),                   // becomes visible; start fade-ins / cues here
    update(dt, elapsed),       // dt seconds (clamped ≤ 0.05), already multiplied by getTimeScale()
    resize(w, h, dpr, quality),
    setQuality(q),             // optional: respond to adaptive tier drops
    setReducedMotion(bool),    // optional: live calm-motion toggle; env.isReducedMotion() also reads live
    pointerMove(nx, ny, vx, vy), // nx, ny in -1..1 (y up positive); vx, vy smoothed velocity
    pointerPress(nx, ny),      // primary press/tap — returns a stop id on the hub if a lantern was hit
    pointerLeave(),            // optional: pointer left the window; settle to rest
    wheel(delta, nx, ny),      // optional; fine pointers (mouse/trackpad) only; delta in -1..1
    diagnostics(),             // { id, presses, moves, wheels, ...scene-specific counters } for tests
    dispose(),                 // free every geometry, material, texture, listener

    palette: { hue, veil: [c1, c2] },   // for HUD theming & veil colors
    portalPosition(id),                 // hub only: screen px {x, y} of a lantern
    setHovered(id | null),              // hub only: highlight a lantern (from DOM link hover)
    getHovered(),                       // hub only: stop id currently under the pointer, or null
  };
}
```

`diagnostics()` is a small synchronous snapshot for automated browser checks; the
hub's `pointerPress` returns the picked stop id (the shell ignores any return
value from stops).

`env.sfx(name)` plays a quiet synthesized interaction sound through the audio
engine's SFX bus (respecting the sound preference); unknown names are ignored.
The only names scenes use are `'chime'` (Quiet Garden stone) and `'crackle'`
(Hush fire).

Rules for scene authors:

- Scenes never touch the renderer's size/DPR, the rAF loop, the DOM outside their
  own module, or `AudioContext`. The shell owns those.
- All motion is driven from `update()` using `dt` and `elapsed` (no independent
  `requestAnimationFrame` loops, no CSS keyframes driving 3D state).
- `reducedMotion` disables camera drift/parallax/sway/auto-motion per scene and
  swaps in a quieter composition; interactions still work.
- `dispose()` must leave no GPU resources or listeners behind.
- `portalPosition()` returns coordinates in CSS pixels relative to the viewport
  top-left.

### 7.4 Hub — "The Harbor"

A still, twilight harbor that is part of the same world as the stops.

- **Background:** deep blue-green gradient sky with a faint star haze, low
  silhouetted far hills, a thin band of mist on the horizon, soft glow from the
  horizon line. A very faint aurora-like color wash drifts across the upper sky.
- **Water:** a dark plane filling the lower third with slow horizontal glints
  and soft moving bands; each lantern casts a broken reflection streak.
- **Stops as lanterns:** each manifest entry is a small floating paper lantern
  (soft warm body in the stop's `hue`, tiny inner glow, gentle bob and yaw,
  drift within a small idle radius). Lanterns sit along a shallow arc at varying
  depths. Placement is computed from the stop's index in the manifest so new
  stops join the arc automatically (wrapping into a second, farther row when
  more than six exist).
- **Interaction:**
  - Hover or keyboard-focus a lantern or its DOM link → the lantern brightens,
    a small DOM label with the stop's title and `line` fades in beside it, and
    the link gets focus/hover style.
  - Click/activate → router navigates to `#/<id>` with the veil blooming from
    that lantern's screen position.
  - Pointer movement produces a tiny, slow camera sway (parallax, ±0.3%).
  - Micro-interactions: lanterns near the pointer lean and sway toward it like
    boats nudged by a hand; water glints ripple faintly under the pointer and
    the lanterns' reflection streaks wobble; hovering a lantern makes its
    reflection brighten; a soft scattered star twinkle follows the pointer
    across the sky; brush-past fireflies (a small group drifting over the
    water) scatter and resettle.
  - Wheel does nothing on the hub (no scrolling page).
- **Camera:** slow breathing bob; no user-controlled orbit.
- **Text (DOM):** "Serenity" in the display serif, generous letter-spacing,
  centered in the upper third; tagline "a place to linger" beneath it, small and
  soft. Near the bottom, the stop links as a single centered row of quiet text
  chips (each prefixed by a dot in its `hue`), wrapping to two rows on narrow
  screens. A small hint line "choose a light" sits above them. On mobile the
  lanterns are still rendered but the chips are the primary touch targets.
- **Sound:** hub has no music. The sound pill shows the current preference.

### 7.5 The five launch stops

Each stop owns its full-viewport scene; DOM text sits on soft scrims. Each has
one music track and one ~3.5s intro card (title + `line`) that fades on entry.

#### Stillwater — "a pond that holds the evening"

- **World:** a 3D pond seen from just above the water at a gentle angle, evening
  mist on the far bank, soft silhouetted reeds and smooth bank stones, a low
  moon (or warm low sun) with a broken reflection path.
- **Water:** custom ShaderMaterial plane — very slow overlapping directional
  swells (sum of 3–4 low-amplitude sines), fading to a still mirror in the
  distance; sky reflected via gradient/fresnel fake, gentle glints.
- **Interaction:** pointer movement creates a soft swell under the cursor;
  pressing drops an expanding ripple ring (2–3 concentric rings that decay over
  ~5s, up to 8 live rings). Ripples distort the surface lighting.
- **Life:** lily pads (flat notched discs with slight bob and drift), a few
  fireflies (Points, slow wander, blinking), occasional drifting petals.
- **Scroll / wheel:** eases camera lower toward the waterline (clamped); a
  small downward wheel gesture lets you "lean in" and the view eases back.
  No diving necessity — keep it simple and robust: camera lowers ~25% over the
  wheel range and holds.
- **Micro-interactions (breeze):**
  - *Water wake:* moving the pointer leaves a faint trailing swell/wake along
    its path (fading over ~3s), in addition to the swell under the cursor.
  - *Reeds:* bank reeds bend away from the pointer's horizontal position as it
    passes near, then sway back with a slow damped spring.
  - *Fireflies:* near the pointer they drift lazily outward within a small
    radius and slowly resettle; their glow brightens slightly when close.
  - *Lily pads:* pads near the pointer nudge, turn a few degrees, and bob a
    touch deeper before settling; a passing ripple kisses their edge.
  - *Petals:* drifting petals swirl gently in the pointer's wake.
  - *Mist & moonlight:* the horizon mist thins slightly around the pointer, and
    the moon's reflection glints shift as the surface responds.
- **Time of day (`timeOfDay: true`):** palette variants selected from the local
  hour: dawn (peach/pale blue, low warm sun), day (mint/soft blue, diffuse
  light), dusk (lavender/rose, deep gold horizon), night (indigo, moon,
  more fireflies).
- **Music mood:** soft felt piano notes with long reverb, warm pad underneath,
  very faint water. Fallback bed `pond`: detuned sine pad (Dmaj9-ish) + slowly
  filtered noise swells + sparse bell ping.

#### Cloudfield — "the sky, breathing slowly"

- **World:** floating among towering, soft dawn clouds. A sea of cloud fills the
  lower half; larger cloud banks pass in the middle distance at different
  depths; the sky grades from pale peach at the horizon to soft lavender above;
  faint sun glow with god-ray-like soft streaks.
- **Clouds:** implemented without external textures — clusters of large soft
  billboards (procedurally generated radial/fbm canvas sprite, additive or
  normal blending with depth-write off) layered for volume, plus a lower "sea"
  of overlapping soft planes with slow noise-driven drift and fog.
- **Interaction:** pointer movement gently parts nearby mist (shader offset /
  billboard drift); clicking sends a slow pulse through the cloud sea and emits
  a small flock of distant soft birds or a drifting paper lantern (one of the
  two, consistent).
- **Ritual tie-in:** the breathing halo is offered here first (the `Breathe`
  pill is highlighted on entry), though available in every stop.
- **Scroll / wheel:** eases the camera down into the cloud sea (fog thickens,
  horizon rises) and holds.
- **Micro-interactions (breeze):**
  - *Clouds part:* nearby cloud billboards and mist drift softly aside around
    the pointer (a gentle, local "wake" in the fog that closes behind it).
  - *Wisp curls:* pointer motion leaves a tiny curling swirl in the nearest
    wisps that unwinds over ~4s.
  - *Lanterns:* a lantern the pointer brushes past rocks on its string, swings
    a few degrees, and drifts slightly off course before continuing.
  - *Dust motes / seeds:* pale motes in the light gather in the pointer's wake
    and scatter slowly as it passes.
  - *Sky glow:* the soft sun glow warms a touch near the pointer (a faint
    brightness lift in that direction), never obvious enough to name.
- **Life:** paper lanterns drifting slowly across at varying depth, vanishing
  into cloud.
- **Music mood:** airy pads, soft bell tones, breathy wind. Fallback bed `air`:
  warm detuned pad with slow filter movement + filtered noise gusts.

#### Hush — "a small fire under an enormous night"

- **World:** a low-poly night landscape. Rolling hills in layered silhouettes
  (near: dark blue-green, far: indigo fading into sky), a starfield slowly
  turning overhead, an aurora ribbon drifting in the upper sky, a small cabin
  on a nearby slope with one warm glowing window, and a campfire in the
  foreground-left: low-poly logs, soft flame billboards, rising embers
  (Points), and a warm flickering point light on the ground around it.
- **Interaction:** pointer movement shifts the aurora ribbon slightly and makes
  the fire lean with the "breeze"; clicking the fire sends up a larger shower
  of embers with a soft crackle swell (if audio is on; no extra audio file
  needed — a tiny synthesized noise burst in the engine is acceptable and
  optional).
- **Scroll / wheel:** eases the camera slowly up the hill toward the horizon
  vista (stars widen, cabin recedes) and holds.
- **Micro-interactions (breeze):**
  - *Aurora:* the ribbon bends and brightens softly toward the pointer's side
    of the sky, then drifts back.
  - *Campfire:* flames and embers lean away from the pointer when it passes
    near the fire; the warm ground glow flickers a little brighter. Moving
    quickly past the fire sends a small swirl of embers upward.
  - *Stars:* stars near the pointer twinkle a touch brighter; clicking an empty
    patch of sky (not the fire) draws a single slow shooting star from that
    spot.
  - *Grass & pines:* foreground grass tufts and pine silhouettes lean gently
    with the pointer's horizontal motion, like a passing breeze.
  - *Chimney smoke:* a thin ribbon of smoke from the cabin curls toward the
    pointer's wake and dissipates.
- **Life:** slow shooting star every 20–40s (subtle), embers, aurora shimmer.
- **Music mood:** low warm night pad, fire crackle, distant crickets. Fallback
  bed `ember`: brown-noise crackle bursts + low drone + airy noise.

#### The Quiet Garden — "sand, stone, and slow wind"

- **World:** a stylized zen garden seen from an elevated three-quarter view: a
  rectangular bed of pale raked sand (procedural line pattern via canvas texture
  or shader stripes with concentric rings around stones), smooth stacked stones
  (lathe/sphere-scaled forms) with soft shadows, moss patches (soft green
  blobs), and one small Japanese maple with muted red leaf clusters (instanced
  quads/points) that sway and shed leaves. A low wooden border frames the bed;
  the background fades into mist and a soft warm wall gradient.
- **Interaction:** moving the pointer drags a gentle "rake" line across the sand
  (painted into a dynamic canvas texture or a shader trail that slowly smooths
  out over ~20s); clicking a stone gives it a soft wobble and plays a warm
  chime/blip (synthesized in the audio engine as a gentle bell, respecting the
  sound preference); wind gusts push the leaves and a few spiraling leaf
  particles across the bed.
- **Scroll / wheel:** eases the camera a little lower/closer toward the stones
  and holds.
- **Micro-interactions (breeze):**
  - *Sand trail:* the rake line is the pointer's main wake — it follows the
    cursor gently, its edges softening over ~20s until the sand is smooth again.
  - *Maple leaves:* leaf clusters above the pointer rustle and sway; a few
    loose leaves let go and spiral down slowly when the pointer lingers or
    passes through them.
  - *Fallen leaves & dust:* leaves on the sand and dust motes hop and scurry a
    few centimeters away from the pointer, then settle.
  - *Stones:* stones near the pointer pick up a faint soft highlight; clicking
    one rocks it (small damped wobble) and rings a gentle chime if sound is on.
  - *Pollen puffs:* brushing past moss patches raises a small slow puff of
    pale pollen that drifts and fades.
- **Life:** falling leaves, drifting dust motes in light, slow cloud shadow.
- **Music mood:** koto/harp-like plucks, wind chimes, soft wind. Fallback bed
  `wind`: filtered noise gusts + Karplus-Strong plucks on a pentatonic scale +
  occasional high chime.

#### Silent Ink — "colour thinking out loud"

- **World:** abstract — a dark-ivory "paper" space holding large, slowly
  morphing ribbons of colour (ink-blue, jade, soft gold, blush) that flow in 3D
  like ribbons of silk or diluted ink, over a domain-warped fbm fluid backdrop
  in muted tones. Soft glowing bokeh specks float in the depth.
- **Ribbons:** curved ribbon meshes (generated strips) or particle trails with
  a custom additive shader; motion is slow curl-like noise flow.
- **Interaction:** pointer movement warps the flow field around the cursor
  (local swirl), clicking drops an "ink bloom" — a soft radial expansion of
  colour that disperses over several seconds.
- **Scroll / wheel:** eases camera forward through the ink field and holds.
- **Micro-interactions (breeze):**
  - *Flow warp:* the whole ink field bends around the pointer like water
    around a finger; ribbons curl toward or away from it as it moves.
  - *Ribbon reach:* ribbon ends nearest the pointer stretch a little toward it
    and relax back when it leaves.
  - *Bokeh wake:* glowing specks trail in the pointer's wake, brightening and
    drifting before dispersing.
  - *Colour touch:* a very soft bloom of the current accent colour follows the
    pointer's path briefly and dissolves (no hard cursor dot).
  - *Click bloom:* clicking drops the ink bloom described above; clicking on a
    ribbon tints that bloom with the ribbon's colour.
- **Life:** colour slowly cycles through the stop's palette; bokeh drifts.
- **Music mood:** minimal ambient keys, soft bell partials, spacious reverb.
  Fallback bed `bell`: slow sine-harmonic chords with randomly sprinkled bell
  partials.

*(All five scenes should read as siblings: same soft contrast, same restrained
palette saturation, no hard edges, no text inside the 3D canvases.)*

### 7.6 Routing (`router.js`)

- Routes: `#/` (or empty hash) → hub; `#/<stopId>` → stop.
- Unknown hash → replace with `#/` (hub) without an error.
- `hashchange` (including browser back/forward) triggers the same transition
  path; manual hash edits are supported.
- Router exposes `start()`, `go(route, { origin })`, `current`, and an
  `onChange` subscription consumed by `transition.js` and the UI.

### 7.7 Stage, loop, and resize (`stage.js`)

- Creates one `WebGLRenderer` (`antialias: true`, `powerPreference:
  'high-performance'`, pixel ratio capped by quality tier), appends to `#stage`
  (or uses it as the canvas).
- Single `requestAnimationFrame` loop: computes `dt` (clamped 0.05s), `elapsed`,
  multiplies by the global time scale (`1` normally, eased down to `0.12` during
  drift-off sleep), calls the active scene's `update(dt, elapsed)`, renders its
  scene/camera. The hub scene and stops both go through this same loop.
- Pauses the loop when `document.hidden`; resets the clock on return.
- Normalizes pointer events on the canvas and window (pointermove → scene
  `pointerMove(nx, ny)`, pointerdown/tap → `pointerDown(nx, ny)`), and wheel →
  `wheel(delta, nx, ny)` (passive listener; stops do not scroll the page).
  Pointer-down on the hub canvas is raycast by the hub scene to pick a lantern
  and triggers navigation via a callback provided by the shell.
- Resize (debounced with rAF): updates renderer size, DPR, active scene's
  `resize()`, and quality thresholds.
- Forwards the current quality tier to the scene via `setQuality` when it drops.

### 7.8 Quality tiers (`quality.js`)

- Tiers: `2` (high), `1` (medium), `0` (low).
- Starting tier: `2` unless `coarsePointer` or `hardwareConcurrency <= 4` or
  `deviceMemory <= 4` → `1`, or explicit `?quality=0|1|2` URL param (dev aid).
- DPR: tier 2 → `min(devicePixelRatio, 2)`; tier 1 → `min(devicePixelRatio, 1.5)`;
  tier 0 → `1`.
- Adaptive: rolling average of last 90 frame times; if average > 22ms for two
  consecutive windows while visible, drop one tier (never rises again in the
  same session). Each scene's `setQuality` reduces particle counts / disables
  expensive extras; the stage also lowers DPR.
- Scene particle budgets scale with tier (e.g. fireflies 40/24/12).

### 7.9 Transition orchestration (`transition.js`)

`go(route, { origin })` performs one transition at a time (a concurrent request
waits for the current one to finish, then runs the latest). Normal duration:
**1.9s total**. With reduced motion / calm-motion: **0.35s** plain veil fade.

1. **Prepare:** resolve the target stop from the manifest; `import()` its module
   if not yet loaded (preloaded during idle on the hub); create the new scene
   instance off-screen (not yet rendered/active). Create the audio crossfade
   (see 7.10) but do not start it yet.
2. **Veil in (~850ms):** `#veil` fades in as a soft mist made of two radial
   gradients (departing `veil[0]` → arriving `veil[1]`) plus fine grain,
   blooming outward from `origin` (clicked lantern or link position; screen
   center for keyboard/hash navigation). The canvas gets a subtle scale
   `1 → 1.035` and a blur-free brightness dip (~8%). HUD fades quietly out.
3. **Swap (at veil opaque):** deactivate and `dispose()` the old scene (hub is
   also disposed and recreated on return — it is cheap), attach the new scene,
   call `enter()`, reset the clock for the new scene, update `data-view`, CSS
   theme variables (`--hue`, `--veil-a`, `--veil-b`, etc.), and HUD content.
4. **Veil out (~1050ms):** fade `#veil` out, canvas scales back to `1`; the new
   world is revealed. At the start of this phase the new track's gain ramps up
   and the old track fades out (2.4s equal-power crossfade).
5. **After:** show the stop intro card (~3.5s), move focus to `#stop-title`,
   announce in `#live`, start the hub→stop or stop→stop bookkeeping, begin the
   idle-dim countdown for HUD.

Transition failures (module import or scene construction error): stay on / return
to the hub, show a soft inline notice in `#live` + a subtle toast, never a blank
screen. `transition.js` also exposes `cancelPending()` for rapid clicking.

Veil reduced-motion variant: simple 350ms cross-fade with no scale/bloom, origins
ignored. If `data-webgl="off"`, the swap still changes CSS background gradients
and text, so navigation still works.

### 7.10 Audio engine (`audio/engine.js`)

- **Graph:** (track source or fallback bed) → per-track gain → lowpass biquad →
  master gain (≈ 0.55) → destination. All gentle; nothing ever starts at full
  volume.
- **Unlock:** the `AudioContext` is created/resumed on the first user gesture
  (pointerdown/keydown). Until then nothing plays and no AudioContext exists.
- **Sound preference (`localStorage['serenity.sound']`, default `true`):**
  means "play music when I am in a stop." On the hub the pill shows the
  preference. On entering a stop (via a gesture) with pref true, the track
  fades in over ~1.5s during the veil-out. If a stop is opened directly by URL
  before any gesture, the pill reads "Tap for sound" with a slow pulse; the
  first gesture anywhere starts music. Toggling off fades out over 400ms and
  persists.
- **Gapless loop:** each track is `fetch`ed once, `decodeAudioData`d, cached in a
  `Map` by id; playback is an `AudioBufferSourceNode` with `loop = true`.
  Hover/focus on a hub lantern may prefetch+decode that track during idle.
- **Crossfade:** 2.4s equal-power gain ramps; old track stops after its fade and
  is cleaned up. Fast double transitions cancel and ramp from current gains.
- **Fallback bed (`beds.js`):** if `audio` is `null`, fetch/decode fails, or
  fetch takes too long (> 1.2s after the swap), the engine starts the stop's
  procedural bed (see per-stop descriptions) through the same gain/lowpass
  graph, and continues playing the real track only if it arrives before the
  fade-in completes. Beds are tiny Web Audio graphs (oscillators + noise
  buffers + filters + gain LFOs) scheduled with `setTargetAtTime` for smooth
  changes; they must loop indefinitely with no audible seams.
- **Visibility:** `ctx.suspend()` when the tab is hidden, `ctx.resume()` when
  visible (if playing). Audio never keeps playing in a background tab.
- **Interaction chirps:** stop-specific synthesized touches (garden chime,
  fire crackle swell) route through a separate SFX gain so they respect the
  sound toggle and ducking; they are optional polish and must never be loud.
- **No seek/progress UI.** No track list. One track per stop.

### 7.11 Music sourcing rules

- One track per stop, instrumental, slow, no sudden loud transients, 2–6
  minutes, suitable for seamless looping (begin/end fade tails naturally or trim
  to fit). License must be **CC0, CC-BY (3.0/4.0), or an equivalent
  royalty-free license that permits redistribution in this project** — record
  title, artist, license name + URL, and source URL in `CREDITS.md` and mirror
  a condensed credit in the Help panel.
- Candidate sources: Free Music Archive (filter CC0/CC-BY), OpenGameArt (CC0),
  Wikimedia Commons (CC0/CC-BY), Incompetech (CC-BY 4.0), Pixabay (Pixabay
  Content License — verify redistribution terms before use). Avoid NC/ND
  licenses and unclear sources.
- Delivery: mp3 (96–128 kbps stereo or 128 kbps mono, target ≤ 6 MB each; 44.1
  kHz), loudness-normalized to roughly −18 LUFS integrated, silence trimmed at
  head/tail to loop cleanly. Files in `/audio/<id>.mp3`. If a clean license can't
  be confirmed for a stop, ship that stop with its procedural bed only and say so
  in CREDITS.
- Download each file during implementation, confirm it decodes (duration,
  sample rate), and listen-check the loop seam programmatically (first/last
  second RMS comparable) where practical.

### 7.12 HUD and interaction details (`ui/hud.js`, `ui/hubUI.js`)

- **Top bar:** left — "Serenity" wordmark (a link to `#/`); on stops the same
  spot reads "← Serenity" as a back button. Right — sound pill: icon + label
  ("Sound on" / "Sound off" / "Tap for sound"), `aria-pressed` reflects music
  enabled. Also a small `?` help button (shortcuts, calm-motion toggle, credits).
- **Stop HUD:** intro card centered on entry (title + line) fading in after the
  veil clears and out after 3.5s; a persistent small title + line at bottom-left
  at low opacity; ritual bar at bottom-center: `Breathe`, `Drift off`,
  `Next · <next stop>` (wraps from the last stop to the first). All buttons are
  real `<button>`/`<a>` elements with visible `:focus-visible`.
- **Idle dim:** after 5s without pointer/keyboard/focus activity the HUD
  (top bar + stop HUD + help) fades to ~25% opacity over 1.2s; any pointer
  movement, key press, or focus restores it over 0.4s. While a popover or the
  breathing halo is active, idle dim is paused. Keyboard focus never dims below
  usable contrast.
- **Help popover (`?` or button):** keyboard shortcuts (`Esc` hub, `M` sound,
  `B` breathe, `1`–`9` choose stop on hub, `?` help), calm-motion toggle
  (persisted `serenity.motion = 'auto'|'calm'`), short about text, music credits
  link/summary. Closes on `Esc`/outside click, returns focus to its trigger.
- **Sound pill click on hub** just toggles the preference; on a stop it fades
  audio in/out.
- **Hub chips:** DOM `<a>` links with a colored dot and stop title; on
  hover/focus call `hubScene.setHovered(id)`; on click navigate. Pointer clicks
  on lanterns in the canvas use raycasting and navigate to the same route.

### 7.13 Rituals (`ui/rituals.js`)

- **Breathe:** toggling on fades in a centered halo (below the title zone, above
  the ritual bar): two concentric soft rings + inner glow in the stop's `hue`.
  Scale eases 0.8 → 1.25 over 4s (inhale, ~ease-in-out), 1.25 → 0.8 over 4s
  (exhale); tiny aria-hidden caption cycles "breathe in" / "breathe out". In
  reduced-motion mode the halo stays static and only the caption cycles
  (announced once via `#live` when toggled). Halo pauses/resets when leaving a
  stop; the toggle state does not persist across stops. `B` toggles it.
- **Drift off:** button opens a small popover: `Off · 5 min · 10 min · 15 min ·
  30 min` (aria-pressed/radio behavior). Selecting N starts a countdown shown
  subtly next to the button ("drifting off in 12:04"). In the last 60s the master
  gain eases to 0 and the global time scale eases from 1 to 0.12 while a soft
  dim layer lowers brightness ~15%. At 0 the scene becomes nearly still; a
  faint "tap to wake" hint appears. Any pointerdown/keydown eases everything
  back to normal over 2s and clears the timer. Leaving the stop cancels the
  timer. `reducedMotion` uses a simple overlay dim + audio fade without the
  time-scale change.
- Timers clean up on scene change; no timers keep running off screen. When the
  tab becomes hidden during a countdown, the countdown **pauses** (remaining
  time is kept) and resumes when the tab is visible again — returning after a
  few minutes never finds drift-off silently expired.

### 7.14 Accessibility

- Landmarks: `<header>`, `<main>` (hub), `<section id="stop-hud">`, `<nav>`,
  `<button>`s; canvas is `aria-hidden="true"` (purely atmospheric).
- On entering a stop: `document.title = "<Stop> — Serenity"`, focus moves to
  `#stop-title` (`tabindex="-1"`), `#live` announces "Entered Stillwater — a
  pond that holds the evening. 1 of 5." On returning to hub: title "Serenity — a
  place to linger", focus to the hub heading or the previously chosen stop link,
  `#live` announces "Back at Serenity. Choose a place to linger."
- Visible `:focus-visible` ring (2px, soft, offset 3px) on every control.
- Contrast: HUD text sits on translucent scrims and meets WCAG AA (4.5:1) against
  the actual scene backgrounds; verified in implementation.
- Motion: `prefers-reduced-motion: reduce` OR stored calm-motion preference →
  `reducedMotion = true` everywhere, with this exact meaning:
  - Transitions: 350ms plain veil fade (no bloom, no scale).
  - Camera: no drift, bob, parallax, sway, or wheel-driven move; the default
    composition is held perfectly still.
  - Ambient life (cloud drift, aurora, ink flow, water swells, lantern bob,
    silk sway, fire flicker, leaves) continues at about half amplitude and
    speed — the world is calmer, not frozen.
  - Particle auto-motion (fireflies, embers, petals, dust, bokeh wake) drops
    to ≤ 25% of normal counts and moves slowly; wake/proximity reactions become
    faint brightness/opacity lifts only; press responses stay, at smaller size.
  - Breathing halo is static with cycling caption; HUD animations are simple
    fades; CSS atmosphere layers stop drifting.
- The Calm-motion toggle in Help is a real switch (`aria-checked`) that updates
  live: the stage forwards the change via `setReducedMotion(bool)` (and
  `env.isReducedMotion()` reads the live value), and `main.js` restarts nothing.
- No keyboard traps; popovers close with `Esc` and restore focus; shortcuts
  ignore events with modifier keys or when a popover input has focus.
- Zoom to 200% and 320px-wide layouts keep controls usable and non-overlapping.

### 7.15 WebGL-unavailable / no-WebGL fallback

If renderer creation fails, set `data-webgl="off"`, hide `#stage`, and let CSS
paint a soft gradient atmosphere per stop from its `veil`/`hue` colors (animated
with very slow CSS gradients unless reduced motion). Routing, HUD, rituals, and
audio (including music) keep working; the hub shows its title, tagline, and stop
links over the gradient. A short line in Help notes "visual scenes are resting —
your browser couldn't start WebGL."

### 7.16 Persistence (`localStorage`)

Keys: `serenity.sound` (`'on'|'off'`, default on), `serenity.motion`
(`'auto'|'calm'`). No other state is required. All reads/writes are wrapped in
try/catch (private mode safe).

### 7.17 Micro-interactions — the Breeze principle (every scene)

Every scene treats the pointer as a **soft presence**: a hand hovering over the
world, a breeze, a bit of warmth — never a tool. Every class of visible thing in
a stop has at least one small, reversible reaction to it, so moving the mouse
around a scene always finds *something* that notices you.

**Rules**

- **Three layers of reaction, all present in every stop:**
  1. *Proximity* (no click needed): elements near the pointer lean, brighten,
     sway, part, ripple, or stir, based on distance to the pointer.
  2. *Motion* (the pointer moving): a trailing wake along its path — water
     wake, ink bend, sand trail, cloud parting, grass leaning, dust/petal/bokeh
     wake.
  3. *Press* (click/tap): a localized, slightly larger response — ripples,
     ember burst, stone chime, ink bloom, cloud pulse, lantern selection.
- **The pointer state:** the stage smooths the pointer position and velocity
  (`pointerMove(nx, ny, vx, vy)`, with vx/vy in normalized units per second,
  exponentially damped) and forwards `pointerLeave()` so scenes can settle. Scenes
  convert normalized screen space into their own world space analytically (a
  ray/plane intersection, or a screen-space radius for billboard/particle
  effects). Raycasting is used only where needed (hub lantern picking, garden
  stones) and never every frame for every object.
- **Press timing (`pointerPress`) — deferred, so drags never misfire:** the
  stage records where a primary press started (mouse, pen, or touch). Moving
  the pointer more than **10 CSS px** from that point makes it a *drag/wake*
  (pointer move only — no press event). If the pointer is released within
  10 px of its start (any duration for mouse/pen; a tap for touch), the stage
  emits `pointerPress` at the release position. Hub lantern selection uses the
  same event, so a press-and-drag that starts on a lantern stirs the water
  instead of navigating. Mouse right/middle buttons and multi-touch are ignored.
- **Wheel / camera move is for fine pointers only:** `wheel(delta, nx, ny)` is
  forwarded only when `env.coarsePointer` is false. Touch and pen users get each
  stop's default camera composition plus all pointer-wake and press
  interactions; there is no touch gesture competing with the drag-wake. Scenes
  must look complete at their default camera position.
- **Always settle home:** every displaced thing returns to its rest state via a
  damped spring / exponential ease when the pointer leaves or stops (no
  permanent state, no objects knocked out of place). Idle animations continue
  underneath the reaction so the world never feels "paused waiting for input."
- **Amplitude is small and slow:** a few degrees of lean/rotation, a few pixels
  to a handful of world units of displacement, 200–500ms response attack,
  1–3s settle. Nothing snaps, jumps, pops, changes cursor shape, or blocks the
  pointer. Reactions never write text, move DOM UI, or grab focus.
- **Cheap by design:** proximity effects are computed from 2D pointer distance
  against a small list of anchor points, or as shader uniforms (wake fields,
  swirl offsets) — never as full particle physics for large counts. Each
  scene's micro-interaction work is O(anchors) per frame plus one uniform update
  for the wake.
- **Touch / pen:** on coarse pointers, drag acts as pointer movement and tap as
  press; the wake follows the finger. Hover-only reactions stay off on touch
  (nothing hidden behind hover).
- **Reduced motion / calm mode:** proximity and wake reactions are reduced to
  faint brightness/opacity lifts or disabled; press responses stay (they are
  user-initiated) but are smaller and slower, with no camera movement. What
  "reduced motion" means scene by scene is spelled out in 7.14: no camera
  movement/parallax/sway, particle auto-motion cut to ≤ 25%, ambient loops
  (cloud drift, aurora, ink flow, water swells, lantern bob) kept alive at
  roughly half their amplitude/speed so the world still feels inhabited, and
  wheel input ignored.
- **Sound:** micro-interactions are silent except the explicit press chimes
  already listed (garden stone chime, hush fire crackle swell); they respect
  the sound preference and never fire from mere hover.
- **Hub** follows the same rules (lanterns lean/sway, water glints, reflection
  wobble, star twinkle, fireflies scatter, hover brighten).

**Per-stop quick reference**

| Stop | Proximity | Motion wake | Press |
|---|---|---|---|
| Hub | lanterns lean/sway, hover brighten, water glint, star twinkle | water ripples, lantern reflections wobble, fireflies scatter | select lantern (navigate) |
| Stillwater | swell under cursor, reeds bend, fireflies scatter, lily pads nudge, mist thins, moon glints | water wake trail, petals swirl | ripple rings |
| Cloudfield | clouds part, sun glow warms | wisp curl, dust motes gather, lanterns rock | cloud-sea pulse |
| Hush | aurora bends, fire leans/flares, stars twinkle, grass leans, smoke curls | ember swirl | ember burst at fire; shooting star in open sky |
| Quiet Garden | leaves rustle, stones highlight, pollen puffs, dust lifts | sand rake trail, leaves scurry, leaves let go | stone wobble + chime |
| Silent Ink | ink bends around cursor, ribbons reach, bokeh brighten | colour trail, bokeh wake | ink bloom (tinted by ribbon under cursor) |

## 8. Performance budgets

- Target 60fps at ~1440×900 on integrated graphics; steady-state frame time
  ≈ 16ms. No frame over 50ms after the first second of a stop.
- ≤ ~150 draw calls per scene at tier 2; particles via `THREE.Points` /
  `InstancedMesh`; generated textures ≤ 512px; no per-frame allocations in
  `update()`.
- Initial payload: shell + CSS + hub + vendored Three (minified) ≈ ≤ 750 KB
  uncompressed; each scene module ≤ 40 KB (soft source-size target; the binding
  budget is transferred size: **gzip -6 ≤ 24 KB per scene module** — ruled
  2026-12-22 after the five procedural scenes landed at 12.7–20.8 KB gzip / 
  40–80 KB commented source); fonts ≤ 250 KB total; audio ≤ 6 MB
  per stop, loaded only when its stop is chosen/prefetched.
- Everything is local (no runtime network requests beyond same-origin assets).

## 9. Verification / acceptance criteria

1. `python3 -m http.server 8080` then open `http://localhost:8080/`: hub loads
   with lanterns, title, tagline, 5 stop links, no console errors, no network
   requests to outside origins.
2. Click each stop: mist veil blooms from the clicked lantern/link, the stop
   appears without any page reload/flash, its title intro card shows, music
   (or the procedural bed, clearly functional) fades in and loops seamlessly for
   ≥ 2 loop lengths without clicks or gaps.
3. Back/forward browser buttons, direct load of `#/hush`, unknown hash
   (`#/nope` → hub), `Esc`, brand link, and `Next` links all transition
   correctly with no stuck state.
4. Rapid repeated stop switches never leave two scenes running, stuck veils, or
   doubled audio.
5. Pointer interactions per stop work (Stillwater ripples, Cloudfield part/pulse,
   Hush embers, Garden rake/chime, Ink bloom), with no errors on rapid input.
   For every stop and the hub, walk through the Section 7.17 table: proximity
   reactions trigger without clicking, the motion wake follows the pointer and
   fades, press reactions fire, and every displaced element settles back home
   when the pointer leaves or rests (no stuck states). Touch-drag does the same on
   a phone viewport; hover-only reactions do not appear on touch.
6. Keyboard-only pass: hub links reachable, each stop's controls operable, focus
   moves to `#stop-title`, popovers close on `Esc` and return focus, shortcuts
   work.
7. Emulate `prefers-reduced-motion`: short fades, no camera drift/sway, static
   halo. Toggle calm motion in Help and see the same effect live + persisted.
8. Sound off persists across reload; muting fades audio smoothly; hidden tab
   stops audio and rAF; returning resumes cleanly.
9. Drift-off timer at 1 minute (dev value or 5 min): audio fades out in the last
   minute, scene slows and dims, tap wakes everything.
10. Resize and orientation change reflow cleanly (canvas sharp, chips wrap,
    controls reachable at 320px width).
11. Disable WebGL (browser flag) → gradient fallback with working navigation,
    HUD, and music.
12. Performance: DevTools performance panel shows steady ~16ms frames; quality
    tier drops under CPU/GPU throttling and the scene stays responsive.
13. `CREDITS.md` lists every bundled track and font with license + source URL;
    Help panel shows music credits.
14. Adding a dummy sixth stop (module + manifest entry + bed) makes a sixth
    lantern appear and navigate with no shell changes.

## 10. Decisions made by the agent (not explicitly chosen by the user)

- **Hub name/theme:** "The Harbor" — lanterns on still twilight water, stops as
  floating lanterns; hub itself has no music.
- **No post-processing composer:** glow via additive sprites + CSS atmosphere
  layers; keeps Three core-only and performance predictable.
- **Time-of-day variants only in Stillwater;** other stops have fixed signature
  times (Cloudfield dawn, Hush night, Garden late afternoon, Silent Ink neutral).
- **Stillwater "scroll" = lean the camera toward the waterline** rather than a
  full underwater dive (simpler, robust, still responsive to wheel/touch drag).
- **Audio preference default on** (music begins with the first stop choice,
  never before a gesture); direct deep links show "Tap for sound".
- **Fallback beds** are required for every stop so no stop can ever be silent.
- **Two self-hosted OFL fonts** (display serif + UI sans) instead of system fonts
  or a font CDN.
- **Hash routing** for zero-config static hosting.
- **Press = release, not mouse-down** (`pointerPress` fires on release within
  10px of press start), so phone drags never trigger ripples/chimes or navigate
  by accident; hub lantern selection uses the same event.
- **Wheel camera moves are fine-pointer only** (mouse/trackpad); touch users get
  each stop's default composition, which must look complete on its own.
- **Reduced motion keeps slow ambient life at half amplitude** (no camera
  motion, particles cut, no wake) rather than freezing the world.
- **Drift-off countdown pauses while the tab is hidden** and resumes on return.
- **Scene contract includes `setReducedMotion(bool)` and `env.sfx(name)`** so the
  live calm-motion toggle and press-triggered chime/crackle work without
  rebuilding scenes.

## 11. Left to the builder

- Exact typography choices (which OFL serif/sans pair), sizes, and the final copy
  lines for titles/tagline/help text (manifest `line` values above are proposed
  copy, editable).
- Exact lantern shapes, hub composition numbers, shader details, particle
  counts per quality tier, and per-stop palette hexes (must stay low-saturation,
  low-contrast, and consistent with Section 4).
- Selection of the five royalty-free tracks within the rules in 7.11, including
  license verification and loudness/loop preparation.
- Which optional flourish (e.g. Cloudfield's lanterns vs birds) to include, and
  timing polish for the intro card, idle dim, and veil easing.
- Final amplitudes, radii, and easing constants for each micro-interaction in
  7.17, tuned by feel against the "small and slow" rules; which ones to drop on
  tier-0 quality if any prove expensive.

## 12. Risks and mitigations

- **Music sourcing/licensing is the biggest external dependency.** Mitigation:
  procedural bed for every stop ships first and works standalone; tracks are
  added as they are verified; fallback is invisible to the visitor.
- **Web Audio gapless looping / autoplay policy.** Mitigation: buffer-source
  looping, single unlock-on-gesture path, suspend on hidden.
- **Performance of hand-written shaders and particles on low-end hardware.**
  Mitigation: quality tiers, DPR caps, low draw-call budgets, no post composer,
  DPR/particle reduction tested under throttling.
- **Transition state bugs (double transitions, leaks).** Mitigation: single-
  flight transition queue, mandatory `dispose()`, rapid-switch acceptance test.
- **Five large scenes is a lot of surface area.** Mitigation: shared scene
  helpers, a strict contract, and procedural assets only; each stop is built
  independently and verified against the shared checklist.
