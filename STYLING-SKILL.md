# Better Lyrics Theme Creation Guide for AI Agents

Essential reference for creating custom themes. For deep dives, see [STYLING.md](https://github.com/better-lyrics/better-lyrics/blob/master/STYLING.md).

## Writing lyrics themes

Use a top-level `@lyrics` block in `style.rics` for new panel themes. See [the language guide](STYLING.md#writing-a-lyrics-theme) and [Material Pulse](public/css/themes/MaterialPulse.rics). Keep font imports and unrelated CSS outside the block. Inside it, use `line`, `line:active`, `word`, `syllable`, `letter` and named keyframes. Use `when richsync`, `when paused` and `when fullscreen` for scoped styles and settings, including scroll timing, letter-wave and panel behavior. Combine conditions with `and`. Sync conditions match the original timing even when a rule disables rich sync. Validate with `npm run --silent theme:compile -- style.rics`. The compiler generates the custom properties and comment settings described below. The limitations on ordinary CSS animation apply to the CSS interface.

For [multi-input formulas](STYLING.md#combining-inputs), combine `line.distance`, `line.progress`, the target’s progress, parent progress and `expression.intensity`, `expression.emphasis` or `expression.stretch`. Missing cues contribute zero in mixed formulas. For example, `word { scale-x: 1 + sin(word.progress * pi) * line.progress * 0.15; }`. Inside `line { focus { … } }` use a formula or list for each effect. Keep durations and scroll timing separate.

## Rendering: lyrics are drawn on a canvas

Better Lyrics draws lyrics with braccato's WebGL renderer (`@braccato/core` 2). The lines are still in the page, laid out by the browser but invisible, and a canvas draws them. That decides what a theme can do:

- **Works:**
  - every `--blyrics-*` variable below;
  - the comment knobs;
  - selectors that scope variables (colours resolve per element, so `[data-agent="v2"] { --blyrics-lyric-active-color: … }` colours just those lines);
  - layout properties on lines: `font-*`, `letter-spacing`, `line-height`, `text-align`. `text-align` (`left`, `right`, `center`, `start`, `end`) applies at any specificity, and a line scales about the side it is aligned to, so `transform-origin` is not needed.
- **Read back from the stylesheet:** a few properties on the renderer's own elements are drawn as they were in the DOM renderer:
  - `background` on `.blyrics--romanized`: a colour fills the romanization's box, `background: none` removes it, and a gradient keeps the default box;
  - `color` and `opacity` on `.blyrics--translated` and `.blyrics--romanized`, each its own, and `display: none` drops them;
  - `padding` and `margin` on lines and translations;
  - `width`, `height` and margins on `.blyrics--instrumental-icon`, which size the instrumental note (its `display` is the renderer's, so `display: none` does not hide it);
  - `--blyrics-glow-color` set on a word's `::after`, such as `.blyrics--word[data-long-word]::after`;
  - the credits' `color`, which can follow `.blyrics-container[data-credits-focused]` and eases with their opacity.
- **Does not show:**
  - other paint on lyric elements: `opacity`, `filter`, `transform`, `color`, `text-shadow`, `background`, `border`, `box-shadow`, `-webkit-text-stroke`, `mix-blend-mode`. The variables in [Effects](#effects) stand in for the common cases;
  - `animation`, `transition` and `@keyframes` on lyric elements;
  - `::before` / `::after` on lyric elements. They take up no room either, on instrumental and no-lyrics lines too. The instrumental icon and the no-lyrics message have variables (see [Instrumental and no lyrics](#instrumental-and-no-lyrics));
  - `:hover` on lines, except what the hover variables cover (see [Effects](#effects)).
- **Never set:** `.blyrics--active`, `.blyrics--animating`, `.blyrics--paused` and `[data-word-state]`, so nothing keyed off them applies. Use the sung-line variables instead (see [Instead of `.blyrics--active`](#instead-of-blyrics--active)). The sung line gets the default cursor and the rest the pointer, without a rule. `.blyrics-user-scrolling` is still set on the container.
- **Spacing:** the space around a line is `--blyrics-padding`. As in the DOM renderer, lines' `padding` defaults to `var(--blyrics-padding) 0.25em !important`, so a theme replaces it with an `!important` rule. Margins on lines, and padding and margins on translations, are the theme's. Words' own `padding` and `margin` are always `0`.

Fading and blurring lines around the sung one is done with lists (see [Effects](#effects)). Everything outside the lyrics (YouTube Music's layout, the background, the footer, the loader, the player) is ordinary DOM and styles as usual.

Some effects have no equivalent:
- hover styles beyond the hovered line's opacity, blur, scale, word colour, text shadow and box, and the other lines' opacity
- text shadows that change with a word's state or while the reader scrolls
- strokes, gradients and images on lyrics, and boxes other than a solid one behind a line or the romanization's
- filters other than blur, saturate and brightness
- per-word opacity other than sung words in the sung line, or other styles keyed off a word's state
- pseudo-element decorations other than the instrumental icon and the no-lyrics message
- custom keyframes
- rotated or skewed text

Don't fake them. Tell the user they are not possible yet and suggest asking in the [Better Lyrics Discord](https://discord.gg/UsHE3d5fWF), so they can be added to the renderer.

To move an older theme over, run `npx create-bl-theme@beta migrate --write`. It writes the variables below from the theme's own rules and lists what it could not convert. Running it again updates its block in place. `npx create-bl-theme@beta perf` lists the effects a theme turns on and what each costs to draw.

## Quick Reference: CSS Variables

### Colors

```css
:root {
  --blyrics-text-color: color(display-p3 1 1 1 / 1);
  --blyrics-highlight-color: color(display-p3 1 1 1 / 0.5);
  --blyrics-active-opacity: 1;
  --blyrics-inactive-opacity: 0.3;
  --blyrics-translated-opacity: 0.6;
}
```

A colour variable set to something that is not a colour counts as unset, so it falls back to its default rather than to transparent. Use `transparent` to draw nothing.

### Typography

Use a top-level Google Fonts or Fontshare `@import` or a direct HTTPS `@font-face` from their font CDNs for on-demand native loading. Set one literal primary family in `--blyrics-font-family` with a fallback. For a traveling weight and width effect, see Material Pulse and its `--blyrics-word-pulse-scope: letter`, fractional width, attack, hold and settle settings.

Material Pulse uses `--blyrics-font-weight-stages: exact` on `.blyrics-container` to render animated weights without blending. Set an integer from 3 through 17 to blend cached samples at lower playback cost. The default is 3.

Leave font-family overrides unset for language-aware CJK defaults. If adding a font, declare `--blyrics-font-family: "My Font", var(--noto-sans-universal), sans-serif` on `.blyrics--line, .blyrics--translated, .blyrics--romanized` so the fallback resolves in each element's language.

```css
:root {
  --blyrics-font-size: 3rem;
  --blyrics-font-weight: 700;
  --blyrics-line-height: 1.333;
  --blyrics-translated-font-size: 2rem;
  --blyrics-translated-font-weight: 600;
  --blyrics-translated-font-family: var(--blyrics-font-family);
}
```

### Animation

```css
:root {
  --blyrics-animate-line-scale: 1;
  --blyrics-animate-word-wobble: 1;
  --blyrics-animate-highlight-swipe: 1;
  --blyrics-animate-highlight-glow: 1;
  --blyrics-animate-highlight-fade: 1;
  --blyrics-animate-scroll: 1;
  --blyrics-animate-instrumental: 1;
  --blyrics-animate-decoration-entry: 1; /* translations and romanizations slide in independently */
  --blyrics-loader-transition-duration: 0.6s;
  --blyrics-loader-transition-easing: cubic-bezier(0.22, 1, 0.36, 1);
  --blyrics-scale-transition-duration: 0.166s;
  --blyrics-line-enter-easing: ease;
  --blyrics-line-exit-easing: ease;
  --blyrics-lyric-highlight-fade-in-duration: 0.33s;
  --blyrics-lyric-highlight-fade-out-duration: 0.5s;
  --blyrics-lyric-highlight-fade-in-easing: ease;
  --blyrics-lyric-highlight-fade-out-easing: ease;
  --blyrics-highlight-swipe-easing: linear;
  --blyrics-highlight-swipe-start-from: -0.2; /* lit edge start, in word widths */
  --blyrics-highlight-swipe-end-from: -0.1; /* not used */
  --blyrics-highlight-swipe-start-to: 1.4; /* lit edge end, in word widths */
  --blyrics-highlight-swipe-end-to: 1.5; /* soft edge width = end-to - start-to */
  --blyrics-highlight-glow-radius-from: 0.8rem; /* halo radius */
  --blyrics-highlight-glow-radius-to: 0; /* 0 fades the glow out; anything else holds it */
  --blyrics-highlight-glow-duration-ratio: 1.2;
  --blyrics-highlight-glow-min-duration: 1.2s;
  --blyrics-highlight-glow-easing: ease;
  --blyrics-wobble-duration: 1s;
  /* Word and letter transforms take translations and scales; rotations and skews are ignored. */
  --blyrics-word-wobble-transform-from: scaleX(1);
  --blyrics-word-wobble-transform-peak: translateX(0.05em) scaleX(1.025);
  --blyrics-word-wobble-transform-settle: translateX(0) scaleX(1);
  --blyrics-word-wobble-transform-to: scaleX(1);
  --blyrics-word-wobble-peak-offset: 0.125;
  --blyrics-word-wobble-settle-offset: 0.75;
  --blyrics-word-wobble-easing: ease;
  --blyrics-word-wobble-peak-easing: ease-in-out;
  /* Letter wave (experimental, on by default; disable with blyrics-letter-wave = false) */
  --blyrics-letter-wave-transform: translateY(-0.05em);
  --blyrics-letter-wave-settle: translateY(-0.02em);
  --blyrics-letter-wave-emphasis-scale: 1.11;
  --blyrics-letter-wave-duration: 0.9s;
  --blyrics-letter-wave-rise-easing: ease-in-out;
  --blyrics-letter-wave-fall-easing: ease-out;
  --blyrics-instrumental-fill-fade-duration: 150ms;
  --blyrics-instrumental-fill-fade-easing: ease;
  --blyrics-instrumental-wave-oscillation-duration: 1.25s;
  --blyrics-timing-offset: 0.115s;
  --blyrics-richsync-timing-offset: 0.150s;
  --blyrics-scroll-timing-offset: 0.5s;
  --blyrics-lyric-scroll-timing-function: cubic-bezier(0.86, 0, 0.2, 1);
}
```

Every easing variable also takes `linear()`, so spring curves can be written directly: `--blyrics-word-wobble-easing: linear(0, 0.6 20%, 1.08 40%, 0.98 65%, 1);`.

### Layout

```css
:root {
  --blyrics-padding: 2rem;
  --blyrics-margin: 2rem;
  --blyrics-border-radius: 1000rem;
  --blyrics-padding-top: 0px;                    /* calculated automatically */
  --blyrics-padding-bottom: 0px;                 /* calculated automatically */
  --blyrics-panel-size: 50%;                     /* lyrics container width (audio mode) */
  --blyrics-video-panel-size: 30%;               /* lyrics container width (video mode) */
  --blyrics-fullscreen-panel-size: 66%;          /* lyrics container width (fullscreen audio) */
  --blyrics-fullscreen-video-panel-size: 25%;    /* lyrics container width (fullscreen video) */
  --blyrics-album-art-size: 400px;               /* max album art width (audio mode) */
}
```

### Effects

```css
:root {
  --blyrics-scale: 0.95;        /* lines other than the sung one */
  --blyrics-active-scale: 1;    /* the sung line */
  --blyrics-blur-amount: 30px;
  --blyrics-background-blur: 100px;
  --blyrics-background-saturate: 2;
}

.blyrics-container {
  /* Opacity and blur for the sung line, then 1, 2, 3... lines away. */
  --blyrics-line-opacity-after: 1 0.88 0.72 0.52 0.28 0;   /* lines still to come */
  --blyrics-line-blur-after: 0 1.125px 2.5px 4.125px 6px;
  --blyrics-line-opacity-before: 1 0.4;                    /* lines already sung */
}
```

- `--blyrics-line-opacity`, `--blyrics-line-blur`, `--blyrics-line-saturate`, `--blyrics-line-brightness` and `--blyrics-line-scale` set both sides at once; `-before` and `-after` set one side.
- The last value holds beyond the end: `1 0.5` dims every other line, and a trailing `0` hides the rest.
- Blurs are `px` or `rem` and mean what `blur()` means. Saturations and brightnesses are numbers, `1` for unchanged, and mean what `saturate()` and `brightness()` mean: `--blyrics-line-saturate: 1 0.8` and `--blyrics-line-brightness: 1 0.6` replace `filter: saturate(80%) brightness(.6)` on the other lines.
- By default, every line the last autoscroll followed (the sung line, and any sung with it) is at distance 0. A line still being sung stays at distance 0 through its last word and any gap before the next line, then leaves distance 0 even if autoscroll followed it together with the next line. When autoscroll moves on, the effects move with it over the sung line's glide, with its duration and easing (see [Scroll timing](#configuration-knobs)), and they ease off while the reader scrolls.
- They are read once from `.blyrics-container`, so per-line selectors do not scope them, but `.blyrics-container[data-sync="richsync"]` or `[data-sync="synced"]` does.

#### Timing line effects

For synced lyrics in the scrolling view, choose the distance between entries in each list. The first value is the sung line's look. Karaoke stage mode uses its own motion.

```css
.blyrics-container {
  --blyrics-line-effects-step: 1s;
  --blyrics-line-blur-after: 0 2px 4px;
  --blyrics-line-blur-after-easing: ease-out;
  --blyrics-line-scale-after: 1 0.96 0.93;
  --blyrics-line-opacity-before: 1 0.4;
  --blyrics-line-opacity-before-step: none;
}
```

- `none` or `lines` counts lines (default). A positive time like `1s` counts down to the line's start (`-after`). For `-before`, counting starts 50ms after the line ends or when the next line starts, whichever comes later. Only the 50ms delay applies to the last line. Pausing holds the effect and seeking updates it immediately. `lines 1s` takes whichever distance is nearer.
- The renderer takes the first valid step, checking in order from `--blyrics-line-blur-after-step` to `--blyrics-line-blur-step` to `--blyrics-line-effects-step`. Replace `blur` with `opacity`, `scale`, `brightness` or `saturate` and `after` with `before` for the other side.
- Easing follows the same order, from `--blyrics-line-blur-after-easing` to `--blyrics-line-blur-easing` to `--blyrics-line-effects-easing`. It applies between each pair of values in playback order. Use a keyword, `cubic-bezier()` or `linear()`. The first nonempty easing wins. An unknown value gives `ease`. Leaving all three unset gives `linear`.
- `--blyrics-line-scale` replaces `--blyrics-scale` for resting lines. A sung line grows to `--blyrics-active-scale`. With `--blyrics-animate-line-scale: 0` all lines stay at the base scale.

#### Edge fades

Set `--blyrics-fade` on `.blyrics-container` for both edges of the canvas. `--blyrics-fade-top` and `--blyrics-fade-bottom` override one edge. Use a length like `48px` or a percentage of the view height like `8%`. Both default to `0`. Remove a CSS mask that duplicates this fade.

#### Background and hover effects

`--blyrics-blur-amount` is the player bar's frost. On the player page it is skipped while
`--blyrics-background-blur` is exactly its 100px default (a style container query in
`general.css`): over that background the frost changes no pixel, and Chromium would otherwise re-blur
the whole bar in every frame the lyrics scroll near it. A theme that sharpens the background gets the
frost back automatically.

The line under the mouse can take its own look, as a `:hover` rule once gave it:

```css
.blyrics-container {
  --blyrics-line-hover-opacity: 1;                           /* replaces the distance opacity */
  --blyrics-line-hover-blur: 0;                              /* replaces the distance blur */
  --blyrics-line-hover-scale: 1.02;                          /* replaces the line's scale */
  --blyrics-line-hover-color: rgb(255 255 255 / 0.75);       /* the words' colour before they are sung */
  --blyrics-line-hover-bg-color: rgb(255 255 255 / 0.1);     /* the line's box, below */
  --blyrics-line-hover-border-color: rgb(255 255 255 / 0.1);
  --blyrics-line-hover-duration: 0.2s;                       /* default */
  --blyrics-line-hover-easing: ease;                         /* default */
  --blyrics-line-opacity-browsing: 0.5; /* every other line, while the pointer is over the lyrics or the reader scrolls */
}
```

- Leave one unset to keep the line's own value. Touch input has no hover.
- `--blyrics-line-hover-color` replaces the hovered line's `--blyrics-lyric-inactive-color`. The sung part, translations and romanizations keep theirs. It applies to the sung line too when that is hovered.
- `--blyrics-line-opacity-browsing` applies to every line but the sung and hovered ones, eased over the hover duration. It is unset by default.
- The hovered line's text shadow is `--blyrics-line-hover-text-shadow` (below).

#### Words

```css
.blyrics--word {
  --blyrics-word-past-opacity: 0.7;               /* a sung word, while its line is still sung; default 1 */
  --blyrics-word-rest-transform: translateY(3px); /* the Apple Music lift; default none */
  --blyrics-word-rise-extra-duration: 0.2s;       /* default */
  --blyrics-word-rise-easing: ease;               /* default */
}
```

- `--blyrics-word-past-opacity` fades a word-synced word once it is sung, over `--blyrics-lyric-highlight-fade-out-duration`. It returns to full as the line ends.
- `--blyrics-word-rest-transform` (translations and scales) is the pose word-synced words wait in until the sung line reaches them. They rise out of it over their own duration plus `--blyrics-word-rise-extra-duration`.
- Both are read per word, so selectors scope them.

#### Text shadows

`text-shadow` syntax, drawn once with the line under its text. They are read per element, on lines, words, translations and romanizations, so selectors scope them:

```css
.blyrics--line, .blyrics--translated {
  --blyrics-text-shadow: 0 0.3rem 0.5rem rgb(0 0 0 / 0.15);           /* at rest */
  --blyrics-active-text-shadow: 0 0 1rem rgb(255 255 255 / 0.4);      /* while sung; none for none */
  --blyrics-line-hover-text-shadow: 0 0 0.5rem rgb(255 255 255 / 0.3); /* while hovered */
}
```

The active shadow eases in and out with the line's scale transition, and the hover one over the hover duration, winning over the active one. They cross-fade rather than move from one offset to another.

#### Boxes behind lines

```css
.blyrics--line {
  --blyrics-line-bg-color: rgb(255 255 255 / 0.06);           /* default transparent */
  --blyrics-line-border-color: rgb(255 255 255 / 0.1);        /* a border inside the box's edge; default transparent */
  --blyrics-line-border-width: 1px;                           /* default */
  --blyrics-line-active-bg-color: rgb(255 255 255 / 0.12);    /* while the line is sung; default unset */
  --blyrics-line-active-border-color: rgb(255 255 255 / 0.2); /* while the line is sung; default unset */
  border-radius: 1rem;                                        /* the box's corners */
}
```

The box covers the line's whole box, padding included, and scales, fades and blurs with the line. It is read per line, so `.blyrics-container[data-layout="stage"] > .blyrics--line` gives only the stage view's lines a box. Only solid colours are drawn. While the line is sung the box eases to the active colours over the line's scale transition. The hovered line's box is `--blyrics-line-hover-bg-color` / `--blyrics-line-hover-border-color`, which wins while the pointer is on the line. An active colour left unset keeps the box's resting colour while the line is sung.

`--blyrics-romanized-bg-color` is the box behind a romanization (`transparent` draws none), with `.blyrics--romanized`'s own `padding` and `border-radius`. Without it, the theme's `background` on `.blyrics--romanized` decides: a colour fills the box, `background: none` removes it, and a gradient keeps the default box.

#### Translations and romanizations

```css
.blyrics--translated {
  --blyrics-translated-active-color: rgb(255 255 255 / 0.85); /* while the line is sung; default unset */
}

.blyrics--romanized {
  --blyrics-romanized-active-color: rgb(255 255 255 / 0.7);   /* falls back to the translation's; default unset */
}
```

- Set `--blyrics-animate-decoration-entry: 0` on `.blyrics-container` to show new translations and romanizations immediately. Reduced motion always skips the slide.
- At rest each takes its own `color` (by default `--blyrics-translated-color`), and while its line is sung it eases to its active colour over the line's scale transition.
- Their `opacity` is drawn, and `display: none` drops them.
- The active colours are read from the `.blyrics--translated` and `.blyrics--romanized` elements, so selectors scope them.

#### Instead of `.blyrics--active`

| A rule that styled | Becomes |
|--------------------|---------|
| the sung line's scale | `--blyrics-active-scale`, with `--blyrics-scale` or a `--blyrics-line-scale` list for the rest |
| the sung line's glow or shadow | `--blyrics-active-text-shadow` |
| a box behind the sung line | `--blyrics-line-active-bg-color`, `--blyrics-line-active-border-color` |
| the sung line's translation or romanization colour | `--blyrics-translated-active-color`, `--blyrics-romanized-active-color` |
| other lines' opacity, blur or filter, `:not(.blyrics--active)`, or sibling chains such as `.blyrics--active + div` | the distance lists: `--blyrics-line-opacity`, `-blur`, `-saturate`, `-brightness`, with `-before` / `-after` |
| sung words (`[data-word-state="past"]`) | `--blyrics-word-past-opacity` |
| words still to come (`[data-word-state="upcoming"]`) | `--blyrics-word-rest-transform` |
| `:hover` on lines | the hover set, `--blyrics-line-hover-*` |

#### Instrumental and no lyrics

```css
.blyrics-container {
  --blyrics-instrumental-icon: dots;         /* note (default), ring, dots, or a string such as "♫" */
  --blyrics-instrumental-pulse-scale: 1.05;  /* swells to this and back while the instrumental plays; default 1 */
  --blyrics-instrumental-pulse-duration: 1.5s; /* one swell; default */
  --blyrics-instrumental-pulse-opacity: 0.6;   /* the icon's opacity at the swell, breathing with it; default 1 (none) */
  --blyrics-instrumental-idle-opacity: 0;      /* while its break is not playing, easing to 1 as it starts; default 1 */
  --blyrics-no-lyrics-text: "No lyrics found"; /* replaces Better Lyrics' own message */
  --blyrics-no-lyrics-icon: "♫";               /* drawn above the message */
}

.blyrics--instrumental-icon { width: 4rem; height: 4rem; } /* sizes the note, as it sized the DOM renderer's icon */

.blyrics-container[data-no-lyrics="true"] .blyrics-no-lyrics-icon { font-size: 6rem; }
```

- `dots` are Apple Music's three dots, lit one after another. A string fills from the bottom and glows like the note.
- The pulse, and the opacity that breathes with it, stops under reduced motion and with `--blyrics-animate-instrumental: 0`. The idle opacity eases to 1 over the line's scale transition.
- The note is an element of its own, `.blyrics--instrumental-icon`, so its `width`, `height` and margins come from the theme's rule. By default it is `--blyrics-font-size` tall and a third wider. Its `display` is pinned, so `display: none` on it does not hide the note: hide or replace the icon with `--blyrics-instrumental-icon` or `--blyrics-instrumental-idle-opacity`.
- The no-lyrics icon is a real `.blyrics-no-lyrics-icon` element, `4em` by default. Its size and colour are its own `font-size` and `color`. The message takes the line's style.
- The variables are read once from `.blyrics-container`.
- A theme that hides Better Lyrics' message to draw its own in a pseudo-element shows Better Lyrics' message instead. Use `--blyrics-no-lyrics-text`.

### Footer

```css
:root {
  --blyrics-footer-bg-color: hsla(0, 0%, 100%, 0.1);
  --blyrics-footer-border-color: hsla(0, 0%, 100%, 0.1);
  --blyrics-footer-text-color: #aaa;
  --blyrics-footer-link-color: #fff;
  --blyrics-footer-font-family: Roboto, Arial, sans-serif;
  --blyrics-footer-font-size: 14px;
}
```

Sync credits from providers that name contributors (Spicy Lyrics) render after the source link as `a.blyrics-footer__contributor` (children `-label` and `-name`, the whole phrase is the link), direct children of `.blyrics-footer__container`, and on the karaoke end card as `a.blyrics-karaoke-contributor` inside `.blyrics-karaoke-source`.

### Songwriter Credits

```css
:root {
  --blyrics-credits-label: "Written by"; /* localized by the extension */
  --blyrics-credits-font-size: max(0.4em, 12px);
  --blyrics-credits-opacity: 0.2; /* during the song */
  --blyrics-credits-focused-opacity: 0.85; /* after the last line ends */
  --blyrics-credits-fade-duration: 0.3s; /* scrolling lyrics and karaoke, 0s skips the fade */
}
```

Set the fade duration on `.blyrics-container`. Reduced motion skips the fade.

`p.blyrics-credits` follows the last line. It is not a `div`, so `.blyrics-container > div` line rules skip it; style it through `.blyrics-credits`. Its `color` is drawn, and `.blyrics-container[data-credits-focused] .blyrics-credits { color: … }` changes it when the credits take the focus, easing with their opacity. Hide with `display: none` or the `blyrics-hide-credits` knob.

## Configuration Knobs

Comment-based parameters that control JS behavior. Place anywhere in your theme:

```css
/*
blyrics-disable-richsync = true;
blyrics-line-synced-animation-delay = 50;
blyrics-target-scroll-pos-ratio = 0.37;
blyrics-swipe-lead-ratio = 0.1;
blyrics-swipe-duration-ratio = 1.6;
*/
```

| Knob | Default | Description |
|------|---------|-------------|
| `blyrics-disable-richsync` | `false` | Render richsynced lyrics through the line-synced path instead, including line-synced fade-in |
| `blyrics-line-synced-animation-delay` | `50` | Per-word delay for synced lyrics (ms) |
| `blyrics-lyric-ending-threshold-s` | `0.5` | Seconds before line ends to consider it complete |
| `blyrics-early-scroll-consider-s` | `0.54` | Independent future lookahead for scroll grouping (s) |
| `blyrics-target-scroll-pos-ratio` | `0.37` | Lyric position (0=top, 0.5=center, 1=bottom) |
| `blyrics-swipe-lead-ratio` | `0.1` | Rich-sync swipe lead as a fraction of word duration |
| `blyrics-swipe-duration-ratio` | `1.6` | Rich-sync swipe duration as a multiple of word duration |
| `blyrics-long-word-threshold` | `1500` | Duration (ms) above which `data-long-word` is set |
| `blyrics-long-word-wrap-threshold` | `10` | Characters per break point; words longer than twice this get `.blyrics-word-group-long` and wrap inside |
| `blyrics-letter-wave` | `true` | Experimental, on by default. Split words into per-letter spans and float each letter as it is sung, over the word wobble. Tune with `--blyrics-letter-wave-*`; long words also get a per-letter scale swell. `long` waves only held words (`[data-long-word]`), and the rest move as one piece. Disable with `blyrics-letter-wave = false` |
| `blyrics-long-word-max-letters` | none | Words of more than this many letters are never held, however long they are sung |
| `blyrics-hide-instrumental-only` | `false` | Treat "[Instrumental Only]" as no lyrics (enables fullscreen effect) |
| `blyrics-hide-credits` | `false` | Never build the songwriter credits line |
| `blyrics-passive-scroll-enabled` | `true` | Unsynced auto-scroll: enable/disable entirely (overrides user setting) |
| `blyrics-passive-scroll-seconds-per-line` | `3.5` | Unsynced auto-scroll: seconds per line (scroll speed) |
| `blyrics-passive-scroll-bottom-pause-s` | `1.5` | Unsynced auto-scroll: pause at bottom (s) |
| `blyrics-passive-scroll-reset-duration-s` | `0.6` | Unsynced auto-scroll: scroll-back-to-top duration (s) |
| `blyrics-passive-scroll-top-pause-s` | `0.8` | Unsynced auto-scroll: pause at top (s) |
| `blyrics-line-scroll-duration` | `calc(750ms + log(var(--blyrics-line-scroll-abs-relative-index) + 2, 2.71828) * 80ms + (var(--blyrics-line-scroll-abs-relative-index) + 1) * 20ms)` | Each line's glide duration, shared by every side |
| `blyrics-line-scroll-above-duration` | `calc(750ms + min(var(--blyrics-line-scroll-abs-relative-index), 6) * 20ms)` | Lines ahead of the motion |
| `blyrics-line-scroll-active-duration` | the shared duration | The line the scroll is for |
| `blyrics-line-scroll-below-duration` | same formula as the shared one | Lines behind the motion |
| `blyrics-line-scroll-timing-function` | `var(--blyrics-lyric-scroll-timing-function)` | Shared glide easing |
| `blyrics-line-scroll-start-easing` | `var(--blyrics-line-scroll-timing-function)` | The glide's easing; `-above-`, `-active-` and `-below-start-easing` set one side |

**Scroll timing**: `blyrics-early-scroll-consider-s` defaults to `0.54` seconds independently of animation duration. Lookahead only affects the target when another lyric triggers a scroll; entering the window alone does not scroll. Lines included in a committed scroll cannot trigger again at their own start. Seeking, resuming autoscroll and relayout may still reposition the view.

**Line-scroll glide**: each line glides to its new place on its own timing, from the `blyrics-line-scroll-*` settings above, as in the DOM renderer:

- **Sides:** `above` is a line ahead of the motion, `active` the line the scroll is for, `below` a line behind it. A side's own setting wins over the shared one. By default `above` lines move a little faster and `below` lines a little slower than the active one, so the lines spread apart and settle.
- **Formulas:** a duration can be a `calc()` over `--blyrics-line-scroll-abs-relative-index` (distance from the active line), `--blyrics-line-scroll-relative-index` (negative above, positive below) and `--blyrics-line-scroll-side` (`above`, `active` or `below`).
- **Reach:** the formulas are worked out once per theme, for lines up to 32 away from the active one. Lines further away take the 32nd's timing.
- **Fallbacks:** a missing, invalid or nonpositive duration is 750ms. Under reduced motion the side versions are ignored, so every line takes the shared timing.
- **Not read:** the `translate-y` and `end-easing` settings, `--blyrics-line-scroll-index`, `--blyrics-line-scroll-active-index`, `--blyrics-line-scroll-delta-px`, `--blyrics-line-scroll-distance-px` and `--blyrics-lyric-scroll-duration`.

To make the lines move together, give every side the same duration:

```css
/*
blyrics-line-scroll-duration = 750ms;
blyrics-line-scroll-above-duration = 750ms;
blyrics-line-scroll-below-duration = 750ms;
blyrics-line-scroll-timing-function = cubic-bezier(0.22, 1, 0.36, 1);
*/
```

Line-based effects follow the active line's glide. [Time-based effects](#timing-line-effects) follow the lyrics independently.

**PiP scroll position**. Plain comments supply defaults for all views. Use `when fullscreen { scroll { target: 0.32; } }` inside `@lyrics` for a live fullscreen override. To give PiP its own position, use `.blyrics-pip-shell .blyrics-container { --blyrics-target-scroll-pos-ratio: 0.37; }`. The variable overrides the comment during layout. Use a number from `0` to `1`.

**PiP scroll timing**: PiP defaults `--blyrics-scroll-timing-offset` to `0s` (at zero specificity), so a line moves only once the next one starts. A `:root` value doesn't reach it; override under `.blyrics-pip-shell .blyrics-container`.

**PiP lyrics swap**: a new set of lyrics (new song, or another source from the dock) fades the old lines out and rises the on-screen lines in one after another. A source switch in the same song holds the old lyrics, dimmed, with `.blyrics-pip-scroller[data-held]` (default `opacity: 0.35`) until the next ones land; the loader shows only after 250ms. The fading copy is `.blyrics-pip-lyrics__exit`. The rise ends at the theme's own line opacity and adds to its `filter`, so dimmed or blurred lines don't snap. Reduced motion turns both into a short fade. PiP only. `.blyrics-pip-lyrics[data-revealing]` while lines rise. Tunable on `.blyrics-pip-lyrics`, read once per swap: `--blyrics-pip-lyrics-hold-delay` (250ms), `-exit-duration` (200ms), `-reveal-duration` (500ms), `-reveal-delay` (120ms), `-reveal-stagger` (40ms), `-reveal-lines` (all on screen, `0` = no rise), `-reveal-distance` (12px), `-reveal-blur` (3px), `-reveal-easing` (`cubic-bezier(0.22, 1, 0.36, 1)`); all prefixed `--blyrics-pip-lyrics`.

## Dynamic Properties

Properties set by JS at runtime on individual elements:

| Property | Set On | Description |
|----------|--------|-------------|
| `--blyrics-padding-top` | `:root` | Calculated top spacer for scroll positioning |
| `--blyrics-padding-bottom` | `:root` | Calculated bottom spacer for scroll positioning |

The renderer times every lyric effect itself; nothing per word or per line is published as a variable.

## DOM Structure

The lines are laid out in this DOM but drawn on a canvas beside it. Use it to scope variables and to lay lines out; paint on these elements does not show.

```
.blyrics-container.brs-layout [data-sync] [data-loader-visible] [data-no-lyrics] [data-credits-focused] [data-layout]
├── .blyrics--line (div) [data-agent] [data-line-number] [data-direction] [lang]
│   ├── .blyrics-no-lyrics-icon (span, no-lyrics line only, when --blyrics-no-lyrics-icon is set)
│   ├── .blyrics-line-main (div)
│   │   └── .blyrics-bidi-run (span)
│   │       └── .blyrics-word-group (span)
│   │           └── .blyrics--word.blyrics-word-highlight (span) [data-long-word]
│   │               └── .blyrics--letter (span, when the letter wave splits the word)
│   ├── .blyrics-background-line (div, only when primary background vocals are present)
│   │   └── … .blyrics-word-group.blyrics-background-lyric
│   ├── .blyrics--romanized.blyrics-content-line
│   └── .blyrics--translated.blyrics-content-line
├── .blyrics--instrumental.blyrics--line [data-instrumental="true"]
│   └── .blyrics--instrumental-icon (span; sizes the note, which is drawn on the canvas)
├── p.blyrics-credits
└── .blyrics-footer (ordinary DOM: styles as usual)
```

### Container Data Attributes

| Attribute | Values | Description |
|-----------|--------|-------------|
| `data-sync` | `"richsync"`, `"synced"`, `"none"` | Sync type |
| `data-loader-visible` | `"true"`, `"false"`, or absent | Loader visibility |
| `data-no-lyrics` | `"true"` or absent | No lyrics available |
| `data-credits-focused` | present or absent | Songwriter credits hold the scroll focus |
| `data-layout` | `"stage"` or absent | The karaoke stage layout |

### Word Data Attributes

| Attribute | Description |
|-----------|-------------|
| `data-long-word` | `"true"` or absent - present when duration exceeds threshold |

### Loader Attributes

| Attribute | Description |
|-----------|-------------|
| `[active]` | Loader is visible |
| `[small-loader]` | Compact loader (still searching) |
| `[no-sync-available]` | Synced lyrics not found |

## Selectors Reference

| Selector | Purpose |
|----------|---------|
| `.blyrics-container` | Main lyrics wrapper |
| `.blyrics--line` | Lyric line (div) |
| `.blyrics-line-main` | Main lyric text row |
| `.blyrics-background-line` | Primary background vocal row |
| `.blyrics-bidi-run` | Inline text-flow wrapper for native browser bidi ordering |
| `.blyrics-bidi-sensitive` | Applied to rows containing RTL script |
| `.blyrics-word-group` | Word/syllable group |
| `.blyrics-word-group-long` | Word group longer than twice `blyrics-long-word-wrap-threshold`; the word wraps inside it |
| `.blyrics--word` / `.blyrics-word-highlight` | Word span (both classes on one element); scope per-word variables such as `--blyrics-glow-color` here |
| `.blyrics--letter` | A letter, when the letter wave splits a word |
| `.blyrics-user-scrolling` | User is scrolling manually |
| `.blyrics-rtl` | RTL language support |
| `.blyrics--translated` | Translation text |
| `.blyrics--romanized` | Romanization text |
| `.blyrics--error` | Error message |
| `.blyrics--instrumental` | Instrumental break |
| `[data-agent="v1"]` | Primary voice (left) |
| `[data-agent="v2"]`, `[data-agent="v3"]` | Secondary/tertiary voice (right) |
| `[data-agent="v1000"]` | Duet/chorus (centered) |
| `[data-long-word]` | Long sustained word |

Not set by the WebGL renderer, so rules keyed off them do nothing: `.blyrics--active`, `.blyrics--animating`, `.blyrics--paused`, `[data-word-state]`, `.blyrics-line-synced-word`, `.blyrics-highlight-run` and the `.blyrics-sweep-*` layers.

## Animation System

The renderer animates everything on the canvas from the variables above. What each part does:

- **Swipe:** a soft edge crosses each word from `--blyrics-lyric-inactive-color` to `--blyrics-lyric-active-color`. `--blyrics-highlight-swipe-start-from` / `-start-to` place the edge, and `-end-to` minus `-start-to` sets its width.
- **Glow:** a blur of the lit letters in `--blyrics-glow-color`. It is sized by `--blyrics-highlight-glow-radius-from` (and `-to`; `0` fades it out) and lasts `max(wordDuration * --blyrics-highlight-glow-duration-ratio, --blyrics-highlight-glow-min-duration)`.
- **Words:** they wobble through `--blyrics-word-wobble-transform-*`, letters wave through `--blyrics-letter-wave-*`, and lines scale between `--blyrics-scale` and `--blyrics-active-scale`.
- **Rich-sync timing:** a swipe starts at `wordStart - blyrics-swipe-lead-ratio * wordDuration` and lasts `blyrics-swipe-duration-ratio * wordDuration`. Line-synced words fade in at their time.
- **Switches:** `--blyrics-animate-*` turns each effect off. `prefers-reduced-motion: reduce` turns the motion off.
- **Instrumental note:** drawn by the renderer in the lyric colours. The fill fades in over `--blyrics-instrumental-fill-fade-duration` (150ms), eased by `--blyrics-instrumental-fill-fade-easing` (`ease`), as the break starts, and fades out over `--blyrics-lyric-highlight-fade-out-duration` as it ends. `--blyrics-instrumental-wave-oscillation-duration` sets its wave's loop.

### Keyframes

| Animation | Description |
|-----------|-------------|
| `blyrics-spin` | Loader rotation |
| `blyrics-shimmer` | Loading text shimmer |

## Unison Submitter Card and Floating Dock

Injected on the YouTube Music page when the Unison provider is active. Themeable through your custom CSS like the rest of this surface.

### New Variables

```css
:root {
  --blyrics-vote-hover-color: hsla(0, 0%, 100%, 0.2);
  --blyrics-small-border-radius: 1rem;
  --blyrics-fullscreen-bottom-dock-shift: -24px; /* Y-shift for bottom dock in fullscreen */
}
```

### Footer Card DOM

```
.blyrics-footer__unison
└── .blyrics-footer__container.blyrics-footer__unison-card
    ├── .blyrics-footer__unison-author (only when there is a submitter)
    │   ├── .blyrics-footer__unison-author-row
    │   │   ├── strong.blyrics-footer__author-name
    │   │   └── span.blyrics-footer__trust-tier [data-tier]
    │   └── .blyrics-footer__unison-author-label
    ├── .blyrics-footer__unison-divider (only when submitter is present)
    └── .blyrics-footer__unison-actions-block
        ├── .blyrics-footer__unison-actions
        │   ├── button.blyrics-footer__vote (upvote)
        │   ├── button.blyrics-footer__vote (downvote)
        │   └── button.blyrics-footer__vote (report)
        └── .blyrics-footer__unison-score-line
```

| Selector | Purpose |
|----------|---------|
| `.blyrics-footer__unison` | Outer wrapper, full-width inside footer |
| `.blyrics-footer__unison-card` | Translucent card, hover lighten, opens unison page on click |
| `.blyrics-footer__unison-divider` | 1px vertical separator between submitter and actions |
| `.blyrics-footer__unison-author` | Submitter column |
| `.blyrics-footer__unison-author-row` | Author name + tier pill row |
| `.blyrics-footer__author-name` | Submitter handle (deterministic pet name from public key) |
| `.blyrics-footer__unison-author-label` | "submitted this" subtext |
| `.blyrics-footer__unison-actions-block` | Right column with buttons + score line |
| `.blyrics-footer__unison-actions` | Row of three vote/report buttons |
| `.blyrics-footer__unison-score-line` | "+12 score · 12 votes" line |
| `.blyrics-footer__vote` | Base button (30px square in card, 32px in dock) |
| `.blyrics-footer__vote--active` | Active vote (SVG `fill-opacity` becomes 1) |
| `.blyrics-footer__trust-tier` | Tier pill, color via `[data-tier]` |

### Trust Tier Colors

| Selector | Color family |
|----------|--------------|
| `.blyrics-footer__trust-tier[data-tier="new"]` | Blue |
| `.blyrics-footer__trust-tier[data-tier="trusted"]` | Green |
| `.blyrics-footer__trust-tier[data-tier="veteran"]` | Purple |
| `.blyrics-footer__trust-tier[data-tier="expert"]` | Gold |

### Floating Dock

```
.blyrics-unison-dock [data-position]
└── .blyrics-unison-dock__inner
    └── .blyrics-footer__vote (×3)
```

Mounted inside `#side-panel`. `pointer-events: none` on the wrapper, `auto` on `__inner`.

| Position value | Anchor |
|----------------|--------|
| `top-left` | `top: 64px; left: 0` |
| `top-center` | `top: 64px; left: 50%` (translate -50%) |
| `top-right` | `top: 64px; left: 100%` (translate -100%) |
| `bottom-left` | `top: calc(100% - 64px); left: 0` |
| `bottom-center` | `top: calc(100% - 64px); left: 50%` |
| `bottom-right` | `top: calc(100% - 64px); left: 100%` |

| Modifier | When applied |
|----------|--------------|
| `.blyrics-unison-dock--hidden` | Footer card is in viewport (avoids duplicate controls) |
| `.blyrics-unison-dock--idle-hidden` | Player is idle in fullscreen |

Animates `transform`, `opacity`, `filter: blur(8px)` over 320ms.

### Layout Adjustments

```css
/* dock shifts down 72px when autoscroll resume button is visible */
#side-panel:has(.autoscroll-resume-button:not([autoscroll-hidden="true"])) .blyrics-unison-dock[data-position="top-center"] {
  --dock-y-shift: 72px;
}

/* hide dock when side panel shows non-lyrics content */
#side-panel:has(#tab-renderer:not([page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"])) .blyrics-unison-dock { ... }

/* in fullscreen: top-anchored dock hidden, bottom-anchored pinned above player bar */
#layout[player-fullscreened]:not([blyrics-dfs]) .blyrics-unison-dock[data-position^="top-"] { ... }
#layout[player-fullscreened]:not([blyrics-dfs]) .blyrics-unison-dock[data-position^="bottom-"] {
  --dock-y-shift: var(--blyrics-fullscreen-bottom-dock-shift, -24px);
}
```

Override `--blyrics-fullscreen-bottom-dock-shift` to tune the lift.

## Fullscreen Player Controls

Injected under the album art in fullscreen (audio) mode: song info, a seekable progress bar, transport, like/dislike, and a quick-actions trigger. The progress bar and the press animations are shared with the floating window. Hidden outside fullscreen, during ads, and while the fullscreen-controls setting is off.

### DOM Structure

```
#blyrics-fs-column                          (fullscreen only, width tracks the player element)
├── #blyrics-fs-info-row .blyrics-fs-info-row
│   ├── #blyrics-song-info
│   │   ├── p#blyrics-title
│   │   └── p#blyrics-artist
│   │       ├── a.blyrics-song-link          (one per artist, links to its channel)
│   │       └── span#blyrics-album
│   │           └── a.blyrics-song-link      (album, links to the album page)
│   └── .blyrics-fs-info-actions
│       ├── .blyrics-volume                          (volume pill)
│       └── button.blyrics-fs-disc.blyrics-fs-more   (quick-actions trigger)
└── #blyrics-fs-controls
    ├── .blyrics-progress                    (see Progress Bar)
    └── .blyrics-fs-transport-slot
        ├── button.blyrics-fs-disc.blyrics-fs-like
        ├── .blyrics-fs-transport-mid
        │   ├── button.blyrics-fs-disc       (previous)
        │   ├── button.blyrics-fs-disc.blyrics-fs-play
        │   └── button.blyrics-fs-disc       (next)
        └── button.blyrics-fs-disc.blyrics-fs-dislike
```

### Selectors

| Selector | Purpose |
|----------|---------|
| `#blyrics-fs-column` | Column under the album art holding the info row and the controls strip |
| `#blyrics-fs-info-row` / `.blyrics-fs-info-row` | Song info plus the quick-actions trigger |
| `#blyrics-song-info` | Title/artist/album block, also present outside fullscreen |
| `.blyrics-song-link` | Artist and album links inside the info block; `color: inherit`, underline on hover |
| `.blyrics-fs-info-actions` | Wrapper for the volume pill and the quick-actions trigger |
| `#blyrics-fs-controls` | Controls strip: progress bar above the transport row |
| `.blyrics-fs-disc` | Round control button base, shared by transport, rating, and more |
| `.blyrics-fs-more` | Quick-actions trigger |
| `.blyrics-fs-play` | Play/pause button, sized up from the rest |
| `.blyrics-fs-like` / `.blyrics-fs-dislike` | Rating buttons |
| `.blyrics-fs-transport-slot` / `.blyrics-fs-transport-mid` | Transport row layout |
| `.blyrics-fs-rate-icon` | Holds the two rating icon layers |
| `.blyrics-fs-rate-layer--outline` / `--fill` | Outline shows by default, fill shows when the rating is active |

### State Attributes

| Attribute | When applied |
|-----------|--------------|
| `.blyrics-fs-disc[data-active]` | Like or dislike is the current rating; the fill layer shows |
| `.blyrics-fs-disc[data-menu-open]` | The quick-actions menu is open; keeps the trigger's hover background |
| `#blyrics-fs-controls[data-ad]` | An ad is playing; the controls strip is hidden |
| `html[blyrics-no-fs-controls]` | Fullscreen-controls setting is off; hides `#blyrics-fs-controls` and `.blyrics-fs-info-actions` |
| `html[blyrics-fs-controls-pinned]` | Fullscreen-controls setting is On; the controls stay visible while the player bar shows |

### Progress Bar

Shared with the floating window, which scopes it under `.blyrics-pip-progress`.

| Selector | Purpose |
|----------|---------|
| `.blyrics-progress` | Wrapper; owns `--blyrics-progress-dot-shadow` |
| `.blyrics-progress__bar` | Seek track; carries `.dragging` while scrubbing |
| `.blyrics-progress__fill-clip` / `.blyrics-progress__fill` | Elapsed fill, scaled through `transform` |
| `.blyrics-progress__knob` / `.blyrics-progress__knob-dot` | Draggable handle |
| `.blyrics-progress__times` | Row holding the elapsed and end times |
| `.blyrics-progress__elapsed` | Elapsed time |
| `.blyrics-progress__end[data-mode]` | End time; `total` shows the duration, `remaining` shows the time left, click toggles |
| `.blyrics-volume[data-open][data-muted][data-level]` | Volume pill; `data-level` is `high`, `low` or `muted` |
| `.blyrics-volume__button` / `.blyrics-volume__icon` | Speaker button and its icon; parts `[data-part]`: `wave-low`, `wave-high`, `mute` |
| `.blyrics-volume__bar` / `__fill` / `__knob` | Volume slider |

Variables on `.blyrics-volume`: `--blyrics-volume-width`, `--blyrics-volume-rest-opacity`, `--blyrics-volume-knob-size`. Better Lyrics sets `--blyrics-volume-level` at runtime, so treat it as read only.

### Press Feedback and Like Burst

Applied briefly on interaction, shared by fullscreen and the floating window.

| Class / Keyframe | Purpose |
|------------------|---------|
| `.blyrics-control-pop` | Scale pop on press (`blyrics-fs-control-pop`, `blyrics-pip-control-pop`) |
| `.blyrics-control-nudge-prev` / `-next` | Previous and next icon nudge |
| `.blyrics-control-ripple-layer` / `.blyrics-control-ripple` (`--go`) | Click ripple |
| `.blyrics-fs-rate-fire` | Runs the like pop and iris (`blyrics-fs-rate-pop`, `blyrics-fs-rate-iris`) |
| `.blyrics-fs-rate-burst` / `-ray` / `-dot` (`--go`) | Rays and dots that fly out on a like (`blyrics-fs-rate-ray`, `blyrics-fs-rate-dot`) |

## Karaoke Subtitles

With the "Karaoke subtitles" option on (the default) and a music video in fullscreen, the video fills the screen and synced lines show over it one at a time on a blurred plate. The side panel and `#blyrics-fs-column` stay hidden the whole time karaoke owns the fullscreen video, even while lyrics load or when there are none or only unsynced ones. Lines keep the theme's look; the stage only decides where they go.

### DOM Structure

```
#blyrics-karaoke                                    (fixed overlay on body)
├── .blyrics-karaoke__stage
│   ├── .blyrics-karaoke__plate.blyrics-karaoke-surface    (two plates, swapped when the line moves far)
│   ├── .blyrics-karaoke__plate.blyrics-karaoke-surface
│   └── .blyrics-karaoke__mount
│       └── .blyrics-container[data-layout="stage"]
│           ├── .blyrics--line
│           └── .blyrics-credits                    (end card)
│               └── .blyrics-karaoke-source         (provider name and sync icon)
└── .blyrics-karaoke__title                         (intro title card)
    └── .blyrics-karaoke__card.blyrics-karaoke-surface
        ├── p.blyrics-karaoke__card-title
        ├── p.blyrics-karaoke__card-artist
        └── p.blyrics-karaoke__card-credit
```

### State Attributes

| Attribute | When applied |
|-----------|--------------|
| `ytmusic-app-layout[blyrics-karaoke]` / `#player-page[blyrics-karaoke]` | Karaoke owns the fullscreen video layout |
| `#blyrics-karaoke[data-bar]` | Player bar is showing; the stage lifts above it |
| `#blyrics-karaoke[data-title-card]` | Intro title card is showing; the stage is hidden |
| `#blyrics-karaoke[data-card]` | `title` or `end` while that card shows; absent for sung lines |
| `.blyrics-karaoke__plate[data-plate]` | Plate is shown behind the current line |
| `.blyrics-karaoke__plate[data-end-card]` | Plate is behind the end card (credits and source); kept while it fades out |
| `data-stage-role` on a line | `current`, `previous`, `queued` or `gone` |
| `data-stage-visible` on the credits | The credits are on screen |
| `.blyrics-container[data-stage-duet]` | Sung lines use both sides: `v1` left, `v2`/`v3` right, `v1000` centred. A one-singer song stays centred |

### Theme Hooks

| Hook | Notes |
|------|-------|
| `.blyrics-karaoke-surface` | Backdrop shared by both plates and the title card |
| `--blyrics-karaoke-video-scale` | Unitless, default `1`; e.g. `0.94` shrinks the video and overlay relative to the screen |
| `--blyrics-karaoke-plate-padding-block` / `-inline` | Defaults `0.18em` / `0.55em`; padding of the plate around a sung line. Any unit; `em` follows the lyric size |
| `--blyrics-karaoke-card-padding-block` / `-inline` | Defaults `0.36em` / `0.8em`; padding of the plate around the end card |
| `--blyrics-karaoke-plate-radius` | Default `0.46em`; corner radius of both plates and the title card. The line clip follows it |
| `--blyrics-font-size` | Sets the karaoke lyric size, as elsewhere |
| `--blyrics-scale` / `--blyrics-active-scale` | Forced to `1` on `#blyrics-karaoke .blyrics-container`; no line scaling in karaoke |
| `--blyrics-stage-opacity` | Set by the engine on the credits, whose `opacity` reads it with `!important` |
| `ytmusic-player-page[video-mode][blyrics-karaoke] :is(#player, .html5-video-player)` | Background is `transparent !important`, so bars around a non-matching video show the theme or album art backdrop; set `#000 !important` to restore black |

The renderer fades stage lines itself, and `opacity` on them does not show. On the credits it is overridden, so a theme cannot show them early or hold them as they leave.

```css
:root {
  --blyrics-karaoke-video-scale: 0.94;
}

#blyrics-karaoke .blyrics-karaoke-surface {
  border-radius: 0.3em;
  background: rgb(0 0 0 / 70%);
  backdrop-filter: blur(12px);
}
```

## Floating Window Music Video

With "Show music video" on and YouTube Music in video mode, the floating window plays the video in the art slot. With karaoke subtitles also on and synced lyrics, it shows a full-window karaoke stage over the video instead. Ads are never mirrored: the artwork and lyrics fade out and a countdown intermission shows.

### DOM Structure

```
.blyrics-pip-shell                                  ([data-video], [data-layout], [data-instant])
├── .blyrics-pip-art-col
│   └── .blyrics-pip-artwork                        ([data-video-face])
│       ├── .blyrics-pip-artwork__card
│       │   └── .blyrics-pip-artwork__face           (front and back)
│       │       └── video.blyrics-pip-artwork__music-video
│       └── .blyrics-pip-artwork__controls
│           ├── .blyrics-pip-artwork__chrome
│           │   ├── .blyrics-pip-mode-toggle
│           │   │   └── button.blyrics-pip-mode-toggle__option   (song, video)
│           │   └── button.blyrics-pip-artwork__control.blyrics-pip-artwork__control--close
│           ├── button.blyrics-pip-artwork__control.blyrics-pip-artwork__control--like   ([data-active] when liked)
│           └── .blyrics-volume                     (same pill as fullscreen)
├── .blyrics-pip-stage
│   ├── video.blyrics-pip-stage__video
│   └── #blyrics-karaoke                            (same tree as fullscreen karaoke)
└── .blyrics-pip-intermission
    ├── .blyrics-pip-intermission__row
    │   ├── .blyrics-pip-intermission__mark
    │   └── p.blyrics-pip-intermission__label
    ├── .blyrics-pip-intermission__count
    │   └── .blyrics-pip-intermission__glyph        ([data-digit] on digits)
    ├── .blyrics-pip-intermission__bar
    │   └── .blyrics-pip-intermission__fill         (drains through transform: scaleX)
    └── .blyrics-pip-intermission__next
        ├── .blyrics-pip-intermission__thumb
        └── span                                    ("Then <b>song</b>")
```

### State Attributes

| Attribute | When applied |
|-----------|--------------|
| `.blyrics-pip-shell[data-video="on"]` | Video is playing in the window |
| `.blyrics-pip-shell[data-video="ad"]` | Ad is playing; intermission shows, art column and lyrics hidden |
| `.blyrics-pip-shell[data-video="off"]` | Option off, song mode, or no video track yet |
| `.blyrics-pip-shell[data-layout="stage"]` | Karaoke stage over the video: option on, video mode, karaoke on, synced lyrics |
| `.blyrics-pip-shell[data-stage-card]` | `title` or `end` while a karaoke card shows in the stage; `--blyrics-pip-card-height` (read-only) holds its height. The transport stays above the card and the header hides during the title card; at 340px wide or less (not tall windows) the mode pill hides too |
| `.blyrics-pip-shell[data-instant]` | Song/video switch in progress; transitions forced off until it settles |
| `.blyrics-pip-artwork[data-video-face]` | Visible artwork face holds the video |
| `.blyrics-pip-mode-toggle[hidden]` | Track has no song/video switch; also hidden in windows under 130px tall |
| `.blyrics-pip-mode-toggle__option[aria-pressed="true"]` | Current mode |
| `.blyrics-pip-intermission__count[hidden]`, `__bar[hidden]`, `__next[hidden]` | No ad time or next title to show |

### Theme Hooks

| Hook | Notes |
|------|-------|
| `--blyrics-pip-video-aspect` | Read-only. Video's `W / H`, set inline on `.blyrics-pip-shell`; unset until known, rules fall back to `16 / 9` |
| Plate variables in the window | The window sets them on `.blyrics-pip-shell[data-layout="stage"]`: radius `0.75rem`, line padding `0.5rem` / `0.75rem`, end card padding `0.5rem` / `1rem`. Override them there in `rem` or `px`; the window reads them there to keep the plate clear of the progress row and transport |
| `--blyrics-pip-karaoke-text-scale` | Read-only. Unitless, set inline on `.blyrics-pip-shell` on resize; stage `--blyrics-font-size` and `--blyrics-translated-font-size` are multiplied by it. The transport uses it too, so overriding moves text but not controls |
| `--blyrics-pip-control-tint` | Default `rgb(0 0 0 / 28%)`, on `.blyrics-pip-artwork__controls`; background of control discs and the mode pill |
| `--blyrics-pip-control-backdrop` | Default `blur(8px)`, on `.blyrics-pip-artwork__controls`; `backdrop-filter` of control discs and the mode pill |
| `--blyrics-pip-control-size` | Default `36px` (`44px` in tall windows), on `.blyrics-pip-artwork`; previous and next button size, play and pause is 1.25 times larger. Does not change with window size: the artwork grows so the pill, close button and transport fit inside it at its aspect ratio, and short windows hide the progress row. Normal layout only; the stage sizes its own transport |
| `#blyrics-karaoke` in the window | Same plate, title card, end card classes and attributes as fullscreen; prefix `.blyrics-pip-shell` to target the window only |

Internal, do not set: `--blyrics-pip-stage-width`, `-stage-height`, `-progress-inset`, `-progress-height`, `-plate-gap`, `-plate-overhang`, `-plate-top`, `-frame-bottom-gap`, `-header-bottom`, `-transport-margin`, `-transport-y`, `-karaoke-font-size`, `-karaoke-translated-font-size`. They derive from each other and place the transport between the header and the plate. Also internal, normal layout: `--blyrics-pip-artwork-aspect`, `-artwork-min-height`, `-artwork-min-width`, `-chrome-height`, `-transport-edge`; they size the artwork minimum.

Tall windows (`max-aspect-ratio: 4/5`) put the video at the top and the lines in the band under it, with no plate background.

```css
.blyrics-pip-shell #blyrics-karaoke .blyrics-karaoke-surface {
  background: rgb(0 0 0 / 55%);
}

.blyrics-pip-artwork__controls {
  --blyrics-pip-control-tint: rgb(255 255 255 / 12%);
}

.blyrics-pip-intermission__fill {
  background: var(--blyrics-lyric-active-color);
}
```

## Theme Patterns

### 1. Disable Default Animations

```css
:root {
  --blyrics-animate-line-scale: 0;
  --blyrics-animate-word-wobble: 0;
  --blyrics-animate-highlight-swipe: 0;
  --blyrics-animate-highlight-glow: 0;
  --blyrics-animate-scroll: 0;
  --blyrics-animate-instrumental: 0;
  --blyrics-scale: 1;
  --blyrics-active-scale: 1;
}
```

### 2. Dim Every Line but the Sung One

```css
.blyrics-container {
  --blyrics-line-opacity: 1 0.35;
  --blyrics-scale: 1;
}
```

### 3. Blur Lines by Distance

```css
.blyrics-container {
  --blyrics-line-opacity: 1 0.6 0.35 0.2;
  --blyrics-line-blur: 0 2px 4px 6px;
}
```

The effects ease off while the reader scrolls, and unsynced lyrics are left plain, so no `.blyrics-user-scrolling` or `[data-sync="none"]` rules are needed.

### 4. Effect Timing

```css
.blyrics-container {
  --blyrics-scale-transition-duration: 0.4s;
  --blyrics-lyric-highlight-fade-in-duration: 0.5s;
  --blyrics-lyric-highlight-fade-out-duration: 0.8s;
}
```

### 5. Custom Font Import

```css
@import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@200..800&display=swap');
.blyrics-container {
  font-family: 'Bricolage Grotesque', var(--noto-sans-universal), sans-serif;
}
```

### 6. Theme Variables

```css
:root {
  --my-theme-bg: #1a1a1a;
  --my-theme-text: #e0e0e0;
  --my-theme-accent: #d4a5a5;
}
```

### 7. Background Customization

```css
ytmusic-player-page:before {
  background: linear-gradient(to right, rgba(26,26,26,0.75), rgba(26,26,26,0.75)),
              var(--blyrics-background-img);
  filter: blur(50px) saturate(0.8);
}
```

### 8. Glassmorphism

```css
#side-panel {
  backdrop-filter: blur(20px) !important;
  background-color: rgba(0, 0, 0, 0.25) !important;
  box-shadow: 0 20px 60px rgba(0,0,0,0.4), 0 0 25px rgba(255,255,255,0.12) inset !important;
}
```

### 9. Animated Background

```css
ytmusic-player-page::before {
  filter: blur(70px) saturate(3) brightness(70%);
  animation: slowRotate 15s linear infinite;
}
@keyframes slowRotate {
  from { transform: scale(1.7) rotate(0deg); }
  to { transform: scale(1.7) rotate(360deg); }
}
```

### 10. Per-Voice Colours

```css
.blyrics--line[data-agent="v2"] {
  --blyrics-lyric-active-color: oklch(0.85 0.12 20);
  --blyrics-glow-color: oklch(0.85 0.12 20 / 0.6);
}
```

### 11. User Scroll State

`.blyrics-user-scrolling` is on the container while the reader scrolls, and the renderer already eases the distance effects off then. Use the class for things outside the lyrics, such as the resume button or the footer.

### 12. Modern Color Spaces

```css
:root {
  --blyrics-lyric-inactive-color: oklch(1 0 0 / 0.35);
  --blyrics-lyric-active-color: oklch(1 0 0 / 1);
}
```

### 13. Instrumental Customization

The renderer draws the icon in the lyric colours: unfilled in `--blyrics-lyric-inactive-color`, filling with `--blyrics-lyric-active-color`. Scope those to `.blyrics--instrumental` to colour it differently. `--blyrics-animate-instrumental: 0` stops its motion. `--blyrics-instrumental-icon` swaps the note for a playback-synced wave ring, dots or a string, `--blyrics-instrumental-pulse-scale` and `--blyrics-instrumental-pulse-opacity` make it swell and breathe, and `--blyrics-instrumental-idle-opacity` dims or hides it until its break plays (see [Instrumental and no lyrics](#instrumental-and-no-lyrics)). A `.blyrics--instrumental-icon` rule sizes it, but `display: none` there does not hide it.

```css
.blyrics--instrumental {
  --blyrics-lyric-inactive-color: rgba(255, 255, 255, 0.3);
  --blyrics-lyric-active-color: rgba(255, 255, 255, 1);
}

.blyrics-container {
  --blyrics-instrumental-icon: "♫";
  --blyrics-instrumental-pulse-scale: 1.05;
  --blyrics-instrumental-pulse-opacity: 0.7;
  --blyrics-instrumental-idle-opacity: 0.4;
}
```

### 14. Long Word Glow

Target sustained notes for special effects:

```css
/* Set threshold in knobs */
/* blyrics-long-word-threshold = 1500; */

.blyrics-word-highlight[data-long-word] {
  --blyrics-glow-color: color(display-p3 1 0.8 0.3 / 1);
}
```

`--blyrics-glow-color` resolves per word, so different long words can glow different colors. One set on a word's `::after`, where the DOM renderer drew the glow (`.blyrics--word[data-long-word]::after { --blyrics-glow-color: … }`), is read too, so older themes that keep the glow to held words that way still do. Tune the halo with `--blyrics-highlight-glow-radius-from`; `--blyrics-highlight-glow-radius-to: 0` lets it fade out. `--blyrics-highlight-glow-filter-*` is not read.

### 15. Pause Behavior

The renderer holds every lyric effect while playback is paused. There is no `.blyrics--paused` class, and theme animations on lyric elements do not run in the first place.

### 16. Per-Letter Wave (Experimental)

On by default. Each letter of a word floats in turn as it is sung, on top of the word wobble. Disable it with `blyrics-letter-wave = false`, or tune it:

```css
.blyrics-container {
  --blyrics-letter-wave-transform: translateY(-0.05em); /* crest lift */
  --blyrics-letter-wave-settle: translateY(-0.02em); /* rest it eases back to */
  --blyrics-letter-wave-emphasis-scale: 1.11; /* long-word letter swell, 1 turns it off */
}
```

It layers on the word wobble rather than replacing it, so the default `scaleX` pop stays. To make the letters carry all the motion instead, set the word wobble to identity (`--blyrics-word-wobble-transform-*: translateY(0)`). It follows `--blyrics-animate-word-wobble`, so reduced motion turns it off.

`/* blyrics-letter-wave = long; */` waves only held words. Held words can do more, and the wobble has two more controls:

```css
.blyrics-container {
  --blyrics-letter-wave-spread: 0.04em; /* the outermost letters move this far out at their crest; default 0 */
  --blyrics-letter-wave-glow: 0.8;      /* each letter's glow up to 1 + this as bright at its crest; default 0 */
  --blyrics-word-wobble-scope: syllable;    /* each syllable wobbles on its own; default word */
  --blyrics-word-wobble-duration-ratio: 0.5; /* the wobble lasts --blyrics-wobble-duration plus this many times the syllable's duration; default 0 */
}
```

The last two apply to every word, not only held ones.

### 17. Per-Word State (Karaoke)

The renderer sets no `[data-word-state]`, and styles on single words do not show. Each word goes from `--blyrics-lyric-inactive-color` to `--blyrics-lyric-active-color` as the swipe crosses it; `--blyrics-animate-highlight-swipe: 0` makes that switch instant instead of swept. Two variables cover the common karaoke states (see [Words](#words)):

```css
.blyrics--word {
  --blyrics-word-past-opacity: 0.7;               /* sung words dim while their line is still sung */
  --blyrics-word-rest-transform: translateY(3px); /* words to come wait lower, and rise as they are sung */
}
```

## Best Practices

1. **Use CSS variables** over raw values
2. **Use display-p3 or oklch** for wider color gamut
3. **Include `var(--noto-sans-universal)`** in font stacks for i18n
4. **Test both modes** - audio-only and video
5. **Test fullscreen** and responsive breakpoints (936px, 615px)
6. **Style lyrics through variables** - paint on lyric elements does not show; colours, sizes, timing and the distance lists are all variables
7. **Scope variables with structural selectors** such as `[data-agent]`, `.blyrics--translated`, `.blyrics-background-lyric` and `[data-long-word]`
8. **Respect RTL inline flow** - do not force `.blyrics-bidi-sensitive .blyrics-word-group` or `.blyrics-bidi-sensitive .blyrics--word` back to `inline-block`
9. **Say what is not possible** - if a design needs an effect the renderer has no variable for, tell the user and point them to the [Better Lyrics Discord](https://discord.gg/UsHE3d5fWF) rather than hacking around it

## Do NOT Modify

- `--noto-sans-universal` - International font fallback chain
- `--blyrics-gradient-stops` - Complex fullscreen gradient
- Core DOM structure expectations
- YouTube Music element selectors (unless intentional)

## Files Reference

| File | Purpose |
|------|---------|
| [`@braccato/core` styles](https://github.com/better-lyrics/braccato/tree/next/packages/core/src/styles) | Default lyric variables and layout |
| [`ytmusic/index.css`](https://github.com/better-lyrics/better-lyrics/blob/master/public/css/ytmusic/index.css) | YouTube Music layout modifications |
| [`themesong.css`](https://github.com/better-lyrics/better-lyrics/blob/master/public/css/themesong.css) | ThemeSong extension compatibility |
| [`disablestylizedanimations.css`](https://github.com/better-lyrics/better-lyrics/blob/master/public/css/disablestylizedanimations.css) | Disables animations when toggled |
| [WebGL renderer reference](https://github.com/better-lyrics/braccato/blob/next/packages/core-rs/README.md#theming) | How the renderer draws theme effects |
| [WebGL migration guide](https://github.com/better-lyrics/create-bl-theme/blob/next/skills/MIGRATION.md#migrating-a-theme-to-the-webgl-renderer) | Which rules the CLI converts and which to adjust by hand |

## Existing Themes

Start with the bundled [Default.css](https://github.com/better-lyrics/better-lyrics/blob/master/public/css/themes/Default.css). Browse the Theme Marketplace in the extension for community themes.
