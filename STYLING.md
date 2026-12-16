# Better Lyrics CSS Documentation for Beginners

Try [the lyrics theme language](#writing-a-lyrics-theme) for panel styling, motion and scroll timing.

## Table of Contents

- [Better Lyrics CSS Documentation for Beginners](#better-lyrics-css-documentation-for-beginners)
	- [Table of Contents](#table-of-contents)
	- [1. Introduction to CSS and Better Lyrics](#1-introduction-to-css-and-better-lyrics)
	- [2. Understanding the CSS Structure](#2-understanding-the-css-structure)
	- [3. Custom Properties (CSS Variables)](#3-custom-properties-css-variables)
		- [Colors](#colors)
		- [Typography](#typography)
		- [Animations](#animations)
		- [Layout](#layout)
		- [Effects](#effects)
		- [Lyric Transition Properties](#lyric-transition-properties)
		- [Gradient Stops](#gradient-stops)
		- [Additional Configuration Options (Knobs)](#additional-configuration-options-knobs)
		- [Dynamic Properties](#dynamic-properties)
	- [4. Styling the Main Lyrics Container](#4-styling-the-main-lyrics-container)
		- [Container Data Attributes](#container-data-attributes)
	- [5. Styling Individual Lyric Lines](#5-styling-individual-lyric-lines)
		- [Base Structure](#base-structure)
		- [Base Styling for Each Lyric](#base-styling-for-each-lyric)
		- [Styling the Sung Line](#styling-the-sung-line)
		- [Line Effects by Distance or Time](#line-effects-by-distance-or-time)
		- [Styling Each Word](#styling-each-word)
		- [Applying the Wobble Animation](#applying-the-wobble-animation)
		- [Implementing the Swipe (Karaoke) Transition](#implementing-the-swipe-karaoke-transition)
	- [6. Creating Animation Effects](#6-creating-animation-effects)
	- [7. Modifying YouTube Music's Layout](#7-modifying-youtube-musics-layout)
		- [Background and Transparency Effects](#background-and-transparency-effects)
		- [Player Bar Styling](#player-bar-styling)
		- [Side Panel Adjustments](#side-panel-adjustments)
	- [8. Handling Loading and Errors](#8-handling-loading-and-errors)
		- [Loading Spinner](#loading-spinner)
		- [Loader State Attributes](#loader-state-attributes)
		- [Error Messages](#error-messages)
		- [No Lyrics Button](#no-lyrics-button)
	- [9. Making the Design Responsive](#9-making-the-design-responsive)
		- [Large Screens (615px and above)](#large-screens-615px-and-above)
		- [Medium Screens (up to 936px)](#medium-screens-up-to-936px)
		- [Small Screens (up to 615px)](#small-screens-up-to-615px)
	- [10. Implementing Fullscreen Mode](#10-implementing-fullscreen-mode)
	- [11. Supporting Right-to-Left (RTL) Languages](#11-supporting-right-to-left-rtl-languages)
		- [Agent-Based Alignment](#agent-based-alignment)
	- [12. Adding a Watermark](#12-adding-a-watermark)
	- [13. Displaying Song Information](#13-displaying-song-information)
	- [14. Footer and Social Elements](#14-footer-and-social-elements)
		- [Songwriter Credits](#songwriter-credits)
	- [15. ThemeSong Compatibility](#15-themesong-compatibility)
	- [16. Translated and Romanized Lyrics](#16-translated-and-romanized-lyrics)
	- [17. Instrumental Breaks](#17-instrumental-breaks)
		- [Instrumental Break Structure](#instrumental-break-structure)
		- [Instrumental CSS Variables](#instrumental-css-variables)
		- [Instrumental Classes](#instrumental-classes)
		- [Instrumental Animation](#instrumental-animation)
		- [Styling Instrumental Breaks](#styling-instrumental-breaks)
		- [Data Attributes](#data-attributes)
	- [18. Autoscroll Resume Button](#18-autoscroll-resume-button)
	- [19. Unison Submitter Card and Floating Dock](#19-unison-submitter-card-and-floating-dock)
		- [New CSS Variables](#new-css-variables)
		- [Footer Card](#footer-card)
		- [Submitter Block](#submitter-block)
		- [Trust Tier Pill](#trust-tier-pill)
		- [Vote Button](#vote-button)
		- [Floating Dock](#floating-dock)
		- [Hide and Idle States](#hide-and-idle-states)
	- [20. Fullscreen Player Controls](#20-fullscreen-player-controls)
		- [Structure](#structure)
		- [Control Buttons](#control-buttons)
		- [Progress Bar](#progress-bar)
		- [Volume](#volume)
		- [Hiding the Controls](#hiding-the-controls)
	- [21. Best Practices for Modifying CSS](#21-best-practices-for-modifying-css)
	- [22. Importing/Exporting Styles](#22-importingexporting-styles)
	- [23. Additional Resources](#23-additional-resources)
	- [24. Karaoke Subtitles](#24-karaoke-subtitles)
		- [Karaoke Structure](#karaoke-structure)
		- [Styling the Plate](#styling-the-plate)
		- [Bars Around the Video](#bars-around-the-video)
		- [Stage Lines](#stage-lines)
	- [25. Floating Window Music Video](#25-floating-window-music-video)
		- [Window States](#window-states)
		- [Video Elements](#video-elements)
		- [Karaoke Stage in the Window](#karaoke-stage-in-the-window)
		- [Ad Intermission](#ad-intermission)
		- [Window Controls](#window-controls)

## Writing a lyrics theme

Open the theme editor and type `@lyrics`. The editor suggests sections and properties as you type. Start with this example or open [Material Pulse](public/css/themes/MaterialPulse.rics) for a complete theme.

```css
$accent: #ff9094;

@lyrics {
  line {
    font-family: Satoshi, sans-serif;
    font-size: 3rem;
    font-weight: 500;
    gap: 0.42em;
    scale: 0.94;
    transition: 450ms ease-out;
    opacity: clamp(1 - abs(line.distance) * 0.18, 0.2, 1);
    blur: min(abs(line.distance) * 2px, 12px);
  }

  line:active { color: $accent; scale: 1; }
  line:rtl { align: right; }

  word {
    wobble: false;
    scale: 1 + sin(word.progress * pi) * 0.08;
    highlight { progress: word.progress; direction: auto; feather: 0.15; }
    glow { color: $accent; radius: 18px; opacity: 0.8; }
  }

  translation { font-size: 0.65em; opacity: 0.7; }
}
```

Save or share the source as `style.rics`. Keep RICS variables, ordinary CSS, `@import` and `@font-face` outside the block. Use RICS variables for reusable CSS values such as colors. Use literal values in timing settings, lists, keyframes and expressions. The extension compiles each top-level `@lyrics` block in place. Legacy CSS and RICS continue to work, including alongside a block. The editor preserves the source and reports errors at the declaration. An invalid block leaves the running player's last valid style in place.

### Sections

| Section | What to put there |
| --- | --- |
| `panel` | Background, padding, border, border-radius, box-sizing, edge `fade`, `expression-strength` (0–2), `hide-credits` |
| `scroll` | `target` as a fraction of the panel height, `offset`, `duration`, `easing`. Nest `active`, `above` and `below` for individual durations and easings. |
| `line` | Font, `font-weight-stages` (3–17 or `exact`), letter-spacing, line-height, gap, align, inactive color, scale, scale transition, fade-in and fade-out |
| `line:active`, `line:rtl`, `line:hover` | Sung color and scale, RTL alignment and spacing, hover color, background, blur, opacity and scale |
| `word` or `word:active` | Solid `fill` for the sung color, `wobble`, `letter-wave` (true, false or long) and nested `highlight`, `glow`, `pulse` |
| `backing`, `translation`, `romanization` | Color. Translations and romanizations also accept active-color, opacity, font-size and font-weight. Romanization accepts background. |
| `instrumental` | Icon, idle-opacity, font-size, gap and nested `ring` with wave-duration, lobes and amplitude |
| `credits` | Color, label, font-size, opacity, focused-opacity, fade-duration |

For precise control over line distance, replace the opacity and blur formulas with lists. The first value is the sung line. The final value applies to all remaining lines. Side-specific lists replace the shared list for that side. `line.distance` is negative above the sung line. The scroll example delays each successive line by another 55 ms up to four lines away.

```css
@lyrics {
  line {
    focus {
      opacity: 1 0.9 0.73 0.48 0.25;
      before { opacity: 1 0.78 0.45 0.21; }
      blur: 0 0 0 0.4px 1px;
      font-weight: 500 470 270 190;
      scale-x: 1 1 0.79 0.74;
      easing: ease-in-out;
    }
  }
  scroll {
    target: 0.42;
    active { duration: 980ms; easing: ease-out; }
    below { duration: calc(1020ms + min(abs(line.distance), 4) * 55ms); }
  }
  word {
    pulse {
      scope: letter;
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
```

A pulse adds weight and expands the word by a fraction of its width, moving nearby glyphs while preserving line breaks. For details see [Word pulses and distance-based typography](#word-pulses-and-distance-based-typography).

### Sync, playback and fullscreen states

Inside `@lyrics`, put overrides in a `when` block. Base sections apply first. Every matching block adds its declarations, with later blocks winning for the same property. Nest conditions or join them with `and`. For example, this puts the lyrics higher in fullscreen, animates rich sync words, and softens the current line on pause.

```css
@lyrics {
  line { font-size: 3rem; }
  line:active { color: #fff; }

  when richsync and playing {
    word {
      letter-wave: long;
      highlight { lead: 0; duration: 1; }
      pulse { scope: letter; weight: 300; width: 0.08; }
    }
  }
  when synced { line { transition: 400ms ease-out; } }
  when none {
    panel { passive-scroll-enabled: false; }
    line { align: center; }
  }

  when fullscreen {
    line { font-size: 4rem; }
    scroll {
      target: 0.32;
      below { duration: calc(800ms + abs(line.distance) * 20ms); easing: ease-out; }
    }
  }
  when paused { line:active { color: #bbb; } }
  when fullscreen and paused {
    panel { hide-credits: true; }
    line:active { color: #ddd; }
  }
}
```

- Use `richsync` for word timings, `synced` for line timings and `none` for unsynced lyrics. The other pairs are `playing` / `paused` and `fullscreen` / `windowed`.
- All settings can vary by scope. When a condition stops matching, the next matching value or the default takes over. An explicit letter-wave preference in the extension still wins.
- Sync conditions use the original timing. For example, `when richsync { panel { disable-richsync: true; } }` stays active while the renderer uses line timing. The extension checks `hide-instrumental-only` against each provider’s timing and respects manual picks.
- Define keyframes in the current or an enclosing scope. Clip lists replace the previous list for that target. Use `animation: none` to clear it.
- Each view selects compiled styles on state changes. Fullscreen includes the YouTube Music fullscreen player and browser fullscreen.

Standalone hosts using exported CSS should preserve the `@lyrics-if` comments. Call [`resolveSettings`](src/core/lyricsTheme/state.ts) with the stylesheet and `{ sync, playing, fullscreen }` when state changes, then pass the result to the renderer. Set `data-lyrics-source-sync` to the original sync type on the lyrics container, toggle `data-lyrics-playing` and refresh layout. Provider filtering belongs to the host.

### Editor diagnostics

The Rust compiler returns underlined ranges, error codes and hints. A typo like `font-wieght` offers a clickable `font-weight` correction. Duplicate declarations point back to the original declaration. The command-line compiler prints the same diagnostics with the source line. Rust reads the lyrics syntax and compiles its motion tracks, then the existing RICS compiler processes the stylesheet and reusable CSS values.

### Keyframes and expressions

Define named keyframes inside the same `@lyrics` block as their bindings. Each target has its own clock. Use `line`, `word`, `syllable` or `letter` (alias `cluster`). A letter follows its timed part and can use a stagger. Joining scripts preserve their connections.

```css
@lyrics {
  @keyframes bounce {
    0%, 100% { translate-y: 0; scale: 1; }
    12% { translate-y: -0.15em; scale: 1.12; easing: ease-out; }
    30% { translate-y: -0.04em; scale: 1.04; }
    55% { translate-y: -0.08em; scale: 1.08; }
    80% { translate-y: 0; scale: 0.98; }
  }
  @keyframes glint {
    50% { glow: 1.35; opacity: 0.9; }
  }
  word {
    animation: bounce, glint;
    animation-timeline: word;
  }
  letter { animation: glint 320ms 0ms stagger(22ms) 2 alternate; }
  syllable {
    font-weight: 500 + expression.intensity * 400;
    scale-x: 1 + expression.stretch * 0.35;
  }
}
```

- An animation follows the target by default. An optional duration and delay use ms or s. Repeats range from 1 to 256. Up to 16 clips per target and 256 stops per clip are supported. Per-stop easing applies to the following segment.
- Animate `translate-x`, `translate-y` (px or em), `scale`, `scale-x`, `scale-y`, `font-weight`, `opacity` or `glow` (a multiplier). Keyframes also accept `transform: translateY(-0.1em) scale(1.05)`.
- Arithmetic supports parentheses, `pi`, `abs`, `sin`, `cos`, two-argument `min` and `max`, and `clamp(value, low, high)`. Use matching units for addition and subtraction.
- For a named clip, use e.g. `animation-timeline: expression.intensity` without extra timing arguments. A missing cue leaves a cue-only clip at rest. Reduced motion disables custom clips, dynamic formulas and pulses.

### Combining inputs

A formula can combine its own progress with the progress of larger units, distance from the sung line and several expression cues. For example, this makes a line heavier as it progresses, with an extra boost on intense syllables. Each word stretches most at its midpoint and later words stretch further.

```css
@lyrics {
  line {
    focus {
      font-weight: clamp(440 - abs(line.distance) * 80
        + line.progress * (60 + 180 * expression.intensity), 190, 800);
      blur: min(abs(line.distance) * 0.4px * (1 - line.progress), 1px);
      easing: ease-in-out;
      before { opacity: 1 0.78 0.45 0.21; }
    }
  }
  word {
    scale-x: 1 + sin(word.progress * pi) * (0.05 + 0.1 * line.progress);
  }
  syllable {
    translate-y: -0.1em * sin(syllable.progress * pi) * expression.emphasis;
  }
}
```

| Target | Available timing inputs |
| --- | --- |
| `line`, `focus`, `before`, `after` | `line.distance`, `line.progress` |
| `word` | All line inputs and `word.progress` |
| `syllable` | All word inputs and `syllable.progress` |
| `letter` | All syllable inputs and `letter.progress` (alias `cluster.progress`). Letters share their timed part’s clock. |

All targets can also read `expression.intensity`, `expression.emphasis` and `expression.stretch`. Progress and cue values range from 0 to 1. In mixed formulas a missing cue contributes zero, so the rest of the expression still works on unannotated lyrics. Line formulas read the first currently sung main part with expression data. A word can span several timed syllables, so its progress can differ from theirs.

Use `focus` to affect surrounding lines. Progress holds at 0 before a line starts and 1 after it ends. Distance is negative above the sung line and positive below. The renderer evaluates the two nearest whole steps up to 32 steps away and interpolates with the selected easing. A list or formula in `before` or `after` overrides the shared value for that side. On `line`, a formula using `line.distance` for a focus property also follows these rules. Motion formulas run during their target’s own timing window.

The compiler still samples single-clock motion at 33 points. Mixed formulas require a renderer with formula support. They run in Rust with up to 64 terms and 1024 bytes per formula. Division by zero at playback skips the affected property for that sample. Arbitrary JavaScript, viewport signals and text gradients are unsupported.

### Compiling outside the editor

From the extension checkout, run the following command to produce CSS for a compatible Braccato host. Omit the filename to read standard input. Errors go to standard error and return a nonzero exit code.

```sh
npm run --silent theme:compile -- public/css/themes/MaterialPulse.rics > style.css
```

Keep comments in the generated output. They carry settings for the existing renderer. Older builds can ignore features they lack. The rest of this guide documents the CSS interface used by compiled themes.

## 1. Introduction to CSS and Better Lyrics

CSS (Cascading Style Sheets) is a styling language used to describe the presentation of a document written in HTML or XML. It allows you to control the layout, colors, fonts, and other visual aspects of web pages.

The Better Lyrics CSS files are designed to enhance the lyrics viewing experience on YouTube Music™. They modify the appearance of the lyrics display, add animations, and adjust the layout to create a more immersive and user-friendly experience.

The extension lets you modify the CSS in real-time, so you can see the changes immediately.

If you're new to CSS, don't worry! This guide will walk you through the main components of the Better Lyrics CSS and explain how they work.

> [!IMPORTANT]
> **Lyrics are drawn on a canvas.** Better Lyrics renders lyrics with braccato's WebGL renderer. The lyric lines are still in the page, laid out but invisible, and a canvas draws them.
>
> - **Still works:** the `--blyrics-*` variables, the comment knobs (including the `blyrics-line-scroll-*` timings), selectors that scope those variables (such as `[data-agent="v2"]`), and layout properties like `font-*`, `letter-spacing`, padding and margins on lines and translations, and `text-align`, which lines follow at any specificity.
> - **Read back:** a few paint properties are drawn as before: the romanization's `background` (`background: none` removes its box), the `color` and `opacity` of translations and romanizations, a `.blyrics--instrumental-icon` rule's size, `--blyrics-glow-color` on a word's `::after`, and the credits' `color`.
> - **No longer shows:** other paint on lines and words (`opacity`, `filter`, `transform`, `color`, shadows, backgrounds, animations and transitions, `::before`/`::after`, `:hover`). Variables stand in for the common cases: the sung line's look (`--blyrics-active-scale`, `--blyrics-active-text-shadow`, `--blyrics-line-active-bg-color`, `--blyrics-line-active-border-color`, `--blyrics-translated-active-color`, `--blyrics-romanized-active-color`), the hovered line's look (`--blyrics-line-hover-*`), the other lines while browsing (`--blyrics-line-opacity-browsing`), saturation and brightness by distance, sung-word opacity and the word lift (`--blyrics-word-past-opacity`, `--blyrics-word-rest-transform`), text shadows (`--blyrics-text-shadow`, `--blyrics-active-text-shadow`, `--blyrics-line-hover-text-shadow`), boxes behind lines (`--blyrics-line-bg-color`, `--blyrics-line-border-color`), the instrumental icon (`--blyrics-instrumental-icon`, `--blyrics-instrumental-pulse-*`, `--blyrics-instrumental-idle-opacity`) and the no-lyrics message (`--blyrics-no-lyrics-text`, `--blyrics-no-lyrics-icon`). See [the theme guide](STYLING-SKILL.md#effects).
> - **Never set:** `.blyrics--active`, `.blyrics--animating`, `.blyrics--paused` and `[data-word-state]`. [Styling the Sung Line](#styling-the-sung-line) lists what replaces rules keyed off them.
>
> To fade, blur or scale lines around the sung line, [set a list of values by line or by time](#line-effects-by-distance-or-time). To convert an older theme, preview the changes with `npx create-bl-theme@beta migrate` and apply them with `npx create-bl-theme@beta migrate --write`. See the [WebGL migration guide](https://github.com/better-lyrics/create-bl-theme/blob/next/skills/MIGRATION.md#migrating-a-theme-to-the-webgl-renderer).

## 2. Understanding the CSS Structure

The Better Lyrics styling system consists of several modular CSS files, organized into directories:

1. **blyrics/** - Core lyrics styling, animations, and visual effects
    - `index.css`: The `@import` list the extension loads; everything below reaches the page through it
    - `variables.css`: Global custom properties
    - `lyrics.css`: Main lyrics container and line styles, translations, romanization
    - `instrumental.css`: Instrumental break styles
    - `components.css`: UI components like the loader, footer, and buttons
    - `misc.css`: Utility classes, and the `--noto-sans-universal` font stack
    - `modal.css`: In-page modal dialogs
    - `responsive.css`: Media queries for responsive design
    - `picture-in-picture.css`: The floating lyrics window
2. **ytmusic/** - YouTube Music interface modifications and layout adjustments
    - `variables.css`: YouTube Music specific variables
    - `general.css`: General interface overrides
    - `fullscreen.css`: Fullscreen mode styles
    - `mobile.css`: Mobile-specific adjustments
3. **themesong.css** - Compatibility styles for the ThemeSong browser extension

Three of those are build outputs rather than source files. `variables.css`, `lyrics.css` and
`instrumental.css` ship inside the `@braccato/core` package and are copied to `blyrics/` when the
extension is built, because they style the lyrics the renderer draws rather than the page around
them. Edit them in that package; everything else under `blyrics/` and `ytmusic/` is source, in
`public/css/`.

None of this changes anything a theme selects on. The class names, the custom properties and the
served paths are all the same as before, so a theme written against the old layout keeps working.

Each file is organized into logical sections:

1. Global variables (custom properties)
2. Main container styles
3. Individual lyric line styles
4. Animation definitions
5. YouTube Music layout modifications
6. Responsive design rules
7. Special styles for fullscreen mode

Each section uses CSS selectors to target specific HTML elements and apply styles to them.

## 3. Custom Properties (CSS Variables)

In `blyrics/variables.css` (shipped by `@braccato/core`), you'll see a `:root` selector with custom properties that define the visual theme and behavior of Better Lyrics:

```css
:root {
  --blyrics-ui-text-color: var(--blyrics-text-color, color(display-p3 1 1 1 / 1));
  --blyrics-glow-color: var(--blyrics-highlight-color, color(display-p3 1 1 1 / 0.5));
  --blyrics-default-font-family: Satoshi, var(--noto-sans-universal, "Noto Sans"), Avenir, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Open Sans, Helvetica Neue, sans-serif;
  /* ... more variables ... */
}
```

These custom properties allow for easy customization of colors, sizes, and other properties throughout the stylesheet.

### Colors

| Variable                         | Default Value                                                                                                            | Description                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| `--blyrics-ui-text-color`        | `color(display-p3 1 1 1 / 1)` (white)                                                                                    | Color of non-lyric UI text           |
| `--blyrics-glow-color`           | `color(display-p3 1 1 1 / 0.5)` (semi-transparent white)                                                                 | Color of glow effect                 |
| `--blyrics-error-color`          | `color(display-p3 0.992 0.882 0.882)` (slightly red off-white)                                                           | Color used in error conditions       |
| `--blyrics-lyric-active-color`   | `color(display-p3 1 1 1 / var(--blyrics-active-opacity, 1))`                                                             | Color of active lyrics               |
| `--blyrics-lyric-inactive-color` | `color(from var(--blyrics-text-color, color(display-p3 1 1 1)) display-p3 r g b / var(--blyrics-inactive-opacity, 0.3))` | Color of inactive lyrics             |
| `--blyrics-footer-bg-color`      | `hsla(0, 0%, 100%, 0.1)`                                                                                                 | Background color for footer elements |
| `--blyrics-footer-border-color`  | `hsla(0, 0%, 100%, 0.1)`                                                                                                 | Border color for footer elements     |
| `--blyrics-footer-text-color`    | `#aaa`                                                                                                                   | Text color in footer                 |
| `--blyrics-footer-link-color`    | `#fff`                                                                                                                   | Link color in footer                 |
| `--blyrics-discord-hover-color`  | `#5865f2` (Discord Blurple)                                                                                              | Hover color for Discord button       |

### Typography

| Variable                           | Default Value                                                                                                                                                        | Description                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `--blyrics-font-family`¹           | Unset; falls back to `--blyrics-default-font-family` | Explicit font family override for lyrics                                                 |
| `--blyrics-font-size`              | `3rem`                                                                                                                                                               | Font size for lyrics                                                     |
| `--blyrics-font-weight`            | `700`                                                                                                                                                                | Font weight for lyrics                                                   |
| `--blyrics-line-height`            | `1.333`                                                                                                                                                              | Line height for lyrics                                                   |
| `--blyrics-translated-font-size`   | `2rem`                                                                                                                                                               | Font size of translated/romanized lyrics                                 |
| `--blyrics-translated-font-weight` | `600`                                                                                                                                                                | Font weight of translated/romanized lyrics                               |
| `--blyrics-translated-font-family` | Unset; uses `--blyrics-font-family` or the local default stack                                                                                                                                     | Font family of translated/romanized lyrics                               |
| `--blyrics-translated-color`       | `color(display-p3 1 1 1 / var(--blyrics-translated-opacity, 0.6))`                                                                                                   | Color of translated/romanized lyrics                                     |
| `--blyrics-footer-font-family`     | `Roboto, Noto Naskh Arabic UI, Arial, sans-serif`                                                                                                                    | Font family of footer                                                    |
| `--blyrics-footer-font-size`       | `14px`                                                                                                                                                               | Font size of footer                                                      |
| `--blyrics-footer-font-weight`     | `400`                                                                                                                                                                | Font weight of footer                                                    |
| `--noto-sans-universal`²           | Omitted                                                                                                                                                              | A family of NotoSans fonts covering a large majority of langauges used.  |

¹Declare a web font with `@font-face` or put an `@import` at the very top of the theme. For example, to load a variable font on demand, put this at the start of the theme.

```css
@import url("https://fonts.googleapis.com/css2?family=Roboto:wght@100..900&display=swap");

.blyrics-container {
  --blyrics-font-family: "Roboto", Satoshi, sans-serif;
}
```

The native renderer accepts Google Fonts and Fontshare. For direct files, use an absolute HTTPS URL at `fonts.gstatic.com` or `cdn.fontshare.com` as the first source of an upright `@font-face`. Use one literal primary family throughout the panel. The loader selects matching weights and Unicode ranges and shares requests between views. Other providers, mixed family overrides, pending downloads and failures use browser layout. Include a fallback family for offline playback.

²The extension resolves this fallback at each lyric and translation's `lang` boundary, selecting the appropriate Japanese, Korean, Simplified Chinese, Taiwan, or Hong Kong Noto subset. Keep the default font overrides unset to use this behavior. When adding a custom family with the Noto fallback, declare it at these boundaries rather than at `:root`, where CSS would resolve the fallback before the text language is known:

```css
.blyrics--line,
.blyrics--translated,
.blyrics--romanized {
  --blyrics-font-family: "My Custom Font", var(--noto-sans-universal), sans-serif;
}
```

### Animations

The renderer times every animation itself, and the visual values are CSS variables.

| Variable                                      | Default Value                     | Description                                                                                  |
| --------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- |
| `--blyrics-loader-transition-duration`        | `0.6s`                            | Duration of loader enter/exit transitions                                                    |
| `--blyrics-loader-transition-easing`          | `cubic-bezier(0.22, 1, 0.36, 1)` | Easing curve for loader enter/exit transitions                                               |
| `--blyrics-scale-transition-duration`         | `0.166s`                          | Duration of lyric line scale enter/exit                                                      |
| `--blyrics-line-enter-transform-from`         | `scale(var(--blyrics-scale))`     | Line enter start transform                                                                   |
| `--blyrics-line-enter-transform-to`           | `scale(var(--blyrics-active-scale))` | Line enter end transform                                                                  |
| `--blyrics-line-exit-transform-from`          | `scale(var(--blyrics-active-scale))` | Line exit start transform                                                                 |
| `--blyrics-line-exit-transform-to`            | `scale(var(--blyrics-scale))`     | Line exit end transform                                                                      |
| `--blyrics-line-enter-easing`                 | `ease`                            | Line enter easing                                                                            |
| `--blyrics-line-exit-easing`                  | `ease`                            | Line exit easing                                                                             |
| `--blyrics-lyric-highlight-fade-in-duration`  | `0.33s`                           | Line-synced highlight fade-in duration; rich-sync word-timed highlights become visible instantly |
| `--blyrics-lyric-highlight-fade-out-duration` | `0.5s`                            | Highlight fade-out duration                                                                  |
| `--blyrics-lyric-highlight-fade-in-easing`    | `ease`                            | Line-synced highlight fade-in easing                                                         |
| `--blyrics-lyric-highlight-fade-out-easing`   | `ease`                            | Highlight fade-out easing                                                                    |
| `--blyrics-highlight-swipe-easing`            | `linear`                          | Rich-sync swipe easing                                                                       |
| `--blyrics-highlight-swipe-start-from`        | `-0.2`                            | Where the swipe's lit edge starts, in widths of the word                                     |
| `--blyrics-highlight-swipe-end-from`          | `-0.1`                            | Not used; the soft edge's width comes from the two `-to` values                              |
| `--blyrics-highlight-swipe-start-to`          | `1.4`                             | Where the swipe's lit edge ends, in widths of the word                                       |
| `--blyrics-highlight-swipe-end-to`            | `1.5`                             | Sets the soft edge's width as `end-to - start-to` (a tenth of the word by default)           |
| `--blyrics-highlight-glow-radius-from`     | `0.8rem`                          | Radius of the glow's halo, a `text-shadow` in `var(--blyrics-glow-color)` that resolves per word; a second halo at 0.4 times this takes over as the glow fades |
| `--blyrics-highlight-glow-radius-to`       | `0`                               | `0` fades the glow out; any other value holds the wide halo on                               |
| `--blyrics-highlight-glow-duration-ratio`     | `1.2`                             | Glow duration multiplier relative to word duration                                           |
| `--blyrics-highlight-glow-min-duration`       | `1.2s`                            | Minimum glow duration                                                                        |
| `--blyrics-highlight-glow-easing`             | `ease`                            | Glow easing                                                                                  |
| `--blyrics-wobble-duration`                   | `1s`                              | Word wobble duration                                                                         |
| `--blyrics-word-wobble-transform-from`        | `scaleX(1)`                       | Word wobble start transform                                                                  |
| `--blyrics-word-wobble-transform-peak`        | `translateX(0.05em) scaleX(1.025)` | Word wobble peak transform                                                                  |
| `--blyrics-word-wobble-transform-settle`      | `translateX(0) scaleX(1)`         | Word wobble settle transform                                                                 |
| `--blyrics-word-wobble-transform-to`          | `scaleX(1)`                       | Word wobble end transform                                                                    |
| `--blyrics-word-wobble-peak-offset`           | `0.125`                           | Word wobble peak keyframe offset                                                             |
| `--blyrics-word-wobble-settle-offset`         | `0.75`                            | Word wobble settle keyframe offset                                                           |
| `--blyrics-word-wobble-easing`                | `ease`                            | Word wobble animation easing                                                                 |
| `--blyrics-word-wobble-peak-easing`           | `ease-in-out`                     | Word wobble peak keyframe easing                                                             |
| `--blyrics-word-wobble-end-easing`            | `ease-out`                        | Word wobble end keyframe easing                                                              |
| `--blyrics-letter-wave-transform`             | `translateY(-0.05em)`             | Letter-wave crest lift (experimental, on by default; disable with `blyrics-letter-wave = false`) |
| `--blyrics-letter-wave-settle`                | `translateY(-0.02em)`             | Resting lift the letter eases back to after the crest                                        |
| `--blyrics-letter-wave-emphasis-scale`        | `1.11`                            | Per-letter scale swell on `data-long-word` words at the crest; `1` disables it               |
| `--blyrics-letter-wave-duration`              | `0.9s`                            | Per-letter float duration                                                                    |
| `--blyrics-letter-wave-rise-easing`           | `ease-in-out`                     | Easing on the rise to the crest                                                              |
| `--blyrics-letter-wave-fall-easing`           | `ease-out`                        | Easing on the settle back to the resting lift                                                |
| `--blyrics-instrumental-fill-fade-duration`   | `150ms`                           | Instrumental note fill opacity duration                                                      |
| `--blyrics-instrumental-fill-fade-easing`     | `ease`                            | Instrumental note fill opacity easing                                                        |
| `--blyrics-instrumental-fill-transform-from`  | `translateY(78%)`                 | Instrumental fill travel start                                                               |
| `--blyrics-instrumental-fill-transform-to`    | `translateY(-4%)`                 | Instrumental fill travel end                                                                 |
| `--blyrics-instrumental-fill-easing`          | `linear`                          | Instrumental fill travel easing                                                              |
| `--blyrics-instrumental-wave-transform-from`  | `scaleY(1.2)`                     | Instrumental wave start transform                                                            |
| `--blyrics-instrumental-wave-transform-to`    | `scaleY(0.0001)`                  | Instrumental wave end transform                                                              |
| `--blyrics-instrumental-wave-easing`          | `ease-in`                         | Instrumental wave easing                                                                     |
| `--blyrics-instrumental-wave-path-high`       | `path("M -4 3 Q 1 2 5 3 ...")`    | Wave surface at the top of its oscillation                                                   |
| `--blyrics-instrumental-wave-path-low`        | `path("M -4 3 Q 1 4 5 3 ...")`    | Wave surface at the bottom of its oscillation                                                |
| `--blyrics-instrumental-wave-oscillation-duration` | `1.25s`                    | Duration of each instrumental wave surface oscillation loop                                   |
| `--blyrics-instrumental-wave-oscillation-easing` | `ease-in-out`                  | Easing for the instrumental wave surface oscillation                                          |
| `--blyrics-line-scroll-relative-index`        | Set while the timings are worked out | Input to the `blyrics-line-scroll-*` duration formulas: the line's distance from the active line, negative above it and positive below |
| `--blyrics-line-scroll-abs-relative-index`    | Set while the timings are worked out | Input to the formulas: absolute value of `--blyrics-line-scroll-relative-index` |
| `--blyrics-line-scroll-side`                  | Set while the timings are worked out | Input to the formulas: `above`, `active`, or `below` |
| `--blyrics-timing-offset`                     | `0.115s`                          | Offsets lyrics highlighting for synced lyrics                                                |
| `--blyrics-richsync-timing-offset`            | `0.150s`                          | Offsets highlighting for richsynced lyrics                                                   |
| `--blyrics-scroll-timing-offset`              | `0.5s`                            | Offsets the scroll time after other timing offsets                                           |

Of the `--blyrics-instrumental-*` variables in this table, the WebGL renderer reads only `--blyrics-instrumental-fill-fade-duration`, `--blyrics-instrumental-fill-fade-easing` and `--blyrics-instrumental-wave-oscillation-duration`; [Instrumental CSS Variables](#instrumental-css-variables) lists the ones it reads.

Animation effect flags use `1`/`0` values:

| Variable | Default Value | Description |
| -------- | ------------- | ----------- |
| `--blyrics-animate-line-scale` | `1` | Enable line scale animation |
| `--blyrics-animate-word-wobble` | `1` | Enable word wobble animation |
| `--blyrics-animate-highlight-swipe` | `1` | Enable rich-sync swipe |
| `--blyrics-animate-highlight-glow` | `1` | Enable highlight glow |
| `--blyrics-animate-highlight-fade` | `1` | Enable animated line-synced highlight fade and highlight fade-out; rich-sync word-timed fade-in is always instant |
| `--blyrics-animate-scroll` | `1` | Enable the smooth scroll glide |
| `--blyrics-animate-decoration-entry` | `1` | Slide in translations and romanizations as they arrive |
| `--blyrics-animate-instrumental` | `1` | Enable instrumental fill travel, wave flattening, and wave oscillation |

With `prefers-reduced-motion: reduce`, the default styles disable line scaling, word wobble, letter waves, instrumental motion and translation and romanization entry. Songwriter credits skip their fade. Smooth scrolling still shows the current position, with the same timing for all lines. The highlight swipe, glow and opacity fades still work.

Scroll smoothing glides each line on the canvas. When the lyrics pane autoscrolls, every line that was or will be in view starts from where it was drawn and glides to its new place, each on its own duration and easing. Glides that overlap add together, so a line still moving from one scroll carries that motion into the next.

The timings come from the `blyrics-line-scroll-*` comment settings (see [the knobs table](#additional-configuration-options-knobs)). Each line has a side:

- **`above`**: a line ahead of the motion. On a downward scroll these are the lines above the active line; on an upward scroll the sides swap, so the timing mirrors the direction.
- **`active`**: the line the scroll is for.
- **`below`**: a line behind the motion.

A side's own setting, such as `blyrics-line-scroll-below-duration`, wins over the shared `blyrics-line-scroll-duration`. A duration can be a `calc()` formula over `--blyrics-line-scroll-abs-relative-index` (how many lines from the active one), `--blyrics-line-scroll-relative-index` (the same, negative above the active line and positive below; it does not swap with the scroll direction) and `--blyrics-line-scroll-side`.

Configure them with comment settings, not `:root` declarations. The renderer works the formulas out once per theme, for each side and each distance up to 32 lines from the active one, and lines further away take the 32nd line's timing. A missing, invalid or nonpositive duration becomes `750ms`.

By default, lines ahead of the motion move a little faster than the active line and lines behind it a little slower, so the lines spread apart and settle. Lines behind get a logarithmic tail plus a small linear term, so farther trailing lines keep finishing later during larger jumps. These are the defaults, written out:

```css
/*
blyrics-line-scroll-duration = calc(
    750ms + log(var(--blyrics-line-scroll-abs-relative-index) + 2, 2.71828) * 80ms +
      (var(--blyrics-line-scroll-abs-relative-index) + 1) * 20ms
  );
blyrics-line-scroll-below-duration = calc(
    750ms + log(var(--blyrics-line-scroll-abs-relative-index) + 2, 2.71828) * 80ms +
      (var(--blyrics-line-scroll-abs-relative-index) + 1) * 20ms
  );
blyrics-line-scroll-above-duration = calc(
    750ms + min(var(--blyrics-line-scroll-abs-relative-index), 6) * 20ms
  );
blyrics-line-scroll-timing-function = var(--blyrics-lyric-scroll-timing-function);
blyrics-line-scroll-start-easing = var(--blyrics-line-scroll-timing-function);
*/
```

To make every line move together instead, give all three the same duration:

```css
/*
blyrics-line-scroll-duration = 750ms;
blyrics-line-scroll-above-duration = 750ms;
blyrics-line-scroll-below-duration = 750ms;
*/
```

By default, [line effects](#line-effects-by-distance-or-time) follow the active line's glide. Give an effect a time step to follow the lyrics independently of the scroll.

The DOM renderer's `translate-y` and `end-easing` settings are not read, and neither are `--blyrics-line-scroll-index`, `--blyrics-line-scroll-active-index`, `--blyrics-line-scroll-delta-px` and `--blyrics-line-scroll-distance-px`. A `translate` or `transform` a theme sets on a line does not show.

### Layout

| Variable                                | Default Value | Description                                                                                    |
| --------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| `--blyrics-padding`                     | `2rem`        | Standard padding                                                                               |
| `--blyrics-margin`                      | `2rem`        | Standard margin                                                                                |
| `--blyrics-border-radius`               | `1000rem`     | Standard border radius                                                                         |
| `--blyrics-padding-top`                 | (dynamic)     | Extra top padding for always-scrollable lyrics (calculated automatically)                      |
| `--blyrics-padding-bottom`              | (dynamic)     | Extra bottom padding for always-scrollable lyrics (calculated automatically)                   |
| `--blyrics-panel-size `                 | `50%`         | Size of lyrics panel (not fullscreen, audio only)                                              |
| `--blyrics-video-panel-size`            | `30%`         | Size of lyrics panel (not fullscreen, video mode)                                              |
| `--blyrics-fullscreen-panel-size`       | `66%`         | Size of lyrics panel (fullscreen, audio only)                                                  |
| `--blyrics-fullscreen-video-panel-size` | `25%`         | Size of lyrics panel (fullscreen, video mode)                                                  |
| `--blyrics-album-art-size`              | `400px`       | Maximum album art width (audio only)                                                           |

### Effects

| Variable                        | Default Value | Description                                                       |
| ------------------------------- | ------------- | ----------------------------------------------------------------- |
| `--blyrics-blur-amount`         | `30px`        | Amount of blur applied to elements for visual effects             |
| `--blyrics-scale`               | `0.95`        | Scale factor applied to inactive elements                         |
| `--blyrics-active-scale`        | `1`           | Scale factor applied to active elements                           |
| `--blyrics-error-opacity`       | `0.33`        | Opacity value used for error messages                             |
| `--blyrics-background-blur`     | `100px`       | Amount of blur applied to background elements for depth           |
| `--blyrics-background-saturate` | `2`           | Saturation multiplier for background elements to enhance vibrancy |

#### Fading the edges of the lyrics panel

Set `--blyrics-fade` on `.blyrics-container` to fade both edges of the canvas. Override either edge with `--blyrics-fade-top` or `--blyrics-fade-bottom`. Each takes a length such as `40px` or a percentage of the view height. Both default to `0`.

```css
.blyrics-container {
  --blyrics-fade: 8%;
  --blyrics-fade-bottom: 48px;
}
```

This fades the top 8% and the bottom 48px. If you used `mask-image` only to fade the lyrics, remove that mask so the browser doesn't have to apply a second fade to the whole view.

### Lyric Transition Properties

| Variable                                 | Default Value                    | Description                                     |
| ---------------------------------------- | -------------------------------- | ----------------------------------------------- |
| `--blyrics-lyric-scroll-timing-function` | `cubic-bezier(0.86, 0, 0.2, 1)`  | Timing function for scrolling lyric transitions |

`--blyrics-lyric-scroll-duration` and its `--blyrics-lyric-transition-duration` alias have been removed, along with the old container transform transition. Use the line-scroll duration knobs to control visual motion; early-consider is independent of animation duration. Replace any explicit references to the removed variables with a duration or your own custom property. If a line duration is missing, invalid or resolves to a nonpositive value, the engine uses an internal `750ms` fallback.

### Gradient Stops

```css
--blyrics-gradient-stops:
  transparent 0%, rgba(0, 0, 0, 0.013) 8.1%,
  rgba(0, 0, 0, 0.049) 15.5%, rgba(0, 0, 0, 0.104) 22.5%,
  rgba(0, 0, 0, 0.175) 29%, rgba(0, 0, 0, 0.259) 35.3%,
  rgba(0, 0, 0, 0.352) 41.2%, rgba(0, 0, 0, 0.45) 47.1%,
  rgba(0, 0, 0, 0.55) 52.9%, rgba(0, 0, 0, 0.648) 58.8%,
  rgba(0, 0, 0, 0.741) 64.7%, rgba(0, 0, 0, 0.825) 71%,
  rgba(0, 0, 0, 0.896) 77.5%, rgba(0, 0, 0, 0.951) 84.5%,
  rgba(0, 0, 0, 0.987) 91.9%, #000 100%;
```

This variable defines a sophisticated gradient used for creating smooth visual transitions in fullscreen mode.

### Additional Configuration Options (Knobs)

Knobs are tweakable parameters that can be configured by creating special comments in your themes.
Inside any comment, anywhere in your theme, you can set the value of special keys using the syntax:

```
<key>=<value>;
```

An example may look something like this:

```css
/*
blyrics-disable-richsync = false;
blyrics-line-synced-animation-delay = 50; (in ms)
blyrics-debug-renderer=false;
blyrics-debug-animation-timing=false;
blyrics-target-scroll-pos-ratio = 0.37;
blyrics-swipe-lead-ratio = 0.1;
blyrics-swipe-duration-ratio = 1.6;
*/
```

If a value isn't specified, default is used.

The following options are avalible:

| Key                                   | Default Value | Description                                                                                                                                |
| ------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `blyrics-disable-richsync`            | `false`       | Set to `true` to render richsynced lyrics through the line-synced path instead, including zero-duration `.blyrics-line-synced-word` spans and line-synced fade-in. |
| `blyrics-line-synced-animation-delay` | `50`          | For non-richsynced lyrics, this value controls the delay each word gets when highlighting (in ms).                                         |
| `blyrics-lyric-ending-threshold-s`    | `0.5`         | Controls the time (in seconds) before a lyric line is finished that we consider it completed for scrolling purposes.                       |
| `blyrics-early-scroll-consider-s`    | `0.54` | Controls how far into the future (in seconds) we should look for lines to group together for scrolling purposes.                           |
| `blyrics-debug-renderer`              | `false`       | Set to `true` to enable the debug renderer.                                                                                                |
| `blyrics-debug-animation-timing`      | `false`       | Set to `true` to log WAAPI lyric animation timing samples, learned offsets, and timing cleanup events.                                    |
| `blyrics-target-scroll-pos-ratio`     | `0.37`        | Position on the screen lyrics should be at. 0.5 means the selected lyric will be in the middle of the screen, 0 means top, 1 means bottom. |
| `blyrics-swipe-lead-ratio`            | `0.1`         | Rich-sync swipe starts this fraction of word duration before the word time.                                                                |
| `blyrics-swipe-duration-ratio`        | `1.6`         | Rich-sync swipe lasts this multiple of word duration.                                                                                      |
| `blyrics-long-word-threshold`         | `1500`        | Duration threshold (in ms) above which words get `data-long-word="true"`. Useful for glow effects on held notes.                           |
| `blyrics-long-word-wrap-threshold`    | `10`          | Characters per break point in long words. A word longer than twice this gets `.blyrics-word-group-long` and can wrap inside itself. See [Long Words](#long-words). Reloads lyrics. |
| `blyrics-letter-wave`                 | `true`        | Experimental, on by default. Split every word into per-letter spans and float each letter up as it is sung, layered on top of the word wobble. Tune with the `--blyrics-letter-wave-*` variables; words past `blyrics-long-word-threshold` also get a per-letter scale swell. Disable with `blyrics-letter-wave = false`. |
| `blyrics-hide-instrumental-only`      | `false`       | Treat "[Instrumental Only]" as no lyrics (enables fullscreen effect).                                                                      |
| `blyrics-hide-credits`                | `false`       | Set to `true` to never build the songwriter credits line. See [Songwriter Credits](#songwriter-credits).                                  |
| `blyrics-passive-scroll-enabled`          | `true`    | Enable/disable unsynced lyrics auto-scroll entirely. Overrides the user setting when set to `false`.                                       |
| `blyrics-passive-scroll-seconds-per-line` | `3.5`     | For unsynced lyrics auto-scroll: seconds spent scrolling per lyric line. Controls overall scroll speed.                                    |
| `blyrics-passive-scroll-bottom-pause-s`   | `1.5`     | For unsynced lyrics auto-scroll: seconds to pause at the bottom before scrolling back to top.                                              |
| `blyrics-passive-scroll-reset-duration-s` | `0.6`     | For unsynced lyrics auto-scroll: seconds for the scroll-back-to-top animation.                                                             |
| `blyrics-passive-scroll-top-pause-s`      | `0.8`     | For unsynced lyrics auto-scroll: seconds to pause at the top before scrolling down again.                                                  |
| `blyrics-line-scroll-duration`            | `calc(750ms + log(var(--blyrics-line-scroll-abs-relative-index) + 2, 2.71828) * 80ms + (var(--blyrics-line-scroll-abs-relative-index) + 1) * 20ms)` | Each line's glide duration, shared by every side. See [the line-scroll glide](#animations). |
| `blyrics-line-scroll-above-duration`      | `calc(750ms + min(var(--blyrics-line-scroll-abs-relative-index), 6) * 20ms)` | Duration for lines ahead of the motion.                                                                   |
| `blyrics-line-scroll-active-duration`     | Inherits line-scroll duration | Duration for the active line.                                                                                        |
| `blyrics-line-scroll-below-duration`      | Same formula as `blyrics-line-scroll-duration` | Duration for lines behind the motion.                                                                    |
| `blyrics-line-scroll-timing-function`     | `var(--blyrics-lyric-scroll-timing-function)` | Shared line-scroll easing.                                                                            |
| `blyrics-line-scroll-start-easing`        | `var(--blyrics-line-scroll-timing-function)` | The glide's easing.                                                                  |
| `blyrics-line-scroll-above-start-easing`  | Inherits shared start easing | Easing for lines ahead of the motion.                                                 |
| `blyrics-line-scroll-active-start-easing` | Inherits shared start easing | Easing for the active line.                                                              |
| `blyrics-line-scroll-below-start-easing`  | Inherits shared start easing | Easing for lines behind the motion.                                                 |

The side versions are ignored under reduced motion. The DOM renderer's `blyrics-line-scroll-end-easing`, `blyrics-line-scroll-translate-y-start` and `blyrics-line-scroll-translate-y-end` settings, and their side versions, are not read.

`blyrics-early-scroll-consider-s` is an independent lookahead in seconds. When a lyric triggers an autoscroll, nearby upcoming lines within this window participate in choosing the target. Entering the window alone does not trigger a scroll. Lines included in that scroll do not trigger another scroll when their own scroll time arrives. Seeking and resuming autoscroll can still reposition the viewport.

The scroll gate and `blyrics-queue-scroll-ms` have been removed; the old queue knob has no effect. There is no timing equation to balance against animation duration.

#### Scoping the scroll position to one view

Use `when fullscreen { scroll { target: 0.32; } }` inside `@lyrics` to move the lyrics when the player enters fullscreen. Leaving fullscreen restores the windowed position.

A plain comment sets the default for all views. To give Picture-in-Picture its own position, set `--blyrics-target-scroll-pos-ratio` on its `.blyrics-container`. The renderer reads this variable during layout and gives it precedence over the `blyrics-target-scroll-pos-ratio` comment. Use a number between `0` and `1`. The renderer clamps values outside this range and falls back to the comment for nonnumeric values, including percentages.

This keeps lyrics centered everywhere except the Picture-in-Picture window:

```css
/* blyrics-target-scroll-pos-ratio = 0.5; */
.blyrics-pip-shell .blyrics-container {
  --blyrics-target-scroll-pos-ratio: 0.37;
}
```

The Picture-in-Picture window also defaults `--blyrics-scroll-timing-offset` to `0s`, so a line stays put until its last syllable ends instead of moving up half a second early inside the short window. A value set on `:root` doesn't reach it; to change it, set the variable on the same selector:

```css
.blyrics-pip-shell .blyrics-container {
  --blyrics-scroll-timing-offset: 0.2s;
}
```

#### Switching lyrics in the Picture-in-Picture window

When the Picture-in-Picture window gets a new set of lyrics (a new song, or a different source picked from the lyrics dock), the old lines fade out and the lines on screen rise into place one after another. Switching source within the same song keeps the old lyrics up, dimmed, while the next ones load, and the loader only appears if they take longer than 250ms. While they wait, the old lyrics have `data-held` on `.blyrics-pip-scroller`, so you can change how far they dim:

```css
.blyrics-pip-scroller[data-held] {
  opacity: 0.5;
}
```

The lines fading out are a short-lived copy marked `.blyrics-pip-lyrics__exit`, and `.blyrics-pip-lyrics` has `data-revealing` while lines are still rising. Each rising line ends at the opacity your theme gives it, and the blur is added on top of its own `filter`, so lines you dim or blur keep that look when the rise ends. With reduced motion on, both steps become a short fade. None of this applies to the side panel or fullscreen.

You can retune the motion with these variables on `.blyrics-pip-lyrics`. They're read when a swap starts, so changing them mid-swap does nothing until the next one:

| Variable | Default | What it does |
|----------|---------|--------------|
| `--blyrics-pip-lyrics-hold-delay` | `250ms` | How long old lyrics stay up, dimmed, before the loader replaces them |
| `--blyrics-pip-lyrics-exit-duration` | `200ms` | Fade-out of the old lines (and fade-in of the loader) |
| `--blyrics-pip-lyrics-reveal-duration` | `500ms` | How long each line takes to rise |
| `--blyrics-pip-lyrics-reveal-delay` | `120ms` | Wait before the first line starts rising |
| `--blyrics-pip-lyrics-reveal-stagger` | `40ms` | Gap between one line and the next |
| `--blyrics-pip-lyrics-reveal-lines` | All on screen | Most lines that rise; the rest appear at once. `0` turns the rise off |
| `--blyrics-pip-lyrics-reveal-distance` | `12px` | How far below its place a line starts |
| `--blyrics-pip-lyrics-reveal-blur` | `3px` | Blur a line starts with |
| `--blyrics-pip-lyrics-reveal-easing` | `cubic-bezier(0.22, 1, 0.36, 1)` | Easing for the rise |

```css
.blyrics-pip-lyrics {
  --blyrics-pip-lyrics-reveal-stagger: 70ms;
  --blyrics-pip-lyrics-reveal-blur: 0px;
}
```

Tip: Pay attention to the units of the values; Some values are in *seconds* (s), while others are in *milliseconds* (ms).

### Dynamic Properties

The renderer times every lyric effect itself, so it publishes no per-line or per-word variables. The DOM renderer's `--blyrics-duration`, the duration of the current lyric line, is not set.

To learn more about CSS custom properties, check out the [MDN Web Docs on Using CSS custom properties](https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties).

## 4. Styling the Main Lyrics Container

The main container for the lyrics is styled using the `.blyrics-container` class:

```css
.blyrics-container {
  font-family: var(--blyrics-font-family, var(--blyrics-default-font-family));
  font-size: var(--blyrics-font-size);
  font-weight: var(--blyrics-font-weight);
  isolation: isolate;
  line-height: var(--blyrics-line-height);
  position: relative !important;
  z-index: 1;
  padding-top: 2rem;
  padding-bottom: calc(var(--blyrics-padding-bottom));
}
```

This sets the overall appearance of the lyrics container, including typography, positioning, and scroll behavior. The `isolation: isolate` property creates a new stacking context to prevent z-index issues with other page elements. Autoscroll updates the viewport position, and the renderer smooths the movement by gliding each line on the canvas (see [Animations](#animations)).

### Container Data Attributes

The `.blyrics-container` element has two data attributes that indicate its current state:

| Attribute             | Values                             | Description                                                |
| --------------------- | ---------------------------------- | ---------------------------------------------------------- |
| `data-sync`           | `"richsync"`, `"synced"`, `"none"` | Indicates the synchronization type of the current lyrics   |
| `data-loader-visible` | `"true"`, `"false"`                | Indicates whether the loading spinner is currently visible |
| `data-credits-focused` | present or absent                 | Present while the songwriter credits hold the scroll focus |

#### Sync Type Styling

Use `data-sync` to style lyrics differently based on their synchronization level:

```css
/* Lyrics with no timing information */
.blyrics-container[data-sync="none"] > div {
  opacity: 1;
  filter: none;
}

/* Standard synced lyrics (line-level timing) */
.blyrics-container[data-sync="synced"] > div {
  /* your synced styles */
}

/* Rich-synced lyrics (word-level timing) */
.blyrics-container[data-sync="richsync"] > div {
  /* your richsync styles */
}
```

**Note:** When lyrics are first loading, they may temporarily appear with `data-sync="none"` before transitioning to `"synced"` or `"richsync"`. Ensure your theme handles this transition smoothly.

#### Loader Visibility Styling

Use `data-loader-visible` to adjust styles when the loader is active:

```css
/* Hide or adjust lyrics container when loader is visible */
.blyrics-container[data-loader-visible="true"] {
  /* your styles during loading */
}

/* Normal display when loader is hidden */
.blyrics-container[data-loader-visible="false"] {
  /* your normal styles */
}
```

## 5. Styling Individual Lyric Lines

> [!NOTE]
> With the WebGL renderer, the selectors in this section scope variables and layout. Paint on these elements (`opacity`, `filter`, `transform` and so on) does not show, and state classes such as `.blyrics--active` are never set; see the note in [section 1](#1-introduction-to-css-and-better-lyrics).

Lyric lines are laid out as normal block and inline text in a hidden copy of the lyrics, so the browser wraps them at natural whitespace, and the renderer draws that layout on a canvas. Timed words are still spans, so selectors can scope variables to single words, but the renderer times every effect itself.

### Base Structure

The lyrics use a hierarchical structure with specific class names:

- `.blyrics-container` - The main container for all lyrics
- `.blyrics--line` - Each lyric line (a `<div>`)
- `.blyrics-line-main` - Main lyric text row inside a line
- `.blyrics-background-line` - Background vocal row, shown below the main row when background vocals are present
- `.blyrics-bidi-run` - Inline text-flow wrapper that lets the browser apply native bidi ordering across timed word spans
- `.blyrics-bidi-sensitive` - Applied to lyric text rows that contain RTL script; changes word wrappers to inline text flow for correct browser bidi and wrapping
- `.blyrics-word-group` - Word group; syllable-synced parts for one word stay together. It is `inline-block` for LTR-only rows and `display: contents` inside `.blyrics-bidi-sensitive`
- `.blyrics-word-group-long` - Added to a `.blyrics-word-group` whose word is longer than twice `blyrics-long-word-wrap-threshold`. The group and its `.blyrics--word` spans become `display: inline` so the word can wrap. See [Long Words](#long-words)
- `.blyrics--word` / `.blyrics-word-highlight` - Each timed word (a `<span>` with both classes). Scope per-word variables such as `--blyrics-glow-color` here
- `.blyrics--letter` - A letter, when the letter wave splits a word
- `.blyrics-background-lyric` - Background vocal word group or timed word

The DOM renderer's highlight copy (`.blyrics-highlight-run`), its `.blyrics-sweep-*` elements and `.blyrics-line-synced-word` are not built.

Example:

```html
<div class="blyrics--line" data-agent="v1" data-line-number="4" dir="auto" lang="en">
  <div class="blyrics-line-main" dir="auto">
    <span class="blyrics-bidi-run" dir="auto">
      <span class="blyrics-word-group" dir="auto">
        <span class="blyrics--word blyrics-word-highlight" dir="auto">Hello</span>
      </span>
      <span class="blyrics-word-group" dir="auto">
        <span class="blyrics--word blyrics-word-highlight" dir="auto" data-long-word="true">world</span>
      </span>
    </span>
  </div>
  <div class="blyrics-background-line" dir="auto">
    <span class="blyrics-bidi-run" dir="auto">
      <span class="blyrics-word-group blyrics-background-lyric">...</span>
    </span>
  </div>
  <div class="blyrics--romanized blyrics-content-line">...</div>
  <div class="blyrics--translated blyrics-content-line">...</div>
</div>
```

### Base Styling for Each Lyric

```css
.blyrics-container > div {
  cursor: pointer;
  padding: var(--blyrics-padding) 0.25em !important;
}

.blyrics--line {
  unicode-bidi: plaintext;
  white-space: normal;
}

.blyrics-line-main,
.blyrics-background-line {
  display: block;
  text-align: inherit;
  unicode-bidi: plaintext;
  white-space: normal;
}

.blyrics-word-group {
  display: inline-block;
  white-space: nowrap;
}

.blyrics-bidi-sensitive .blyrics-word-group {
  display: contents;
}

.blyrics-bidi-sensitive .blyrics--word {
  display: inline;
}
```

- **Scale**: Lines other than the sung one are drawn at `--blyrics-scale`, and the sung one at `--blyrics-active-scale`. Each line scales about the side its `text-align` puts it on, so `transform` and `transform-origin` on lines are not needed and are not read
- **Padding**: `var(--blyrics-padding) 0.25em !important` by default, as before, so replace it with an `!important` rule of your own. Margins on lines, and padding and margins on translations, apply as written
- **Text Layout**: Uses normal inline text flow, not flexbox or CSS `order`
- **Word Grouping**: Syllable-synced parts inside a word stay in one `.blyrics-word-group`. In LTR-only rows it is an unbreakable inline box; in RTL-sensitive rows it becomes `display: contents` so browser bidi can order and wrap the line correctly. Long words are the exception, see [Long Words](#long-words)
- **Background Vocals**: Primary lyric background vocals are moved to `.blyrics-background-line`; timed romanization does not split background parts onto a separate line

### Styling the Sung Line

The renderer never sets `.blyrics--active`, `.blyrics--animating` or `.blyrics--paused`, so rules keyed off them do nothing. It gives the sung line the default cursor and the other lines the pointer by itself, and it draws the sung line's look from variables:

| What a rule did | Use instead |
| --------------- | ----------- |
| Scaled the sung line up, or the others down | `--blyrics-active-scale` for the sung line, `--blyrics-scale` for the rest or `--blyrics-line-scale` for a gradual change |
| Gave the sung line a glow or shadow | `--blyrics-active-text-shadow` |
| Put a box behind the sung line | `--blyrics-line-active-bg-color` and `--blyrics-line-active-border-color` |
| Brightened the sung line's translation or romanization | `--blyrics-translated-active-color` and `--blyrics-romanized-active-color` |
| Dimmed or blurred the other lines, with `:not(.blyrics--active)` or sibling chains such as `.blyrics--active + div` | The distance lists: `--blyrics-line-opacity`, `--blyrics-line-blur`, `--blyrics-line-saturate` and `--blyrics-line-brightness`, with `-before` and `-after` versions for one side |
| Dimmed words already sung (`[data-word-state="past"]`) | `--blyrics-word-past-opacity` |
| Held words lower until they are sung (`[data-word-state="upcoming"]`) | `--blyrics-word-rest-transform` |
| Changed a line under the mouse (`:hover`) | The hover set, `--blyrics-line-hover-*` |

```css
.blyrics-container {
  /* the sung line at full strength, then fading and blurring 1, 2, 3… lines away */
  --blyrics-line-opacity: 1 0.6 0.35 0.2;
  --blyrics-line-blur: 0 1px 2px 3px;
}

.blyrics--line {
  --blyrics-active-scale: 1.02;
  --blyrics-active-text-shadow: 0 0 1rem rgb(255 255 255 / 0.4);
  --blyrics-line-active-bg-color: rgb(255 255 255 / 0.08);
  border-radius: 1rem;
}

.blyrics--translated {
  --blyrics-translated-active-color: rgb(255 255 255 / 0.85);
}
```

The sung box, shadow and translation colours ease in and out over the line's scale transition (`--blyrics-scale-transition-duration`), and the hovered look wins over them while the pointer is on the line. The sung box and translation colours are unset by default, which keeps the sung line as it is at rest.

### Line Effects by Distance or Time

In the scrolling view, a synced line can come into focus as its first word approaches. For example, this theme sharpens each line over the two seconds before it starts, then dims it by line once it's over.

```css
.blyrics-container {
  --blyrics-line-effects-step: 1s;
  --blyrics-line-blur-after: 0 2px 4px;
  --blyrics-line-scale-after: 1 0.96 0.93;
  --blyrics-line-opacity-before: 1 0.4;
  --blyrics-line-opacity-before-step: none;
}
```

Two seconds out, the line has a 4px blur. One second out it has a 2px blur. At the first word it's sharp. Seeking jumps straight to the new values and pausing holds them. The `none` override keeps the dimming tied to scrolling.

Set these lists on `.blyrics-container`. A list applies to both sides unless you add `-after` for upcoming lines or `-before` for past lines. The first value is for the sung line. The renderer interpolates between entries and holds the last value beyond the list.

| List | Values |
| --- | --- |
| `--blyrics-line-opacity` | Opacity from `0` to `1` |
| `--blyrics-line-blur` | Blur radius in `px` or `rem` |
| `--blyrics-line-saturate` and `--blyrics-line-brightness` | Multipliers, with `1` unchanged |
| `--blyrics-line-scale` | Resting scale in place of `--blyrics-scale`. The sung line still grows to `--blyrics-active-scale`. With `--blyrics-animate-line-scale: 0` all lines stay at the base scale. |

**Choose a step.** The default counts lines. Each step follows the active line's scroll duration and easing. Autoscroll can move ahead of the audio, but a line keeps its sung appearance through the end of its words and any gap before the next line. Overlapping vocals can therefore stay in focus together.

- A positive duration such as `1s` or `500ms` counts song time. An `-after` list counts down to the line's start. A `-before` list starts counting at the later of the next line's start and 50ms after this line ends. For example, if a line ends at 5s and the next starts at 10s, the fade begins at 10s. For the last line, counting starts 50ms after it ends.
- `lines 1s` uses whichever measure puts the line closer to being sung. For example, the next line can begin to sharpen in its final second even before the page scrolls.
- `none` or `lines` restores line counting for a list that would otherwise use time.

**Choose an easing.** Values interpolate linearly by default. Use an easing keyword, `cubic-bezier()` or `linear()` to shape each interval. On the upcoming side the effect moves toward the first value, and on the past side it moves away.

The renderer checks the following scopes in order. It takes the first valid step and the first nonempty easing. An unrecognised easing resolves to `ease` and stops the search. With no easing set, the default is `linear`.

| Scope | Step | Easing |
| --- | --- | --- |
| One side of one effect | `--blyrics-line-blur-after-step` | `--blyrics-line-blur-after-easing` |
| Both sides of that effect | `--blyrics-line-blur-step` | `--blyrics-line-blur-easing` |
| All lists | `--blyrics-line-effects-step` | `--blyrics-line-effects-easing` |

Replace `blur` with any effect above. These effects ease off during manual scrolling. Karaoke stage mode uses its own layout and motion.

### Styling Each Word

Every word uses the `.blyrics--word` class. The renderer draws each word itself:

- **Color**: A word is drawn in `--blyrics-lyric-inactive-color`, lit with `--blyrics-lyric-active-color`, and glows in `--blyrics-glow-color`. All three resolve per word, so set them on word selectors such as `[data-long-word]`. A `color` rule on a word is not read
- **Wrapped Words**: A word past the wrap threshold carries `<wbr>` break points, so it wraps inside itself
- **Line-Synced Words**: Words of line-synced lyrics skip the rich-sync swipe and fade in one after another, `blyrics-line-synced-animation-delay` apart
- **RTL-Sensitive Words**: Rows containing RTL script use `.blyrics-bidi-sensitive`; their `.blyrics--word` spans compute to `display: inline` and their `.blyrics-word-group` wrappers compute to `display: contents`

#### Long Words

A word longer than twice `blyrics-long-word-wrap-threshold` (default `10`, so anything over 20 characters, like `Oh-oh-oh-oh-oh-oh-oh-oh`) gets `.blyrics-word-group-long` on its group. The group and its `.blyrics--word` spans switch to `display: inline`, and the engine puts a `<wbr>` break point every `blyrics-long-word-wrap-threshold` characters, so the word wraps instead of running off the line.

A long word does not wobble, because it can break across lines. To bring the wobble back, raise the threshold so no word counts as long. Every group stays an unbreakable `inline-block`, and a word wider than the lyrics panel will overflow instead of wrapping:

```css
/* blyrics-long-word-wrap-threshold = 1000; */
```

The renderer sets the display of words itself, so making the syllables of a long word `inline-block` again does not bring the wobble back.

#### Word Data Attributes

Each word span has the following data attribute:

| Attribute        | Description                                                                 |
| ---------------- | --------------------------------------------------------------------------- |
| `data-long-word`  | Present (with value `"true"`) when word duration exceeds the threshold      |

The DOM renderer's `data-time`, `data-duration`, `data-content` and `data-word-state` are not set.

#### Targeting Long Words

Words with duration exceeding `blyrics-long-word-threshold` (default: 1500ms) get `data-long-word="true"`. This is useful for adding glow effects to held/sustained notes:

```css
/* Set the threshold (in ms) */
/* blyrics-long-word-threshold = 1500; */

/* Add glow effect to long words */
.blyrics-word-highlight[data-long-word] {
  --blyrics-glow-color: color(display-p3 1 1 1 / 1);
}
```

`--blyrics-glow-color` resolves per word, so different long words can glow different colors. A glow colour set on the word's `::after`, where the DOM renderer drew the glow, is read too, so `.blyrics--word[data-long-word]::after { --blyrics-glow-color: … }` from an older theme still keeps the glow to held words.

Changing the threshold triggers a lyric reload automatically.

#### Styling by Word State

The renderer does not set `data-word-state`, and styles on single words do not show, so a per-word karaoke effect is built from variables instead. Each word goes from `--blyrics-lyric-inactive-color` to `--blyrics-lyric-active-color` as the swipe crosses it, and `--blyrics-animate-highlight-swipe: 0` makes whole words switch at once rather than sweeping. Two more variables cover the usual states:

```css
.blyrics--word {
  /* words already sung dim while their line is still sung */
  --blyrics-word-past-opacity: 0.7;
  /* words still to come wait lower, and rise as they are sung */
  --blyrics-word-rest-transform: translateY(3px);
}
```

Both are read per word, so selectors scope them.

### Applying the Wobble Animation

The renderer draws the wobble itself, from keyframe values in CSS variables:

```css
:root {
  --blyrics-wobble-duration: 1s;
  --blyrics-word-wobble-transform-from: scaleX(1);
  --blyrics-word-wobble-transform-peak: translateX(0.05em) scaleX(1.025);
  --blyrics-word-wobble-transform-settle: translateX(0) scaleX(1);
  --blyrics-word-wobble-transform-to: scaleX(1);
}
```

Use `--blyrics-animate-word-wobble: 0` to disable the wobble effect. The transforms take translations and scales; rotations and skews are ignored.

> **RTL note:** The renderer moves each word itself rather than through a CSS transform on the span, so the wobble works on rows that contain RTL script too. Only long words (`.blyrics-word-group-long`) stay still.

### Implementing the Swipe (Karaoke) Transition

#### The highlight sweep

The renderer draws the swipe on the canvas: a soft edge crosses each word, mixing its inactive and lit colours, and the glow is a blur of the letters behind the edge. There are no sweep elements to style. To shape it:

- **Color**: the swept text is `--blyrics-lyric-active-color`, and the glow is `--blyrics-glow-color`. Both resolve per word, so they can be set on `.blyrics-word-highlight` selectors such as `[data-long-word]`.
- **Edge**: `--blyrics-highlight-swipe-start-from` and `--blyrics-highlight-swipe-start-to` set where the lit edge starts and ends, in widths of the word, and `--blyrics-highlight-swipe-end-to` minus `--blyrics-highlight-swipe-start-to` sets how wide the soft edge is. The edge is fixed, so it does not grow or shrink during the swipe.
- **Glow**: `--blyrics-highlight-glow-radius-from` sets the halo radius. Each word's or letter's glow starts when the edge reaches it.

Earlier versions animated `--lyric-transition-amount-start` and `--lyric-transition-amount-end` behind a `background-clip: text` gradient; those are gone, so a theme that drew its own sweep from them no longer moves. Rich-synced words light instantly at the word start time; they do not fade in. Line-synced words skip the swipe and fade in fully lit, word by word.

#### Timing Model

The renderer times the swipe and glow:

- Rich-sync swipe starts at `wordStart - blyrics-swipe-lead-ratio * wordDuration`
- Rich-sync swipe duration is `blyrics-swipe-duration-ratio * wordDuration`
- With the default ratios, the swipe reaches the end of the word at `wordStart + wordDuration`; the remaining `0.5 * wordDuration` is the tail moving past the word
- Rich-sync word-timed opacity becomes visible instantly at `wordStart`; `--blyrics-lyric-highlight-fade-in-duration` is not used for rich-sync fade-in
- Line-synced opacity fade-in starts at its generated word time and uses `--blyrics-lyric-highlight-fade-in-duration`
- Glow starts when the swipe's edge reaches each word or letter (at `wordStart` for line-synced words) and lasts `max(wordDuration * --blyrics-highlight-glow-duration-ratio, --blyrics-highlight-glow-min-duration)`
- Fade-out uses `--blyrics-lyric-highlight-fade-out-duration`
- `--blyrics-animate-highlight-swipe: 0` keeps rich-sync timing but makes each word fully highlighted instantly at `wordStart` instead of moving the edge


## 6. Creating Animation Effects

> [!NOTE]
> With the WebGL renderer, keyframes and transitions on lyric elements do not run. Shape the built-in effects with their variables (`--blyrics-word-wobble-transform-*`, `--blyrics-letter-wave-*`, `--blyrics-highlight-*`, `--blyrics-scale-transition-duration`, the `blyrics-line-scroll-*` settings), and see [Styling the Sung Line](#styling-the-sung-line) for what replaces state-based effects.

The renderer draws every lyric effect itself: the line scale, the word wobble and letter wave, the swipe and glow, the instrumental icon and the scroll glide. Each takes its values from CSS variables, so a theme changes the motion without writing keyframes. The wobble, for example, is a keyframe set written as variables:

```css
:root {
  --blyrics-word-wobble-transform-from: scaleX(1);
  --blyrics-word-wobble-transform-peak: translateX(0.05em) scaleX(1.025);
  --blyrics-word-wobble-peak-offset: 0.125;
  --blyrics-word-wobble-peak-easing: ease-in-out;
  --blyrics-word-wobble-transform-settle: translateX(0) scaleX(1);
  --blyrics-word-wobble-settle-offset: 0.75;
  --blyrics-word-wobble-transform-to: scaleX(1);
}
```

Keyframes still run everywhere outside the lyrics, which are ordinary page elements. The loader uses two:

```css
@keyframes blyrics-spin {
  0% {
    transform: translateY(-50%) rotate(0deg);
  }
  to {
    transform: translateY(-50%) rotate(1turn);
  }
}

@keyframes blyrics-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
```

These animations create:
- **blyrics-spin**: Rotating animation for the loading spinner
- **blyrics-shimmer**: Shimmer animation for loading text

Theme authors should prefer CSS variables and stable structural selectors. Every easing variable also takes `linear()`, so spring curves can be written directly. Effects that have no variable, such as custom keyframes on lines or rotated text, are not possible yet; ask in the [Better Lyrics Discord](https://discord.gg/UsHE3d5fWF) so they can be added to the renderer.

## 7. Modifying YouTube Music's Layout

The `ytmusic/` directory contains extensive modifications to YouTube Music™'s interface to create a more immersive lyrics experience.

### Background and Transparency Effects

```css
ytmusic-player-page:before {
  background: var(--blyrics-background-img);
  background-position: 50% !important;
  background-repeat: no-repeat;
  background-size: cover;
  bottom: 0;
  content: "";
  filter: saturate(var(--blyrics-background-saturate)) brightness(25%) blur(var(--blyrics-background-blur));
  left: 0;
  position: absolute;
  right: 0;
  top: 0;
  transform: scale(1.2);
  z-index: -100;
}
```

This creates a blurred, saturated background image from the album artwork.

### Player Bar Styling

```css
ytmusic-player-bar,
#player-bar-background {
  backdrop-filter: blur(var(--blyrics-blur-amount));
}
```

Applies a blur effect to the player bar for a modern glass-like appearance.

### Side Panel Adjustments

```css
#side-panel {
  min-width: 33em;
}
```

Ensures the lyrics panel has adequate space for comfortable reading. The `33em` width provides consistent sizing regardless of viewport.

## 8. Handling Loading and Errors

### Loading Spinner

```css
#blyrics-loader {
  align-items: center;
  display: flex !important;
  gap: 1rem;
  height: 100%;
  justify-content: center;
  opacity: 1;
  position: relative;
  transition: height 0.2s, opacity 0.2s;
}

#blyrics-loader:before {
  animation: blyrics-spin 1s linear infinite;
  background: url(https://betterlyrics.org/icon-512.png);
  background-position: 50%;
  background-size: cover;
  content: "";
  display: block;
  height: 3rem;
  margin-top: 3rem;
  width: 3rem;
}

#blyrics-loader:after {
  background: linear-gradient(
        110deg,
        color-mix(in srgb, var(--blyrics-ui-text-color) 50%, transparent) 30%,
        var(--blyrics-ui-text-color) 50%,
        color-mix(in srgb, var(--blyrics-ui-text-color) 50%, transparent) 70%
    );
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  content: "Better Lyrics is searching for lyrics...";
  font-family: var(--blyrics-font-family, var(--blyrics-default-font-family));
  font-size: 2rem;
  font-weight: 700;
  isolation: isolate;
  line-height: 1.5;
  white-space: pre;
  z-index: 1;
}
```

Creates an animated loading state with the Better Lyrics icon and descriptive text.

### Loader State Attributes

The loader supports several attributes for different states:

```css
#blyrics-loader[active] { /* Loader is visible and active */ }
#blyrics-loader:not([active]) {
  height: 0;
  opacity: 0;
}

#blyrics-loader[small-loader][active] {
  padding-top: 5rem;
  height: 5rem;
}

#blyrics-loader[small-loader]:after {
  content: "Still searching for synced lyrics...";
}

#blyrics-loader[no-sync-available]:after {
  content: "Better Lyrics could not find synced lyrics";
}
```

| Attribute             | Description                                            |
| --------------------- | ------------------------------------------------------ |
| `[active]`            | Shows the loader                                       |
| `[small-loader]`      | Compact loader shown while searching for synced lyrics |
| `[no-sync-available]` | Indicates synced lyrics couldn't be found              |

### Error Messages

```css
.blyrics--error {
  align-self: flex-start !important;
  color: var(--blyrics-error-color);
  cursor: default;
  font-family: var(--blyrics-font-family, var(--blyrics-default-font-family));
  font-size: var(--blyrics-font-size);
  font-weight: var(--blyrics-font-weight);
  line-height: 1;
  margin-block: var(--blyrics-margin) !important;
  opacity: var(--blyrics-error-opacity);
  padding-bottom: var(--blyrics-padding) !important;
  padding-top: var(--blyrics-padding) !important;
  word-break: break-word;
}
```

Styles error messages with reduced opacity and a distinct color.

### No Lyrics Button

```css
.blyrics-add-lyrics-button {
  background-color: var(--blyrics-footer-bg-color);
  border: 1px solid var(--blyrics-footer-border-color);
  border-radius: var(--blyrics-border-radius);
  color: var(--blyrics-ui-text-color);
  cursor: pointer;
  font-family: var(--blyrics-font-family, var(--blyrics-default-font-family));
  font-size: 1.5rem;
  font-weight: 600;
  padding: 1rem 2rem;
  transition: all 0.3s ease;
}

.blyrics-add-lyrics-button:hover {
  background-color: rgba(255, 255, 255, 0.2);
  border-color: rgba(255, 255, 255, 0.3);
  transform: translateY(-2px);
}
```

Provides an interactive button for when lyrics are not available.

## 9. Making the Design Responsive

The CSS uses media queries to adapt the layout for different screen sizes.

### Large Screens (615px and above)

```css
@media (min-width: 615px) {
  ytmusic-player-page:not([video-mode]):not([player-fullscreened]):not([blyrics-dfs]):not([player-ui-state="MINIPLAYER"]) #player.ytmusic-player-page {
    left: 50%;
    max-width: 400px !important;
    transform: translateX(-50%);
  }
}
```

Centers the player with a maximum width for optimal viewing.

### Medium Screens (up to 936px)

```css
@media (max-width: 936px) {
  ytmusic-player-page:not([is-video-truncation-fix-enabled])[player-fullscreened]:not([blyrics-dfs]) #player.ytmusic-player-page {
    top: 0;
    height: 30rem;
    width: 30rem;
    left: 50%;
    transform: translateX(-50%);
  }
}
```

Adjusts player size and positioning for medium screens.

### Small Screens (up to 615px)

```css
@media (max-width: 615px) {
  .blyrics-container > div {
    margin-inline: 4rem !important;
  }
  
  .blyrics-container:before {
    background: linear-gradient(to right, #030303 4rem, rgba(3, 3, 3, 0.5), #030303 96%), var(--blyrics-background-img) !important;
    background-position: 50% !important;
    background-size: cover !important;
    border-radius: 1rem;
    bottom: 0;
    filter: blur(80px) saturate(2);
    top: 0;
  }
}
```

Adds special background effects and adjusts margins for mobile devices.

## 10. Implementing Fullscreen Mode

The CSS includes comprehensive styles for fullscreen mode:

```css
ytmusic-player-page:not([is-video-truncation-fix-enabled])[player-fullscreened]:not([blyrics-dfs]) #player.ytmusic-player-page {
  height: 40rem;
  width: 40rem;
  top: calc(50% - var(--ytmusic-nav-bar-height));
  left: 20%;
  transform: translate(-50%, -50%);
  mask-image: none !important;
  box-shadow:
    rgba(0, 0, 0, 0.2) 0px 54px 55px, rgba(0, 0, 0, 0.12) 0px -12px 30px, rgba(0, 0, 0, 0.12) 0px 4px 6px, rgba(0, 0, 0, 0.17) 0px 12px 13px, rgba(0, 0, 0, 0.09) 0px -3px 5px;
}
```

This complex selector targets fullscreen mode specifically and:
- Positions the player optimally
- Adds dramatic shadow effects
- Removes any mask images
- Centers content appropriately

The `[blyrics-dfs]` attribute allows users to disable fullscreen styling if preferred.

## 11. Supporting Right-to-Left (RTL) Languages

```css
.blyrics-rtl {
  direction: rtl;
}

.blyrics-bidi-sensitive .blyrics-word-group {
  display: contents;
}

.blyrics-bidi-sensitive .blyrics--word {
  display: inline;
}
```

The `.blyrics-rtl` class is applied when RTL language content is detected, ensuring proper text direction for languages like Arabic or Hebrew. Timed lyric text is also wrapped in `.blyrics-bidi-run`, an inline wrapper that preserves logical DOM order while allowing the browser's Unicode Bidirectional Algorithm to decide visual order and line wrapping.

When a text row contains RTL script, the row also receives `.blyrics-bidi-sensitive`. In that mode, `.blyrics-word-group` becomes `display: contents` and `.blyrics--word` becomes normal inline text. This is intentional: `inline-block` word boxes make each RTL word correct internally but can make the word sequence render in the wrong order. Do not reverse DOM order for RTL lyrics; that breaks wrapping and timing. Use normal logical order and let browser bidi layout produce the visual order.

The renderer draws and moves each word itself, so the word wobble, highlight timing, glow, swipe, click seeking and line selection all work on RTL-sensitive rows, even though their word spans are inline.

### Agent-Based Alignment

For multi-voice lyrics (duets, conversations), the `data-agent` attribute controls alignment:

```css
.blyrics--line[data-agent="v2"],
.blyrics--line[data-agent="v3"] {
  text-align: right;
}
```

| Attribute            | Description                                          |
| -------------------- | ---------------------------------------------------- |
| `data-agent="v1"`    | Primary voice (default, left-aligned)                |
| `data-agent="v2"`    | Secondary voice (right-aligned)                      |
| `data-agent="v3"`    | Tertiary voice (right-aligned)                       |
| `data-agent="v1000"` | Both speakers simultaneously (duet/chorus, centered) |

This right-aligns secondary voices (v2, v3) while the primary voice (v1) remains left-aligned, creating a visual conversation layout. When both speakers sing simultaneously (v1000), the lyrics are centered. The lyric layout does not use flexbox; use `text-align` for agent-specific alignment.

The renderer follows each line's computed `text-align` (`left`, `right`, `center`, `start` or `end`), so a rule of yours replaces these defaults at any specificity. A line scales about the side its text is aligned to, so a centered line shrinks toward its middle and no `transform-origin` is needed. The instrumental dots follow the same alignment.

## 12. Adding a Watermark

```css
#blyrics-watermark {
  display: none;
  position: absolute;
  bottom: 1rem;
  left: 1rem;
  margin-bottom: 0 !important;
  justify-content: center;
  user-select: none;
}

#blyrics-watermark > .blyrics-watermark__container {
  display: flex;
  align-items: center;
  border-radius: var(--blyrics-border-radius);
  padding: 0.25rem;
  padding-right: 0.75rem;
  background-color: rgba(0, 0, 0, 0);
  border: 1px solid rgba(0, 0, 0, 0.02);
  backdrop-filter: brightness(0.66) blur(var(--blyrics-blur-amount));
}
```

The watermark is initially hidden but can be displayed for branding or attribution purposes. It includes a subtle backdrop filter effect.

## 13. Displaying Song Information

```css
#blyrics-song-info > p#blyrics-title {
  font-size: 2rem;
  font-weight: 700;
  margin: 0;
}

#blyrics-song-info > p#blyrics-artist {
  font-size: 1.5rem;
  margin: 0;
  opacity: 0.5;
  margin-top: 0.25rem;
}

#blyrics-song-info #blyrics-album {
  opacity: 0.8;
}
```

These styles create a clean display for song title and artist information, with the artist name appearing more subdued. When an album is known, it follows the artist as `#blyrics-album`.

The artist and album names are links to their YouTube Music pages, wrapped in `.blyrics-song-link`. Those links inherit the surrounding text color and underline on hover, so they blend in unless you style them:

```css
#blyrics-song-info .blyrics-song-link:hover {
  text-decoration: underline;
}
```

In fullscreen mode this block sits above a full set of playback controls. See [Fullscreen Player Controls](#20-fullscreen-player-controls).

## 14. Footer and Social Elements

```css
.blyrics-footer__container {
  align-items: center;
  background-color: var(--blyrics-footer-bg-color);
  border: 1px solid var(--blyrics-footer-border-color);
  border-radius: var(--blyrics-border-radius);
  color: var(--blyrics-footer-text-color);
  cursor: default;
  display: flex;
  font-family: var(--blyrics-footer-font-family);
  font-size: var(--blyrics-footer-font-size);
  font-weight: var(--blyrics-footer-font-weight);
  line-height: var(--ytmusic-body-line-height);
  padding: 0.5rem 1.25rem;
  position: relative;
  white-space: pre;
  width: fit-content;
  z-index: 2;
}

.blyrics-footer__discord {
  background-color: var(--blyrics-footer-bg-color);
  border: 1px solid var(--blyrics-footer-border-color);
  padding: 0.5rem;
  border-radius: var(--blyrics-border-radius);
  display: grid;
  place-items: center;
  transition: background-color 0.2s;
}

.blyrics-footer__discord:hover {
  background-color: var(--blyrics-discord-hover-color);
}
```

Creates styled footer elements including a Discord button with hover effects.

### Lyrics Contributors

Some providers credit the people behind a sync. Spicy Lyrics names a maker, who synced the lyrics, and an uploader, who reviewed and uploaded them. Each credit follows the source link as one `a.blyrics-footer__contributor` link holding a `.blyrics-footer__contributor-label` ("Synced by", "Uploaded by", or "Synced and uploaded by") and a `.blyrics-footer__contributor-name` ("Source: Spicy Lyrics · Synced by A · Uploaded by B"). The whole phrase is clickable; the label keeps the footer text color and only the name takes the link color and hover underline. The karaoke end card shows the same credit after the source as `a.blyrics-karaoke-contributor` with `-label` and `-name` children, inside `.blyrics-karaoke-source`.

### Songwriter Credits

When the lyrics name their songwriters, a `.blyrics-credits` line ("Written by A, B & C") follows the last lyric, before the footer. It stays dim while the song plays. When the last line ends, it brightens, takes the scroll focus, and the container gets `data-credits-focused`. Seeking back gives the focus to the lines again. Unsynced lyrics show the credits at full strength from the start.

| Custom property                     | Default            | Description                                    |
| ----------------------------------- | ------------------ | ---------------------------------------------- |
| `--blyrics-credits-label`           | `"Written by"`     | Text before the names. Set to the user's language by the extension. |
| `--blyrics-credits-font-size`       | `max(0.4em, 12px)` | Font size of the credits line                  |
| `--blyrics-credits-opacity`         | `0.2`              | Opacity while the song plays                   |
| `--blyrics-credits-fade-duration` | `0.3s` | Time for credits to brighten in scrolling lyrics and karaoke. Set on `.blyrics-container`. Use `0s` to skip the fade. Reduced motion also skips it. |
| `--blyrics-credits-focused-opacity` | `0.85`             | Opacity after the last line ends               |

```css
.blyrics-credits {
  font-style: italic;
}

.blyrics-container[data-credits-focused] > .blyrics-credits {
  color: var(--blyrics-lyric-active-color);
}
```

The credits are drawn in their own `color`, so a rule on `[data-credits-focused]` like the one above changes it when they take the focus. The colour eases with their opacity, from one to the other. Their opacity comes from the two variables above, not from an `opacity` rule.

The credits are a `<p>`, not a `<div>`, so rules written for lyric lines as `.blyrics-container > div` (hover effects, per-line opacity and blur) do not apply to them. Style them through `.blyrics-credits`.

To hide the credits, set `.blyrics-credits { display: none; }` (autoscroll then ignores them), or declare `/* blyrics-hide-credits = true; */` so they are never built.

## 15. ThemeSong Compatibility

The `themesong.css` file ensures compatibility with the ThemeSong browser extension:

```css
@supports (selector(:root:has(#ThemeSong-MainContainer))) {
  :root:has(#ThemeSong-MainContainer) {
    #player-page {
      top: 0 !important;
      padding-block: 64px;
    }
    
    [style*="--blyrics-background-img"] {
      --blyrics-background-img: unset !important;
    }
  }
}
```

This CSS feature query detects when ThemeSong is active and adjusts the layout accordingly, including disabling the background image feature to prevent conflicts.

## 16. Translated and Romanized Lyrics

Translations and romanizations slide in independently. If one arrives later, the other stays visible. To show both immediately, set `--blyrics-animate-decoration-entry: 0` on `.blyrics-container`. The default is `1`. Reduced motion always skips the slide.

```css
.blyrics--translated,
.blyrics--romanized {
  display: block;
  font-size: var(--blyrics-translated-font-size);
  font-weight: var(--blyrics-translated-font-weight);
  font-family: var(--blyrics-translated-font-family, var(--blyrics-font-family, var(--blyrics-default-font-family)));
  color: var(--blyrics-translated-color);
  white-space: normal;
  line-height: 1.1;
  margin-top: 8px;
}

.blyrics--romanized {
  width: fit-content;
  padding-block: 1rem;
  font-size: calc(var(--blyrics-translated-font-size) / 1.25);
  background: rgba(255, 255, 255, 0.05);
  padding: 0.375rem 0.75rem;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 1rem;
}
```

Provides distinct styling for translated lyrics and romanized text, with romanized text getting a subtle background container.

The renderer reads these elements back and draws what they say:

- **Color and opacity:** each is drawn in its own `color` (by default `--blyrics-translated-color`), so a translation and a romanization can differ, and their `opacity` applies. `display: none` drops them.
- **Spacing:** their padding and margins apply, as they do on lines.
- **The romanization's box:** it is one solid fill with the romanization's own `padding` and `border-radius`. A background colour you give `.blyrics--romanized` fills it, and `background: none` removes it. A gradient, or the default above, keeps the default translucent box. `--blyrics-romanized-bg-color` wins over all of these, and `transparent` draws no box.

```css
/* no box behind romanizations */
.blyrics--romanized {
  background: none;
}
```

While their line is sung, each can ease to a colour of its own over the line's scale transition. Both are unset by default, and the romanization's falls back to the translation's. They are read from the `.blyrics--translated` and `.blyrics--romanized` elements, so selectors scope them:

```css
.blyrics--translated {
  --blyrics-translated-active-color: rgb(255 255 255 / 0.85);
}

.blyrics--romanized {
  --blyrics-romanized-active-color: rgb(255 255 255 / 0.7);
}
```

If romanization is timed, it can contain the same `.blyrics-line-main`, `.blyrics-word-group`, and `.blyrics--word` structure as the primary lyric line, but background parts are not split into a separate `.blyrics-background-line` inside romanization.

### Word pulses and distance-based typography

[Material Pulse](public/css/themes/MaterialPulse.rics) is a complete lyrics-only example. It loads the Google Sans Flex Rounded Latin face on demand with Satoshi as a fallback. With a compatible renderer, these properties work on `.blyrics-container` in native and browser layouts.

| Property | Effect |
| --- | --- |
| `--blyrics-font-weight-stages` | `3`–`17` cached weights (default `3`) or `exact` to disable blending and rasterize the requested weight directly |
| `--blyrics-line-weight` | Font weights by distance from the sung line, e.g. `500 440 300 210` |
| `--blyrics-line-scale-x` | Width factors by distance, e.g. `1 0.96 0.78 0.72` |
| `--blyrics-word-pulse-scope` | `word` (default) or `letter` to follow shaped letters through each timed part |
| `--blyrics-word-pulse-weight` | Weight added to each timed word, clamped to a final weight of 100–900 |
| `--blyrics-word-pulse-width` | Fractional expansion of non-joining parts, e.g. `0.05` for 5% |
| `--blyrics-word-pulse-start` | Fraction of the word to wait before swelling, default `0%` |
| `--blyrics-word-pulse-attack` | Rise time, default `85ms`. Short letters get the full rise time and can overlap. |
| `--blyrics-word-pulse-attack-easing` | CSS timing function for the rise, default `ease-out` |
| `--blyrics-word-pulse-hold` | Time at peak after both the cue and rise finish, default `0ms` |
| `--blyrics-word-pulse-settle` | Time to return to rest after the hold, default `600ms` |
| `--blyrics-word-pulse-settle-easing` | CSS timing function for the return to rest, default quadratic ease-out |
| `--blyrics-backing-color` | Separate color for backing vocals |

Material Pulse uses `--blyrics-font-weight-stages: exact` on `.blyrics-container`. It draws each requested weight directly without blending. Native layout rasterizes the glyphs on WebGL2 by default. Exact mode redraws a line when its weights change and can be expensive on browser layout. For lower playback cost, use cached samples. For example, with a resting weight of 500, `9` caches weights 100 through 900 in steps of 100 and blends the nearest two. More samples reduce double edges and use more texture memory. Use a variable font with a weight axis.

Both line lists support the same side, step and easing controls as line opacity. Letter pulses move neighbours in visual order and fit each row to its available width without changing line breaks. Joining scripts keep their connections. Reduced motion disables the pulse and the two typography lists.

## 17. Instrumental Breaks

Better Lyrics detects instrumental breaks (intros, outros, and mid-song gaps) and displays an animated music note icon. Instrumental breaks are always visible and styled like regular lyrics lines, inheriting `data-agent` from surrounding lines for proper alignment.

### Instrumental Break Structure

```html
<div class="blyrics--instrumental blyrics--line" data-instrumental="true" data-line-number="0" data-agent="v1" dir="auto">
  <span class="brs-note blyrics--instrumental-icon"></span>
</div>
```

The note is drawn on the canvas, in the box of the `.blyrics--instrumental-icon` span. The DOM renderer's SVG, with its paths and clip, is not built. The span's `width`, `height` and margins size the note, but its `display` is the renderer's, so `display: none` on `.blyrics--instrumental-icon` no longer hides it. To hide or replace the icon, use `--blyrics-instrumental-icon` (note, dots or text) or `--blyrics-instrumental-idle-opacity`.

### Instrumental CSS Variables

Set these on `.blyrics-container`; they are read from there once, so per-line selectors do not scope them.

| Variable | Default Value | Description |
| -------- | ------------- | ----------- |
| `--blyrics-instrumental-icon` | `note` | What is drawn: `note`, `dots` (Apple Music's three dots, lit one after another in reading order), or a string such as `"♫"`, which fills from the bottom and glows like the note |
| `--blyrics-instrumental-pulse-scale` | `1` | The icon swells to this scale and back once a period while the break plays; `1` for none |
| `--blyrics-instrumental-pulse-duration` | `1.5s` | One swell |
| `--blyrics-instrumental-pulse-opacity` | `1` | The icon's opacity at the swell, so it breathes with the pulse; `1` for none |
| `--blyrics-instrumental-idle-opacity` | `1` | The icon's opacity while its break is not playing. It eases to `1` as the break starts, over the line's scale transition; `0` hides the icon until then |
| `--blyrics-instrumental-fill-fade-duration` | `150ms` | How long the fill takes to fade in as the break starts |
| `--blyrics-instrumental-fill-fade-easing` | `ease` | Easing of that fade |
| `--blyrics-instrumental-wave-oscillation-duration` | `1.25s` | One loop of the fill's wavy surface |

The pulse, and the opacity that breathes with it, stops under reduced motion and with `--blyrics-animate-instrumental: 0`.

The DOM renderer's `--blyrics-instrumental-fill-transform-*`, `--blyrics-instrumental-wave-transform-*`, `--blyrics-instrumental-wave-path-high` / `-low`, `--blyrics-instrumental-wave-oscillation-easing` and `--blyrics-duration` have no effect.

### Instrumental Classes

| Class                         | Purpose                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `.blyrics--instrumental`      | Base container for instrumental breaks (also has `.blyrics--line`) |
| `.blyrics--instrumental-icon` | The box the icon is drawn in; a rule on it sizes the icon, but `display: none` does not hide it |

### Instrumental Animation

While the break plays, the note fills from the bottom with a wavy surface that rises over the break, and the filled part glows. The fill fades in over `--blyrics-instrumental-fill-fade-duration` as the break starts, and when the break ends the fill fades out over `--blyrics-lyric-highlight-fade-out-duration`. Its colours are the lyric colours: unfilled in `--blyrics-lyric-inactive-color`, filling with `--blyrics-lyric-active-color`. A theme with `blyrics-image-highlights = true;` fills it with an image instead (see [Optional instrumental image](#optional-instrumental-image)).

### Styling Instrumental Breaks

Instrumental breaks are styled like regular lyrics lines. They have the `.blyrics--line` class and support `data-agent` for alignment (v1, v2, v3, v1000), and they follow the line's `text-align`. The icon's box has these defaults, which a `.blyrics--instrumental-icon` rule of yours replaces, as it did the DOM renderer's icon:

```css
.blyrics--instrumental-icon {
  height: var(--blyrics-font-size);
  width: calc(var(--blyrics-font-size) * 4 / 3);
  margin-left: calc(var(--blyrics-font-size) / -3);
}
```

To customize instrumental breaks:

```css
/* Change the icon size (independent of font size) */
.blyrics--instrumental-icon {
  width: 4rem;
  height: 4rem;
}

/* Custom unfilled and filled colours */
.blyrics--instrumental {
  --blyrics-lyric-inactive-color: rgba(255, 255, 255, 0.3);
  --blyrics-lyric-active-color: rgba(255, 255, 255, 1);
}

/* Dots that pulse, and stay faint until their break plays */
.blyrics-container {
  --blyrics-instrumental-icon: dots;
  --blyrics-instrumental-pulse-scale: 1.1;
  --blyrics-instrumental-pulse-opacity: 0.7;
  --blyrics-instrumental-idle-opacity: 0.3;
}
```

Set `--blyrics-instrumental-icon: ring` on the container for a clockwise wave that follows playback, including seeks. The ring uses `--blyrics-ring-wave-duration` (700ms per lobe), `--blyrics-ring-lobes` (9) and `--blyrics-ring-amplitude` (0.8 in a 24-unit square). The wave flattens on pause and near the end. Reduced motion leaves a smooth progress arc.

`fill` rules on the DOM renderer's `.blyrics--instrumental-bg` and `.blyrics--instrumental-fill` paths, and `::before` / `::after` icons on instrumental lines, do not show. A theme that hid the DOM renderer's icon with `display: none` to draw its own still gets the note; set `--blyrics-instrumental-icon` to the text it drew instead, or `--blyrics-instrumental-idle-opacity: 0` to keep the icon hidden until its break plays.

### Data Attributes

| Attribute           | Description                                        |
| ------------------- | -------------------------------------------------- |
| `data-instrumental` | `"true"` indicates this is an instrumental         |
| `data-line-number`  | Index of this element in the lyrics array          |
| `data-agent`        | Voice alignment: `"v1"`, `"v2"`, `"v3"`, `"v1000"` |

The DOM renderer's `data-time` and `data-duration` are not set.

## 18. Autoscroll Resume Button

```css
.autoscroll-resume-button {
  font-family: var(--blyrics-font-family, var(--blyrics-default-font-family));
  position: absolute;
  display: block;
  font-size: 1.75rem;
  font-weight: 600;
  white-space: normal;
  line-height: 1.1;
  margin-top: 8px;
  width: fit-content;
  padding-block: 1rem;
  background: rgba(255, 255, 255, 0.05);
  padding: 0.5rem 1rem;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 1rem;
  color: rgba(255, 255, 255, 1);
  left: 50%;
  transform: translate(-50%, 2em);
  backdrop-filter: blur(5px);
  will-change: backdrop-filter;
  pointer-events: auto;
  cursor: pointer;
  user-select: none;
  transition: opacity 0.15s linear 0.05s, transform 0.2s cubic-bezier(0.5, 1, 0.89, 1), text-shadow 0.25s ease;
}

.autoscroll-resume-button[autoscroll-hidden="true"] {
  transition: opacity 0.1s linear, transform 0.15s ease-in;
  opacity: 0;
  pointer-events: none;
  transform: translate(-50%, -3em);
}
```

Creates an elegant button that appears when autoscroll is paused, with smooth show/hide transitions.

## 19. Unison Submitter Card and Floating Dock

When a song is served by the Unison provider, the extension injects two extra UI blocks into the YouTube Music page: a submitter card inside the lyrics footer, and a floating dock anchored to the side panel. Both are themeable from your custom CSS the same way as everything else on this page. Class names follow the existing `blyrics-footer__*` and `blyrics-unison-*` conventions.

### New CSS Variables

| Variable | Default Value | Description |
| -------- | ------------- | ----------- |
| `--blyrics-vote-hover-color` | `hsla(0, 0%, 100%, 0.2)` | Background of vote and report buttons on hover |
| `--blyrics-small-border-radius` | `1rem` | Border radius for vote buttons |
| `--blyrics-fullscreen-bottom-dock-shift` | `-24px` | Y-offset applied to bottom-anchored docks in fullscreen. Lifts the dock above the player bar so it stays reachable. Negative values move up |

### Footer Card

When the Unison provider is active, an extra card is appended to the lyrics footer. The card opens the standalone Unison page in a new tab when clicked anywhere outside the buttons.

```html
<div class="blyrics-footer__unison">
  <div class="blyrics-footer__container blyrics-footer__unison-card">
    <div class="blyrics-footer__unison-author">
      <div class="blyrics-footer__unison-author-row">
        <strong class="blyrics-footer__author-name">PetName</strong>
        <span class="blyrics-footer__trust-tier" data-tier="trusted">Trusted</span>
      </div>
      <div class="blyrics-footer__unison-author-label">submitted this</div>
    </div>
    <div class="blyrics-footer__unison-divider"></div>
    <div class="blyrics-footer__unison-actions-block">
      <div class="blyrics-footer__unison-actions">
        <button class="blyrics-footer__vote">…</button>
        <button class="blyrics-footer__vote">…</button>
        <button class="blyrics-footer__vote">…</button>
      </div>
      <div class="blyrics-footer__unison-score-line">
        <strong>+12</strong> <span>score</span> · <strong>12</strong> <span>votes</span>
      </div>
    </div>
  </div>
</div>
```

| Class | Purpose |
| ----- | ------- |
| `.blyrics-footer__unison` | Outer wrapper for the card. Forces full-width inside the footer |
| `.blyrics-footer__unison-card` | Combined with `.blyrics-footer__container`. Translucent rounded card with hover lighten |
| `.blyrics-footer__unison-divider` | 1px vertical line between submitter block and actions block. Only present when there is a submitter |
| `.blyrics-footer__unison-actions-block` | Right column. Holds the action row plus the score line |
| `.blyrics-footer__unison-actions` | Row of three buttons: upvote, downvote, report |
| `.blyrics-footer__unison-score-line` | Score and vote-count line beneath the actions |

### Submitter Block

| Class | Purpose |
| ----- | ------- |
| `.blyrics-footer__unison-author` | Column with author row plus subtitle |
| `.blyrics-footer__unison-author-row` | Row holding the author name and the trust tier pill |
| `.blyrics-footer__unison-profile` | Link around the level ring and the name. Opens the submitter's Unison profile in a new tab |
| `.blyrics-footer__author-name` | The submitter handle. Generated from their public key as a deterministic pet name |
| `.blyrics-footer__unison-author-label` | Small "submitted this" label below the author row |

### Editor Credit

When other people's suggested edits to the lyric went live, a credit line shows under "submitted this" with up to three faces. Hover or click it to open a card that lists the editors; each row opens that person's Unison profile in a new tab. The card is added to the page body, outside the footer, so the footer never clips it. With one editor, the line links straight to that person's profile instead, with no card.

| Class | Purpose |
| ----- | ------- |
| `.blyrics-footer__credit` | The credit line. A button holding the faces and the wording, or a link to the profile when there is one editor |
| `.blyrics-footer__credit-stack` | Row of up to three overlapping faces |
| `.blyrics-footer__credit-avatar` | Wrapper around each face. Lifts on hover |
| `.blyrics-footer__credit-face` | Face image. `--empty` when the person has no picture |
| `.blyrics-footer__credit-card` | The card that lists the editors |
| `.blyrics-footer__credit-name` | Name in a card row |
| `.blyrics-footer__credit-go` | Outbound arrow at the end of a card row |

| Variable | Default Value | Description |
| -------- | ------------- | ----------- |
| `--blyrics-credit-open-dur` | `250ms` | Card open duration |
| `--blyrics-credit-close-dur` | `150ms` | Card close duration |
| `--blyrics-credit-ease` | `cubic-bezier(0.22, 1, 0.36, 1)` | Card open and close easing |
| `--blyrics-credit-lift` | `-3px` | How far the hovered face lifts |
| `--blyrics-credit-hover-dur` | `320ms` | Face lift duration |
| `--blyrics-credit-ease-in` | `cubic-bezier(0.22, 1, 0.36, 1)` | Face lift easing |
| `--blyrics-credit-ease-out` | `cubic-bezier(0.34, 3.85, 0.64, 1)` | Spring easing when the faces settle back |

### Trust Tier Pill

The tier pill colors itself based on a `data-tier` attribute. Tier is derived from the submitter's reputation in `getTrustTier()`.

| Selector | Color |
| -------- | ----- |
| `.blyrics-footer__trust-tier[data-tier="new"]` | Blue |
| `.blyrics-footer__trust-tier[data-tier="trusted"]` | Green |
| `.blyrics-footer__trust-tier[data-tier="veteran"]` | Purple |
| `.blyrics-footer__trust-tier[data-tier="expert"]` | Gold |

To restyle, target `.blyrics-footer__trust-tier[data-tier="<tier>"]` and override `color` and `background-color`.

### Vote Button

The same button class is reused for upvote, downvote, and report buttons in both the footer card and the floating dock.

| Class | Purpose |
| ----- | ------- |
| `.blyrics-footer__vote` | Base style. 30px square, rounded, glassy background. Hover uses `--blyrics-vote-hover-color` |
| `.blyrics-footer__vote--active` | Active state. The SVG path with `fill-opacity` becomes fully opaque |

Inside the floating dock, vote buttons are scaled up to 32px square via the `.blyrics-unison-dock__inner .blyrics-footer__vote` selector.

### Floating Dock

A second copy of the vote buttons floats over the side panel so they remain reachable while the user scrolls past the footer card.

```html
<div class="blyrics-unison-dock" data-position="top-center">
  <div class="blyrics-unison-dock__inner">
    <button class="blyrics-footer__vote">…</button>
    <button class="blyrics-footer__vote">…</button>
    <button class="blyrics-footer__vote">…</button>
  </div>
</div>
```

| Class | Purpose |
| ----- | ------- |
| `.blyrics-unison-dock` | Absolute-positioned wrapper inside `#side-panel`. `pointer-events: none` so empty space stays click-through |
| `.blyrics-unison-dock__inner` | The actual button group. Glass background, blur, `pointer-events: auto` |

The dock chooses one of six anchor positions via the `data-position` attribute:

| Value | Anchor |
| ----- | ------ |
| `top-left` | `top: 64px; left: 0` |
| `top-center` | `top: 64px; left: 50%` (translated -50% via `--dock-tx`) |
| `top-right` | `top: 64px; left: 100%` (translated -100%) |
| `bottom-left` | `top: calc(100% - 64px); left: 0` |
| `bottom-center` | `top: calc(100% - 64px); left: 50%` |
| `bottom-right` | `top: calc(100% - 64px); left: 100%` |

When the autoscroll resume button is visible, the `top-center` dock shifts down by 72px via `--dock-y-shift` so the two controls do not overlap.

### Hide and Idle States

| Class | Purpose |
| ----- | ------- |
| `.blyrics-unison-dock--hidden` | Applied while the footer card is in the viewport. The dock fades, blurs, and scales down so the user only sees one set of controls at a time |
| `.blyrics-unison-dock--idle-hidden` | Applied while the player is idle in fullscreen. Hides the dock with the same animation when controls auto-hide |

Both states animate `transform`, `opacity`, and `filter: blur` over 320ms.

A few related rules ship in the YTM stylesheets and you may want to override them:

```css
/* Hide the dock when the side panel is showing something other than lyrics */
#side-panel:has(#tab-renderer:not([page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"])) .blyrics-unison-dock { … }

/* Hide top-anchored docks in fullscreen */
#layout[player-fullscreened]:not([blyrics-dfs]) .blyrics-unison-dock[data-position^="top-"] { … }

/* Pin bottom-anchored docks above the player bar in fullscreen */
#layout[player-fullscreened]:not([blyrics-dfs]) .blyrics-unison-dock[data-position^="bottom-"] {
  --dock-y-shift: var(--blyrics-fullscreen-bottom-dock-shift, -24px);
}
```

Override `--blyrics-fullscreen-bottom-dock-shift` to tune the lift distance.

## 20. Fullscreen Player Controls

In fullscreen (audio) mode, Better Lyrics adds a column under the album art with the song info and a set of playback controls: a seekable progress bar, previous/play-pause/next, like and dislike, and a quick-actions button. The progress bar and the button press animations are also used by the floating lyrics window. The controls strip hides during ads, and the "Fullscreen player controls" setting can turn it off.

### Structure

```
#blyrics-fs-column
├── #blyrics-fs-info-row
│   ├── #blyrics-song-info               (title, artist, album)
│   └── .blyrics-fs-info-actions
│       ├── .blyrics-volume              (see Volume)
│       └── .blyrics-fs-more             (quick-actions trigger)
└── #blyrics-fs-controls
    ├── .blyrics-progress                (seek bar and times)
    │   └── .blyrics-progress__times
    └── .blyrics-fs-transport-slot
        ├── .blyrics-fs-like
        ├── previous / .blyrics-fs-play / next   (.blyrics-fs-disc)
        └── .blyrics-fs-dislike
```

### Control Buttons

Every round button shares `.blyrics-fs-disc`. Restyle the whole set at once, or target individual buttons:

```css
.blyrics-fs-disc {
  color: #fff;
}

/* the emphasized play/pause button */
.blyrics-fs-play {
  background: rgba(255, 255, 255, 0.16);
}

/* keep the quick-actions button lit while its menu is open */
.blyrics-fs-disc[data-menu-open] {
  background: rgba(255, 255, 255, 0.24);
}
```

Like and dislike show an outline icon by default and a filled icon when active. The active state is `[data-active]`:

```css
.blyrics-fs-like[data-active] {
  color: #4fc3f7;
}
```

### Progress Bar

The seek bar is `.blyrics-progress`. The filled portion is `.blyrics-progress__fill`, the handle is `.blyrics-progress__knob`, and the times sit in `.blyrics-progress__times`. The end time shows either the total duration or the time remaining; a click toggles it, and `[data-mode]` targets each state:

```css
.blyrics-progress__fill {
  background: var(--blyrics-lyric-active-color);
}

.blyrics-progress__end[data-mode="remaining"] {
  opacity: 0.7;
}
```

### Volume

The speaker icon is `.blyrics-volume`. Hovering it opens a slider that grows to the left, and a click mutes. In fullscreen it sits left of the quick-actions button, in `.blyrics-fs-info-actions`, and stays usable during ads. In the floating window it sits on the artwork overlay, in the bottom-right corner across from the like button (`.blyrics-pip-artwork__control--like`), and shows with the other artwork controls. Over the music video it sits at the end of the transport row instead and opens to the right.

| Hook | Meaning |
|------|---------|
| `.blyrics-volume[data-open]` | The slider is showing |
| `.blyrics-volume[data-muted]` | Sound is muted |
| `.blyrics-volume[data-level]` | `high`, `low` or `muted` |
| `.blyrics-volume__button` / `.blyrics-volume__icon` | Speaker button and its icon |
| `.blyrics-volume__icon [data-part]` | Icon parts that fade in and out: `wave-low`, `wave-high`, `mute` |
| `.blyrics-volume__bar` / `__fill` / `__knob` | Slider track, fill and handle |

Variables on `.blyrics-volume`:

```css
.blyrics-volume {
  --blyrics-volume-width: 96px;        /* slider length when open */
  --blyrics-volume-rest-opacity: 0.6;  /* speaker opacity while closed, default 0.4 */
  --blyrics-volume-knob-size: 10px;    /* handle diameter, default 8px */
}
```

Better Lyrics sets `--blyrics-volume-level` (0 to 1) whenever the volume changes. Read it, but don't set it.

Dim the speaker with `opacity`, not a translucent `color`. The icon has overlapping fill and stroke, so a translucent colour shows a lighter outline.

### Hiding the Controls

The controls strip is `#blyrics-fs-controls`. It hides on its own during ads (`[data-ad]`) and when the fullscreen-controls setting is off (`html[blyrics-no-fs-controls]`). In Auto it also fades out while YouTube Music shows the player bar; when the setting is On, `html[blyrics-fs-controls-pinned]` is set and it stays visible. To hide it from your theme:

```css
#blyrics-fs-controls {
  display: none;
}
```

## 21. Best Practices for Modifying CSS

When modifying this CSS:

1. **Start small and test often** - It's easier to fix one small change than many big ones
2. **Use comments** to remind yourself why you made each change
3. **Be careful with structural elements** - You might accidentally break the layout
4. **Follow naming conventions** - Use `blyrics-` prefix for new class names
5. **Understand complex selectors** - Make sure you don't deviate from the original intent
6. **Experiment freely** - Better Lyrics allows extensive customization
7. **Ask for help** - Join the [Better Lyrics Discord community](https://discord.gg/UsHE3d5fWF) if stuck
8. **Test responsive behavior** - Check your changes on different screen sizes
9. **Consider performance** - Avoid overly complex animations that might cause lag
10. **Have fun** - CSS is about creativity and expression!

## 22. Importing/Exporting Styles

The Better Lyrics extension allows you to import and export custom CSS styles for sharing and backup purposes.

**To export your custom CSS:**
1. Open the Better Lyrics extension
2. Go to the "Edit CSS" section
3. Click "Export to file" button
4. Save the CSS file to your computer

**To import custom CSS:**
1. Open the Better Lyrics extension
2. Go to the "Edit CSS" section
3. Click "Import from file" button
4. Select the CSS file to import
5. The styles will be applied immediately

Share your custom themes with the [Better Lyrics community on Discord](https://discord.gg/UsHE3d5fWF) and get featured in the extension!

## 23. Additional Resources

For a compact list of [theme settings and examples](STYLING-SKILL.md#effects), see the agent guide. The [renderer reference](https://github.com/better-lyrics/braccato/blob/next/packages/core-rs/README.md#theming) explains how WebGL reads a theme.

To learn more about CSS and web development:

- [MDN Web Docs on CSS](https://developer.mozilla.org/en-US/docs/Web/CSS)
- [CSS-Tricks](https://css-tricks.com/)
- [W3Schools CSS Tutorial](https://www.w3schools.com/css/)
- [FreeCodeCamp's Responsive Web Design Certification](https://www.freecodecamp.org/learn/responsive-web-design/)
- [CSS Grid Guide](https://css-tricks.com/snippets/css/complete-guide-grid/)
- [Flexbox Guide](https://css-tricks.com/snippets/css/a-guide-to-flexbox/)

The best way to learn CSS is through experimentation and practice. Join the [Better Lyrics Discord community](https://discord.gg/UsHE3d5fWF) for help, inspiration, and to share your creations!

## 24. Karaoke Subtitles

When the "Karaoke subtitles" option is on (it is on by default) and a music video plays in fullscreen, the video fills the screen and the synced lyrics show over it one line at a time, on a blurred plate. The Better Lyrics side panel and the fullscreen controls column stay hidden for as long as karaoke owns the fullscreen video, including while lyrics load and when a song has no lyrics or only unsynced ones.

While karaoke owns the layout, `ytmusic-app-layout` and `#player-page` carry the `blyrics-karaoke` attribute. The fullscreen rules from [section 10](#10-implementing-fullscreen-mode) skip it with `:not([blyrics-karaoke])`, so use the attribute when a fullscreen rule of yours should also skip karaoke:

```css
ytmusic-player-page[player-fullscreened]:not([blyrics-dfs], [blyrics-karaoke]) #blyrics-watermark {
  display: none;
}
```

### Karaoke Structure

The overlay is a fixed layer added to the page the first time karaoke is used. The lyrics inside it are the normal `.blyrics-container`, laid out as a stage:

```
#blyrics-karaoke                                   ([data-bar], [data-title-card])
├── .blyrics-karaoke__stage
│   ├── .blyrics-karaoke__plate.blyrics-karaoke-surface   ([data-plate] when shown)
│   ├── .blyrics-karaoke__plate.blyrics-karaoke-surface
│   └── .blyrics-karaoke__mount
│       └── .blyrics-container[data-layout="stage"]
│           ├── .blyrics--line                     (one per lyric line)
│           └── .blyrics-credits                   (end card)
│               └── .blyrics-karaoke-source        (provider name and sync icon)
└── .blyrics-karaoke__title
    └── .blyrics-karaoke__card.blyrics-karaoke-surface
        ├── .blyrics-karaoke__card-title
        ├── .blyrics-karaoke__card-artist
        └── .blyrics-karaoke__card-credit
```

There are two plates so that when the next line is somewhere else on screen, a new plate can fade in there while the old one fades out. The title card shows the song, artist and songwriters during an intro, when the first sung line is at least five seconds in.

| Attribute | When applied |
|-----------|--------------|
| `#blyrics-karaoke[data-bar]` | The YouTube Music player bar is showing; the lines lift above it |
| `#blyrics-karaoke[data-title-card]` | The intro title card is showing; the stage is hidden |
| `#blyrics-karaoke[data-card]` | A card is showing: `title` for the intro title card, `end` for the end card. Absent while sung lines show |
| `.blyrics-karaoke__plate[data-plate]` | This plate is behind the line being sung |
| `.blyrics-karaoke__plate[data-end-card]` | This plate is behind the end card (songwriter credits and source); it keeps the attribute while it fades out |

### Styling the Plate

Both plates and the title card share `.blyrics-karaoke-surface`, so one rule restyles the whole backdrop. `--blyrics-karaoke-video-scale` shrinks the video and the overlay together relative to the screen. It is a unitless number and defaults to `1`. Below `1`, the frame takes the video's own aspect ratio, so a 4:3 or ultrawide video never shows black bars inside it:

```css
:root {
  --blyrics-karaoke-video-scale: 0.94;
}

#blyrics-karaoke .blyrics-karaoke-surface {
  border-radius: 0.3em;
  background: rgb(0 0 0 / 70%);
  box-shadow: none;
  backdrop-filter: blur(12px);
}
```

Each backdrop can also be styled on its own: the intro card is `.blyrics-karaoke__card`, the plate behind sung lines is `.blyrics-karaoke__plate:not([data-end-card])`, and the plate behind the end card is `.blyrics-karaoke__plate[data-end-card]`:

```css
#blyrics-karaoke .blyrics-karaoke__card {
  background: rgb(0 0 0 / 55%);
}

#blyrics-karaoke .blyrics-karaoke__plate:not([data-end-card]) {
  background: rgb(0 0 0 / 70%);
}

#blyrics-karaoke .blyrics-karaoke__plate[data-end-card] {
  background: rgb(20 20 40 / 80%);
}
```

The plate's size and corners come from five variables. Set them on `#blyrics-karaoke` or any parent. Any unit works: `em` follows the lyric size, `rem` and `px` stay fixed. The plate grows around the text by its padding, and the lines are clipped to the same corners.

| Variable | Default | What it does |
|----------|---------|--------------|
| `--blyrics-karaoke-plate-padding-block` | `0.18em` | Space above and below a sung line |
| `--blyrics-karaoke-plate-padding-inline` | `0.55em` | Space left and right of a sung line |
| `--blyrics-karaoke-card-padding-block` | `0.36em` | Space above and below the end card |
| `--blyrics-karaoke-card-padding-inline` | `0.8em` | Space left and right of the end card |
| `--blyrics-karaoke-plate-radius` | `0.46em` | Corner radius of both plates and the intro title card |

```css
#blyrics-karaoke {
  --blyrics-karaoke-plate-padding-block: 0.3em;
  --blyrics-karaoke-plate-radius: 0.6em;
}
```

The lyric size comes from `--blyrics-font-size`, the same as everywhere else. Line scaling is turned off inside karaoke: `--blyrics-scale` and `--blyrics-active-scale` are forced to `1` on `#blyrics-karaoke .blyrics-container`, so sung and waiting lines keep the same size.

### Bars Around the Video

When a video's shape doesn't match the screen, YouTube Music fills the leftover space with black bars. In karaoke those bars are transparent, so they show whatever is behind the player: your theme's background, or the album art backdrop if that option is on. The video keeps its full frame. To bring the black back:

```css
ytmusic-player-page[video-mode][blyrics-karaoke] :is(#player, .html5-video-player) {
  background: #000 !important;
}
```

### Stage Lines

Style lines as you do in the scrolling view. Colors, fonts and the effect variables carry over; keyframes and transitions on lines do not run here either. The stage only decides where each line sits. The stage marks each line with extra attributes:

| Attribute | Meaning |
|-----------|---------|
| `data-stage-role="current"` | The line being sung |
| `data-stage-role="previous"` | The line that just finished |
| `data-stage-role="queued"` | A line waiting its turn |
| `data-stage-role="gone"` | A line that has left the stage |
| `data-stage-visible` | On the credits: they are on screen |
| `.blyrics-container[data-stage-duet]` | The sung lines use both sides: `v1` lines sit on the left, `v2` and `v3` on the right, `v1000` stays centred. A song with one singer stays centred whichever voice it is |

The renderer fades the stage's lines in and out itself, and `opacity` on them does not show. The credits fade through `--blyrics-stage-opacity`, which sets their `opacity` with `!important`, so `opacity` set on them is overridden and cannot show them early or hold them as they leave.

## 25. Floating Window Music Video

With the "Show music video" option on, the floating lyrics window plays the music video in place of the album art. The video shows only while YouTube Music is in video mode. In song mode the window keeps the album art.

If karaoke subtitles are also on and the song has synced lyrics, the window switches to a stage layout: the video fills the window and the lines play over it, as in fullscreen karaoke. Unsynced lyrics, or karaoke turned off, keep the normal layout with the video in the art slot.

With the option on, ads are never mirrored. While one plays, the artwork and lyrics fade out and a countdown intermission takes their place.

### Window States

All three attributes sit on `.blyrics-pip-shell`:

| Attribute | When applied |
|-----------|--------------|
| `[data-video="on"]` | The music video is playing in the window |
| `[data-video="ad"]` | An ad is playing; the intermission shows instead of the artwork and lyrics |
| `[data-video="off"]` | No video: the option is off, YouTube Music is in song mode, or there is no video yet |
| `[data-layout="stage"]` | The karaoke stage is showing over the video |
| `[data-instant]` | A switch between song and video is in progress. Transitions are off until the new content settles, so nothing animates from the old layout |

`.blyrics-pip-artwork[data-video-face]` is set while the visible artwork face holds the video rather than the cover.

### Video Elements

| Selector | What it is |
|----------|------------|
| `.blyrics-pip-artwork__music-video` | The video on an artwork face. There is one per face, so the swap between cover and video uses the normal artwork transition |
| `.blyrics-pip-stage` | Full-window layer behind the stage, shown with `[data-layout="stage"]` |
| `.blyrics-pip-stage__video` | The video inside the stage layer |

`--blyrics-pip-video-aspect` holds the video's own size as `W / H` (for example `1920 / 1080`). The extension sets it on `.blyrics-pip-shell` once the video reports its size. It is unset before that, and the window then falls back to `16 / 9`. Read it in your own rules; setting it does nothing, because the inline value wins.

### Karaoke Stage in the Window

The stage is a second `#blyrics-karaoke` overlay, built inside the floating window. It has the same structure, classes and attributes as [section 24](#24-karaoke-subtitles): the plates, `.blyrics-karaoke-surface`, the title card and the end card. Rules you write for `#blyrics-karaoke` apply to both. To change only the window, put `.blyrics-pip-shell` in front:

```css
.blyrics-pip-shell #blyrics-karaoke .blyrics-karaoke-surface {
  background: rgb(0 0 0 / 55%);
}
```

The window sets its own plate size on `.blyrics-pip-shell`: a `0.75rem` radius, `0.5rem` by `0.75rem` padding around a line, and `0.5rem` by `1rem` around the end card. They are in `rem` so the plate stays readable around the scaled down text. To change them in the window, set the same variables on `.blyrics-pip-shell[data-layout="stage"]` and use `rem` or `px`. The window reads them there to keep the lines clear of the progress row and the transport, so a value set only on `#blyrics-karaoke` or in `em` can let the plate run into the controls.

```css
.blyrics-pip-shell[data-layout="stage"] {
  --blyrics-karaoke-plate-padding-block: 0.375rem;
}
```

While a card shows, the window sets `data-stage-card` on `.blyrics-pip-shell` (`title` or `end`, the same as `data-card` on the overlay) and `--blyrics-pip-card-height`, the card's height in pixels. The transport uses them to stay above the card, and the header hides while the title card shows because the card repeats the title and artist. In stage windows 340px wide or less (not tall ones), the song and video pill also fades out during the title card so the transport fits beside the close button. Both are read-only.

The window scales the karaoke text down to its size. The factor is `--blyrics-pip-karaoke-text-scale`, a unitless number the extension sets on `.blyrics-pip-shell` when the window resizes. Inside the stage, `--blyrics-font-size` and `--blyrics-translated-font-size` are your values multiplied by it, so set those as usual and the window keeps them in proportion. Treat the factor as read-only: the transport controls place themselves with it, so an override moves the text but not the controls.

In a tall window (narrower than 4:5) the video sits at the top and the lines play in the space under it, with the plate background removed.

### Ad Intermission

```
.blyrics-pip-intermission
├── .blyrics-pip-intermission__row
│   ├── .blyrics-pip-intermission__mark
│   └── .blyrics-pip-intermission__label      ("Ad playing")
├── .blyrics-pip-intermission__count
│   └── .blyrics-pip-intermission__glyph      (one per character, [data-digit] on digits)
├── .blyrics-pip-intermission__bar
│   └── .blyrics-pip-intermission__fill       (drains through transform: scaleX)
└── .blyrics-pip-intermission__next
    ├── .blyrics-pip-intermission__thumb
    └── span                                  ("Then <b>song</b>")
```

The intermission is always in the window and only shows under `.blyrics-pip-shell[data-video="ad"]`. The count, the bar and the next line are `hidden` when YouTube Music has no time or title for them. Each digit rolls in its own clip, and `[data-digit]` gives digits a fixed width so the countdown doesn't shift as it changes.

```css
.blyrics-pip-intermission__fill {
  background: var(--blyrics-lyric-active-color);
}
```

### Window Controls

The hover controls on the artwork have a song and video toggle and a close button:

| Selector | What it is |
|----------|------------|
| `.blyrics-pip-mode-toggle` | Song and video pill. It is `hidden` when YouTube Music offers no switch for the current track, and it is not shown in windows under 130px tall |
| `.blyrics-pip-mode-toggle__option` | One option; the current one has `[aria-pressed="true"]` |
| `.blyrics-pip-artwork__control--close` | Closes the window |
| `.blyrics-pip-artwork__control--like` | Likes the song; `[data-active]` when liked |

The control discs and the pill share two variables, set on `.blyrics-pip-artwork__controls`:

| Variable | Default | What it does |
|----------|---------|--------------|
| `--blyrics-pip-control-tint` | `rgb(0 0 0 / 28%)` | Background behind each control and the pill |
| `--blyrics-pip-control-backdrop` | `blur(8px)` | `backdrop-filter` behind each control and the pill |

```css
.blyrics-pip-artwork__controls {
  --blyrics-pip-control-tint: rgb(255 255 255 / 12%);
  --blyrics-pip-control-backdrop: blur(16px);
}
```

`--blyrics-pip-control-size` sets the size of the previous and next buttons; play and pause is 1.25 times larger. It defaults to `36px`, or `44px` in tall windows, and is set on `.blyrics-pip-artwork`. The size stays the same when the window resizes. Instead, the artwork grows until the pill, the close button and the transport all fit inside it, at its own aspect ratio. In short windows the progress row under the artwork is hidden to make room. The karaoke stage sizes its own transport, so this variable only changes the normal layout.

```css
.blyrics-pip-artwork {
  --blyrics-pip-control-size: 32px;
}
```

The stage layout uses more `--blyrics-pip-*` variables to place the transport, the plate and the progress row (`-stage-width`, `-stage-height`, `-progress-inset`, `-progress-height`, `-plate-gap`, `-plate-overhang`, `-plate-top`, `-frame-bottom-gap`, `-header-bottom`, `-transport-margin`, `-transport-y`, `-karaoke-font-size`, `-karaoke-translated-font-size`). They are internal. Each is derived from the others, so changing one can push the controls into the lines. The normal layout also has internal variables for its artwork minimum: `--blyrics-pip-artwork-aspect`, `-artwork-min-height`, `-artwork-min-width`, `-chrome-height` and `-transport-edge`.

## Optional instrumental image

A theme can paint the instrumental note with an image. It is off by default. A theme opts in with
`/* blyrics-image-highlights = true; */` and supplies one CSS image URL through
`--blyrics-highlight-image` on `.blyrics-container`. This works with SDR textures and HDR gain-map
images alike; the renderer does not enable HDR or choose a brightness on its own, so HDR media
queries and `dynamic-range-limit` belong to the theme. The note keeps its ordinary fill until the
image loads, and forced colors keep system colors.

Words no longer take an image fill: the setting, `--blyrics-image-glow-opacity-from` and
`--blyrics-image-glow-opacity-to` used to paint the karaoke sweep and its glow with the image, and
that went with the gradient sweep. The bundled HDR theme, which relied on it, has been removed.
