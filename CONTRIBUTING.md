# Contributing to Better Lyrics

Thanks for your interest in contributing! This guide covers both code and translation contributions.

## Issue-First Policy

**Open an issue before submitting a PR.** Discuss proposed changes first to ensure alignment with project direction. PRs without prior discussion may be closed.

Exception: Typo fixes and small documentation updates can be submitted directly.

## AI-Generated Code Policy

**We do not accept AI-generated pull requests from outside contributors.** If you prompted an agent
to produce a change and are not in a position to defend every line of it on review, do not open a
pull request.

This is not an objection to the tools. It is that reviewing a patch nobody on either side
understands costs more than writing the change ourselves, and this codebase has a lot of load-bearing
context an agent cannot infer: the MAIN/ISOLATED content script split, the UI guard baselines, and a
renderer that lives in a [separate repository](https://github.com/better-lyrics/braccato).

**Instead, [open a feature request](https://github.com/better-lyrics/better-lyrics/issues/new/choose).**
A clear description of the problem, what you expected, and why it matters is genuinely more useful to
us than a patch, and costs you less. Bug reports with reproduction steps are always welcome.

If you do use an agent as an assistant on a change you wrote, understand, and have tested yourself,
say so in the PR description. Undisclosed agent-authored PRs are closed without review.

Maintainers running agents against this repo should read [AGENTS.md](AGENTS.md), which covers the
verification gates and the attribution required on agent-authored PRs.

## Development Setup

### Prerequisites

- Node.js 22.12+ (see `engines` in `package.json`)
- npm
- Rust stable with the `wasm32-unknown-unknown` target and `wasm-pack` 0.15.1 for the theme compiler

### Getting Started

```bash
git clone https://github.com/better-lyrics/better-lyrics.git
cd better-lyrics
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --version 0.15.1 --locked
npm install
npm run build
```

For loading the extension in your browser, see [Manual Installation](README.md#manual-installation) in the README.

### Development Commands

```bash
npm run dev       # Watch mode with hot reload
npm run build     # Production build
npm run lint      # Run linter & formatter
npm run typecheck # TypeScript type check
```

### Working on the theme compiler

The [lyrics language](STYLING.md#writing-a-lyrics-theme) lives in `theme-compiler/`. The dev, typecheck and build commands generate its Wasm and JavaScript bindings. After editing Rust, run `npm run theme:test` to rebuild and check the Rust compiler and the RICS integration. The extension loads this module only when it encounters `@lyrics`. The compiler and renderer have separate binaries.

### Working on the renderer

For the fastest standalone loop use the [Braccato demo](https://github.com/better-lyrics/braccato).
For real-site checks put a matching Braccato checkout beside this repo, or set `BRACCATO_DIR`
to its root. Install pnpm as specified in Braccato's package.json. The helper installs missing
Node dependencies and needs the Rust tools above. For live tests install Chrome for Testing
once with `npx playwright-core install chromium --no-shell`, or point `CHROME_PATH` at a
Chromium executable that supports unpacked extensions.

```bash
npm run bl -- dev                       # Watch both repos and open YouTube Music
npm run bl -- build                     # Just prepare dist/chrome
npm run bl -- build --published         # Use the installed exact pin
npm run bl -- test --jobs 2 ui-guards   # Match self-check paths in this repo
npm run bl -- browser stage song-switch # Run Braccato browser checks by filename stem
npm run bl -- compare --headless        # Braccato's offline visual report
npm run bl -- smoke --published         # Check the real site with the pinned renderer
npm run bl -- smoke --video VIDEO_ID    # Also check playback and lyrics for an 11-character ID
```

Local mode resolves the renderer, shared modules, CSS and Wasm from `packages/core-rs`.
Other packages stay pinned. There are no global links. Regular release builds use installed
packages. The helper prints a build ID visible in Chrome's extension version and writes both
revisions, the renderer source and asset hashes to `dist/chrome/build-info.json`. Live commands
check the loaded manifest, font indexes and assets and compile the packaged Wasm modules
in a separate verification tab. When the renderer ships a WebGL fallback and dictionaries,
the helper verifies those files too. The player still loads them on demand. Run one Chrome
build at a time per worktree because these commands share the output directory.

`dev` watches extension and renderer sources, including Rust, shaders, styles and themes.
It reopens Chromium with the same temporary profile and restores the YouTube Music URL
and playback time when possible. Stop it with Ctrl+C. `smoke` uses a fresh muted browser
offscreen. Use `--headed` to observe it or `--no-headed` for unattended development. A
consent page, unavailable song, ad or missing lyrics can prevent a live check from passing.
Use a public track with known lyrics. On a Linux host without WebGPU, `--software` opts
into Chromium's experimental SwiftShader WebGPU flags for this test profile only.
Keep the browser sandbox enabled and use this mode only for functional checks.

The default self-check suite runs up to four isolated processes at once. Pass one or more
path fragments to `npm run selfcheck --` to run their union. Each fragment must match.
Use `--jobs 1` to debug serially. Run the full suite before submitting changes.
The theme compiler, default theme and local renderer have separate content caches under
`node_modules/.cache/blyrics`. Set `BL_REBUILD=1` to bypass these caches.

## Code Guidelines

### Imports

- Use path aliases: `@core/*`, `@constants`, `@utils`, `@modules/*`
- Named imports only: `import { foo } from "module"` (no `import * as`)
- Never import from `@/index` (causes content script execution in wrong context)

### DOM & Security

- Never use `innerHTML` - use `createElement`, `textContent`, `replaceChildren`
- No empty catch blocks - always log errors with context

### Error Logging

- Content scripts: Use `log()` from `@utils` with constants from `@constants`
- Options/extension pages: Use `console.error()` with log prefix constants

### Style

- No inline comments unless essential
- Section dividers format: `// -- Section Name --------------------------`

## Pull Request Process

1. Open an issue first (unless trivial fix)
2. Fork and create a feature branch
3. Follow code guidelines above
4. Ensure typecheck, lint & builds pass ( `npm run typecheck` `npm run lint` `npm run build`)

### Review Expectations

- PRs are reviewed for code quality, security, and alignment with project patterns
- Be prepared for feedback and iteration
- Large changes may require multiple rounds of review

## Translation Guide

Better Lyrics uses [Crowdin](https://crowdin.com/project/better-lyrics) for translation management.

### How to Contribute Translations

1. Visit the [Better Lyrics Crowdin project](https://crowdin.com/project/better-lyrics)
2. Select your language (or request a new one)
3. Translate strings directly in the Crowdin interface
4. Translations are automatically synced to the repository

### Translation Tips

- Keep translations concise - UI space is limited
- Preserve placeholders like `$1`, `$2` in strings
- Check context in the `description` field for each string
- **Match word count** - If the original is one word, use one word in translation. Multi-word translations can break layouts
- When confused between options, use your best judgement to pick the most concise term
- Avoid literal translations that sound unnatural - prefer what a native speaker would say

### Quality Standards

Translations that don't follow these guidelines may be removed:
- Using multiple words when the original is a single word
- Ignoring UI space constraints
- Translations that don't match the tone/context

When in doubt, check how similar apps translate the term in your language.

### I18n Key Naming Convention

Keys follow `<area>_<component>_<element>` pattern:
- `options_tab_general` - Options page, tab, general
- `marketplace_install` - Marketplace, install button
- `lyrics_source` - Lyrics display, source label

## Questions?

- Open a [discussion](https://github.com/better-lyrics/better-lyrics/discussions)
- Join our [Discord](https://discord.gg/UsHE3d5fWF)
