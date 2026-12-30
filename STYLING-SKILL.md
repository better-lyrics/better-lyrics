# Creating Better Lyrics themes

Write an editable `.rics` file for the lyrics panel. Use the [theme guide](STYLING.md) for property names, units and examples. The [Default theme](public/css/themes/Default.rics) is the smallest working example. [Material Pulse](tooling/fixtures/themes/MaterialPulse.rics) shows variable fonts, letter pulses, asymmetric focus and scrolling.

## Start with a working theme

```css
$accent: #ffe5a1;

@lyrics {
  panel { background: #191721; fade: 10%; }
  line {
    align: start;
    font-size: 2.8rem;
    font-weight: 500;
    line-height: 1.3;
    gap: 0.35em;
    color: #ded7eb;
    focus {
      opacity: 1 0.8 0.55 0.35;
      easing: ease-in-out;
    }
  }
  line:active { color: $accent; }
  scroll { target: 0.4; }

  when richsync {
    word {
      wobble: false;
      highlight { progress: word.progress; feather: 0.1; }
      pulse { scope: letter; weight: 180; width: 0.08; attack: letter.duration * 2; settle: 520ms; }
    }
  }
}
```

Preserve the user’s existing choices when editing. Merge declarations into one section per scope. Keep imports, font faces and RICS variables at the top level. The renderer draws text on a canvas. Express visual changes through `@lyrics` sections.

## Choose the control that matches the request

