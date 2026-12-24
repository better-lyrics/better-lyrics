# Shared backgrounds and reactive lyrics

**[Phases 2–4](#phases-24)** add live lyric paint and an opt-in shared WebGPU background. The [Phase 1](#phase-1-implementation-and-retest) CPU sampling measurements are historical. See the [submission and background-tab retest](#submission-and-background-tab-retest) and [Chrome decoder investigation](#chrome-video-decoding-with-audio).

## Perceptual palette retest

Video colors use a **64×36 grid**. When both effects need the frame, the GPU writes the four-tap linear-light reduction to a second 208×117 texture in the background capture pass. The picker samples that texture before background blending, tint and blur. This adds 194,688 bytes of texture storage and no queue submission. With the background off or between its captures, the GPU evaluates the same filter at the grid points directly. It allocates no video map for a palette-only surface.

The picker ranks swatches by chroma (40%), lightness (25%), area (20%) and distance from the image mean (15%) in OKLab. Neighboring hues contribute to area. A smooth threshold from 1% to 4% support suppresses tiny accents. These weights and thresholds are tuning choices. The default 15% stability bonus favors colors near the previous raw picks. A sharp shift in the mean or a large histogram change accompanied by a mean shift bypasses both the bonus and the 100 ms blend. See [theme controls](../../STYLING.md#gpu-background-and-lyric-color-settings).

### Measurements

Visible Chrome 146 on Intel UHD 630, 720p30 motion fixture, live lyrics and a 300×150 background where enabled. Each row gives medians of three 4.5-second runs. CPU and GPU are Chrome process time and i915 render-engine time in ms/s. Submissions and palette updates are counts per trial. The [per-trial CSV](perceptual.csv) includes the full ranges, separate batches and idle measurements. Compare within batches because Chrome CPU varied across runs.

| Batch | Mode | CPU | GPU | Submissions | Palette updates | Map analyses |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Compare | Previous direct 32×32 | 1124.0 | 381.0 | 534 | 135 | 0 |
| Compare | Shared 64×36 | 1110.4 | 383.7 | 531 | 135 | 135 |
| Compare | Entire 208×117 map | 1119.8 | 399.6 | 525 | 135 | 135 |
| Compare | Background off | 853.9 | 250.1 | 405 | 135 | 0 |
| Extra | Previous, background off | 942.9 | 242.2 | 405 | 135 | 0 |
| Extra | New, background off | 947.3 | 252.0 | 405 | 135 | 0 |
| Extra | Background limited to 15 FPS | 1158.8 | 367.0 | 531 | 135 | 66 |
| Extra | Palette limited to 10 FPS | 1210.3 | 362.6 | 534 | 45 | 45 |

All 24 foreground trials recorded zero video drops and zero readbacks. One shared run published 133 updates for 135 decoded frames. No experiment guarantees delivery of every frame under load. With both effects active the new default cost 0.7% more median GPU render time than the previous picker. The whole map cost 4.1% more than the new default. With the background off the new filter and scoring cost 4.0% more GPU time. CPU ranges overlap. The old picker comparison includes both the sampling and selection changes.

On the hidden MSE fixture, audio advanced 3.81 seconds with zero video decodes. Hidden and paused runs recorded zero GPU render time, submissions, imports and reads. Chrome used 36.7 and 5.7 CPU ms/s respectively in these single trials. Static album extraction took 0.9 ms median and 1.4 ms p95 across 100 local PNGs.

The rendered lyric checks in `verify.js` alternate red and lavender area shares of 44% and 56% across eight synthetic frames. With blending off, the primary switched seven times at 0% stability and zero times at 15%. With a two-second blend, red → blue → red followed the cuts immediately with detection on and stayed predominantly red with detection off. Peach on navy and yellow on violet both selected the smaller bright area. These controlled checks cover stability and accent selection. They do not measure subjective preferences on real artwork.

### Cost when unused

With the default theme, the animated background off and no video bindings, Better Lyrics skips loading the background module and starts no capture loop. Album sampling runs only when a theme needs album values. The lyric renderer still has a 48-byte palette uniform per device, a revision check and a shader branch for ordinary colors.

In [three interleaved trials per configuration](disabled.csv) using the same 4.5-second fixture, the published renderer (2.0.0-beta.36) and this build both submitted 270 command buffers for 270 lyric draws in every default-theme run. Both recorded zero video texture imports and zero media compute passes. Median render-engine times were 131.8 and 131.6 ms/s respectively. Median Chrome CPU times were 924.8 and 882.7 ms/s, with overlapping ranges. These measurements cannot rule out small costs. A positive control with live colors and background enabled recorded 128–136 media passes per run. The counter distinguishes the media pipelines from ordinary glow work.

The packaged Chrome check also plays video without a lyric surface, first on the default theme and again after removing the reactive theme and disabling the background. In each 1.5-second window the player advanced 45 frames with no extension video callbacks, imports, GPU submissions, compute passes, readbacks, palette copies or background timer ticks.

### Repeating the comparison

Follow [local build](#reproducing-the-local-build) and [fixture setup](#how-to-reproduce). The `+before` cases require a saved copy of the previous GPU-only picker’s built `js`, `dist`, `pkg` and extension `mediaColors.ts` under `PREVIOUS_CORE`. Omit those cases if unavailable. Use the decoder fixture for the last command.

```sh
v=video+lyrics+next+live+gpuBack+container+palette+measure
RUNS=3 MS=4500 CASES="video+lyrics+measure,video+lyrics+next+measure,$v" node benchmarks/media/run.js
RUNS=3 MS=4500 CASES="$v+before,$v,$v+fullMap,$v+onlyInk" node benchmarks/media/run.js
ALBUM=1 RUNS=3 MS=4500 CASES="$v+onlyInk+before,$v+onlyInk,$v+cap15,$v+media10" node benchmarks/media/run.js
CLIP="$work/hd.mp4" RUNS=1 MS=3500 CASES="$v+hidden+mse,$v+paused+mse" \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/run.js
```

## GPU palette and dimming retest

The built-in WebGPU path now runs both histograms in one compute pass. The video palette and its brightness follow `media video`, even if the background is off. Background auto-dimming has its own sample interval and transition. See the [theme controls](../../STYLING.md#gpu-background-and-lyric-color-settings). Earlier results below describe the previous tile readback and document-event implementation.

These are [individual trials](gpu-palette.csv) in visible Chrome 146 on Intel integrated graphics. Each foreground trial measured 3.5 seconds of the same 30 FPS fixture with live lyrics and the built-in background. The ranges cover two runs. CPU and render-engine time are ms/s. Palette updates count publications, which can differ by one from decoded frame counts at measurement boundaries.

| Mode | Palette updates | Buffer maps | Chrome CPU | Render engine | Dropped frames |
| --- | ---: | ---: | ---: | ---: | ---: |
| Previous tile readback | 8 | 34–35 | 1151–1180 | 353–359 | 0 |
| Native, 32×32 | 105–106 | 0 | 1052–1166 | 377–384 | 0 |
| Lyrics at 10 FPS, 32×32 | 34–35 | 0 | 1091–1185 | 362–366 | 0 |
| Native, 16×16 | 101–104 | 0 | 1172–1208 | 354–375 | 2 |

Native 32×32 delivered about 13 times as many palette updates. Mean GPU render time increased about 7%. CPU ranges overlap. The 10 FPS lyric limit reduced GPU work while the background still imported all 105 video frames in each run. Reducing grid size alone did not reliably improve delivery.

With the MSE fixture hidden, playback advanced 3.58 seconds with audio and zero decoded video frames. Hidden and paused trials each recorded zero GPU submissions, imports, buffer maps and render-engine time. Chrome still used 33.3 and 8.5 CPU ms/s respectively. Both surfaces resumed. The packaged test counts canvas pixel reads, WebGL reads and WebGPU buffer maps in both extension worlds. The fixture has no cover so any read fails the test. The optional benchmark profiler maps only timestamps.

### Album-only CPU inputs

Only static cover colors and brightness reach CSS, JavaScript theme values and cross-window messages. The standalone Shaders extension uses cover brightness for dimming. Its WebGL background and the built-in WebGPU lyric palette can run together without passing video samples between extensions. A theme can still select live video colors and brightness inside `@lyrics`. The built-in background also uses live brightness for dimming. A single GPU palette serves views on the same WebGPU device, including compatible PiP views.

A follow-up check on the same Intel adapter recorded 105 palette updates, 105 decoded frames and zero readbacks over 3.5 seconds. With the audio fixture hidden, playback advanced 4.21 seconds with zero video decodes, submits or reads. Chrome used 30.8 CPU ms/s hidden and 5.7 CPU ms/s paused. The separate cover test took a median 0.8 ms over 100 local PNGs. These are single-run checks. Both packaged configurations passed pause, seek and ad checks with zero video palette messages or readbacks.

After the [local build](#reproducing-the-local-build) and [fixture setup](#how-to-reproduce), run the following with the visible browser settings. Use the decoder fixture for the second command.

```sh
v=video+lyrics+next+live+gpuBack+container+palette+measure
RUNS=2 MS=3500 CASES="$v,$v+media10,$v+grid16" node benchmarks/media/run.js
CLIP="$work/hd.mp4" RUNS=1 MS=3500 CASES="$v+hidden+mse,$v+paused+mse" \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/run.js
```

## Baseline

These measurements cover Braccato 2.0.0-beta.34 on WebGPU, Kawarp 1.3.1 on WebGL2 with the [Shaders settings](https://github.com/better-lyrics/shaders/blob/fa77259f9cc2da47e8fed3de4c9cc9ed79e53a1b/shared/constants/gradientSettings.ts), and the original CPU video sampler. Both renderers ran on the same Intel UHD 630 in headless Chrome. The results are a local baseline for comparing implementations. The later shared-device tests use a visible browser and are reported separately.

**Cover extraction took 0.7 ms at the median and 0.9 ms at p95** across 100 local 60×60 PNGs. Keep this path simple. Loading artwork over the network and applying a lyric program are outside this measurement.

For the rendering cases, CPU, GPU and Main are milliseconds per second. CPU and GPU show medians with the full range of three runs. Main, Hz, P95 and Slow show medians. Drops are totals across runs. Hz counts animation callbacks per second. P95 is the 95th percentile gap in milliseconds between callbacks. Slow counts gaps over 25 ms per five-second trial. See the [per-trial data](baseline.csv) and [measurement boundaries](#measurement-boundaries).

| Workload | CPU | GPU | Main | Hz | P95 | Slow | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Video | 521.2 (516.6–531.1) | 0.0 (0.0–0.0) | 17.6 | 60.0 | 16.7 | 0 | 0/450 |
| Video + palette | 560.3 (546.4–564.9) | 0.0 (0.0–0.0) | 48.0 | 60.0 | 16.7 | 0 | 0/450 |
| Video + lyrics | 736.1 (697.2–754.1) | 20.1 (19.9–20.1) | 65.3 | 60.0 | 16.7 | 0 | 0/450 |
| Video + Shaders | 1328.8 (1324.7–1332.1) | 153.8 (149.9–166.3) | 273.8 | 53.6 | 33.3 | 28 | 9/449 |
| Video + lyrics + Shaders | 1404.6 (1376.4–1422.8) | 180.6 (178.6–183.0) | 312.5 | 56.5 | 33.3 | 16 | 3/451 |
| All three, separate samples | 1416.5 (1334.3–1428.4) | 186.4 (184.3–190.1) | 329.8 | 59.2 | 16.7 | 4 | 0/449 |
| All three, shared sample | 1428.7 (1390.0–1433.8) | 183.2 (182.1–187.0) | 321.1 | 57.4 | 16.8 | 11 | 0/450 |
| Art + lyrics | 302.3 (236.7–321.4) | 19.9 (19.8–20.0) | 76.6 | 60.0 | 16.7 | 0 | — |
| Art + lyrics + Shaders | 638.2 (616.8–656.0) | 67.0 (66.7–67.3) | 182.3 | 60.0 | 16.7 | 0 | — |
| Video + lyrics + Shaders at 720p | 1545.4 (1533.6–1561.8) | 460.3 (457.4–474.6) | 716.5 | 53.0 | 33.3 | 33 | 7/451 |

- The standalone video palette added 39.1 CPU ms/s over video alone, about 4% of one logical CPU. All three runs held 60 callbacks/s. Each five-second trial sampled 12 times.
- Adding Shaders to video with lyrics raised median Chrome CPU by 668.5 ms/s and render-engine time by 160.5 ms/s. It also increased the median p95 callback gap from 16.7 to 33.3 ms. The background deserves priority in profiling.
- With all three features on, reusing Shaders' sample removed the extra canvas reads. CPU and GPU ranges overlapped, and the shared case delivered fewer callbacks at the median. There is no demonstrated overall speedup from that change alone.
- The [Shaders player canvas](https://github.com/better-lyrics/shaders/blob/fa77259f9cc2da47e8fed3de4c9cc9ed79e53a1b/contents/lib/kawarpManager.ts) fills its container via CSS. Its measured drawing buffer was 300×150. Changing only the buffer to 1280×720 increased render time by **2.55×** and more than doubled main-thread time. Preserve independent background resolution even with a shared device.

### What to optimize first

All three follow-up experiments use video, lyrics and Shaders. Each includes a fresh standard-settings control. Compare the variants against that control within each experiment. The control's dropped-frame count varied materially between experiments.

| Workload | CPU | GPU | Main | Hz | P95 | Slow | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Standard settings | 1402.2 (1348.5–1409.5) | 187.3 (166.3–187.9) | 319.3 | 59.4 | 16.8 | 3 | 10/450 |
| 15 Hz video input limit | 1399.0 (1374.2–1412.1) | 139.9 (129.1–141.8) | 267.9 | 57.0 | 16.8 | 14 | 2/450 |
| Automatic dimming off | 966.0 (945.6–969.9) | 185.8 (185.6–186.4) | 326.9 | 60.0 | 16.7 | 0 | 0/450 |

The 15 Hz input limit cut render time by 25% with little CPU change. It also reduced median callback rate and updates scene colors less often. Test it as a power-saving option. Disabling automatic dimming lowered Chrome CPU by 31% with similar GPU time. This is a diagnostic, since removing dimming can hurt readability.

| Workload | CPU | GPU | Main | Hz | P95 | Slow | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Standard settings | 1433.5 (1404.2–1444.3) | 181.5 (181.0–183.8) | 321.6 | 58.0 | 16.8 | 11 | 2/449 |
| Read pixels only, 100 ms | 872.3 (871.8–935.1) | 187.2 (187.1–188.4) | 313.1 | 60.0 | 16.7 | 0 | 0/451 |
| Automatic dimming, 400 ms | 1422.2 (1398.9–1429.3) | 162.5 (160.7–182.5) | 296.8 | 52.2 | 33.4 | 36 | 14/449 |

Reducing brightness samples from 50 to 12 per trial did little for CPU time. Keeping all 50 reads and skipping the luminance calculation and CSS filter lowered CPU substantially. This points to work after readback. The next experiment keeps both readback and calculation enabled.

| Workload | CPU | GPU | Main | Hz | P95 | Slow | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Standard settings | 1410.5 (1408.2–1426.2) | 174.5 (171.5–181.7) | 304.6 | 54.6 | 33.3 | 23 | 7/449 |
| Compute gain only | 982.6 (861.0–1005.9) | 187.9 (187.6–188.4) | 340.4 | 60.0 | 16.7 | 0 | 0/450 |
| Fixed CSS brightness of 0.9 | 1424.3 (1398.5–1429.5) | 178.7 (177.1–182.0) | 313.9 | 56.2 | 33.3 | 19 | 4/450 |
| Filter on container | 1431.8 (1430.4–1432.0) | 173.0 (172.5–174.6) | 305.6 | 54.2 | 33.3 | 26 | 10/451 |
| Container, compute gain only | 950.5 (872.9–989.4) | 187.9 (187.0–188.7) | 328.0 | 60.0 | 16.7 | 0 | 0/450 |

**Test applying dimming in the existing output shader first.** With the filter on a parent element like Shaders uses, skipping the filter while keeping the calculation lowered Chrome CPU by 481.3 ms/s (34%). The median animation rate rose from 54.2 to 60 Hz and GPU render time rose from 173.0 to 187.9 ms/s. A fixed filter was also expensive. This implicates the CSS filter path in this fixture. The no-filter control removes visible dimming, so it gives no guarantee of the savings from a visually equivalent shader. Confirm in a visible browser before changing defaults.

## Phase 1 implementation and retest

Shaders now supplies the brightness gain to Kawarp's output pass. The output shader saturates and dithers before dimming, preserves alpha, and leaves the source texture untouched. The existing animation loop interpolates gain with cosine easing over the configured duration (150 ms for video by default). It starts each change from the current interpolated value. A paused renderer redraws once. Shaders still owns background creation, frame capture, settings and visibility. The extension's existing capture limit remains available under Video → Capture limit, with native cadence as the default.

The Kawarp checkout adds `setBrightness` to the core package. Shaders includes the same change as a pnpm patch against its locked 1.3.1 dependency so a clean install works before publication. After publishing the upstream change, update Shaders to the released version, remove the patch and its workspace entry, refresh the lockfile and rerun the comparison.

### Sample ownership in Phase 1

The original extension requested a palette every 400 ms from Shaders, reusing a brightness sample when possible. It fell back to local canvas sampling. This protocol and both video readback paths have been removed. The following measurements record the earlier design.

### Measurements

**Use the visible-window results to guide the default.** On this Intel UHD 630, median Chrome CPU and render-engine time each fell about 3.4% with native background capture. Both ranges overlapped the old path. Main-thread task time fell from 151.3 to 84.7 ms/s (44%) and no video frames dropped on either native path. There is evidence for less main-thread work. The overall CPU and GPU differences are too small to establish a general speedup.

All rows use 720p30 video, the 300×150 background, the same lyrics and an active theme palette. CPU, main thread and GPU show median ms/s across three five-second trials. Hz is the median callback rate. Drops and palette reads are totals across the trials. The packaged extensions were checked separately. See the [individual trials](phase1.csv), including every first-pass trial during competing build activity.

| Window | Configuration | CPU | Main | GPU | Hz | Video drops | Extra canvas reads | Shared replies |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Visible | Old CSS path | 1,223.5 | 151.3 | 408.1 | 59.4 | 0/451 | 37 | 0 |
| Visible | Phase 1 | 1,182.4 | 84.7 | 394.2 | 59.2 | 0/450 | 0 | 36 |
| Visible | Phase 1 at 15 Hz | 1,139.8 | 78.1 | 367.6 | 57.4 | 2/450 | 0 | 36 |
| Headless | Old CSS path | 1,444.0 | 311.7 | 165.6 | 52.8 | 15/450 | 36 | 0 |
| Headless | Shared samples with CSS | 1,431.4 | 286.8 | 158.9 | 50.2 | 10/450 | 0 | 36 |
| Headless | Phase 1 | 988.9 | 343.8 | 187.3 | 59.6 | 0/450 | 0 | 36 |
| Headless | Phase 1 at 15 Hz | 972.9 | 294.0 | 144.0 | 60.0 | 0/450 | 0 | 36 |

- The headless repeat showed 32% lower total CPU with more frames delivered and 13% more GPU render time. Returning to CSS with the new sampling code restored most of the CPU cost. Headless compositing exaggerated the benefit. The visible runs stayed near 60 callbacks/s at native capture.
- The old fixture reads on a fixed 100 ms timer. Phase 1 uses the Shaders interval check inside that timer, so timer jitter can skip a read, as in the shipping manager. In the visible runs the old fixture made 150 GPU reads and phase 1 made 107 across three trials. The shared CSS control uses the same scheduler as the new path. Per-trial counts include calls to WebGL video uploads, WebGL reads and standalone canvas reads. With dimming off, a separate five-second smoke run took 12 GPU samples for 12 palette requests and zero standalone reads. The single-read test also covers a request arriving while dimming is in flight.
- **Leave 15 Hz optional.** It halved the median video uploads from 150 to 75 per trial. For four black/white cuts at each rate with 250 ms smoothing, the first detected response took 32–56 ms at native capture and 37–72 ms at 15 Hz. Time to 90% of the new value was 596–623 ms and 599–651 ms respectively. These are small synthetic samples.
- A visible SDR comparison rendered the same saturated gradient through CSS and Kawarp at fixed animation time. At gain 1 the images were identical. At gains 0.90, 0.76 and 0.25 the maximum per-channel difference was one 8-bit level. The animation test checks the midpoint, retargeting and stopping.
- With both packaged extensions loaded in a visible Chrome for Testing profile, a local player fixture exercised the actual isolated-world bridge, including pause, seek to 12 seconds and ad clearing. The old Shaders build exercised standalone fallback. A compositor trace captured the old CSS filter toggling. No live YouTube Music session, HDR panel, battery test or second GPU was used.

### Testing the packaged extensions

Use a visible Chrome for Testing binary with unpacked extension support. Set `BUILTIN=1` to check Better Lyrics alone. The optional two-extension test also requires a built Shaders checkout at `$SHADERS`. Follow the [local build](#reproducing-the-local-build) instructions. Set `REAL_TABS=1` and use the visibility preload to count reads in both isolated worlds. The test exercises playback, pause, seek and ads under an intercepted YouTube Music origin. Commands for the old CPU sampling experiments require the corresponding historical revision.

## Phases 2–4

### Live lyric paint

RICS accepts standalone video colors on line colors, word fill and short or long glow colors. Glow opacity can follow video brightness. See [theme examples and fallbacks](../../STYLING.md#album-and-video-colors). The GPU publishes a revision so that a color change can repaint a held lyric without changing text selection, layout or scroll position. The renderer receives no CPU palette updates.

### Shared rendering

The Rust browser backend pools compatible WebGPU devices by power preference within a Wasm instance. Each surface owns its canvas and attachments. Device creation is serialized and the pool holds weak references. WebGL2 devices remain canvas-specific. Separate extension worlds can share static album colors only.

The optional browser module uses the same device for the background. It imports a browser video texture and submits its use within one task. The external texture stays in the browser. The initial implementation returned a small analysis tile to the CPU. The current compute shader writes 48 bytes of colors and brightness directly into a shared GPU buffer. Frame notifications mark the newest frame dirty, with at most two submissions outstanding in the initial implementation. The WGSL passes use a four-tap reduction, two 208×117 linear-light history textures, tint, eight Kawase passes at 128×128, and a 300×150 warped, dithered output. Artwork uses the same pipeline with a crossfade. The large video texture and high-resolution lyric viewport never cross Wasm memory for palette analysis.

### HDR and rollout

Enable **Animated player background (experimental WebGPU)** in display options. **Allow HDR highlights in the animated background** is a separate opt-in. High dynamic range requires a high-range display query and a confirmed extended sRGB, RGBA16Float canvas. Otherwise the canvas stays SDR. Presets can set `highlightGain` between 1 and 2, default 1. The browser supplies sRGB video samples. The shader retains extended values when available, but browser tone mapping may already have removed source headroom. Verifying HDR input luminance and physical output still needs reference video and a calibrated HDR display.

The adapter reads stored flat presets, version 1 gradient settings and Shaders 2.0 exports. It bounds visual controls and ignores unsupported settings without changing stored preferences. The built-in background yields to an active Shaders player canvas. Disabled or unsupported builds retain the existing player appearance. Keep Shaders available for audio response, browse backgrounds and animated covers. The built-in renderer targets the main player. Separate windows can consume the colors.

### Reproducing the local build

Build the sibling renderer containing the changeset for media paint. The baseline used beta.34. The harness compares against the installed version of `@braccato/core`. The new controls are hidden when a build lacks the optional renderer. Publishing Braccato and updating both exact extension pins remain release steps. The temporary compiler install below makes the CLI and browser use the same local build. Run `npm ci` to restore the published compiler.

```sh
(cd ../braccato && pnpm install --frozen-lockfile && BRACCATO_REQUIRE_RUST=1 pnpm build:packages)
npm ci
npm install --no-save --ignore-scripts --install-links ../braccato/packages/theme-compiler
cmp node_modules/@braccato/theme-compiler/dist/lyrics_theme_bg.wasm ../braccato/packages/theme-compiler/dist/lyrics_theme_bg.wasm
export BL_LOCAL_CORE="$(realpath ../braccato/packages/core-rs)"
npm run theme:test
npm run build
```

To try the build in Chrome, load `dist/chrome` as an unpacked extension in a separate profile. Enable **Display → Fullscreen → Animated player background**. Leave Shaders disabled to see the built-in background. Try the [full settings example](video-palette.rics) or this short version in the theme editor, then switch between Song and Video to compare the album fallback with the live palette.

```css
@lyrics {
  line:active { color: video.primary; }
  word { glow { enabled: true; color: video.secondary; opacity: video.brightness; } }
}
```

Use the fixture and environment from [How to reproduce](#how-to-reproduce) and the [packaged extensions](#testing-the-packaged-extensions).

```sh
export HEADED=1
node benchmarks/media/verify.js
CASES=video+lyrics,video+lyrics+next,video+lyrics+next+live+warp+container+palette,video+lyrics+next+live+gpuBack+container+palette,art+lyrics+next+warp,art+lyrics+next+gpuBack \
  node benchmarks/media/run.js > "$work/repeat.jsonl"
RUNS=1 CASES=video+lyrics+next+live+gpuBack+container+palette+profile \
  node benchmarks/media/run.js > "$work/profile.jsonl"
CHROME_PATH=/path/to/chrome-for-testing BUILTIN=1 REAL_TABS=1 node --import ./benchmarks/media/tab-visibility.js benchmarks/media/extensions.js
CHROME_PATH=/path/to/chrome-for-testing REAL_TABS=1 node --import ./benchmarks/media/tab-visibility.js benchmarks/media/extensions.js
```

### Measurement and release decision

**Keep the shared background experimental.** The repeat used one WebGPU device for both surfaces. The median combined video trial used 3.2% less Chrome CPU and 35.4% less render-engine time, but submitted 46.5% fewer background frames and imported fewer video frames. The 10% improvement target at matched cadence is unproven. Lyrics-only medians were within the proposed 5% margin on the repeat. The first batch exceeded it on CPU.

Three trials per case in a visible Chrome window on Intel UHD 630, with two seconds of warmup and five seconds measured. The figures below are medians from the repeat. CPU, render and main are ms/s. Frame rates count actual lyric draws and background submissions. Drops are total video playback drops across all three trials. Both combined cases run the same local lyric renderer with video color subscriptions, the same clip, native capture and the 300×150 background.

| Workload | Chrome CPU | Render | Main | Lyrics/s | Background/s | Video imports/s | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Video and published lyrics | 794.6 | 129.8 | 48.4 | 60.0 | — | — | 6 |
| Video and local lyrics | 810.0 | 129.5 | 51.7 | 60.0 | — | — | 1 |
| Video, lyrics and Phase 1 | 1216.5 | 384.9 | 90.8 | 56.4 | 56.4 | 30.0 | 5 |
| Video, lyrics and shared WebGPU | 1177.1 | 248.6 | 106.3 | 46.6 | 30.2 | 21.4 | 9 |
| Art, lyrics and Phase 1 | 927.6 | 245.0 | 56.8 | 47.6 | 47.6 | — | — |
| Art, lyrics and shared WebGPU | 842.2 | 218.2 | 63.6 | 53.0 | 39.4 | — | — |

The host ran other tasks during the measurements. The first batch even reversed the relative video output rates, with 36.4 background submissions/s on Phase 1 and 42.0 on shared WebGPU. The [raw trials](phase234.csv) include both batches (`results` and `repeat`) and two separate timestamp runs (`profile` and `profrep`). The first batch recorded device counts before asynchronous lyric startup, so missing counts are left blank. The repeat measures after playback. Repeat longer paired tests on idle integrated and discrete GPUs and WebGL2 before enabling this by default.

- A separate repeat with timestamps recorded 109 paired GPU samples. Mean CPU time in the external-texture import call was 0.37 ms per import. Mean GPU ingestion was 0.59 ms, final output 0.54 ms and the interval from ingestion through output 1.64 ms. Import timing excludes deferred GPU work. The video pipeline allocated 655,616 bytes of offscreen textures, excluding presentation, driver allocations, buffers and the decoded video.
- Median setup through source assignment on the repeat was 302 ms for WebGPU and 28 ms for Phase 1 on video. This includes asynchronous device acquisition for WebGPU and excludes time to first presentation. The WebGPU Wasm grew by 20,062 bytes and WebGL2 by 15,744 bytes against beta.34. The optional Chrome background asset was 17,859 bytes after minification.
- On a fixed SDR gradient the mean absolute channel difference from Kawarp was 0.039 of 255 and the maximum was 1. On the first paused test frame the mean was 1.30 and the maximum was 8. These comparisons use a frozen clock, equal dimensions and disabled automatic dimming. They do not establish moving-video or HDR parity.
- On a sustained word, 20 color changes preserved generation, line upload count, layout count, selected text and scroll position in WebGPU scroll and WebGL2 stage views. Identical and stale samples left the renderer idle. Browser checks cover resize, crossfade after lyrics unmount, device replacement, reduced motion, fullscreen, a Document PiP renderer and SDR fallback. The suspension test combines simulated visibility changes with a browser freeze/resume. Chrome accepted an explicit extended canvas probe on the SDR machine. With highlight gain set to 1, a mid-gray input of 128 read back as 128 on both the SDR and extended sRGB canvases. Normal display detection kept the background SDR. Packaged Chrome checks cover playback, pause, seek, ads, preference changes and coexistence with Shaders using a local intercepted player.

## Submission and background-tab retest

**Keep the two surfaces on one device and schedule them independently.** The extension uses this configuration. The batching experiment is available through the renderer's `batch: true` option.

With batching enabled, the common WebGPU lyric pass can take a ready background command buffer on the same device. Both buffers go into one synchronous `queue.submit`, preserving the lifetime of the external video texture. Each surface can present independently when the other sleeps. The background checks queue completion every second presentation and stops scheduling work after four unconfirmed frames. The next completion wakes it. Previously it asked for completion every frame, retried on each animation callback and allowed two outstanding frames. This trades a larger possible queue for fewer round trips. A completion delay includes browser scheduling and other work on the device.

### Method

Chrome 146, Intel UHD 630, SDR, 1280×720 window, the same 30 fps silent H.264 clip and 300×150 background as above. Unless marked as a single run, each row summarizes three trials with two seconds of warmup and five seconds measured. Hidden and paused cases settle another 1.2 seconds first. Timers in a hidden page can fire late, so rates use actual elapsed time. CPU, render and main are medians in ms/s, frame and queue rates are medians per second, drops are totals. The [per-trial results](submissions.csv) include raw counts, elapsed milliseconds and the summed duration of synchronous submit calls. Scenario names use the final flags, including `+batch` for trials made when batching was the prototype default. Empty fields were unavailable or uninstrumented.

The 30 Hz control limits the animation callbacks of both surfaces in the test harness. The product has no new frame-rate cap. The split control takes the same prepared buffers and calls `submit` separately for each. This isolates the API call count from the change to queue checkpoints. The before control uses the prior local renderer build and palette sampler. WebGPU counts exclude WebGL commands in the Phase 1 case. Import counts reflect the latest available decoded frame when a background draw runs. Slow gaps above 25 ms are expected in the capped test.

### Final independent scheduling

The final run used the same device for both surfaces. Each surface submits when ready. The new background completion policy is active, with no change to video settings, resolution or output cadence targets.

| Native refresh | CPU | Render | Main | Lyrics/s | Background/s | Imports/s | WebGPU submits/s | Completions requested/s | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Video and Phase 1 | 1168.2 | 396.4 | 88.8 | 59.0 | 59.0 | 30.0 | 59.0 | 0.0 | 9 |
| Video, prior WebGPU | 1143.9 | 342.7 | 87.9 | 59.4 | 52.6 | 28.8 | 112.0 | 52.6 | 0 |
| Video, updated WebGPU | 1128.4 | 359.5 | 88.4 | 59.6 | 58.6 | 30.0 | 118.2 | 29.2 | 0 |
| Art, prior WebGPU | 775.1 | 270.3 | 49.5 | 59.8 | 51.6 | 0.0 | 111.4 | 51.6 | 0 |
| Art, updated WebGPU | 810.8 | 294.5 | 49.6 | 59.8 | 57.8 | 0.0 | 117.6 | 29.0 | 0 |

Against Phase 1, the updated WebGPU video path used **3.4% less CPU and 9.3% less render time**, delivered nearly the same frame rate and recorded zero playback drops. The nine Phase 1 drops came from one trial. This falls short of the proposed 10% threshold. Against the prior WebGPU path, the background delivered 11.4% more frames with 44.5% fewer completion requests, 1.4% less CPU and 4.9% more render time. Artwork delivered 12% more frames with 4.6% more CPU and 9% more render time. Keep this opt-in, particularly on battery.

A final single-run check of the independent path confirmed zero draws, submits, imports and readbacks while hidden or paused. Hidden video used 247.1 ms/s Chrome CPU, hidden artwork used 7.3 and visible paused video used 4.0. See [the video probes](#hidden-and-paused-playback) for the difference in decoder behavior. The independent and batched runs use the same visibility handling.

### Queue scheduling control

A separate native-refresh run compared three ways to present the same effects with the updated completion policy. Each used one device and imported 30 video frames/s. All three recorded zero drops.

| Presentation | CPU | Render | Lyrics/s | Background/s | WebGPU submits/s | Time inside submit (ms/s) | Mean completion delay (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Independent callbacks | 1064.2 | 363.5 | 60.0 | 59.8 | 119.8 | 2.5 | 21.5 |
| Shared callback, split calls | 1076.3 | 362.5 | 60.0 | 59.2 | 119.2 | 1.9 | 19.6 |
| Shared callback, batched call | 1130.1 | 353.9 | 59.6 | 58.4 | 62.4 | 1.4 | 24.3 |

Independent callbacks used 5.8% less CPU and 2.7% more render time than batching. The 1.1 ms/s difference in synchronous call time was small compared with the difference in total CPU. Keep the batching experiment available for other adapters. The results do not support assuming that cutting browser calls in half will save substantial power.

### Initial batching experiment

At native refresh the batched WebGPU path delivered **12.2% more background frames** than the prior WebGPU path with similar lyric cadence. It cut submissions by 44.3% and completion requests by 43.9%. Chrome CPU rose 0.9% and render-engine time rose 3.6%. Profiled time inside `submit` fell from 2.9 to 1.6 ms/s. Deferred browser and GPU work is outside that call. The median trial's mean delay until a completion callback rose from 22.0 to 25.7 ms. Neither quantity measures input-to-display latency.

| Native refresh | CPU | Render | Main | Lyrics/s | Background/s | Imports/s | WebGPU submits/s | Completions requested/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Video and published lyrics | 844.7 | 130.1 | 51.3 | 60.0 | — | — | 60.0 | 0 |
| Video and local lyrics | 852.1 | 130.6 | 56.0 | 60.0 | — | — | 60.0 | 0 |
| Video, lyrics and Phase 1 | 1088.7 | 403.9 | 81.2 | 60.0 | 60.0 | 30.0 | 60.0 | 0 |
| Video, lyrics and prior WebGPU | 1154.7 | 339.8 | 92.4 | 59.6 | 52.4 | 29.4 | 112.0 | 52.4 |
| Video, lyrics and batched WebGPU | 1165.3 | 352.0 | 93.2 | 59.4 | 58.8 | 30.0 | 62.4 | 29.4 |
| Art, lyrics and prior WebGPU | 792.9 | 265.0 | 51.6 | 59.8 | 50.6 | — | 110.4 | 50.6 |
| Art, lyrics and batched WebGPU | 829.3 | 283.9 | 54.2 | 59.2 | 56.6 | — | 59.8 | 28.2 |

All native runs recorded zero dropped video frames. Versus Phase 1, batched WebGPU used 12.8% less render-engine time but 7.0% more CPU, with slightly fewer draws. Lyrics alone stayed within 1% of published CPU and render time. The combined path still lacks a consistent 10% saving without a regression elsewhere. Keep it experimental.

| 30 Hz control | CPU | Render | Lyrics/s | Background/s | Imports/s | WebGPU submits/s | Completions requested/s | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Phase 1 | 782.9 | 233.7 | 30.0 | 30.0 | 30.0 | 30.0 | 0 | 0 |
| Prior WebGPU | 902.7 | 212.0 | 30.0 | 30.0 | 27.4 | 60.0 | 30.0 | 15 |
| Split WebGPU | 824.5 | 213.5 | 30.0 | 30.0 | 30.0 | 60.0 | 15.0 | 0 |
| Batched WebGPU | 898.5 | 250.7 | 30.0 | 30.0 | 30.0 | 32.6 | 15.0 | 0 |

The split and batched controls had similar synchronous submit cost (0.9 and 1.0 ms/s). The split control used less CPU and render time at this cadence. The prior WebGPU case processed fewer source frames and had one run with 15 drops. The 30 Hz results show why a lower submission count alone cannot establish an efficiency gain.

### Hidden and paused playback

| Workload | CPU | Render | Main | Palette polls/s | Video frames/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hidden video alone | 7.5 | 0.6 | 0.6 | 0 | 0 |
| Hidden video, lyrics and prior WebGPU | 219.4 | 0.7 | 1.5 | 1.1 | ~30 |
| Hidden video, lyrics and updated WebGPU | 181.8 | 0.6 | 1.4 | 0 | ~30 |
| Hidden artwork, lyrics and updated WebGPU | 7.3 | 0.6 | 0.8 | 0 | 0 |
| Visible paused video, lyrics and updated WebGPU | 6.0 | 0 | 1.2 | 2.4 | 0 |

The initial idle tests used the batching experiment. All idle cases recorded zero lyric and background draws, WebGPU submissions, buffer writes, render passes, completion requests, video imports and sample readbacks. The prior renderer already stopped drawing in this case. The updated renderer explicitly cancels pending animation and idle callbacks in the hidden document and refreshes on return. The main page suspends background source checks, palette sampling, player snapshot polling and fallback quality checks. A visible PiP window keeps its own rendering, snapshots and requested colors. The packaged test verifies polling separately from the isolated rendering fixture.

The range across hidden video trials overlaps (161–272 ms/s before, 176–217 after). Total Chrome CPU includes playback and the foreground cover tab. These are short silent-video tests. They cannot establish a CPU saving during music playback or estimate battery drain. The extension leaves the user's playback state and media source alone.

A separate probe isolated the remaining playback cost. It ran each consumer only before the tab switch, then waited 7.7 seconds hidden and measured for at least 3.5 seconds. These are single runs. Chrome suspended the silent video in the first two rows. The last three kept decoding even with no active sampling. Those cases have different media workloads, so subtracting the first row would misattribute browser playback CPU to extension code.

| Consumer before hiding | Chrome CPU (ms/s) | Decoded frames | Playback advance (s) | Render (ms/s) |
| --- | ---: | ---: | ---: | ---: |
| Video alone | 2.6 | 0 | 0 | 0 |
| Video frame callbacks only | 5.5 | 0 | 0 | 0 |
| External texture imports only | 225.2 | 105 | 3.63 | 0 |
| 32×32 canvas draws only | 217.5 | 113 | 3.66 | 0 |
| Updated WebGPU with lyrics and palette | 186.9 | 116 | 3.89 | 0 |

### Chrome video decoding with audio

The short clip above has no audio track. A visible frame read can still affect the hidden tab. [Chrome 146 counts recent frame requests as capture for five seconds](https://chromium.googlesource.com/chromium/src/+/refs/tags/146.0.7680.80/third_party/blink/renderer/platform/media/web_media_player_impl.cc#4045). On this desktop, that prevented a video-only player from pausing at the tab switch. The player [checks separately whether it can disable just the video track after ten seconds](https://chromium.googlesource.com/chromium/src/+/refs/tags/146.0.7680.80/third_party/blink/renderer/platform/media/web_media_player_impl.cc#3689). That path needs both audio and video. Capture, native video PiP, media Chrome classifies as streaming and long keyframe intervals can prevent it.

The new fixture plays a 40-second fragmented MP4 through MediaSource with 720p30 H.264, two-second keyframes and an unmuted AAC track containing digital silence. After 4.5 seconds of foreground playback, a second tab covers the player. Measurements start 12.5 seconds later and last at least five seconds. Every run checks that audio bytes and playback time advance while hidden and that video decoding resumes on return. The WebGPU case also checks that both surfaces resume.

The floating window used to keep a live `captureStream()` track after a switch to Song mode. The mirror test isolates this by keeping the same A/V source under the artwork, then returning to Video mode. It exercises the production mirror without rendering a second window. A separate packaged test opens a real Document PiP window, switches modes, simulates PiP visibility changes, and checks capture tracks, palette polls and player lookups through closure.

The table reports medians and full CPU ranges from the [per-trial results](decoder.csv). Trials overlapping a second browser benchmark or a build were excluded.

| Hidden workload | Runs | Chrome CPU (ms/s) | Video decoded (frames/s) | Render (ms/s) |
| --- | ---: | ---: | ---: | ---: |
| Song mode, old mirror | 3 | 240.5 (200.1–304.1) | 30.0 | 0.0 |
| Song mode, updated mirror | 3 | 34.7 (33.5–36.5) | 0.0 | 0.0 |
| Lyrics, WebGPU background and video colors | 3 | 35.8 (26.7–36.5) | 0.0 | 0.0 |
| Player alone | 1 | 33.4 | 0.0 | 0.0 |

CPU covers Chrome processes, including the foreground tab. The i915 render counter measures graphics rendering and excludes the dedicated decoder. Use decoded frames to check video work. These results apply to the offline fixture. A visible window showing video or requesting live colors still needs frames. Chrome decides when to suspend decoding, so releasing a track after its delayed check may have no immediate effect. The fix never seeks, pauses or replaces the player source.

To repeat this test, use the local build and environment from the next section. For the old mirror comparison, add the pre-fix `src/modules/ui/pictureInPicture/videoMirror.ts` to the reference snapshot described below and append `,$song+before` inside the quoted case list.

```sh
ffmpeg -v error -f lavfi -i testsrc2=size=1280x720:rate=30 \
  -f s16le -ar 48000 -ac 2 -i /dev/zero -t 40 -c:v libx264 -profile:v high -level 3.1 \
  -threads 5 -g 60 -keyint_min 60 -sc_threshold 0 -preset veryfast -crf 23 -pix_fmt yuv420p \
  -c:a aac -movflags +empty_moov+frag_keyframe+default_base_moof "$work/av.mp4"
song=video+measure+hidden+mse+song
v=video+lyrics+next+live+gpuBack+container+palette+measure
HEADED=1 CLIP="$work/av.mp4" RUNS=3 CASES="video+measure+hidden+mse,$v+hidden+mse,$song" \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/run.js > "$work/decoder.jsonl"
```

### Cost when unused

With the default theme, the animated background off and no video bindings, Better Lyrics skips loading the background module and starts no capture loop. Album sampling runs only when a theme needs album values. The lyric renderer still has a 48-byte palette uniform per device, a revision check and a shader branch for ordinary colors.

In [three interleaved trials per configuration](disabled.csv) using the same 4.5-second fixture, the published renderer (2.0.0-beta.36) and this build both submitted 270 command buffers for 270 lyric draws in every default-theme run. Both recorded zero video texture imports and zero media compute passes. Median render-engine times were 131.8 and 131.6 ms/s respectively. Median Chrome CPU times were 924.8 and 882.7 ms/s, with overlapping ranges. These measurements cannot rule out small costs. A positive control with live colors and background enabled recorded 128–136 media passes per run. The counter distinguishes the media pipelines from ordinary glow work.

The packaged Chrome check also plays video without a lyric surface, first on the default theme and again after removing the reactive theme and disabling the background. In each 1.5-second window the player advanced 45 frames with no extension video callbacks, imports, GPU submissions, compute passes, readbacks, palette copies or background timer ticks.

### Repeating the comparison

Use the [local build](#reproducing-the-local-build) and [fixture](#how-to-reproduce) above. For the before cases, first save the pre-optimization renderer's built `js`, `pkg` and `dist` directories and the corresponding extension's `src/modules/ui/mediaColors.ts` together in `$PREVIOUS_CORE`. Omit the before cases and unset that variable if a reference build is unavailable.

```sh
export HEADED=1
v=video+lyrics+next+live+gpuBack+container+palette+measure
gl=video+lyrics+next+live+warp+container+palette+measure
a=art+lyrics+next+gpuBack+measure
CASES="$v+hz30+before,$v+hz30+split,$v+hz30+batch,$gl+hz30" node benchmarks/media/run.js > "$work/capped.jsonl"
CASES="$v+before,$v+batch,$gl,video+lyrics+measure,video+lyrics+next+measure,$a+before,$a+batch" node benchmarks/media/run.js > "$work/native.jsonl"
CASES="video+measure+hidden,$v+hidden+before,$v+hidden+batch,$a+hidden+batch,$v+paused+batch" \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/run.js > "$work/idle.jsonl"
probe=video+measure+hidden+probe
RUNS=1 MS=3500 SETTLE=7700 CASES="video+measure+hidden,$probe+rvfc,$probe+external,$probe+canvas,$v+hidden+batch" \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/run.js > "$work/late.jsonl"
CASES="$v+batch,$v,$v+split" node benchmarks/media/run.js > "$work/queue.jsonl"
CASES="$v+before,$v,$gl,$a+before,$a" node benchmarks/media/run.js > "$work/final.jsonl"
RUNS=1 CASES="$v+hidden,$a+hidden,$v+paused" \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/run.js > "$work/standby.jsonl"
CHROME_PATH=/path/to/chrome-for-testing BUILTIN=1 REAL_TABS=1 \
  node --import ./benchmarks/media/tab-visibility.js benchmarks/media/extensions.js
```

The Node 24 preload turns off Playwright's forced focus in memory for this run. The harness restores Chrome's background throttling defaults, opens a second tab, checks real document visibility and verifies that rendering resumes. The packaged test counts interval callbacks in both the page and extension worlds. It verifies that the PiP host publishes visibility separately from window lifetime. The separate renderer check exercises a real Document PiP window and holds GPU completion notifications to verify backpressure.

## How to reproduce

Use the extension checkout containing this benchmark and the media color feature. Install its locked dependencies and prepare the theme compiler per [CONTRIBUTING.md](../../CONTRIBUTING.md). This capture used Node 24, Chrome 146.0.7680.80, FFmpeg 7.0.2, DejaVu Sans, an i5-8300H and Intel UHD 630 on Linux. The harness reads the Intel i915 render-engine counters from Chrome's GPU process. It needs access to that process's fdinfo. It verifies hardware adapters and fails on a software fallback. Other GPU families need a matching counter implementation.

Run from the repository root. Inputs live in a temporary directory. The page and silent video are served entirely through Playwright interception. No account or live music is involved.

```sh
npm ci
npm run theme:build
work=$(mktemp -d)
npm pack --ignore-scripts --pack-destination "$work" @kawarp/core@1.3.1
tar -xf "$work/kawarp-core-1.3.1.tgz" -C "$work"
ffmpeg -v error -f lavfi -i testsrc2=size=1280x720:rate=30 -t 16 -an \
  -c:v libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -movflags +faststart "$work/motion.mp4"
export KAWARP="$work/package" CLIP="$work/motion.mp4"
export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/intel_icd.json
export VK_ICD_FILENAMES="$VK_DRIVER_FILES"
node benchmarks/media/run.js > "$work/results.jsonl"
CASES=video+lyrics+warp,video+lyrics+warp+cap15,video+lyrics+warp+palette ALBUM=1 \
  node benchmarks/media/run.js > "$work/controls.jsonl"
```

Override `CHROME_PATH`, `FONT`, `RUNS`, `MS` or comma-separated `CASES` as needed. Use a longer clip for longer windows. The default suite runs in forward, reverse and rotated order. Each trial gets a fresh page with two seconds of warmup and five seconds of measurement. The controls run exercises video capture limits and a CSS-only request for a video color. The album test measures time from setting a new 60×60 PNG data URL through publishing the CSS colors, with ten warmups and 100 distinct measured covers. It excludes network latency and applying a new lyric program.

### Measurement boundaries

- The fixture uses the pinned Braccato Wasm, the bundled Default theme, 100 synthetic word-timed lines, a 540×600 lyrics viewport and a 1280×720 page at device scale 1. The 30 fps H.264 clip displays at 640×360. The artwork fixture uses a fixed gradient. Playback snapshots arrive once a second.
- The background uses the Shaders lockfile version of Kawarp and its defaults for eight blur passes, 208×117 video samples, 250 ms smoothing and float32 history. The fixture omits extension UI, YouTube Music scripts, audio analysis and networking.
- The `palette` case requests a video CSS variable and requires zero CPU reads. With `gpuBack` it also enables the WebGPU palette and checks for GPU publications during playback. The separate album test verifies that each cover publishes its CSS colors.
- CPU is the summed Chrome process CPU delta for PIDs present at both boundaries, in ms per elapsed second. 1,000 means one logical CPU fully occupied. Main is CDP TaskDuration in ms/s, a wall-time measure of main-thread work that can include stalls. Do not add it to CPU.
- GPU is the delta of i915 render-engine nanoseconds for the Chrome GPU process, deduplicated by DRM client, converted to ms/s. It excludes separate video and copy engines. A zero indicates no measured render-engine activity on that path. Headless results omit physical display presentation, HDR verification, power and end-to-end latency.
- Callbacks count animation callbacks. Slow gaps exceed 25 ms. Dropped frames come from video playback quality counters. Compare timing alongside delivered work. A run can appear cheaper by producing fewer frames.
