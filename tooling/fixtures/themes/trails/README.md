# Testing highlight decay

Build with `npm run bl -- build` from Better Lyrics using a sibling Braccato checkout that supports `edge-trail-half-life`. Load the unpacked `dist/chrome` folder (or `chrome` in the test archive) in Chrome's extensions page with Developer mode enabled. Refresh YouTube Music and choose a track with word timings. Turn on transliterations to check their timing alongside the lead and backing vocals.

Default already uses the fade on HDR displays. To compare colors, save a copy of any custom theme and import either complete theme into the Better Lyrics editor.

- **Decay-Test.rics** uses a cyan edge and yellow sung text on SDR and HDR.
- **Decay-White.rics** uses a 1.5× white edge and 1.2× white sung text on HDR. SDR playback keeps its usual colors.

Every point fades from the edge color to the active color as the sweep passes. Change `edge-trail-half-life: 200ms;` to adjust how long it stays bright. Timed transliterations and backing vocals follow their own timing. Untimed transliterations change color with the line. The instrumental note fills with the sung color. Translations keep their own colors.