| Request | Where to implement it |
| --- | --- |
| Typography or panel spacing | [`panel` and `line`](STYLING.md#panel-and-typography). Use a variable font for changing weight and a fallback stack for script coverage. |
| Fade or soften lines around the singer | [`line { focus { … } }`](STYLING.md#line-focus). Values start at focus and go outward. `before` covers past lines, `after` upcoming lines. |
| Earlier movement, spring or trailing lines | [`scroll`](STYLING.md#scrolling). Set `target` and `offset`, then time `active`, `above` and `below`. Use `song-switch` for the slide between songs. |
| Color sweep and halo | [`word`](STYLING.md#highlight-and-glow) with `fill`, `highlight` and `glow`. Use a solid color. |
| Built-in GPU background and palette | [GPU settings](STYLING.md#gpu-background-and-lyric-color-settings). Set `background { framerate: 60; }` to limit animated artwork and video draws. Use `background video` and `media video` for independent `framerate` and `color-smoothing`. For GPU-only video colors, use the lyric tokens below without page CSS variables. |
| Colors from the cover or video | [Album and video colors](STYLING.md#album-and-video-colors). Use `album.primary`, `album.secondary` or `album.dominant` in `@lyrics`. Use `video.primary`, `video.secondary` or `video.dominant` for line color, word fill, active-color, edge-color and glow colors. Relative colors work too, e.g. `oklch(from video.primary .85 c h)`. Dim the background with `background { brightness: 50%; }`. Use `video.brightness` for glow opacity. Live video colors stay on WebGPU. Adjust [lyric color transitions](STYLING.md#gpu-background-and-lyric-color-settings) with `media { video { color-smoothing: 100ms; color-stability: 15%; scene-cut: true; } }` inside `@lyrics`. For page CSS use `var(--blyrics-album-primary, #fff)`. |
| Letters gain weight and push neighbors | [`word { pulse { … } }`](STYLING.md#weight-and-width-pulse) with `scope: letter;`. Use `attack: letter.duration * 2;` or animate `width` and `font-weight: +180;` on a shared highlight timeline. Use `letter.index` across a word or `letter.syllable-index` to restart on each timed part. See [structure inputs](STYLING.md#inputs). |
| Letter wave | Use the [Default theme’s keyframes](STYLING.md#a-letter-wave-with-keyframes). Drive `animation-timeline` with the highlight window and gate a second clip with `when(syllable.duration > 1500)`. |
| Stack effects on focus and active values | Use [`combine(…)`](STYLING.md#combining-effects) in focus, motion or keyframes. Width and spacing push neighbors. Scale, opacity and glow multiply. |
| Adapt timing to a long note | Use a [formula timeline](STYLING.md#formula-timelines-and-conditions) or [Material Pulse](tooling/fixtures/themes/MaterialPulseTimeline.rics). Wrap time expressions with `calc(…)` in animation lists. |
| A value driven by several inputs | [Formulas](STYLING.md#formulas). Use `clamp(value, low, high)`. Include a useful baseline when optional lyric cues are missing. |
| Precise animation stops | [`@keyframes`](STYLING.md#keyframes) and `animation` on `line`, `word`, `syllable` or `letter`. A scoped list replaces that target’s custom motion. |
| A different look when paused or fullscreen | [`when`](STYLING.md#sync-playback-and-fullscreen) inside `@lyrics`. Combine one condition per group with `and`. |
| Secondary text and breaks | [`translation`, `romanization`, `instrumental` and `credits`](STYLING.md#translations-and-extras). |

## Choose the right clock

Bare times are milliseconds. Use `scroll { early: 670ms; }` for a 0.67-second look-ahead. For untimed lyrics use `passive-scroll-line-duration`, `passive-scroll-bottom-pause`, `passive-scroll-reset-duration` and `passive-scroll-top-pause` on `panel`. Use `lyric-ending-threshold` for the grouping cutoff. Apply the editor fix to old seconds declarations before editing them.

Follow **line → word → syllable → letter**. A syllable is a separately timed part of a word, not a linguistic syllable. A letter is one visible character (grapheme cluster). Indices start at zero. Each target can read its own inputs and those of its ancestors.

- `line.words` counts words across all wrapped rows.
- `word.index` locates the word in the line. `word.syllables` and `word.letters` count its timed parts and letters.
- `syllable.index` locates the part in the word. `syllable.letters` counts letters in that part.
- `letter.index` counts from the start of the word. `letter.syllable-index` restarts at each part. In “Ne” + “ver”, the “v” has indices 2 and 0.
- `letter.duration` divides `syllable.duration` by `syllable.letters` in milliseconds. Use `highlight.duration` for the visible sweep, which depends on the highlight settings.

The editor suggests replacements for removed names. Review `letter.index` by hand because its spelling is still valid.

| Previous spelling | Use now |
| --- | --- |
| `cluster` target | `letter` |
| `cluster.index` | `letter.index` |
| `cluster.count` | `word.letters` |
| `cluster.progress` | `letter.progress` |
| `letter.count` | `syllable.letters` |
| `letter.index` within a timed part | `letter.syllable-index` |

## Time and stack effects

Numeric settings accept formulas using inputs available on the target. Times in formulas are milliseconds. Use `calc(…)` to group an expression, especially a duration, delay or stagger in an animation list. Geometry resolves at layout. Use motion for changes during playback.

In `word`, `pulse` is shorthand for additive weight and width keyframes. Set `attack: letter.duration * 2;` in letter scope for a proportional rise. A pulse `timeline` drives the whole attack, hold and settle cycle from 0 to 1. Use explicit keyframes and `animation-timeline` for custom stops.

Use `timeline` inside `highlight` or `glow`, `wobble-timeline` on `word`, `wave-timeline` on the instrumental ring and `dot-timeline` on the instrumental. Supply progress directly, for example `glow { timeline: syllable.progress; }`.

In keyframes, motion formulas and focus, `combine(…)` stacks with the underlying value. A leading plus is shorthand (`font-weight: +180`). Use `combine(-50)` to subtract weight. Plain weight and glow radius set a base, with the last assignment winning. Colors, easing names and compound transforms cannot combine.

| Rule | Properties |
| --- | --- |
| Add | `font-weight` (weight units), `width` (fraction of original advance), `letter-spacing` and `translate-x` / `translate-y` (px or em), `blur` and `glow-radius` (px), `hue-rotate` (degrees) |
| Multiply | `scale`, `scale-x`, `scale-y`, `opacity`, `glow`, `brightness`, `saturate` |

Keyframe `width` and `letter-spacing` shift neighbors in visual order, anchor the alignment edge or center and compress a full row to fit without rewrapping. Use `scale-x` to stretch glyphs in place.

For smooth pre-unblur, use `line { lead-blur: 0px; lead-blur-duration: line.duration / 4; lead-blur-easing: ease-out; }`. Both this ramp and upcoming focus `filter-step: lines 600ms` finish at activation. Omitting the duration keeps the two-second lead switch.

In scrolling views, separate songwriters from the last line with `credits { margin-top: 24px; }`. Use `credits:hover { color: #fff; opacity: 1; }` for pointer feedback.

### Competing animations

Read [overlapping animations](STYLING.md#when-animations-overlap) in order. Start with base, active and focus values, then built-ins, then clips and formulas in source order. Plain values replace, and `combine()` stacks. Use disjoint guards for compound transforms or easing. The default handoff is 100ms. Set `handoff: 150ms;` on the affected target to adjust it.

### Ink and row motion

Use [keyframes or motion formulas](STYLING.md#animating-ink-and-secondary-rows). Check the [combine rules](STYLING.md#combining-effects) before stacking effects.

- **Variable fonts.** Opt in with `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt` or `axis-TAG`. Match the font’s tag case and design units. Use `font-weight` for `wght`. Each glyph supports up to four axes with 17 stages each. Unsupported axes produce a console warning and leave the glyph unchanged.
- **Shadows.** Animate `text-shadow` in keyframes (X, Y, blur, color) or animate `shadow-x`, `shadow-y`, `shadow-blur` and `shadow-color` separately.
- **Color.** Keyframes and `mix-color(#f60, #0cf, word.progress)` interpolate in OKLab. Use `color` for both sides of the sweep or target `unsung-color`, `active-color`, `past-color`, `upcoming-color` or `backing-color`.
- **Light.** Animate `glow-color`, `long-color`, `glow-opacity` and `radius-to`. Set highlight `feather` in pixels and `direction` in degrees. Use `sepia` from 0 to 1.
- **Geometry.** Set `transform-origin` to `50% 85%` to pivot `rotate`, `skew-x` and `skew-y` near the baseline. Animate `scale` and keep `font-size` and `line-height` static.
- **Rows.** Bind clips and formulas to `backing`, `translation`, `romanization`, `credits` and `instrumental` using the line clock.
- **Line box.** Animate `background`, `border-color`, `border-width`, `border-radius` and a solid `backdrop`.
- **Hover plate.** In `line:hover`, `line.progress` follows the plate transition. Animate `plate-scale`, `plate-scale-y`, `plate-origin`, `plate-clip`, `plate-bands`, `plate-keyframe`, `plate-accent-color` and `plate-tail-color`.

## HDR highlights

Use [`when hdr` or `when sdr`](STYLING.md#hdr-highlights) for display-specific palettes. Extended colors such as `color(srgb-linear 1.2 1.2 1.2)` reach 1.2× white on HDR. SDR clips at white. Set `word` → `active-color` for sung text, `word highlight` → `edge-color` for the moving tint, and `word glow` → `color` for the halo. Relative colors can scale album channels with `color(from album.primary srgb-linear calc(r * 1.2) calc(g * 1.2) calc(b * 1.2))`.

## Choose HTTPS font sources

| Resource | Approved hosts |
| --- | --- |
| Fonts and stylesheets | `cdn.jsdelivr.net`, `unpkg.com`, `cdnjs.cloudflare.com`, `use.typekit.net`, `fonts.bunny.net`, `fonts.boidu.dev` |
| Fonts only | `fonts.gstatic.com`, `cdn.fontshare.com`, `encore.scdn.co`, `r2.fonts.boidu.dev` |
| Stylesheets only | `fonts.googleapis.com`, `api.fontshare.com` |

## Verify the result

1. Hover over a token in the Better Lyrics editor for its type, scope and example. The completion panel shows the same docs. From a configured extension checkout, compile a theme file with the command below. Resolve diagnostics and keep the RICS source as the deliverable.
2. Test `richsync`, `synced` and `none`. Pause, seek and toggle fullscreen. Check wrapping at narrow width, a long note, mixed-direction lyrics and a translation. Keep connected letters together.
3. Check legibility without motion. If animation is expensive, reduce glow and blur, try `font-weight-stages: 7;` and prefer whole-word motion when the effect permits it.
4. Report which checks ran. Compiling validates the syntax. Playback verifies fonts, layout and animation.

```sh
npm run --silent theme:compile -- style.rics > /tmp/theme.css
```
