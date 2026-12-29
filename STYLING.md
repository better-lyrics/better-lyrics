# Better Lyrics theme guide

## Writing a lyrics theme

A Better Lyrics theme is a `.rics` file. Its `@lyrics` block describes the lyrics panel, how lines move through it, and what happens as each word is sung.

For a marketplace theme that styles the old lyrics DOM, use the migration in `create-bl-theme` to move to native layout. Test the resulting `@lyrics` rules in the editor, then republish with `minVersion` set to `3.2.0` (the 3.2.0.0 release) or the later version your theme needs. Earlier builds stay hidden in the picker and marketplace. Changing the version alone won’t convert DOM selectors.

[First theme](#your-first-theme) · [States](#sync-playback-and-fullscreen) · [Layout](#panel-and-typography) · [Fonts](#fonts-and-bidirectional-text) · [Focus](#line-focus) · [Scrolling](#scrolling) · [Words](#word-highlighting-and-motion) · [Formulas](#formulas) · [Keyframes](#keyframes) · [Translations and extras](#translations-and-extras) · [Troubleshooting](#testing-and-troubleshooting)

## Your first theme

1. Open Better Lyrics, select **Themes**, then **Create** or **Edit**. Use **Export to file** first if you want to keep a copy of your current source.
2. Paste the theme below into the editor. Play a song with word timings and open its lyrics.
3. Change `$accent` to try another color. Then change `width` from `0.08` to `0.16` and watch the letters around the sung word.

```css
$accent: #ffb9a4;

@lyrics {
  panel {
    background: #24191e;
    padding-inline: 1.5rem;
    fade: 10%;
  }

  line {
    font-size: 3rem;
    font-weight: 500;
    line-height: 1.25;
    gap: 0.35em;
    color: #d6bec6;
    focus { opacity: 1 0.8 0.55 0.35; }
  }

  line:active { color: $accent; }

  when richsync {
    word {
      wobble: false;
      highlight { progress: word.progress; feather: 0.12; }
      pulse {
        scope: letter;
        weight: 220;
        width: 0.08;
        attack: 160ms;
        hold: 60ms;
        settle: 480ms;
      }
    }
  }
}
```

The focused line stays fully opaque. Each line farther away gets dimmer, down to 35%. When the track has word timings, letters gain weight and make room for each other as the highlight passes. The panel and line styles also work on songs with line timings or plain text.

Each example in this guide stands on its own. To combine examples, merge their properties into the same section. For a complete theme with a custom font, asymmetric scrolling and an instrumental ring, open [Material Pulse](tooling/fixtures/themes/MaterialPulse.rics).

### How a theme is organized

Write `@lyrics` at the top level. Inside it, put declarations such as `font-weight: 500;` in named sections. Use lowercase names, braces for sections and a semicolon after each value. Declare each property once per section and each top-level section once per scope.

| What you want to change | Where to write it |
| --- | --- |
| Panel surface, fades and song-wide behavior | `panel` |
| Position and motion of the stack of lines | `scroll` |
| Type, spacing, alignment and distance effects | `line` and its `focus` block |
| Sung, hovered or right-to-left lines | `line:active`, `line:hover`, `line:rtl` |
| The sweep of color, glow and expansion | `word` with `highlight`, `glow` and `pulse` |
| Motion of a timed part or shaped letter | `syllable`, `letter` |
| Additional voices and text | `backing`, `translation`, `romanization` |
| Musical breaks and songwriter names | `instrumental`, `credits` |
| State-dependent overrides and reusable animation | `when`, `@keyframes` |

Use top-level RICS variables such as `$accent` for reusable colors and CSS values. The compiler also checks single numeric values and times declared before a block, such as `$gap: 4;` with `instrumental { ring { gap: $gap; } }`. Keep font declarations outside `@lyrics`. Use literal values for settings, numeric lists, keyframe stops and formulas. Times such as `180ms` and `0.18s` are equivalent. Bare times use milliseconds. Ratios are unitless.

### How the renderer uses a theme

The editor compiles the theme when you edit it. Braccato shapes text and chooses line breaks in Rust. Braccato draws the lyrics on a WebGPU canvas. During playback it samples the theme using the current song time, the position of the focused lines and any cues in the lyrics.

Choose a control based on **what should drive the change**.

- Use `line { focus { … } }` for a look that follows the sung line through the stack.
- Use `word { pulse { … } }` when an expanding word should push its neighbors. The renderer preserves the chosen line breaks.
- Use a [formula](#formulas) for a value that depends on several inputs, such as word progress and vocal intensity.
- Use [keyframes](#keyframes) when you know exactly where the peaks, pauses and reversals should occur.

## Sync, playback and fullscreen

Write `when` inside `@lyrics`. A block can contain any theme section, including settings and keyframes. Conditions from different rows of the table can be joined with `and` or nested.

| Condition | Matches |
| --- | --- |
| `richsync`, `synced`, `none` | Source has timed words or parts, line timings only, or plain text |
| `playing`, `paused` | Current playback state |
| `fullscreen`, `windowed` | YouTube Music or browser fullscreen, or the regular view |
| `hdr`, `sdr` | Display and browser support extended WebGPU output, or fall back to SDR |
| `min-width(900px)`, `max-width(899px)` | Inclusive viewport width in CSS pixels |
| `min-height(540px)`, `max-height(539px)` | Inclusive viewport height in CSS pixels |

```css
@lyrics {
  line { font-size: 3rem; }
  line:active { color: #fff4dd; }

  when richsync and playing {
    word { glow { enabled: true; } }
  }
  when synced {
    panel { line-synced-animation-delay: 35; }
  }
  when none {
    line { align: center; }
    panel { passive-scroll-enabled: false; }
  }

  when fullscreen {
    line { font-size: 4rem; }
    scroll { target: 0.32; }
    when paused { line:active { color: #ffd99b; } }
  }
}
```

Base sections apply first. Matching blocks then apply in source order, with nested blocks following their parent. A later value for the same property wins. Leaving a state restores the next applicable value. In this example, resuming playback in fullscreen restores the cream highlight and keeps the larger type.

Use each condition group at most once along a nesting path. For example, `when paused` inside `when fullscreen` works, while `when playing` inside `when paused` gives a diagnostic.

Sync conditions follow the **source timing**. A `when richsync` rule that sets `disable-richsync: true;` stays in effect while the renderer presents that song with line timing. Playback and fullscreen are evaluated for each lyrics view. Provider selection is shared by the views.

## Panel and typography

```css
@lyrics {
  panel {
    background: #101924;
    border: 1px solid #ffffff26;
    border-radius: 1.4rem;
    box-sizing: border-box;
    padding: 1rem 1.6rem;
    fade-top: 6%;
    fade-bottom: 14%;
  }
  line {
    align: start;
    font-size: 2.8rem;
    font-weight: 550;
    line-height: 1.3;
    gap: 0.4em;
    color: #a6bacc;
    scale: 0.96;
    transition: 280ms ease-out;
    browsing-opacity: 0.85;
  }
  line:active { color: #f1fbff; scale: 1; }
  line:hover {
    background: #ffffff14;
    opacity: 1;
    blur: 0px;
    duration: 160ms;
    easing: ease-out;
  }
  line:rtl { align: right; letter-spacing: 0; }
  backing { color: #96dfcd; }
}
```

### Panel

| `panel` property | Value and effect |
| --- | --- |
| `background`, `border`, `border-radius`, `box-shadow` | CSS surface styles. A background can contain a gradient. Lyric text takes solid colors. |
| `box-sizing`, `margin`, `padding`, `padding-inline`, `padding-block` | CSS sizing and spacing around the lyrics. Horizontal padding changes the space available for wrapping. |
| `fade`, `fade-top`, `fade-bottom` | Edge fade length or percentage of view height. A side-specific value overrides `fade`. |
| `expression-strength` | Strength of built-in responses to lyric cues, from `0` to `2`. Default `1`. Zero disables cue input. |
| `disable-richsync` | `true` uses the line-timed presentation for word-timed lyrics. |
| `line-synced-animation-delay` | Stagger between word fades on a line-timed song, in milliseconds. Default `50`. |
| `lyric-ending-threshold` | Time before a secondary line ends when it drops out of the group used to position the scroll. Default `500ms`. |
| `hide-credits` | `true` omits the songwriter line. |
| `hide-instrumental-only` | `true` skips provider results consisting solely of an instrumental-only marker. The extension checks each candidate’s timing and respects manual picks. Instrumental breaks within a song are separate. |

For lyrics without timings, see [passive scrolling](#passive-scrolling).

### Lines and voices

| Section | Properties |
| --- | --- |
| `line` | `font-family`, `font-size`, numeric `font-weight`, `font-weight-stages`, `letter-spacing`, `line-height`, `align` and `gap`. Use a unitless line height. The gap adds vertical padding on each side of a lyric line. |
| `line` | `color` sets the unsung text color. `browsing-opacity` controls surrounding lines during hover or manual browsing. `fade-in` and `fade-out` are highlight fade times. |
| `line` | `scale` sets resting size. `transition` takes a duration and optional easing for entering and leaving the active scale. |
| `line:active` | `color` and `scale` set sung text color and active size. |
| `line` and `line:active` | Pair numeric `opacity`, `blur`, `saturate`, `brightness`, `scale-x` or `font-weight` for resting and active values. Use [focus](#line-focus) for finer control of the same effect. |
| `line:hover` | `color`, `background`, `border-color`, `opacity`, `blur`, `scale`, `duration` and `easing`. Use colors for the background and border. |
| `line:rtl` | `align` and `letter-spacing` on right-to-left lines. |
| `backing` | `color`, `font-size`, `font-weight` and `margin-top` for backing vocals. |
| `line` | `font-variation-settings` sets static axes such as `"wdth" 90`. `browsing-blur` sets blur while browsing. |
| `singer(v2)` | `align`, `color`, `active-color` and `glow-color` apply to one vocal part. Use `singer(secondary)` for named singers other than `v1`. |
| `empty` | Animate the empty message and icon together. For example, `empty { animation: reveal 250ms; }` uses a named keyframe sequence with a required duration and optional delay. It holds the first and last poses. Time starts when the message appears or the animation binding changes. An offscreen capture uses its timestamp as elapsed time. Reduced motion shows the static message. |
| `panel` | Set `no-lyrics-text` and `no-lyrics-icon` as quoted strings. Style the text with `message-size`, `message-weight`, `message-spacing`, `message-color` and `message-align`. The icon has `icon-size`, `icon-weight`, `icon-line-height`, `icon-color` and `icon-gap`. |

Use `line { inset: 0.25em; }` for horizontal space inside each line. For spacing inside the scrollable content, set `content-left`, `content-right`, `content-top` or `content-bottom` on `panel`. Explicit top and bottom lengths replace the automatic space used to position the first and last lines.

Use page width to set type size. The renderer uses the last matching breakpoint, including the boundary. A bare width is a minimum and `<=` sets a maximum. Offscreen captures use the output width unless you pass `--page-width`. The scroll target in picture-in-picture mode can also differ.

```css
@lyrics {
  line { font-size: responsive(3rem, 1280px 4rem, <=600px 2rem); }
  singer(v2) { align: right; active-color: #86deff; }
  scroll { pip-target: 0.38; }
}
```

A line’s active color and `word { fill: …; }` control the same sung color. Pick one place to set it. Line opacity multiplies the alpha of the text color. If a line looks too faint, check both.

### Gradient layers

Use `panel { backdrop: linear-gradient(90deg, #0004, transparent 60%); }` for a wash across the scrollable content. For a glow behind the current line, try `line:active { backdrop: radial-gradient(ellipse at 25% 50%, #8cf4, transparent 75%); backdrop-opacity: 0.8; }`. The first layer appears on top. Both hosts accept up to four comma-separated gradients, each with two to eight colors. Use percentages for intermediate stops. Linear gradients run to the right or bottom. Ellipses accept an optional pair of percentage radii before `at`.

In scrolling layouts, `line { margin-block: 4px; margin-inline: -8px; }` adds space above and below each row and extends it into the panel padding on both sides.

### HDR highlights

Use `color(srgb-linear …)` for linear-light RGB. Reference white is `1 1 1`. In Default, the sung text reaches 1.2× reference white and the moving edge reaches 1.5×. The instrumental note fills with the sung text color. Backing vocals and timed transliterations follow their own word timings. In the side panel, untimed transliterations use the active word color while the line is sung. Explicit backing and romanization colors take precedence. Translations keep their own colors.

```css
@lyrics {
  when hdr and richsync {
    word {
      active-color: color(srgb-linear 1.2 1.2 1.2);
      highlight { edge-color: color(srgb-linear 1.5 1.5 1.5); }
    }
  }
}
```

`edge-color` tints the sweep. Its alpha controls tint strength. The text keeps its opacity and the glow keeps its own color. Try `#ffe3ab` for a warm edge on SDR.

The tint fades into the sung color as the sweep passes each point. Set `edge-trail-half-life: 200ms;` inside `word { highlight { … } }` to adjust the fade. At the default 200 ms, half the tint remains after 200 ms and a quarter after 400 ms. Increasing the half-life leaves a longer trail without changing word timing or the softness of the front. A line without word timings has no moving edge.

To brighten an album color, multiply its linear channels. Relative colors accept `srgb` or `srgb-linear` with `r`, `g`, `b` and `alpha`. Omitting `/ alpha` preserves the source opacity.

```css
@lyrics {
  when hdr {
    word {
      active-color: color(from album.primary srgb-linear calc(r * 1.2) calc(g * 1.2) calc(b * 1.2));
    }
  }
}
```

The renderer requests extended WebGPU output for colors above reference white, including animation stops. Each channel tops out at 4× in linear light. SDR clips channels to reference white. Use `when hdr` and `when sdr` for different palettes. The renderer follows display changes and uses SDR on WebGL2 or when the browser declines extended output.

## Fonts and bidirectional text

Braccato handles bidirectional layout, wrapping and fallback in Rust. Better Lyrics loads packaged fonts for the scripts used in a song. Braccato updates the layout as fonts arrive.

For a custom font, put an unconditional `@import` first in the file, or use an upright `@font-face` above `@lyrics`. Use the family name in `font-family` and include fallback fonts. Here is an example using an imported variable font.

```css
@import url("https://fonts.googleapis.com/css2?family=Roboto+Flex:wght@100..900&display=swap");

@lyrics {
  line {
    font-family: "Roboto Flex", Satoshi, sans-serif;
    font-weight: 450;
    font-weight-stages: 9;
    align: start;
  }
}
```

Use absolute HTTPS URLs. The renderer accepts these exact hosts.

| Resource | Approved hosts |
| --- | --- |
| Stylesheets and fonts | `cdn.jsdelivr.net`, `unpkg.com`, `cdnjs.cloudflare.com`, `use.typekit.net`, `fonts.bunny.net`, `fonts.boidu.dev` |
| Stylesheets only | `fonts.googleapis.com`, `api.fontshare.com` |
| Fonts only | `fonts.gstatic.com`, `cdn.fontshare.com`, `encore.scdn.co`, `r2.fonts.boidu.dev` |

Pin versions and use direct URLs without credentials or redirects. The extension caches WOFF2 files by URL. Page policies, CORS and font licensing still apply. The renderer falls back to Satoshi when the requested face is unavailable. See [Material Pulse](tooling/fixtures/themes/MaterialPulse.rics) for an inline `@font-face`.

**Choosing a weight mode.** Use a font with a variable weight axis for smooth changes. The renderer targets weights from 100 to 900. `font-weight-stages: exact;` draws each requested weight. An integer from `3` to `17` caches that many samples and blends adjacent weights. The default is `3`. Try `9` for a balance between sharpness and memory use. Exact weights refresh the glyphs whose weight changes, which can cost more during playback.

**Reading direction.** Use `align: start;` or `end` to follow the text direction. `left`, `right` and `center` are also available. The renderer keeps the logical timing of each part while arranging glyphs in visual order. Joining scripts keep connected shapes together, and mixed-direction words can skip letter effects. Use word motion for a movement that needs to read consistently across scripts.


## Line focus

A focus list answers “what should a line look like one, two or three steps from the singer?” The first value describes the focused range. Each following value is **one more step away**. The last value holds for all greater distances. A wrapped lyric still counts as one line.

```css
@lyrics {
  line {
    font-weight: 500;
    focus {
      step: lines;
      font-weight: 500 470 270 190;
      scale-x: 1 1 0.79 0.74;
      opacity: 1 0.9 0.73 0.48 0.25;
      blur: 0 0 0 0.4px 1px;
      easing: ease-in-out;

      before { opacity: 1 0.78 0.45 0.21; }
    }
  }
}
```

This is the focus treatment from Material Pulse. Read it outward from the middle of the lyrics.

| Distance in lines | Weight | Width factor | Already sung opacity | Upcoming opacity |
| --- | ---: | ---: | ---: | ---: |
| 0 | 500 | 1 | 1 | 1 |
| 1 | 470 | 1 | 0.78 | 0.9 |
| 2 | 270 | 0.79 | 0.45 | 0.73 |
| 3 | 190 | 0.74 | 0.21 | 0.48 |
| 4 or more | 190 | 0.74 | 0.21 | 0.25 |

Inside `before` or `after`, set `opacity-step` and `opacity-easing` independently of `filter-step` and `filter-easing`. Filters include blur, brightness and saturation. A step of `duration 0.5 400ms` holds the focused value for 400 ms, then advances one stop per half of that line’s duration.

**Spacing and interpolation.** Stops are evenly spaced in the units of `step`. As focus moves, the renderer interpolates between neighboring values. Halfway from one line away to two, the weight here is 370. The default interpolation is `linear`. Setting `easing: ease-in-out;` softens the beginning and end of **each interval**. Easing follows the playback direction, including on the way into focus.

**Direction.** The main list applies on both sides. Inside `focus`, `before` overrides values on the already sung side (negative distance), and `after` overrides upcoming lines (positive distance). Each side can have its own `step` and `easing`. Match the first value on both sides for a continuous handoff.

| `step` | What counts as one step |
| --- | --- |
| `lines` | One lyric line. This is the default. |
| `500ms` | Half a second until a line starts or since it ended. Any positive time works. |
| `lines 500ms` | Use whichever distance is smaller. A close harmony can stay prominent even with other lines between the voices. |

The focus properties are `opacity` (0–1), `blur` (px, rem or bare pixels), `brightness` and `saturate` (multipliers, 1 is unchanged), `sepia` (0–1), `hue-rotate` (degrees as a number), `font-weight`, `scale-x` (width) and `scale` (resting size). Set the active size in `line:active`. Lists can be different lengths. Each property can also take a [formula](#formulas).

## Scrolling

Start by choosing where the focused lyrics should sit. Then choose when the movement begins and how each line travels.

```css
@lyrics {
  scroll {
    enabled: true;
    target: 0.4;
    offset: 450ms;
    early: 500ms;

    active {
      duration: 760ms;
      easing: linear(0, 0.55 25%, 1.04 65%, 1);
    }
    song-switch { duration: 940ms; easing: linear; }
    above { duration: 800ms; easing: ease-out; }
    below {
      duration: calc(800ms + min(abs(line.distance), 4) * 55ms);
      easing: cubic-bezier(0.22, 1, 0.36, 1);
    }
  }
}
```

- `target` is a fraction of viewport height measured from the top, from `0` to `1`. Here `0.4` places the focus 40% down the panel, subject to the ends of the song.
- `offset` shifts the scroll clock. A positive value moves the lyrics earlier. `early` sets how far to look ahead when grouping nearby lines. The floating window ignores this offset and defaults to `0s`, so the lyrics move when the next line starts, not before. To change it there, use `pip { offset: 200ms; }`.
- `enabled` controls animated scrolling. Set `duration` and `easing` on `scroll` for shared timing or inside `active`, `above` and `below` for individual timings. `active` is the lead line. `above` refers to lines ahead in the direction of travel, `below` to those trailing. The sides swap when movement reverses.
- `song-switch` controls the slide when lyrics for the next song are ready. It defaults to `600ms` and `cubic-bezier(0.22, 1, 0.36, 1)`, independently of line timings. Use `song-switch { enabled: false; }` or `duration: 0ms` inside that block to skip only the song slide. Reduced motion and `scroll { enabled: false; }` also disable it.
- A line duration can use CSS `calc(…)` with `line.distance`. For scrolling, this is the signed line index relative to the lead, negative on the `above` side. Timings are computed through distance 32. The example gives the first trailing line 855ms, the second 910ms and the fourth and farther lines 1020ms.

**Easing curves.** Use `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`, `cubic-bezier(x1, y1, x2, y2)` or `linear(…)`. In `linear(0, 0.55 25%, 1.04 65%, 1)` the line covers 55% of its travel in the first quarter, overshoots by 4% and settles at the target. Use the same curve syntax for focus, transitions, pulses and keyframe segments.

### Passive scrolling

With `none` timing, the panel can advance at a reading pace. Use `s` for seconds or `ms` for milliseconds. A bare `800` means `800ms`.

```css
@lyrics {
  when none {
    panel {
      passive-scroll-enabled: true;
      passive-scroll-line-duration: 4s;
      passive-scroll-bottom-pause: 2s;
      passive-scroll-reset-duration: 800ms;
      passive-scroll-top-pause: 1s;
    }
  }
}
```

This gives the reader four seconds per line, pauses for two seconds at the bottom, returns to the top over 800ms and waits one second before continuing.

### Migrating seconds settings

Bare times use milliseconds. Use the editor quick fix or `create-bl-theme migrate` to convert old declarations. For example, `early-seconds: 0.67` becomes `early: 670ms`. Rename `passive-scroll-seconds-per-line` to `passive-scroll-line-duration` and drop the final `-s` from both passive pauses, the reset duration and the lyric ending threshold. Multiply bare seconds by 1,000 or add an explicit `s`.

## Word highlighting and motion

On word-timed songs, set `word { unsung-color: #8bd1fe; }` for the text ahead of the sweep on the active line. The sweep reveals `line:active`'s color and remains visible during hover and keyboard focus. `upcoming-color` and `past-color` set the resting text on future and completed lines. Songs with only line timestamps continue to use line colors. To apply the upcoming focus stops before the first play, use `line { preplay: upcoming; }`. The default is `plain`.

Use `word { upcoming-opacity: 0; active-opacity: 1; past-opacity: 0.7; }` to reveal words as they are sung. Set up to four comma-separated `text-shadow` layers on `word`. The nested `glow` block accepts a separate `long-color` for timed parts longer than `long-threshold` in milliseconds.

A song can split a single word across several timed parts. The highlight follows each part's timing. The `word` target groups the parts of a word for motion. Use `syllable` to animate a single timed part, even if the provider gave it several syllables.

```css
@lyrics {
  line { font-weight: 450; font-weight-stages: exact; }

  when richsync {
    word {
      fill: #ff9298;
      wobble: false;

      highlight {
        enabled: true;
        direction: auto;
        progress: word.progress;
        start-from: -0.08;
        end-from: 0;
        feather: 0.08;
        easing: linear;
      }

      glow {
        enabled: true;
        color: #ff9298;
        opacity: 0.4;
        radius: 0.65rem;
        radius-to: 0px;
        duration-ratio: 0.8;
        min-duration: 400ms;
        easing: ease-out;
      }

      pulse {
        scope: letter;
        start: 0%;
        weight: 400;
        width: 0.125;
        attack: 180ms;
        attack-easing: ease-in-out;
        hold: 140ms;
        settle: 680ms;
        settle-easing: ease-in-out;
      }
    }
  }
}
```

### Highlight and glow

Inside `word { highlight { … } }`, `enabled: false;` lights the timed part all at once. With the sweep enabled, `direction: auto;` follows the text direction. `easing` controls the travel of the color boundary.

- `progress: word.progress;` is shorthand for `lead: 0; duration: 1;`. Choose one form. Both `lead` and `duration` are fractions of the timed part’s duration. A lead of `0.1` advances the sweep by 10% at the onset.
- `start-from` and `end-from` are the initial positions of the two edges of the soft boundary. `start-to` and `end-to` are their final positions. Positions run from `0` at the reading start to `1` at the far edge. Values outside that interval let the boundary travel fully off the text.
- `feather` takes a number from `0` to `1`. It sets `end-to` to `start-to` plus that amount, taking `start-to` as `1` if omitted. Choose either `feather` or `end-to`.

Inside `word { glow { … } }`, set `enabled`, a `color` and optional `opacity` from 0 to 1. Include the color in the same block as the opacity. Set the initial radius with `radius` and use `radius-to: 0px;` to let the glow disappear at rest. The glow runs for the longer of `min-duration` and the sung duration multiplied by `duration-ratio`. Use `easing` to shape the decay.

### Weight and width pulse

A pulse changes weight and width together. With `scope: letter;` each letter starts as the sweep reaches it. Adjacent attacks can overlap, so short notes can still thicken gradually. With `scope: word;` the whole word moves together.

| `pulse` property | Meaning |
| --- | --- |
| `start` | Fraction or percentage into the timing window at which to begin. |
| `weight` | Add −800 to 800 to the current weight. The example goes from 450 to 850. |
| `width` | Fractional change from −0.25 to 0.25. Here `0.125` expands the text by 12.5%. |
| `attack`, `attack-easing` | Time and curve to reach full strength. Word attacks fit within the remaining word time. |
| `hold` | Extra time at peak after the sung interval and attack have finished. |
| `settle`, `settle-easing` | Time and curve for returning to rest. |

For a stretch that **moves adjacent letters**, use `scope: letter;` and `width`. The renderer redistributes space within the existing row, honors the alignment edge and compresses a full row to fit. A `syllable` width change can also shift its neighbors. To stretch a whole word in place, use a `word` animation with `scale-x`. If the weight comes in too abruptly, lengthen `attack` and use `ease-in-out`. Increasing `hold` only changes how long the peak lasts.

The compiler turns a pulse into four stops. The attack reaches the requested weight and width, the hold keeps both at their peak, and the settle returns them to zero. Without a timeline, release waits for the cue or the end of the attack, whichever is later. With a timeline, progress from 0 to 1 spans attack, hold and settle in proportion to their durations.

```css
@lyrics {
  word {
    pulse {
      scope: letter;
      weight: 400;
      width: 0.125;
      attack: letter.duration * 2;
      hold: 140ms;
      settle: 680ms;
    }
    glow { min-duration: calc(0.3s + syllable.duration / 2); }
  }
}
```

For a long note, try the [Material Pulse timeline](tooling/fixtures/themes/MaterialPulseTimeline.rics). Its letter clip reaches peak width and weight at 40% and holds through 54%. The timeline below gives the attack at least 360 ms and stretches it with the highlight.

### A letter wave with keyframes

The [Default theme](public/css/themes/Default.rics) ties two [keyframe animations](#keyframes) to the highlight. Copy this block to use the same motion in your theme.

```css
@lyrics {
  @keyframes lift {
    from { translate-y: 0; easing: ease-in-out; }
    40% { translate-y: -0.05em; easing: ease-out; }
    to { translate-y: -0.02em; }
  }

  @keyframes swell {
    from { scale: 1; easing: ease-in-out; }
    40% { scale: 1.11; easing: ease-out; }
    to { scale: 1; }
  }

  letter {
    animation: lift, swell when(syllable.duration > 1500);
    /* Peak when the letter finishes lighting. Allow at least 360ms to rise. */
    animation-timeline:
      (syllable.elapsed - min(highlight.start, highlight.end - 360 * (highlight.duration > 0)))
      / max(900, highlight.duration / 0.4);
  }
}
```

Each letter reaches its peak as the highlight finishes crossing it. A quick sweep starts the lift early to give it 360 ms to rise. A slow sweep stretches the animation so the rise takes the full highlight interval. Without individual timings, letters in a word rise together over 360 ms. They settle 2% of the font size above the baseline until the line ends.

The second clip enlarges each letter by 11% at the peak when the sung part lasts longer than 1,500 ms. Edit `1.11` for a different size, change `1500` to choose which notes swell, or remove the second clip to keep only the lift.

Use `word { wobble: false; }` to turn off the separate word movement. To control wrapping of unusually long words, set `long-wrap-threshold` on `word`. The default is `10`. A word must exceed twice this count to qualify.

## Formulas

A formula computes one numeric property from playback inputs. Parentheses and `calc(…)` group the same expression. Times are in milliseconds, so `0.3s`, `300ms` and `300` are equivalent in a time formula. Percentages are fractions and angles are in degrees. In an animation list, wrap a duration, delay or stagger expression in `calc(…)` to keep it together.

Use line inputs for line transitions, the instrumental ring and dots. For example, `instrumental { ring { wave-duration: line.duration / 4; } }` gives a break four waves. Use `wave-timeline` on the ring or `dot-timeline` on the instrumental to supply the phase directly. Scroll durations use signed `line.distance`. Geometry is calculated at layout, so use motion properties for changes during playback.

For word effects, `highlight { timeline: word.progress; }`, `glow { timeline: syllable.progress; }` and `wobble-timeline: word.progress;` supply the eased progress directly. Use a named easing or a numeric expression for progress. A letter pulse can also read letter and highlight inputs. Timing-only pulse settings and shared letter windows are calculated at layout. Cues, elapsed time and playback rate can change each frame.

Use a focus formula for the stack of lines and a motion formula for an individual target during its timing window.

```css
@lyrics {
  line {
    font-weight: 440;
    focus {
      font-weight: clamp(440 - abs(line.distance) * 80 + line.progress * (60 + 180 * expression.intensity), 190, 800);
      opacity: clamp(1 - abs(line.distance) * 0.18, 0.3, 1);
      easing: ease-in-out;
    }
  }
  when richsync {
    word {
      wobble: false;
      scale-x: 1 + sin(word.progress * pi) * (0.05 + 0.1 * line.progress);
    }
    syllable {
      translate-y: -0.1em * sin(syllable.progress * pi) * expression.emphasis;
    }
  }
}
```

The weight drops by 80 per step away from focus. On the focused line at 50% progress it is 470 without intensity, or 560 at full intensity. The word starts and ends at its original width because `sin(progress * pi)` is zero at both ends. Its peak stretch grows as the line progresses. A syllable lifts only when the lyrics supply emphasis.

### Inputs

A syllable is a separately timed part of a word, not a linguistic syllable. A letter is one visible character (grapheme cluster). Indices start at zero in reading order.

```text
line “I Never”                         line.words = 2
├── word “I”                           word.index = 0
└── word “Never”                       word.index = 1, word.syllables = 2, word.letters = 5
    ├── syllable “Ne”                  syllable.index = 0, syllable.letters = 2
    │   ├── letter “N”                 letter.index = 0, letter.syllable-index = 0
    │   └── letter “e”                 letter.index = 1, letter.syllable-index = 1
    └── syllable “ver”                 syllable.index = 1, syllable.letters = 3
        ├── letter “v”                 letter.index = 2, letter.syllable-index = 0
        ├── letter “e”                 letter.index = 3, letter.syllable-index = 1
        └── letter “r”                 letter.index = 4, letter.syllable-index = 2
```

If “ver” lasts 600 ms, each letter gets 200 ms of `letter.duration`. Use this for evenly spaced beats. Use `highlight.duration` to follow the visible sweep, whose timing depends on the highlight settings.

| Input | Available on | Meaning |
| --- | --- | --- |
| `line.distance` | All targets and focus | Signed distance from focus, negative for sung lines, positive for upcoming lines. Focus uses its configured step. |
| `line.progress` | All targets and focus | Fraction of the line sung, from 0 to 1. In focus it stays at 0 before the line and 1 afterward. |
| `word.progress` | `word`, `syllable`, `letter` | Progress from the first part’s start through the last part’s end in this word. |
| `syllable.progress` | `syllable`, `letter` | Progress through the current timed part. |
| `letter.progress` | `letter` | Shared progress through the timed part. For an individual letter’s sweep use `highlight.progress`. |
| `time` | All targets and focus | Playback position in seconds before lyric offsets. Pauses and seeks follow the player. |
| `playback.rate` | All targets and focus | Playback speed, with 1 for normal speed. |
| `viewport.width` | All targets and focus | Width of the lyrics canvas in CSS pixels. |
| `viewport.height` | All targets and focus | Height of the lyrics canvas in CSS pixels. |
| `scroll.velocity` | All targets and focus | This line’s animated scroll speed in CSS pixels per second. Positive moves the text up. It is zero outside a glide. |
| `line.words` | All targets and focus | Number of words in the line, including any wrapped rows. |
| `word.index` | `word`, `syllable`, `letter` | Word index within the line. |
| `word.syllables` | `word`, `syllable`, `letter` | Number of separately timed parts in the word. |
| `word.letters` | `word`, `syllable`, `letter` | Number of visible characters in the whole word. |
| `syllable.index` | `syllable`, `letter` | Zero-based index of the timed part within its word. |
| `syllable.letters` | `syllable`, `letter` | Number of visible characters in this timed part. |
| `line.elapsed` | All targets and focus | Signed milliseconds since this line started. |
| `line.duration` | All targets and focus | Total line duration in milliseconds. |
| `word.elapsed` | `word`, `syllable`, `letter` | Signed milliseconds since the first timed part of the word started. |
| `word.duration` | `word`, `syllable`, `letter` | Milliseconds from the first part’s onset through the end of the last part. |
| `syllable.elapsed` | `syllable`, `letter` | Signed milliseconds since the timed part started. |
| `syllable.duration` | `syllable`, `letter` | Sung duration in milliseconds, zero for line-synced lyrics. |
| `letter.index` | `letter` | Letter index within the word. |
| `letter.syllable-index` | `letter` | Letter index within the timed part. |
| `letter.duration` | `letter` | `syllable.duration / syllable.letters` in milliseconds, zero for line-synced lyrics. |
| `letter.position` | `letter` | Visual position within the word, from −1 at the left to 1 at the right. A single centered letter is 0. |
| `highlight.start` | `letter` | Start of this letter’s visible sweep relative to the timed part, adjusted for lead and edge positions. |
| `highlight.end` | `letter` | End of this letter’s visible sweep relative to the timed part. Zero for line-synced lyrics. |
| `highlight.duration` | `letter` | Length of the visible sweep window after lead, duration and edge adjustments. This can differ from `letter.duration`. |
| `highlight.elapsed` | `letter` | Milliseconds since the highlight reached this letter. Negative values mean the sweep has yet to arrive. |
| `highlight.progress` | `letter` | Fraction of the letter’s sweep window, clamped to 0–1. With a zero-length window it switches from 0 to 1 at onset. |
| `letter.highlight` | `letter` | Fraction of the letter’s sweep window, clamped to 0–1. With a zero-length window it switches from 0 to 1 at onset. |
| `expression.pitch` | All targets and focus | Signed pitch cue in semitones, limited to −24 through 24. |
| `expression.intensity` | All targets and focus | Strength of the performance cue, from 0 to 1. |
| `expression.emphasis` | All targets and focus | Stress placed on the current lyric, from 0 to 1. |
| `expression.stretch` | All targets and focus | Amount of vocal elongation, from 0 to 1. |

`word:active` is another name for `word`. Pick a single spelling for each target in a scope.

### Album and video colors

Better Lyrics samples a small copy of the current cover when your theme uses an album color. This works even with the album background turned off. Use all three colors in `@lyrics` or read their custom properties in page CSS.

| Color in `@lyrics` | Page CSS property | How it’s chosen |
| --- | --- | --- |
| `album.primary` | `--blyrics-album-primary` | An accent weighted by chroma, lightness, coverage and contrast. |
| `album.secondary` | `--blyrics-album-secondary` | A second accent that favors shades far from the primary. A solid cover yields the same color for both. |
| `album.dominant` | `--blyrics-album-dominant` | The most common shade, including grays, black and white. |

Better Lyrics scores album and video accents in OKLab. It favors colorful, well-lit swatches that stand out from the image average. Related hues count toward coverage so gradients can compete with large flat areas. Very small highlights get less weight. Use `dominant` when you want the most common shade, even on a dark cover.

These are color values. For readable text over a dark panel, set the lightness yourself. The example gives the accent a fallback while the cover loads or if the browser can’t read it.

```css
@lyrics {
  line:active { color: oklch(from album-primary(#b69df8) .85 .12 h); }
}
```

Without an explicit fallback, `album.primary` uses the existing Material and ThemeSong fallback chain where available, then white. The other two default to white.

Use `video.primary`, `video.secondary` or `video.dominant` for `line` and `line:active` color, `word` fill and active-color, `word highlight` edge-color, and `word glow` color or long-color. Each falls back to the matching album color, then white. Glow opacity accepts `video.brightness` and falls back to 1. These inputs change paint without reflowing the lyrics. Live video colors require WebGPU.

Use a swatch directly or as the base of a relative color. The GPU evaluates `color(from … srgb …)`, `color(from … srgb-linear …)`, `oklab(from …)` and `oklch(from …)`. The same transform applies to the album fallback. Try `word { active-color: color(from video.primary srgb-linear calc(r * 2) calc(g * 2) calc(b * 2)); }` to double light output for sung words or `oklch(from video.secondary max(l, .8) c h)` to raise lightness while preserving hue. HDR can show values above reference white up to 4× linear light. SDR clips each channel at white before applying opacity.

For **page CSS outside `@lyrics`**, use the album properties the same way in Song and Video modes. Better Lyrics never publishes live video colors or brightness to the page. If your theme uses `--blyrics-video-*` in page CSS, replace those references with `--blyrics-album-*`.

```css
#player-page {
  background-color: var(--blyrics-album-dominant, #181622);
  transition: background-color 600ms ease;
}
```

Page CSS can also read `--blyrics-album-brightness` from 0 to 1. It measures the 90th percentile of cover brightness, so a few bright specks have little effect. Better Lyrics samples the cover locally when your theme needs it.

### GPU background and lyric color settings

Put these blocks directly inside `@lyrics`, outside `when`. The animated background is on by default. If WebGPU is unavailable, WebGL2 draws the background in SDR with the same motion and beat settings. Lyrics then use album colors for `video.*`. Turn it off under **Display → Background → Animated player background**. HDR highlights are a separate option and default to off. A theme can follow video colors with the background off.

Open **Display → Background → Background settings** to adjust the defaults. A setting in a theme replaces the default, and a value the listener picks replaces the theme’s. Resetting a slider, or setting a three-way switch to its middle position, returns to the theme. Setting `brightness` on the whole background also controls artwork and video, unless the theme gives them individual values. Use **Import** to bring over a `shader.json` file from Better Lyrics Shaders. Only supported options in the file change. Your active theme stays in place.

```css
@lyrics {
  line:active { color: album.primary; }
  background {
    show-on-browse-pages: true;
    audio-reactive: true;
    beat-threshold: 0.75;
    artwork { beat-speed: 4; beat-zoom: 2.5; }
    video { audio-reactive: true; beat-speed: 3; beat-zoom: 4; zoom-attack: 0.5; zoom-release: 0.12; }
  }
}
```

- Beat response is on by default. Set `audio-reactive: false` to turn it off. It follows the playing track on browsers that support audio capture from the player. Lower `beat-threshold` (0.01–1.5) for more sensitivity. Bass peaks multiply motion speed by up to `beat-speed` (1–8). Drum hits zoom by up to `beat-zoom` (0–10, in percent): kicks the most, snares and claps about half as much. Higher `zoom-attack` and `zoom-release` (0.01–1) make the video zoom respond and settle faster.
- The video switch for beats also requires the main beat switch. Animated covers use video controls. Set `video { enabled: false; }` to animate the still cover instead, even during music videos.
- `show-on-browse-pages` extends the effect to browsing and search. It defaults to false.

In the [test theme](benchmarks/media/video-palette.rics), the background responds immediately while lyric colors blend over time. The lyric defaults inside `@lyrics` are `media { video { framerate: native; color-smoothing: 100ms; color-stability: 15%; scene-cut: true; } }`.

- Artwork and video default to `opacity: 1` and `brightness: 50%`. The renderer halves linear light output and keeps the background opaque. Use `background { brightness: 100%; }` for full brightness or `0` for black. Override brightness or opacity in `video` or `artwork`. Automatic dimming still applies unless you set `auto-dim: false`. Background motion pauses with playback in both modes.
- `framerate: native` (also `0`) follows new frames, subject to display refresh and GPU load. Use a positive number such as `10` to limit updates per second. The independent `background video` rate also defaults to native. Animation can continue between captures. To limit both background animation and captures on high-refresh displays, set `background { framerate: 60; }` inside `@lyrics`. This applies to artwork and video. By default the renderer paints at 30 FPS with at least eight blur passes and speed at or below 1, and follows the display otherwise. Lyric animation and `media video` updates remain independent.
- `color-smoothing` accepts 0–2000 ms. It sets the time to move about 63% toward a new color. Lyrics blend in OKLab. The background has its own blend, defaulting to 250 ms. Set `background { video { color-smoothing: 0ms; brightness-transition: 0ms; } }` for immediate background colors and dimming.
- `color-stability` (0–100%) gives colors near the last selected primary and secondary a score bonus. Increase it if similarly strong colors trade places too often. For immediate lyric selection set both `color-smoothing: 0ms` and `color-stability: 0%`.
- `scene-cut: true` skips the lyric blend and stability bonus when the image changes sharply. Set it to `false` to keep blending through cuts.

| Block | Other controls |
| --- | --- |
| `background` | `brightness` (0–1 or 0–100%), `highlight-gain` (1–2, HDR only), `auto-dim` (true or false) |
| `background video` and `background artwork` | `brightness` (0–1 or 0–100%), `blur-passes` (integer 0–40), `saturation` (0–3), `animation-speed` (0–4), `dithering` (0–0.1), `opacity`, `warp-intensity` and `dim-strength` (0–1) |
| `background video` | `enabled` (true or false), `brightness-sample-size` (integer 8–64), `brightness-interval` (0–1000 ms), `brightness-transition` (0–2000 ms), `sample-width` and `sample-height` (integer 32–512), `hdr-dithering` (0–2) |
| `background artwork` | `transition` (0–5000 ms between covers) |

Set `brightness-interval: 0ms` to update auto-dimming on every background capture. Its default is 100 ms. The default grid is 32×32 for dimming alone and 64×36 when using video colors. An explicit `brightness-sample-size` sets a square grid for both. On matching frames the palette uses the downsampled video before the background blend, tint and blur. With the background off or between captures it samples the current video directly.

The built-in WebGPU renderer computes the three colors, brightness and automatic dimming on the GPU. It also handles the cover fallback for `video.*`. Views without a shared WebGPU device use the available album colors or the default fallback. Only album art supplies colors to page CSS and CPU features.

### Renaming structure inputs

The editor offers fixes for removed names. Check existing uses of `letter.index` yourself because the spelling is still valid and its scope has changed.

| Previous spelling | Use now |
| --- | --- |
| `cluster` target | `letter` |
| `cluster.index` | `letter.index` |
| `cluster.count` | `word.letters` |
| `cluster.progress` | `letter.progress` |
| `letter.count` | `syllable.letters` |
| `letter.index` within a timed part | `letter.syllable-index` |

### Operators, functions and units

Use parentheses, unary minus and `+`, `-`, `*`, `/`. Functions are `sin(x)` and `cos(x)` in radians, `abs(x)`, `min(a, b)`, `max(a, b)` and **`clamp(value, low, high)`**. The constant `pi` is available. Write formulas directly as property values. The `calc(…)` syntax for scroll duration is separate.

Compare matching units with `<`, `<=`, `>`, `>=`, `==` or `!=`. A true comparison gives 1 and a false comparison gives 0. Elapsed times and durations are numeric milliseconds, so write `syllable.duration > 1500`. Comparisons run after arithmetic.

Add or subtract matching units. Multiply a length by a unitless factor and use unitless divisors. Avoid divisors that can reach zero. Each formula can use up to 64 terms and 1024 bytes.

### When animations overlap

Start with the line, active and focus values. Apply pulse, wobble and the glow envelope next. Then read motion formulas and clips on the same target in declaration order, left to right within an animation list. A plain value replaces the earlier value for that property. `combine(…)` adds or multiplies using the table below. A later plain value can replace that contribution too.

```css
@lyrics {
  @keyframes lift { 50% { translate-y: -0.04em; } }
  @keyframes accent { 50% { translate-y: combine(-0.02em); } }
  letter {
    animation: lift, accent when(playback.rate > 1);
    handoff: 120ms;
  }
}
```

When a guard changes or a competing clip starts or ends, the renderer blends from the last visible pose for 100ms by default. Set `handoff` on the target from `0ms` (instant) to `5s`. The first sample starts at the current pose.

The editor warns about overlapping plain values and offers a `combine()` fix. Apply it at each stop that should stack. Compound transforms and easing names cannot combine. Use separate time windows or complementary guards. A definite collision is an error, and uncertain overlap gets a warning and a handoff. Easing curves on independent properties can differ.

### Combining effects

Use `combine(…)` in a keyframe, motion formula or focus block to keep the contribution underneath. A leading plus is shorthand, so `font-weight: +400` and `font-weight: combine(400)` do the same thing. Use `combine(-50)` to subtract. Colors, easing names and compound transforms cannot use `combine()`.

| Property | How it combines | Example |
| --- | --- | --- |
| `font-weight` | Add weight units to the focused or active weight. | `combine(150 * expression.intensity)` |
| `width` | Add fractions of the original advance. A value of 0.1 adds 10%. | `combine(0.1)` |
| `letter-spacing` | Add px or em between letters. | `combine(0.02em)` |
| `translate-x`, `translate-y` | Add local offsets in px or em. Negative Y moves up. | `combine(-0.1em)` |
| `scale`, `scale-x`, `scale-y` | Multiply the applicable axes. | `combine(1.1)` |
| `opacity` | Multiply alpha by a factor from 0 to 1. | `combine(0.8)` |
| `blur`, `glow-radius` | Add pixels to the blur or base glow radius. | `combine(2px)` |
| `glow` | Multiply the glow factor. Use a clip on words where the glow block configures the light. | `combine(1.3)` |
| `brightness`, `saturate` | Multiply the existing filter factor. | `combine(1.2)` |
| `hue-rotate` | Add degrees. | `combine(30deg)` |
| `rotate`, `skew-x`, `skew-y`, highlight `direction` | Add degrees. Skew stops at ±80°. | `combine(-10deg)` |
| `sepia` | Add filter strength, clamped to 0–1. | `combine(0.25)` |
| `glow-opacity`, `plate-scale`, `plate-scale-y` | Multiply. | `combine(0.75)` |
| `radius-to`, `feather`, `shadow-x`, `shadow-y`, `shadow-blur`, `border-radius`, `border-width` | Add pixels. | `combine(2px)` |
| Colors, `backdrop`, `background`, origins, font axes, `text-shadow`, plate clip, bands and keyframe | Replace. Use separate time windows for competing clips. | `axis-wdth: 90` |

Width and spacing move neighbors in visual order, keep the alignment edge anchored and compress a full row without changing line breaks. Use scale for a stretch that leaves neighboring positions alone. The original [focus lists](#line-focus) still interpolate between adjacent stops. A combined focus formula can read signed `line.distance` directly.

### Animating ink and secondary rows

```css
@lyrics {
  @keyframes tilt {
    from, to { rotate: 0deg; active-color: #ffc444; }
    50% { rotate: -8deg; active-color: #ff458c; }
  }
  letter {
    transform-origin: 50% 85%;
    animation: tilt;
    text-shadow: 1px 3px 6px #31184c99;
  }
  word { glow-color: mix-color(#ff8040, #80c0ff, word.progress); }
  translation { opacity: 0.5 + 0.5 * line.progress; }
}
```

Use `color` for both sides of the sweep or select `unsung-color`, `active-color`, `past-color`, `upcoming-color` or `backing-color`. Keyframes and `mix-color(a, b, fraction)` interpolate in OKLab. Use the latter in motion and focus formulas too. Animate glow with `glow-color`, `long-color`, `glow-opacity` and `radius-to`. Shadow order is X, Y, blur and color. Animate individual channels with `shadow-x`, `shadow-y`, `shadow-blur` and `shadow-color`.

Use `axis-wdth`, `axis-opsz`, `axis-ROND`, `axis-slnt` or `axis-TAG` with the font’s exact four-character tag and design units. Use `font-weight` for wght. Each glyph samples up to four axes, quantized to 17 positions across each supported range. Missing axes leave the glyph unchanged and produce a console warning. Keep `font-size` and `line-height` static and animate `scale` instead.

Bind clips and formulas to `backing`, `translation`, `romanization`, `credits` and `instrumental` with the line clock. On `line`, animate the box with `background`, `border-color`, `border-width`, `border-radius` or a solid `backdrop`. In `line:hover`, `line.progress` follows the plate transition. Clip coordinates, bands, origin, scales, accent and tail colors can change at each stop.

A direct `line` formula containing `line.distance` also defines a focus effect for that property. Give that property one source in the scope. For example, put a weight formula inside `focus` with a base `line` weight, and omit a separate `line:active` weight. A motion formula such as `line { translate-y: -4px * sin(line.progress * pi); }` runs on the live line.

### Lyric-author cues

A timed part can carry an intensity, stretch or emphasis curve. The renderer uses intensity for weight and glow, stretch for width and emphasis for lift. A pitch cue can also affect vertical motion. All four cues are available in formulas. `panel { expression-strength: 0.5; }` halves the built-in response. Positive strengths leave the numeric cue inputs unchanged.

In a formula that combines cues with timing, a missing cue contributes zero. Include a timing-only contribution when you want the theme to move on every song. A clip driven solely by a missing cue stays at rest.

## Keyframes

Use `@keyframes` directly inside `@lyrics` or a `when` block. Bind the name to a target with `animation`. A named animation is available in the scope where you define it and in its nested scopes.

```css
@lyrics {
  @keyframes lift {
    0%, 100% { translate-y: 0; scale: 1; }
    35% { translate-y: -0.12em; scale: 1.08; easing: ease-out; }
    72% { translate-y: 0.02em; scale: 0.99; easing: ease-in-out; }
  }

  @keyframes shine {
    from { glow: 1; }
    45% { glow: 1.6; }
    to { glow: 1; }
  }

  when richsync {
    word { wobble: false; animation: shine; }
    letter { animation: lift 320ms 0ms stagger(22ms); }

    when paused {
      letter { animation: none; }
    }
  }
}
```

Each word’s glow follows its full sung duration. Each eligible letter lifts for 320ms, starting 22ms after the previous letter within its part. Pausing clears the custom letter motion. Resuming samples the movement at the current song time. Seeking to the same lyric time gives the same position in the clip.

### Stops and timing

- Use `from`, `to`, percentages or comma-separated positions. A missing start or end takes the resting value. Put `easing` on the stop that **starts** a segment.
- Use the [motion properties](#combining-effects) with literals or formulas. Keyframes also accept `transform: translateY(-0.1em) scale(1.08);`. Supported functions are `translateX`, `translateY`, `scale`, `scaleX` and `scaleY`.
- `animation: lift;` uses the target’s sung duration. In `animation: lift 320ms 40ms stagger(22ms) 2 alternate;` the first time is the duration per pass, the second is the initial delay, and the repeat count includes the first pass. `alternate` reverses every other pass. Give the clip enough room within the live line.
- `stagger(…)` adds a delay per index. Words count from the start of the line, syllables from the start of their word and letters from the start of their timed part.
- Separate multiple clips with commas, as in `animation: lift, shine;`. Use the [combination rules](#combining-effects) to stack their values. A target can have up to 16 clips including motion formulas, with up to 256 stops per named animation. Repeat counts range from 1 to 256.
- A scoped animation list replaces the list for that target, including motion formulas. Include all the motion you want to keep in that scope. `animation: none;` clears the custom list. Built-in wobble, pulse and focus have separate controls.

### Formula timelines and conditions

Set `animation-timeline` to a formula to choose the point to sample in every clip in that section. Zero selects the first stop, 1 selects the last, and values outside this range hold the nearest endpoint. The timeline runs for the whole live line, so you can start before a syllable or keep a pose after it ends. Omit duration, delay, repeats and stagger when a formula supplies the timing.

```css
@lyrics {
  @keyframes brighten {
    from { glow: 1; }
    to { glow: 1.5; }
  }
  letter {
    animation: brighten when(syllable.letters > 1);
    animation-timeline: highlight.progress * (0.7 + 0.3 * expression.intensity);
  }
}
```

Append `when(…)` to any clip to skip it when the formula is zero. Other clips keep running. This example brightens letters as the sweep passes and lets a singer’s intensity cue increase the peak. A one-letter syllable keeps its usual glow.

For long lines, give letter keyframes a shared timeline such as `highlight.progress` or `(syllable.elapsed - highlight.start) / max(300, highlight.duration)`. The renderer can calculate each letter’s start, duration and `when(…)` conditions once during layout if they depend only on timing, letter positions or counts. The [default wave](#a-letter-wave-with-keyframes) uses this path. Formulas that depend on live inputs such as vocal intensity or playback rate update on every frame.

### Cue-driven keyframes

`animation-timeline` defaults to the target’s own clock (`line`, `word`, `syllable` or `letter`). On words, syllables and letters, a cue can instead choose the position in the keyframes.

```css
@lyrics {
  @keyframes lean {
    from { scale-x: 1; }
    60% { scale-x: 1.04; }
    to { scale-x: 1.12; }
  }

  syllable {
    animation: lean;
    animation-timeline: expression.intensity;
  }
}
```

An intensity of 0.6 samples the 60% stop. As the intensity falls, the stretch recedes. For a cue timeline, specify only the animation name or names. The cue supplies the timing, so omit duration, delay, repeats and stagger.

## Translations and extras

Both secondary rows support `font-family` and unitless `line-height`. Use `translation { paired-font-size: 1.6rem; }` when romanization also appears, `romanization { border-radius: 6px; }` for a rounded background, and `credits { font-weight: 500; letter-spacing: 0.02em; }` for credit typography.

```css
@lyrics {
  translation {
    font-size: 1.8rem;
    font-weight: 500;
    color: #c1b6bd;
    active-color: #ffe7c5;
    margin: 0.25em 0 0;
  }
  romanization {
    font-size: 1.5rem;
    background: transparent;
    opacity: 0.8;
    align: start;
  }
  instrumental {
    icon: ring;
    font-size: 4rem;
    line-height: 1;
    color: #ffb9a44d;
    idle-opacity: 0.2;
    gap: 0.7rem;
    ring { wave-duration: 700ms; lobes: 9; amplitude: 0.8; }
  }
  credits {
    label: "Written by";
    color: #ffdbc8;
    font-size: 1.4rem;
    opacity: 0.45;
    focused-opacity: 0.9;
    fade-duration: 350ms;
  }
}
```

Both `translation` and `romanization` accept `display`, `opacity`, `font-size`, `font-weight`, `letter-spacing`, `margin`, `padding`, `align`, `color` and `active-color`. Romanization also accepts `background`. Use `display: none;` to hide a row. These sections style content supplied by the song and enabled in the listener’s settings.

Use `instrumental { blank-icon: "♫"; blank-line-height: 1.5; }` to include a note on empty lyric rows. For a pulsing glyph set `pulse-from-opacity`, `pulse-opacity`, `pulse-origin: bottom`, `pulse-glow-color` and `pulse-glow-radius`. The glow follows the pulse in playback time. With `pause-pulse-browsing: true`, the note holds its pose while the reader browses and rejoins the playback clock on return.

Inside `instrumental { ring { … } }` set `arc-color` and `track-color` independently. The ring uses a 24-unit square. Set `stroke-width` (0.1–2.5) for the arc and `gap` (0–20) between the arc and track. Use `margin-block` in px or rem for vertical spacing. Set `reverse: true` to reverse wave travel. After `delay`, progress runs over the instrumental duration multiplied by `duration-scale` minus `trim`. Seeking uses the same playback clock.

For secondary rows that arrive during playback, set `panel { decoration-duration: 500ms; decoration-easing: ease-out; decoration-from: translateY(-6px) scaleY(0.98); translation-delay: 150ms; }`. Use `decoration-origin: top` to scale from the top of each secondary row. With `decoration-reveal: 500px` the visible height grows from zero to 500 pixels over the same interval. The renderer reserves the final row height and removes the clip at the end of the entry. Reduced motion skips the entry.

For an alpha mask that scrolls with the lyrics, use `panel { mask: linear-gradient(to bottom, transparent 0%, #000 15%, #000 85%, transparent 100%); }`. This replaces the edge fades in scrolling modes. The renderer interpolates the alpha of two to eight stops in increasing percentage order. The color itself has no effect.

Use `line { browsing-opacity: 0.6; browsing-duration: 300ms; browsing-easing: ease; }` to time surrounding rows independently of `line:hover`. Without these timings they follow the hover transition. Override blur separately with `browsing-blur-duration` and `browsing-blur-easing`. Set `browsing-scale` to reset line scale during browsing. Set `browsing-active-border-color` and `border-width` to mark the sung row while browsing. The hovered row uses its own border color. Use `margin-top` to override the upper half of `margin-block` in scrolling layouts.

In `line`, use `stage-background`, `stage-border-color`, `stage-border-width` and `stage-radius` to draw a plate behind lyrics and credits in stage and PiP stage. The plate skips blank and instrumental rows. `panel` surfaces and spacing never show on the stage, and its credits are always centered. For fourth-power corners set `stage-corners: squircle`. Use `stage-hide-portrait: true` to hide plates in PiP stage when the width is at most 80% of the height.

For `instrumental`, choose `icon: note;`, `dots`, `ring` or a quoted string such as `"♫"`. Set `font-size`, `line-height`, `gap`, `color` and `idle-opacity` for its resting appearance. Use `pulse-scale`, `pulse-opacity` and `pulse-duration` for the beat. The `ring` block sets `wave-duration`, `lobes` (1–12) and `amplitude` (0–1.1).

During scrolling playback, `lead-opacity` and `lead-blur` normally switch on two seconds before a synced line starts. Give `lead-blur` a duration to ease from the current blur instead. The transition finishes at focus activation (normally 500ms before singing) and holds its target until the line starts. Upcoming `filter-step: lines 600ms` ramps also finish at activation.

```rics
line {
  lead-blur: 0px;
  lead-blur-duration: line.duration / 4;
  lead-blur-easing: ease-out;
}
credits { margin-top: 24px; }
credits:hover { color: #fff; opacity: 1; }
```

Use `credits` to set the quoted `label`, `color` and `font-size`. The text fades from `opacity` to `focused-opacity` over `fade-duration` when the credits take focus. In scrolling layouts, `margin-top` adds space below the last lyric. Use `credits:hover` to override `color` or `opacity` while the pointer is over the row.

### Adapt typography to the view

```rics
@lyrics {
  line { font-size: 3rem; text-wrap: balance; word-spacing: 0.06em; }
  stage { font-size: 4rem; translation-size: 2rem; gap: 0.4em; decoration-entry: false; }
  pip { font-size: 5cqw; inset: 0.55em; credits-inset: 0.55em; blur: 0 1px 2px; }
  backing { active-color: white; inactive-color: #999; opacity: 0.8; }
  translation { paired-color: #bbb; }
}
```

PiP stage checks `pip` first, then `stage`, then the ordinary settings. On the stage, credits default to `0.58em` at full opacity whatever `credits` says. Set `credits-size` or `credits-opacity` in `stage` or `pip` to change that. Both sections accept `font-weight`, `letter-spacing`, `offset`, `credits-color`, `credits-size` and `credits-opacity`. The `pip` section also accepts `border-radius`. Balancing searches for a narrower wrap width on main rows of two to six lines while preserving their line count. Word spacing affects existing spaces. Fonts with an `opsz` axis adapt to each row’s font size by default, as they do in browsers. Set `optical-sizing: none` to turn that off, or set `"opsz"` in `font-variation-settings` to choose a fixed value.

Use `line:active { color: oklch(from album-primary(#b69df8) .8 clamp(.07, c, .16) h); }` to derive a color from the album. The host passes the seed with the renderer values. Without a seed the same expression uses the hex fallback. Relative `oklab` colors can use the source channels `l`, `a` and `b`.

### Shape the seek highlight

```rics
@lyrics {
  when min-width(900px) and min-height(540px) {
    line:hover {
      background: #3251b1;
      plate-clip: 0 .1 1 0 .97 .9 0 1;
      plate-accent-color: #92fdeb;
      plate-tail-color: #223e97;
      plate-bands: .81 .21 .3 0;
      plate-origin: auto;
      plate-scale: .1;
      plate-scale-y: .5;
      plate-keyframe: .6 .9 1.1;
      plate-duration: 300ms;
      plate-easing: ease-out;
    }
    singer(v2) { plate-origin: right; }
  }
}
```

`plate-clip` takes four x/y pairs in fractions of the line box, clockwise from the top left. `plate-bands` sets the start of the tail as a width fraction, the slope as horizontal change per unit height, and two accent widths in em. Omit bands for solid fill. The origin can be `left`, `center`, `right` or `auto` for the reading direction of a clipped plate. Singer overrides take priority. The optional intermediate keyframe takes a time fraction and two scale factors. Each segment uses the plate easing and the animation ends at full size.

### Time each layer

```rics
@lyrics {
  line {
    shadow-duration: 300ms;
    shadow-easing: ease;
    hide-shadow-browsing: true;
    browsing-scale: 1;
    browsing-scale-duration: 250ms;
    browsing-scale-easing: ease-out;
    focus { before { scale: 1 0.95; scale-step: duration 0.25 400ms; scale-easing: ease; } }
  }
  line:active { text-shadow: 0 1px 2px #0008; }
  line:hover {
    active-text-shadow: 0 0 14px #fffa;
    background: #ffffff10;
    plate-scale: 0.95;
    plate-duration: 250ms;
    plate-easing: ease-out;
    plate-lyrics-only: true;
  }
  panel { decoration-flow: true; decoration-reveal: 500px; decoration-duration: 500ms; }
}
```

The active shadow follows the main vocal. Up to four shadows can be separated by commas. Hovering the active line fades to its hover shadows. The plate scales independently of the text. With decoration flow enabled, neighboring lines move as secondary rows arrive. Rows arriving together share an average height for this animation.

### Customize progress dots and cards

```rics
@lyrics {
  instrumental {
    icon: dots;
    align: center;
    enter-delay: 150ms;
    exit-delay: 200ms;
    opacity-duration: 350ms;
    opacity-easing: ease;
    dot-radius: 2;
    dot-spacing: 9;
    dot-direction: up;
    dot-wave: 0.8;
    dot-wavelength: 12;
    background: #ffffff10;
    icon-padding: 0.18em;
    border-radius: 999px;
  }
  singer(v2) { icon-origin: 1; icon-margin-right: 8px; }
  credits { fit-content: true; background: #ffffff08; border-width: 1px; border-color: #ffffff18; border-radius: 20px; padding-inline: 20px; }
}
```

Dot coordinates use a 24-unit square. Choose `inline` or `up` for fill direction. Set `dot-start`, `dot-end` and `dot-feather` to control the sweep. Use `pulse-delay`, `pulse-from-scale` and `browsing-opacity` on the instrumental. An `icon-origin` of 0 pivots at the left edge and 1 at the right. The icon and credits support solid fills and borders over the rendered panel. Live page pixels are unavailable to the offscreen renderer.

## Testing and troubleshooting

Use **Import from file** to load a `.rics` file. Save with **Ctrl+S** or **Cmd+S**. Use **Save as theme** for a named copy and **Export to file** to share the source. A theme repository uses `style.rics`.

The editor marks errors at the offending text. Select the diagnostic to see suggested replacements or the location of a conflicting declaration. While a theme fails to compile, the panel keeps the last working style.

| Symptom | What to check |
| --- | --- |
| A declaration is underlined | `LY001` covers syntax, `LY002` unknown names, `LY003` invalid values and `LY004` duplicates. Check the enclosing section and the preceding semicolon. |
| An animation fails to compile | `LY005` flags a size limit, `LY006` a formula, `LY007` keyframes and `LY008` conditions. Check the target’s inputs, units and enclosing scopes. |
| The line changes color but words do not sweep | Verify the song has word timings, `disable-richsync` is off and the highlight is enabled. |
| Only some letters move | Test a word with separate letters. Connected letters, ligatures and mixed-direction text can move together. Check **Show stylized animations** and the delay between letters. |
| The weight stays constant | Check that the selected font loaded, supports variable weights and has room to grow from its base weight. |
| Playback stutters | Try fewer weight stages, smaller glow radii and less blur. Try the animation on `word` before applying it to every `letter`. |
| An effect disappears when paused or fullscreen | Check all matching `when` blocks, especially replacement animation lists. Check the system reduced-motion setting, which suppresses custom motion and pulses. |

Before sharing, test a fast verse and a sustained note, a wrapped line, right-to-left text with numbers, a song with translations, and songs with each timing type. Seek into a line, pause, resize the panel and toggle fullscreen. Keep the words legible when motion is reduced or cues are missing.

### Check a file from the command line

From the extension checkout, follow the [development setup](CONTRIBUTING.md) and run the same compiler used by the editor.

```sh
npm run --silent theme:compile -- tooling/fixtures/themes/MaterialPulse.rics > /tmp/material-pulse.css
```

Replace the input path with your theme. Diagnostics include file, line, column and suggested repairs where available. The command exits with a nonzero status on errors. Keep the `.rics` file as the editable source.

### Render without a browser

Export the program once. It keeps the keyframes and state conditions in the file, so you can
change the song time, layout and playback state without compiling the theme again.

```sh
npm run --silent theme:compile -- tooling/fixtures/themes/MaterialPulse.rics --program > /tmp/pulse.json
cargo build --manifest-path ../braccato/packages/core-rs/Cargo.toml --example render
renderer=../braccato/packages/core-rs/target/debug/examples/render
"$renderer" lyrics.json /tmp/pulse.json 7.54 640 360 /tmp/pulse.png --mode stage
"$renderer" lyrics.json /tmp/pulse.json 7.54 640 360 /tmp/pulse.rgba16f --mode pip-stage --hdr
```

Supply a Braccato lyric array as `lyrics.json`. Append local TTF, OTF or WOFF2 paths for
custom fonts. The standalone renderer uses the bundled Latin fallback when no fonts are given.
The modes are `scroll`, `stage`, `pip` and `pip-stage`. Add `--paused` or `--fullscreen` to
exercise a scope. HDR captures use premultiplied extended-sRGB half-float RGBA pixels.

With the two checkouts alongside each other, run `npm run theme:headless` after building
the renderer to check every built-in theme in each mode and output format.

## Player transitions

In the extension, style a transition layer with CSS to opt into the corresponding player event. The layer is inert, hidden from assistive technology and positioned absolutely. Use CSS keyframes on the layer itself. It disappears when the animations finish or cancel, when the theme changes, or after five seconds. The extension skips these effects in hidden tabs and when reduced motion is on.

| Selector | Event and placement |
| --- | --- |
| `.blyrics-transition-enter` and `.blyrics-transition-leave` | The windowed player opens or closes. The layer is inside `#layout`. |
| `.blyrics-transition-queue` | Switching side panel tabs creates a layer with the song title and bounds of each fully visible outgoing queue row, up to ten. Multiply the zero-based `var(--blyrics-transition-index)` by a duration to stagger the rows. |
| `.blyrics-transition-cover` | The artwork changes. The previous cover is the layer's background image inside the thumbnail. |
| `.blyrics-transition-track` | The artwork changes or new video metadata arrives with the same cover. Repeated metadata events within 650 ms of the sweep are coalesced. |

```css
.blyrics-transition-cover {
  inset: 0;
  background-size: contain;
  background-position: center;
  background-repeat: no-repeat;
  animation: fade-cover 400ms ease-out both;
}
@keyframes fade-cover {
  from { opacity: 1; }
  to { opacity: 0; }
}
```

Keep these rules outside `@lyrics`. Native and offscreen hosts render the lyrics independently of the YouTube Music page. With an `@lyrics` block and plain CSS nesting using `&`, the browser handles nested page selectors directly. Using RICS variables or mixins instead sends the page styles through the RICS preprocessor.

## Editor reference

Hover a name or select a completion for its type, range and example. Hover an animation name to find its definition. The editor offers replacements for removed inputs in the same place.

<details>
<summary>Sections, properties, keyframe stops, functions and easing curves</summary>

| Section | Properties and nested sections |
| --- | --- |
| `stage` | `font-size`, `translation-size`, `font-weight`, `letter-spacing`, `gap`, `offset`, `credits-color`, `credits-size`, `credits-opacity`, `decoration-entry` |
| `pip` | `font-size`, `translation-size`, `font-weight`, `letter-spacing`, `gap`, `offset`, `credits-color`, `credits-size`, `credits-opacity`, `credits-inset`, `inset`, `border-radius`, `blur`, `decoration-entry` |
| `panel` | `background`, `border`, `border-radius`, `box-sizing`, `padding`, `mask`, `backdrop`, `content-top`, `content-bottom`, `content-left`, `content-right`, `padding-inline`, `padding-block`, `padding-top`, `padding-bottom`, `margin`, `box-shadow`, `animate-decoration-entry`, `decoration-duration`, `decoration-easing`, `decoration-origin`, `decoration-flow`, `decoration-reveal`, `decoration-from`, `translation-delay`, `no-lyrics-text`, `no-lyrics-icon`, `message-size`, `message-weight`, `message-spacing`, `message-color`, `message-align`, `icon-size`, `icon-weight`, `icon-color`, `icon-line-height`, `icon-gap`, `fade`, `fade-top`, `fade-bottom`, `expression-strength`, `disable-richsync`, `hide-credits`, `hide-instrumental-only`, `passive-scroll-enabled`, `passive-scroll-line-duration`, `passive-scroll-bottom-pause`, `passive-scroll-top-pause`, `passive-scroll-reset-duration`, `line-synced-animation-delay`, `lyric-ending-threshold` |
| `empty` | `animation` |
| `scroll` | `offset`, `enabled`, `duration`, `easing`, `target`, `pip-target`, `early`, `active`, `above`, `below`, `song-switch` |
| `scroll active` | `duration`, `easing` |
| `scroll above` | `duration`, `easing` |
| `scroll below` | `duration`, `easing` |
| `scroll song-switch` | `enabled`, `duration`, `easing` |
| `line` | `word-spacing`, `text-wrap`, `optical-sizing`, `animate-scale`, `enter-easing`, `exit-easing`, `timing-offset`, `animate-fade`, `fade-in-easing`, `fade-out-easing`, `background`, `border-color`, `border-width`, `border-radius`, `align`, `width`, `glow-radius`, `letter-spacing`, `font-family`, `font-variation-settings`, `font-size`, `line-height`, `font-weight-stages`, `scale`, `gap`, `stage-background`, `stage-border-width`, `stage-border-color`, `stage-radius`, `stage-corners`, `stage-hide-portrait`, `margin-inline`, `margin-block`, `inset`, `color`, `lead-opacity`, `shadow-duration`, `shadow-easing`, `hide-shadow-browsing`, `lead-blur`, `lead-blur-duration`, `lead-blur-easing`, `browsing-blur-duration`, `browsing-blur-easing`, `browsing-duration`, `browsing-easing`, `browsing-scale-duration`, `browsing-scale-easing`, `browsing-scale`, `browsing-active-border-color`, `margin-top`, `preplay`, `browsing-opacity`, `browsing-blur`, `fade-out`, `fade-in`, `animation`, `handoff`, `animation-timeline`, `translate-x`, `translate-y`, `scale-x`, `scale-y`, `font-weight`, `opacity`, `glow`, `blur`, `saturate`, `sepia`, `hue-rotate`, `brightness`, `transition`, `focus`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `plate-scale`, `plate-scale-y`, `plate-origin`, `plate-clip`, `plate-bands`, `plate-keyframe`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `backdrop`, `plate-accent-color`, `plate-tail-color`, `shadow-color` |
| `line focus` | `width`, `letter-spacing`, `translate-x`, `translate-y`, `scale-y`, `glow`, `glow-radius`, `opacity`, `blur`, `saturate`, `sepia`, `hue-rotate`, `brightness`, `scale`, `scale-x`, `font-weight`, `step`, `easing`, `before`, `after`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color` |
| `line focus before` | `width`, `letter-spacing`, `translate-x`, `translate-y`, `scale-y`, `glow`, `glow-radius`, `scale-step`, `scale-easing`, `filter-step`, `filter-easing`, `opacity-step`, `opacity-easing`, `opacity`, `blur`, `saturate`, `sepia`, `hue-rotate`, `brightness`, `scale`, `scale-x`, `font-weight`, `step`, `easing`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color` |
| `line focus after` | `width`, `letter-spacing`, `translate-x`, `translate-y`, `scale-y`, `glow`, `glow-radius`, `scale-step`, `scale-easing`, `filter-step`, `filter-easing`, `opacity-step`, `opacity-easing`, `opacity`, `blur`, `saturate`, `sepia`, `hue-rotate`, `brightness`, `scale`, `scale-x`, `font-weight`, `step`, `easing`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color` |
| `line:active` | `width`, `letter-spacing`, `translate-x`, `translate-y`, `scale-y`, `glow`, `glow-radius`, `text-shadow`, `backdrop`, `backdrop-opacity`, `background`, `border-color`, `color`, `scale`, `opacity`, `blur`, `font-weight`, `scale-x`, `brightness`, `saturate`, `sepia`, `hue-rotate` |
| `line:rtl` | `align`, `letter-spacing` |
| `line:hover` | `color`, `border-color`, `opacity`, `blur`, `scale`, `duration`, `easing`, `active-text-shadow`, `plate-clip`, `plate-tail-color`, `plate-accent-color`, `plate-bands`, `plate-keyframe`, `plate-origin`, `plate-scale-y`, `plate-scale`, `plate-duration`, `plate-easing`, `plate-lyrics-only`, `background`, `translate-x`, `translate-y`, `scale-x`, `scale-y`, `width`, `letter-spacing`, `glow-radius`, `saturate`, `brightness`, `hue-rotate`, `font-weight`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `border-radius`, `border-width`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `backdrop`, `shadow-color`, `animation`, `animation-timeline`, `handoff` |
| `backing` | `opacity`, `line-height`, `letter-spacing`, `active-color`, `inactive-color`, `color`, `margin-top`, `font-weight`, `font-size`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `width`, `glow-radius`, `blur`, `saturate`, `brightness`, `hue-rotate`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color`, `animation`, `animation-timeline`, `handoff` |
| `word` | `timing-offset`, `upcoming-color`, `unsung-color`, `past-color`, `past-opacity`, `upcoming-opacity`, `active-opacity`, `text-shadow`, `rest-transform`, `rise-easing`, `rise-extra-duration`, `wobble-timeline`, `wobble-scope`, `wobble-duration-ratio`, `wobble-duration`, `wobble-easing`, `wobble-peak-easing`, `wobble-peak-offset`, `wobble-settle-offset`, `wobble-transform-from`, `wobble-transform-to`, `wobble-transform-peak`, `wobble-transform-settle`, `active-color`, `fill`, `wobble`, `long-wrap-threshold`, `width`, `letter-spacing`, `blur`, `brightness`, `hue-rotate`, `saturate`, `glow-radius`, `animation`, `handoff`, `animation-timeline`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `font-weight`, `opacity`, `glow`, `highlight`, `pulse`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `backing-color`, `glow-color`, `long-color`, `shadow-color` |
| `word glow` | `timeline`, `enabled`, `color`, `long-color`, `long-threshold`, `radius`, `radius-to`, `duration-ratio`, `min-duration`, `easing`, `opacity` |
| `word highlight` | `timeline`, `edge-color`, `edge-trail-half-life`, `enabled`, `easing`, `start-from`, `start-to`, `end-from`, `end-to`, `lead`, `duration`, `direction`, `progress`, `feather` |
| `word pulse` | `timeline`, `scope`, `start`, `weight`, `width`, `attack`, `attack-easing`, `hold`, `settle`, `settle-easing` |
| `syllable` | `glow-radius`, `animation`, `width`, `letter-spacing`, `blur`, `brightness`, `hue-rotate`, `saturate`, `handoff`, `animation-timeline`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `font-weight`, `opacity`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color` |
| `letter` | `glow-radius`, `animation`, `width`, `letter-spacing`, `blur`, `brightness`, `hue-rotate`, `saturate`, `handoff`, `animation-timeline`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `font-weight`, `opacity`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color` |
| `translation` | `paired-color`, `line-height`, `font-family`, `opacity`, `display`, `font-size`, `paired-font-size`, `font-weight`, `letter-spacing`, `margin`, `padding`, `align`, `color`, `active-color`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `width`, `glow-radius`, `blur`, `saturate`, `brightness`, `hue-rotate`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color`, `animation`, `animation-timeline`, `handoff` |
| `romanization` | `line-height`, `font-family`, `opacity`, `display`, `font-size`, `font-weight`, `letter-spacing`, `margin`, `padding`, `align`, `color`, `active-color`, `background`, `border-radius`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `width`, `glow-radius`, `blur`, `saturate`, `brightness`, `hue-rotate`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color`, `animation`, `animation-timeline`, `handoff` |
| `instrumental` | `background`, `border-width`, `border-color`, `border-radius`, `icon-padding`, `enabled`, `fade-duration`, `fade-easing`, `oscillation-duration`, `line-height`, `icon`, `align`, `enter-delay`, `exit-delay`, `opacity-duration`, `opacity-easing`, `pulse-delay`, `pulse-from-scale`, `browsing-opacity`, `dot-wave`, `dot-timeline`, `dot-wavelength`, `dot-start`, `dot-end`, `dot-direction`, `icon-origin`, `dot-radius`, `dot-spacing`, `dot-feather`, `idle-opacity`, `pulse-scale`, `pulse-opacity`, `pulse-duration`, `pause-pulse-browsing`, `font-size`, `gap`, `color`, `pulse-from-opacity`, `pulse-origin`, `pulse-glow-color`, `pulse-glow-radius`, `blank-icon`, `blank-line-height`, `ring`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `width`, `letter-spacing`, `glow-radius`, `blur`, `saturate`, `brightness`, `hue-rotate`, `font-weight`, `opacity`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color`, `animation`, `animation-timeline`, `handoff` |
| `instrumental ring` | `arc-color`, `track-color`, `gap`, `stroke-width`, `reverse`, `delay`, `trim`, `duration-scale`, `margin-block`, `wave-duration`, `wave-timeline`, `lobes`, `amplitude` |
| `credits` | `margin-top`, `background`, `border-width`, `border-color`, `border-radius`, `fit-content`, `align`, `line-height`, `font-family`, `padding-top`, `padding-bottom`, `padding-inline`, `color`, `label`, `font-size`, `font-weight`, `letter-spacing`, `opacity`, `focused-opacity`, `fade-duration`, `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `width`, `glow-radius`, `blur`, `saturate`, `brightness`, `hue-rotate`, `glow`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `shadow-color`, `animation`, `animation-timeline`, `handoff` |
| `credits:hover` | `color`, `opacity` |
| `singer` | `color`, `active-color`, `glow-color`, `align`, `plate-origin`, `icon-origin`, `icon-margin-right` |
| `stop` | `translate-x`, `translate-y`, `scale`, `scale-x`, `scale-y`, `width`, `letter-spacing`, `glow-radius`, `blur`, `saturate`, `brightness`, `hue-rotate`, `font-weight`, `opacity`, `glow`, `transform`, `easing`, `rotate`, `skew-x`, `skew-y`, `transform-origin`, `sepia`, `glow-opacity`, `radius-to`, `feather`, `direction`, `text-shadow`, `shadow-x`, `shadow-y`, `shadow-blur`, `border-radius`, `border-width`, `plate-scale`, `plate-scale-y`, `plate-origin`, `plate-clip`, `plate-bands`, `plate-keyframe`, `axis-wdth`, `axis-ROND`, `axis-opsz`, `axis-slnt`, `color`, `unsung-color`, `past-color`, `upcoming-color`, `active-color`, `backing-color`, `glow-color`, `long-color`, `background`, `border-color`, `backdrop`, `plate-accent-color`, `plate-tail-color`, `shadow-color` |
| `background` | `video`, `artwork`, `brightness`, `framerate`, `highlight-gain`, `auto-dim`, `audio-reactive`, `beat-threshold`, `show-on-browse-pages` |
| `background video` | `enabled`, `audio-reactive`, `beat-speed`, `beat-zoom`, `zoom-attack`, `zoom-release`, `brightness-sample-size`, `framerate`, `color-smoothing`, `brightness-transition`, `brightness-interval`, `blur-passes`, `sample-width`, `sample-height`, `saturation`, `warp-intensity`, `animation-speed`, `dithering`, `hdr-dithering`, `brightness`, `opacity`, `dim-strength` |
| `background artwork` | `transition`, `beat-speed`, `beat-zoom`, `blur-passes`, `saturation`, `warp-intensity`, `animation-speed`, `dithering`, `brightness`, `opacity`, `dim-strength` |
| `media` | `video` |
| `media video` | `framerate`, `color-smoothing`, `color-stability`, `scene-cut` |

| Function or easing | Value | Example |
| --- | --- | --- |
| `mix-color` | Two colors and a fraction · 0…1 | `mix-color(#ff8040, #80c0ff, line.progress)` |
| `abs` | Number or length → nonnegative magnitude | `abs(line.distance)` |
| `sin`, `cos` | Radians → −1…1 | `sin(time * 2 * pi)` |
| `pi` | Number ≈ 3.14159 | `2 * pi` |
| `min`, `max` | Two values · same unit | `max(1, word.letters)` |
| `clamp` | Value, lower, upper · same unit | `clamp(line.progress, 0.2, 1)` |
| `calc` | Expression | `calc(line.duration / 2)` |
| `combine` | Motion value | `scale: combine(1.1);` |
| `when` | Condition · 0 or 1 | `lift when(syllable.duration > 500)` |
| `stagger` | Time · ms or s | `lift 320ms stagger(20ms)` |
| `linear` | Easing | `linear(0, 0.7 50%, 1)` |
| `ease` | Easing | `ease` |
| `ease-in` | Easing | `ease-in` |
| `ease-out` | Easing | `ease-out` |
| `ease-in-out` | Easing | `ease-in-out` |
| `cubic-bezier` | Four numbers · x values 0–1 | `cubic-bezier(0.22, 1, 0.36, 1)` |
| `steps` | Positive integer and position | `steps(4, end)` |

</details>
