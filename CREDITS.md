# Credits & Licenses

Serenity bundles five gentle looping instrumental tracks (one per stop), two self-hosted
fonts, and a locally vendored copy of three.js. Everything is served from this repository;
the page makes no runtime request to any external origin.

## Music tracks

All five stops ship with a license-cleared track. No stop is left on its procedural bed only.

| Stop | Title | Artist | License | Source | Modifications |
| --- | --- | --- | --- | --- | --- |
| Stillwater (`stillwater`) | Calm Piano 1 (Vaporware) | cynicmusic (The Cynic Project) | [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt – Calm Piano 1 (Vaporware)](https://opengameart.org/content/calm-piano-1-vaporware) · [direct mp3](https://opengameart.org/sites/default/files/003_Vaporware_2.mp3) | Trimmed to source 2.0 s → 160.0 s (output 158.0 s), re-encoded 112 kbps MP3 44.1 kHz stereo, loudness-normalized to −18 LUFS, 1.5 s head/tail fades for loop-friendly seam |
| Cloudfield (`cloudfield`) | Cathedral in the forest (ambient loop) | congusbongus | [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt – Cathedral in the forest](https://opengameart.org/content/cathedral-in-the-forest-ambient-loop) · [direct ogg](https://opengameart.org/sites/default/files/forest_2_0.ogg) | Full source 0 s → 136.9 s (output 136.9 s), re-encoded 112 kbps MP3 44.1 kHz stereo, loudness-normalized to −18 LUFS, 1.5 s head/tail fades for loop-friendly seam |
| Hush (`hush`) | Crickets - General calm ambient music | SpringySpringo | [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt – Crickets](https://opengameart.org/content/crickets-general-calm-ambient-music) · [direct mp3](https://opengameart.org/sites/default/files/crickets_3.mp3) | Trimmed to source 1.0 s → 204.0 s (output 203.0 s), re-encoded 112 kbps MP3 44.1 kHz stereo, loudness-normalized to −18 LUFS, 1.5 s head/tail fades for loop-friendly seam |
| The Quiet Garden (`quietgarden`) | Ripples | Kevin MacLeod | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Incompetech – Royalty-Free Music catalog](https://incompetech.com/music/royalty-free/music.html) · [direct mp3](https://incompetech.com/music/royalty-free/mp3-royaltyfree/Ripples.mp3) | Trimmed to source 2.0 s → 195.0 s (output 193.0 s), re-encoded 112 kbps MP3 44.1 kHz stereo, loudness-normalized to −18 LUFS, 1.5 s head/tail fades for loop-friendly seam |
| Silent Ink (`silentink`) | Numinous Shine | Kevin MacLeod | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Incompetech – Royalty-Free Music catalog](https://incompetech.com/music/royalty-free/music.html) · [direct mp3](https://incompetech.com/music/royalty-free/mp3-royaltyfree/Numinous%20Shine.mp3) | Trimmed to source 5.0 s → 254.0 s (output 249.0 s), re-encoded 112 kbps MP3 44.1 kHz stereo, loudness-normalized to −18 LUFS, 1.5 s head/tail fades for loop-friendly seam |

### License notes

- **Calm Piano 1 (Vaporware)** — OpenGameArt content page lists `License(s): CC0`. The
  uploader's notice asks for attribution to "The Cynic Project / cynicmusic.com /
  pixelsphere.org", which is given here voluntarily.
- **Cathedral in the forest (ambient loop)** — OpenGameArt content page lists
  `License(s): CC0`; description: "Seamless ambient loop, for space or dark games. Pads and
  bells."
- **Crickets - General calm ambient music** — OpenGameArt content page lists
  `License(s): CC-BY 3.0 CC0`; used here under the CC0 option. Attribution to
  SpringySpringo is given here as a courtesy.
- **Ripples** and **Numinous Shine** — Incompetech (Kevin MacLeod) states on
  <https://incompetech.com/music/royalty-free/music.html> that every catalog track carries
  the attribution code: `"<title>" Kevin MacLeod (incompetech.com) — Licensed under Creative
  Commons: By Attribution 4.0 License — http://creativecommons.org/licenses/by/4.0/`.
  Catalog licensing summary: <https://incompetech.com/music/royalty-free/licenses/>.

Required CC BY 4.0 attribution for the two Kevin MacLeod tracks:

> "Ripples" and "Numinous Shine" by Kevin MacLeod (incompetech.com).
> Licensed under Creative Commons: By Attribution 4.0 License
> https://creativecommons.org/licenses/by/4.0/
>
> Modifications: trimmed, re-encoded to 112 kbps MP3, loudness-normalized, and faded at
> head and tail.

## Fonts

Both font families are self-hosted as woff2 in `fonts/` and licensed under the SIL Open
Font License, Version 1.1.

| Font | Role | Copyright | License | Upstream | Local license file |
| --- | --- | --- | --- | --- | --- |
| Instrument Serif | Display serif | Copyright 2022 The Instrument Serif Project Authors | [SIL Open Font License 1.1](https://openfontlicense.org/) | <https://github.com/Instrument/instrument-serif> | `fonts/OFL-InstrumentSerif.txt` |
| DM Sans | UI sans | Copyright 2014 The DM Sans Project Authors | [SIL Open Font License 1.1](https://openfontlicense.org/) | <https://github.com/googlefonts/dm-fonts> | `fonts/OFL-DMSans.txt` |

## three.js

- **three.js r170** (`0.170.0`), MIT License, Copyright © 2010–2024 three.js authors.
- Vendored at `vendor/three/three.module.min.js` (version pinned in `vendor/three/VERSION`).
- License text: `vendor/three/LICENSE`.
- Upstream: <https://github.com/mrdoob/three.js> (MIT, <https://opensource.org/license/mit>).

## Bed-only / fallback stops

None. All five stops (`stillwater`, `cloudfield`, `hush`, `quietgarden`, `silentink`) ship
with a verified, license-cleared track. The procedural fallback beds (`pond`, `air`,
`ember`, `wind`, `bell`) remain in the audio engine as a safety net if a track ever fails
to load.
