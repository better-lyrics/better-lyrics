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
      pulse { scope: letter; weight: 180; width: 0.08; attack: 180ms; settle: 520ms; }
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
| Earlier movement, spring or trailing lines | [`scroll`](STYLING.md#scrolling). Set `target` and `offset`, then time `active`, `above` and `below`. |
| Color sweep and halo | [`word`](STYLING.md#highlight-and-glow) with `fill`, `highlight` and `glow`. Use a solid color. |
| Letters gain weight and push neighbors | [`word { pulse { … } }`](STYLING.md#weight-and-width-pulse) with `scope: letter;`. Use `attack: letter.duration * 2;` or animate `width` and `font-weight: +180;` on a shared highlight timeline. Use `letter.index` across a word or `letter.syllable-index` to restart on each timed part. See [structure inputs](STYLING.md#inputs). |
| Letter wave | Use the [Default theme’s keyframes](STYLING.md#a-letter-wave-with-keyframes). Drive `animation-timeline` with the highlight window and gate a second clip with `when(syllable.duration > 1500)`. |
| Stack effects on focus and active values | Use [`combine(…)`](STYLING.md#combining-effects) in focus, motion or keyframes. Width and spacing push neighbors. Scale, opacity and glow multiply. |
| Adapt timing to a long note | Use a [formula timeline](STYLING.md#formula-timelines-and-conditions) or [Material Pulse](tooling/fixtures/themes/MaterialPulseTimeline.rics). Wrap time expressions with `calc(…)` in animation lists. |
| A value driven by several inputs | [Formulas](STYLING.md#formulas). Use `clamp(value, low, high)`. Include a useful baseline when optional lyric cues are missing. |
| Precise animation stops | [`@keyframes`](STYLING.md#keyframes) and `animation` on `line`, `word`, `syllable` or `letter`. A scoped list replaces that target’s custom motion. |
| A different look when paused or fullscreen | [`when`](STYLING.md#sync-playback-and-fullscreen) inside `@lyrics`. Combine one condition per group with `and`. |
| Secondary text and breaks | [`translation`, `romanization`, `instrumental` and `credits`](STYLING.md#translations-and-extras). |

## Verify the result

1. Check the source in the Better Lyrics editor. From a configured extension checkout, compile a theme file with the command below. Resolve diagnostics and keep the RICS source as the deliverable.
2. Test `richsync`, `synced` and `none`. Pause, seek and toggle fullscreen. Check wrapping at narrow width, a long note, mixed-direction lyrics and a translation. Keep connected letters together.
3. Check legibility without motion. If animation is expensive, reduce glow and blur, try `font-weight-stages: 7;` and prefer whole-word motion when the effect permits it.
4. Report which checks ran. Compiling validates the syntax. Playback verifies fonts, layout and animation.

```sh
npm run --silent theme:compile -- style.rics > /tmp/theme.css
```
