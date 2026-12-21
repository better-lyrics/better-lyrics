#[derive(Clone, Copy)]
pub enum Output {
    Css(&'static str),
    Variable(&'static str),
    Setting(&'static str),
    Special,
    Nested,
}
use Output::*;

pub fn accepts_color(name: &str) -> bool {
    matches!(
        name,
        "color"
            | "inactive-color"
            | "unsung-color"
            | "past-color"
            | "upcoming-color"
            | "plate-accent-color"
            | "plate-tail-color"
            | "paired-color"
            | "active-color"
            | "arc-color"
            | "track-color"
            | "pulse-glow-color"
            | "stage-background"
            | "stage-border-color"
            | "browsing-active-border-color"
            | "long-color"
            | "message-color"
            | "icon-color"
            | "fill"
            | "background"
            | "border-color"
    )
}

pub const ROOT: &[&str] = &[
    "stage",
    "pip",
    "panel",
    "empty",
    "scroll",
    "line",
    "line:active",
    "line:rtl",
    "line:hover",
    "backing",
    "word",
    "syllable",
    "letter",
    "translation",
    "romanization",
    "instrumental",
    "credits",
    "credits:hover",
    "word:active",
    "@keyframes",
];

macro_rules! properties {
    ($prefix:literal, $($name:literal $(=> $output:expr)?),+ $(,)?) => {
        &[$(($name, properties!(@output $prefix, $name $(, $output)?))),+]
    };
    (@output $prefix:literal, $name:literal) => { Variable(concat!($prefix, $name)) };
    (@output $prefix:literal, $name:literal, $output:expr) => { $output };
}

pub fn fields(path: &str) -> &'static [(&'static str, Output)] {
    type Fields = Vec<(&'static str, Output)>;
    static EXPANDED: std::sync::LazyLock<std::collections::BTreeMap<&str, Fields>> =
        std::sync::LazyLock::new(|| {
            let mut all = std::collections::BTreeMap::new();
            for path in [
                "line",
                "word",
                "syllable",
                "letter",
                "line focus",
                "line focus before",
                "line focus after",
            ]
            .into_iter()
            .chain(crate::paint::ROWS.iter().copied())
            {
                let mut list = base_fields(path).to_vec();
                for &key in crate::motion::FRAME
                    .iter()
                    .chain(["animation", "animation-timeline", "handoff"].iter())
                {
                    if matches!(key, "transform" | "easing") || list.iter().any(|v| v.0 == key) {
                        continue;
                    }
                    if path.starts_with("line focus") && !crate::paint::accepts(key) {
                        continue;
                    }
                    if !matches!(path, "line" | "line:hover")
                        && matches!(
                            key,
                            "background"
                                | "plate-bands"
                                | "plate-clip"
                                | "plate-origin"
                                | "plate-keyframe"
                                | "border-color"
                                | "backdrop"
                                | "border-width"
                                | "border-radius"
                                | "plate-scale"
                                | "plate-scale-y"
                                | "plate-tail-color"
                                | "plate-accent-color"
                        )
                    {
                        continue;
                    }
                    list.push((key, Special));
                }
                all.insert(path, list);
            }
            all
        });
    EXPANDED
        .get(path)
        .map_or_else(|| base_fields(path), Vec::as_slice)
}
fn base_fields(path: &str) -> &'static [(&'static str, Output)] {
    match path {
        "stage" => properties!("stage-",
            "font-size",
            "translation-size" => Variable("stage-translated-font-size"),
            "font-weight",
            "letter-spacing",
            "gap" => Variable("stage-padding"),
            "offset" => Variable("stage-scroll-timing-offset"),
            "credits-color",
            "credits-size" => Variable("stage-credits-font-size"),
            "credits-opacity",
            "decoration-entry" => Variable("stage-animate-decoration-entry"),
        ),
        "pip" => properties!("pip-",
            "font-size",
            "translation-size" => Variable("pip-translated-font-size"),
            "font-weight",
            "letter-spacing",
            "gap" => Variable("pip-padding"),
            "offset" => Variable("pip-scroll-timing-offset"),
            "credits-color",
            "credits-size" => Variable("pip-credits-font-size"),
            "credits-opacity",
            "credits-inset" => Variable("pip-credits-padding-inline"),
            "inset" => Variable("pip-line-inset"),
            "border-radius" => Variable("pip-line-border-radius"),
            "blur" => Variable("pip-line-blur"),
            "decoration-entry" => Variable("pip-animate-decoration-entry"),
        ),
        "panel" => properties!("",
            "background" => Css(".brs-host"),
            "border" => Css(".brs-host"),
            "border-radius" => Css(".brs-host"),
            "box-sizing" => Css(".brs-host"),
            "padding" => Css(".brs-host"),
            "mask",
            "backdrop",
            "content-top",
            "content-bottom",
            "content-left",
            "content-right",
            "padding-inline" => Css(".brs-host"),
            "padding-block" => Css(".brs-host"),
            "padding-top" => Css(".brs-host"),
            "padding-bottom" => Css(".brs-host"),
            "margin" => Css(".brs-host"),
            "box-shadow" => Css(".brs-host"),
            "animate-decoration-entry",
            "decoration-duration",
            "decoration-easing",
            "decoration-origin",
            "decoration-flow",
            "decoration-reveal",
            "decoration-from",
            "translation-delay",
            "no-lyrics-text",
            "no-lyrics-icon",
            "message-size",
            "message-weight",
            "message-spacing",
            "message-color",
            "message-align",
            "icon-size",
            "icon-weight",
            "icon-color",
            "icon-line-height",
            "icon-gap",
            "fade",
            "fade-top",
            "fade-bottom",
            "expression-strength",
            "disable-richsync" => Setting("disable-richsync"),
            "hide-credits" => Setting("hide-credits"),
            "hide-instrumental-only" => Setting("hide-instrumental-only"),
            "passive-scroll-enabled" => Setting("passive-scroll-enabled"),
            "passive-scroll-seconds-per-line" => Setting("passive-scroll-seconds-per-line"),
            "passive-scroll-bottom-pause-s" => Setting("passive-scroll-bottom-pause-s"),
            "passive-scroll-top-pause-s" => Setting("passive-scroll-top-pause-s"),
            "passive-scroll-reset-duration-s" => Setting("passive-scroll-reset-duration-s"),
            "line-synced-animation-delay" => Setting("line-synced-animation-delay"),
            "lyric-ending-threshold-s" => Setting("lyric-ending-threshold-s"),
        ),
        "scroll" => &[
            ("offset", Variable("scroll-timing-offset")),
            ("enabled", Variable("animate-scroll")),
            ("duration", Setting("line-scroll-duration")),
            ("easing", Setting("line-scroll-start-easing")),
            ("target", Setting("target-scroll-pos-ratio")),
            ("pip-target", Variable("pip-target-scroll-pos-ratio")),
            ("early-seconds", Setting("early-scroll-consider-s")),
            ("active", Nested),
            ("above", Nested),
            ("below", Nested),
        ],
        "scroll active" => &[
            ("duration", Setting("line-scroll-active-duration")),
            ("easing", Setting("line-scroll-active-start-easing")),
        ],
        "scroll above" => &[
            ("duration", Setting("line-scroll-above-duration")),
            ("easing", Setting("line-scroll-above-start-easing")),
        ],
        "scroll below" => &[
            ("duration", Setting("line-scroll-below-duration")),
            ("easing", Setting("line-scroll-below-start-easing")),
        ],
        "empty" => &[("animation", Special)],
        "line" => properties!("line-",
            "hdr-gain" => Special,
            "word-spacing" => Variable("word-spacing"),
            "text-wrap" => Variable("text-wrap"),
            "optical-sizing" => Variable("font-optical-sizing"),
            "animate-scale" => Variable("animate-line-scale"),
            "enter-easing",
            "exit-easing",
            "timing-offset" => Variable("timing-offset"),
            "animate-fade" => Variable("animate-highlight-fade"),
            "fade-in-easing" => Variable("lyric-highlight-fade-in-easing"),
            "fade-out-easing" => Variable("lyric-highlight-fade-out-easing"),
            "background" => Variable("line-bg-color"),
            "border-color",
            "border-width",
            "border-radius",
            "align" => Variable("text-align"),
            "width" => Special,
            "glow-radius" => Special,
            "letter-spacing" => Variable("letter-spacing"),
            "font-family" => Variable("font-family"),
            "font-variation-settings" => Variable("font-variation-settings"),
            "font-size" => Variable("font-size"),
            "line-height" => Variable("line-height"),
            "font-weight-stages" => Variable("font-weight-stages"),
            "scale" => Variable("scale"),
            "gap" => Variable("padding"),
            "stage-background",
            "stage-border-width",
            "stage-border-color",
            "stage-radius",
            "stage-corners",
            "stage-hide-portrait",
            "margin-inline",
            "margin-block",
            "inset",
            "color" => Variable("lyric-inactive-color"),
            "lead-opacity",
            "shadow-duration",
            "shadow-easing",
            "hide-shadow-browsing",
            "lead-blur",
            "lead-blur-duration",
            "lead-blur-easing",
            "browsing-blur-duration",
            "browsing-blur-easing",
            "browsing-duration",
            "browsing-easing",
            "browsing-scale-duration",
            "browsing-scale-easing",
            "browsing-scale",
            "browsing-active-border-color",
            "margin-top",
            "preplay",
            "browsing-opacity" => Variable("line-opacity-browsing"),
            "browsing-blur" => Variable("line-blur-browsing"),
            "fade-out" => Variable("lyric-highlight-fade-out-duration"),
            "fade-in" => Variable("lyric-highlight-fade-in-duration"),
            "animation" => Special,
            "handoff" => Special,
            "animation-timeline" => Special,
            "translate-x" => Special,
            "translate-y" => Special,
            "scale-x" => Special,
            "scale-y" => Special,
            "font-weight" => Special,
            "opacity" => Special,
            "glow" => Special,
            "blur" => Special,
            "saturate" => Special,
            "sepia" => Special,
            "hue-rotate" => Special,
            "brightness" => Special,
            "transition" => Special,
            "focus" => Nested,
        ),
        "line focus" => &[
            ("width", Special),
            ("letter-spacing", Special),
            ("translate-x", Special),
            ("translate-y", Special),
            ("scale-y", Special),
            ("glow", Special),
            ("hdr-gain", Special),
            ("glow-radius", Special),
            ("opacity", Special),
            ("blur", Special),
            ("saturate", Special),
            ("sepia", Special),
            ("hue-rotate", Special),
            ("brightness", Special),
            ("scale", Special),
            ("scale-x", Special),
            ("font-weight", Special),
            ("step", Special),
            ("easing", Special),
            ("before", Nested),
            ("after", Nested),
        ],
        "line focus before" | "line focus after" => &[
            ("width", Special),
            ("letter-spacing", Special),
            ("translate-x", Special),
            ("translate-y", Special),
            ("scale-y", Special),
            ("glow", Special),
            ("hdr-gain", Special),
            ("glow-radius", Special),
            ("scale-step", Special),
            ("scale-easing", Special),
            ("filter-step", Special),
            ("filter-easing", Special),
            ("opacity-step", Special),
            ("opacity-easing", Special),
            ("opacity", Special),
            ("blur", Special),
            ("saturate", Special),
            ("sepia", Special),
            ("hue-rotate", Special),
            ("brightness", Special),
            ("scale", Special),
            ("scale-x", Special),
            ("font-weight", Special),
            ("step", Special),
            ("easing", Special),
        ],
        "line:active" => &[
            ("width", Special),
            ("letter-spacing", Special),
            ("translate-x", Special),
            ("translate-y", Special),
            ("scale-y", Special),
            ("glow", Special),
            ("glow-radius", Special),
            ("text-shadow", Variable("line-active-shadow")),
            ("backdrop", Variable("line-active-backdrop")),
            ("backdrop-opacity", Variable("line-active-backdrop-opacity")),
            ("background", Variable("line-active-bg-color")),
            ("border-color", Variable("line-active-border-color")),
            ("hdr-gain", Variable("active-hdr-gain")),
            ("color", Variable("lyric-active-color")),
            ("scale", Variable("active-scale")),
            ("opacity", Special),
            ("blur", Special),
            ("font-weight", Special),
            ("scale-x", Special),
            ("brightness", Special),
            ("saturate", Special),
            ("sepia", Special),
            ("hue-rotate", Special),
        ],
        "line:rtl" => &[
            ("align", Variable("rtl-text-align")),
            ("letter-spacing", Variable("rtl-letter-spacing")),
        ],
        "line:hover" => properties!("line-hover-",
            "color",
            "border-color",
            "opacity",
            "blur",
            "scale",
            "duration",
            "easing",
            "active-text-shadow" => Variable("line-hover-active-shadow"),
            "plate-clip",
            "plate-tail-color",
            "plate-accent-color",
            "plate-bands",
            "plate-keyframe",
            "plate-origin",
            "plate-scale-y",
            "plate-scale",
            "plate-duration",
            "plate-easing",
            "plate-lyrics-only",
            "background" => Variable("line-hover-bg-color"),
        ),
        "backing" => properties!(
            "backing-",
            "hdr-gain",
            "opacity",
            "line-height",
            "letter-spacing",
            "active-color",
            "inactive-color",
            "color",
            "margin-top",
            "font-weight",
            "font-size",
        ),
        "word" => properties!("word-",
            "hdr-gain" => Special,
            "timing-offset" => Variable("richsync-timing-offset"),
            "upcoming-color",
            "unsung-color",
            "past-color",
            "past-opacity",
            "upcoming-opacity",
            "active-opacity",
            "text-shadow",
            "rest-transform",
            "rise-easing",
            "rise-extra-duration",
            "wobble-timeline",
            "wobble-scope",
            "wobble-duration-ratio",
            "wobble-duration" => Variable("wobble-duration"),
            "wobble-easing",
            "wobble-peak-easing",
            "wobble-peak-offset",
            "wobble-settle-offset",
            "wobble-transform-from",
            "wobble-transform-to",
            "wobble-transform-peak",
            "wobble-transform-settle",
            "fill" => Variable("lyric-active-color"),
            "wobble" => Variable("animate-word-wobble"),
            "long-wrap-threshold" => Setting("long-word-wrap-threshold"),
            "width" => Special,
            "letter-spacing" => Special,
            "blur" => Special,
            "brightness" => Special,
            "hue-rotate" => Special,
            "saturate" => Special,
            "glow-radius" => Special,
            "animation" => Special,
            "handoff" => Special,
            "animation-timeline" => Special,
            "translate-x" => Special,
            "translate-y" => Special,
            "scale" => Special,
            "scale-x" => Special,
            "scale-y" => Special,
            "font-weight" => Special,
            "opacity" => Special,
            "glow" => Nested,
            "highlight" => Nested,
            "pulse" => Nested,
        ),
        "word highlight" => properties!("highlight-swipe-",
            "timeline",
            "enabled" => Variable("animate-highlight-swipe"),
            "easing",
            "start-from",
            "start-to",
            "end-from",
            "end-to",
            "lead" => Setting("swipe-lead-ratio"),
            "duration" => Setting("swipe-duration-ratio"),
            "direction" => Special,
            "progress" => Special,
            "feather" => Special,
        ),
        "word glow" => properties!("highlight-glow-",
            "timeline",
            "hdr-gain" => Variable("glow-hdr-gain"),
            "enabled" => Variable("animate-highlight-glow"),
            "color" => Variable("glow-color"),
            "long-color" => Variable("long-glow-color"),
            "long-threshold" => Variable("long-glow-threshold"),
            "radius" => Variable("highlight-glow-radius-from"),
            "radius-to",
            "duration-ratio",
            "min-duration",
            "easing",
            "opacity" => Special,
        ),
        "word pulse" => properties!(
            "word-pulse-",
            "timeline",
            "scope",
            "start",
            "weight",
            "width",
            "attack",
            "attack-easing",
            "hold",
            "settle",
            "settle-easing",
        ),
        "syllable" => &[
            ("glow-radius", Special),
            ("animation", Special),
            ("width", Special),
            ("letter-spacing", Special),
            ("blur", Special),
            ("brightness", Special),
            ("hue-rotate", Special),
            ("saturate", Special),
            ("handoff", Special),
            ("animation-timeline", Special),
            ("translate-x", Special),
            ("translate-y", Special),
            ("scale", Special),
            ("scale-x", Special),
            ("scale-y", Special),
            ("font-weight", Special),
            ("opacity", Special),
            ("glow", Special),
            ("hdr-gain", Special),
        ],
        "letter" => &[
            ("glow-radius", Special),
            ("animation", Special),
            ("width", Special),
            ("letter-spacing", Special),
            ("blur", Special),
            ("brightness", Special),
            ("hue-rotate", Special),
            ("saturate", Special),
            ("handoff", Special),
            ("animation-timeline", Special),
            ("translate-x", Special),
            ("translate-y", Special),
            ("scale", Special),
            ("scale-x", Special),
            ("scale-y", Special),
            ("font-weight", Special),
            ("opacity", Special),
            ("glow", Special),
            ("hdr-gain", Special),
        ],
        "translation" => properties!("translated-",
            "hdr-gain" => Variable("translation-hdr-gain"),
            "paired-color" => Variable("paired-color"),
            "line-height",
            "font-family",
            "opacity",
            "display",
            "font-size",
            "paired-font-size" => Variable("paired-font-size"),
            "font-weight",
            "letter-spacing",
            "margin",
            "padding",
            "align" => Variable("translated-text-align"),
            "color",
            "active-color",
        ),
        "romanization" => properties!("romanized-",
            "hdr-gain" => Variable("romanization-hdr-gain"),
            "line-height",
            "font-family",
            "opacity",
            "display",
            "font-size",
            "font-weight",
            "letter-spacing",
            "margin",
            "padding",
            "align" => Variable("romanized-text-align"),
            "color",
            "active-color",
            "background" => Variable("romanized-bg-color"),
            "border-radius",
        ),
        "instrumental" => properties!("instrumental-",
            "hdr-gain",
            "background",
            "border-width",
            "border-color",
            "border-radius",
            "icon-padding",
            "enabled" => Variable("animate-instrumental"),
            "fade-duration" => Variable("instrumental-fill-fade-duration"),
            "fade-easing" => Variable("instrumental-fill-fade-easing"),
            "oscillation-duration" => Variable("instrumental-wave-oscillation-duration"),
            "line-height",
            "icon",
            "align",
            "enter-delay",
            "exit-delay",
            "opacity-duration",
            "opacity-easing",
            "pulse-delay",
            "pulse-from-scale",
            "browsing-opacity",
            "dot-wave",
            "dot-timeline",
            "dot-wavelength",
            "dot-start",
            "dot-end",
            "dot-direction",
            "icon-origin",
            "dot-radius",
            "dot-spacing",
            "dot-feather",
            "idle-opacity",
            "pulse-scale",
            "pulse-opacity",
            "pulse-duration",
            "pause-pulse-browsing",
            "font-size",
            "gap" => Variable("instrumental-padding"),
            "color" => Variable("instrumental-lyric-inactive-color"),
            "pulse-from-opacity",
            "pulse-origin",
            "pulse-glow-color",
            "pulse-glow-radius",
            "blank-icon",
            "blank-line-height",
            "ring" => Nested,
        ),
        "instrumental ring" => properties!(
            "ring-",
            "hdr-gain",
            "arc-color",
            "track-color",
            "gap",
            "stroke-width",
            "reverse",
            "delay",
            "trim",
            "duration-scale",
            "margin-block",
            "wave-duration",
            "wave-timeline",
            "lobes",
            "amplitude",
        ),
        "credits:hover" => properties!("credits-hover-", "color", "opacity"),
        "credits" => properties!(
            "credits-",
            "margin-top",
            "background",
            "border-width",
            "border-color",
            "border-radius",
            "fit-content",
            "align",
            "line-height",
            "font-family",
            "padding-top",
            "padding-bottom",
            "padding-inline",
            "color",
            "label",
            "font-size",
            "font-weight",
            "letter-spacing",
            "opacity",
            "focused-opacity",
            "fade-duration",
        ),
        _ => &[],
    }
}

#[derive(Clone, Copy)]
pub struct Guide {
    pub names: &'static str,
    pub value: &'static str,
    pub meaning: &'static str,
    pub example: &'static str,
}

macro_rules! guides {
    ($($names:literal, $value:literal, $meaning:literal, $example:literal;)*) => {
        &[$(Guide { names: $names, value: $value, meaning: $meaning, example: $example }),*]
    };
}

pub const SECTIONS: &[Guide] = guides! {
    "@lyrics", "Theme block", "Set renderer styles separately from page CSS.", "@lyrics { line { color: white; } }";
    "when", "Condition", "Apply nested sections only in a matching playback or viewport state.", "when playing { line { opacity: 1; } }";
    "stage", "View", "Override typography and spacing in stage view.", "stage { gap: 1em; }";
    "pip", "View", "Override typography and spacing in picture-in-picture.", "pip { font-size: 22px; }";
    "panel", "Surface", "Style the host and set global playback behavior.", "panel { padding: 12px; }";
    "empty", "State", "Animate the message shown when lyrics are missing.", "empty { animation: reveal 250ms; }";
    "scroll", "Motion", "Position the lead line and control movement between lines.", "scroll { target: 0.4; }";
    "active", "Scroll", "Override scroll timing for the lead line.", "active { duration: 320ms; }";
    "above below", "Scroll", "Override travel time on this side of the lead line.", "duration: 400ms;";
    "line", "Target", "Style a whole lyric line, including wrapped rows.", "line { font-size: 32px; }";
    "line:active", "State", "Override a line while it is sung.", "line:active { color: white; }";
    "line:rtl", "Direction", "Override right-to-left line layout.", "line:rtl { align: right; }";
    "line:hover", "State", "Style the line under the pointer and its seek plate.", "line:hover { scale: 1.05; }";
    "focus", "Distance series", "List values from the focused line outwards.", "focus { opacity: 1 0.8 0.5; }";
    "before after", "Focus", "Override focus values on one side of the current line.", "opacity: 1 0.5;";
    "backing", "Voice", "Style backing vocals separately from the lead.", "backing { opacity: 0.7; }";
    "singer", "Voice ID", "Target a singer by ID or use secondary for other singers.", "singer(v2) { align: right; }";
    "word word:active", "Target", "Style a whole word and its timed effects.", "word { fill: white; }";
    "highlight", "Word effect", "Sweep the active fill across each timed part.", "highlight { lead: 0.1; duration: 1; }";
    "glow", "Word effect", "Fade a halo around the sung text.", "glow { radius: 8px; radius-to: 0px; }";
    "pulse", "Word effect", "Increase weight and advance, then settle without changing line breaks.", "pulse { scope: letter; attack: 180ms; }";
    "syllable", "Target", "Animate one separately timed part of a word.", "syllable { scale: 1 + syllable.progress * 0.1; }";
    "letter", "Target", "Animate one visible character within a timed part.", "letter { translate-y: -2px * highlight.progress; }";
    "translation romanization", "Secondary text", "Style this text layer alongside the original lyric.", "font-size: 0.8em;";
    "instrumental", "Interlude", "Style the progress indicator between vocals.", "instrumental { icon: dots; }";
    "ring", "Instrumental", "Set the arc, track and wave of the progress ring.", "ring { stroke-width: 1; }";
    "credits:hover", "State", "Override the songwriter text color and opacity while the pointer is over the credits row.", "credits:hover { color: white; opacity: 1; }";
    "credits", "Attribution", "Style the credits at the end of the lyrics.", "credits { opacity: 0.7; }";
    "@keyframes", "Named animation", "Define up to 256 stops and bind the name with animation.", "@keyframes lift { to { translate-y: -2px; } }";
    "from to", "Stop · 0% or 100%", "Set the starting or ending pose of an animation.", "from { scale: 1; }";
};

pub const FUNCTIONS: &[Guide] = guides! {
    "mix-color", "Two colors and a fraction · 0…1", "Interpolate colors in OKLab using a formula for the fraction.", "mix-color(#ff8040, #80c0ff, line.progress)";
    "abs", "Number or length → nonnegative magnitude", "Remove the sign and keep the unit.", "abs(line.distance)";
    "sin cos", "Radians → −1…1", "Sample a periodic wave.", "sin(time * 2 * pi)";
    "pi", "Number ≈ 3.14159", "Half a turn in radians.", "2 * pi";
    "min max", "Two values · same unit", "Choose the smaller (min) or larger (max) value.", "max(1, word.letters)";
    "clamp", "Value, lower, upper · same unit", "Limit a value to the inclusive bounds.", "clamp(line.progress, 0.2, 1)";
    "calc", "Expression", "Group arithmetic as a property value.", "calc(line.duration / 2)";
    "combine", "Motion value", "Stack a value with earlier effects using the property’s combination rule.", "scale: combine(1.1);";
    "when", "Condition · 0 or 1", "Run the preceding clip when the condition is true.", "lift when(syllable.duration > 500)";
    "stagger", "Time · ms or s", "Delay each successive target by this interval.", "lift 320ms stagger(20ms)";
};

pub const EASINGS: &[Guide] = guides! {
    "linear", "Easing", "Move at constant speed or specify a piecewise curve.", "linear(0, 0.7 50%, 1)";
    "ease", "Easing", "Accelerate briefly and settle gradually.", "ease";
    "ease-in", "Easing", "Start slowly and accelerate.", "ease-in";
    "ease-out", "Easing", "Start quickly and slow down at the end.", "ease-out";
    "ease-in-out", "Easing", "Ease into and out of the motion.", "ease-in-out";
    "cubic-bezier", "Four numbers · x values 0–1", "Place two control points to shape the timing curve.", "cubic-bezier(0.22, 1, 0.36, 1)";
    "steps", "Positive integer and position", "Advance in discrete jumps.", "steps(4, end)";
};

pub const PROPERTIES: &[Guide] = guides! {
    "rotate skew-x skew-y", "Angle · degrees", "Rotate clockwise or shear around transform-origin. Skews clamp to ±80 degrees.", "12deg";
    "transform-origin", "Two percentages or fractions", "Place the pivot relative to the glyph box.", "50% 100%";
    "axis-wdth axis-ROND axis-opsz axis-slnt", "Font axis · design units", "Use axis-TAG with a supported four-character tag. Up to 17 stages per axis.", "90";
    "shadow-x shadow-y shadow-blur", "Length · px", "Move or soften the animated text shadow.", "3px";
    "glow-opacity", "Fraction · 0–1", "Scale each letter’s glow opacity.", "0.6";
    "line-synced-animation-delay", "Number · ≥0 ms", "Stagger word fades in line-synced lyrics. Use milliseconds without a unit suffix.", "50";
    "handoff", "Time · 0ms–5s", "Blend between competing motion values when the winner changes. Defaults to 100ms.", "120ms";
    "animation", "Clip list · up to 16", "Bind named keyframes with optional duration, delay and repeat count (1–256).", "lift 320ms";
    "animation-timeline timeline dot-timeline wave-timeline wobble-timeline", "Progress formula · 0–1", "Drive progress directly instead of using elapsed time.", "line.progress";
    "scope", "word or letter", "Run one pulse per word or distribute pulses across its letters.", "letter";
    "start", "Duration fraction · up to 0.99", "Shift the beginning of the pulse relative to its cue.", "0.1";
    "attack", "Time · ≥0 ms or s", "Time to reach peak pulse weight and width.", "180ms";
    "hold", "Time · ≥0 ms or s", "Wait after the attack and cue finish before releasing.", "100ms";
    "settle", "Time · ≥0 ms or s", "Return from the peak to the resting pose.", "420ms";
    "weight", "Weight delta · −800…800", "Add weight at the pulse peak.", "300";
    "lead", "Duration fraction · ≥0", "Advance the sweep before the timed part starts.", "0.1";
    "progress", "word.progress", "Follow the sung part with zero lead and a duration ratio of one.", "word.progress";
    "direction", "auto or degrees", "Turn the highlight ramp relative to the reading direction.", "30deg";
    "start-from start-to end-from end-to", "Position · 0–1 across text", "Place the start or end edge initially (from) or finally (to). Values outside the text are allowed.", "0.5";
    "feather", "Fraction · 0–1", "Set the final gap between sweep edges instead of end-to.", "0.12";
    "radius radius-to", "Length · px", "Set the initial or final extent of the glow.", "8px";
    "min-duration", "Time · ≥0 ms or s", "Keep the glow visible for at least this long.", "300ms";
    "long-threshold", "Number · 0–3600000 ms", "Switch to the long-note glow color at this duration.", "900";
    "duration-ratio wobble-duration-ratio", "Duration multiplier · ≥0", "Scale the effect time by the length of the sung part.", "1.2";
    "wobble-scope", "word or syllable", "Choose the unit that moves together during a wobble.", "word";
    "wobble-peak-offset wobble-settle-offset", "Progress · 0–1", "Place the peak or settling pose along the wobble.", "0.4";
    "transform rest-transform wobble-transform-from wobble-transform-to wobble-transform-peak wobble-transform-settle", "Transform list · px, em or scale", "Move and scale the text at this pose.", "translateY(-0.1em) scale(1.05)";
    "translate-x translate-y", "Signed length · px or em", "Move horizontally or vertically without changing line breaks.", "-0.1em";
    "width", "Advance fraction", "Change advance and shift neighbours within the row. A value of 0.05 adds 5%.", "0.05";
    "scale scale-x scale-y browsing-scale pulse-scale", "Scale factor · 1 unchanged", "Resize both axes or only the named axis.", "1.05";
    "opacity", "Number · 0–1", "Fade from transparent to opaque.", "0.8";
    "glow", "Multiplier · 0–4", "Scale existing glow intensity.", "1.5";
    "blur glow-radius browsing-blur lead-blur pulse-glow-radius", "Radius · px", "Set the spread of this blur or halo.", "4px";
    "saturate brightness", "Multiplier · 1 unchanged", "Adjust color intensity or luminance.", "1.2";
    "sepia", "Fraction · 0–1", "Blend the original color towards sepia.", "0.3";
    "hue-rotate", "Angle · deg", "Rotate colors around the hue wheel.", "30deg";
    "hdr-gain", "Multiplier · 1–4", "Multiply text and glow brightness in linear light. The result caps at 4 on HDR and has no effect on SDR.", "1.5";
    "expression-strength", "Multiplier · 0–2", "Scale automatic responses to lyric-author cues.", "1";
    "font-family", "CSS family list", "Choose typefaces in order of preference.", "Satoshi, sans-serif";
    "font-size paired-font-size message-size icon-size credits-size translation-size", "Length · px or em", "Set the type size for this text or icon.", "24px";
    "font-weight icon-weight message-weight", "Weight · 1–1000", "Choose a font weight. A motion delta can add or subtract up to 1000.", "600";
    "font-weight-stages", "exact or integer 3–17", "Choose how many weights the renderer samples.", "9";
    "font-variation-settings", "Axis tag and number", "Set a static variable-font axis.", "\"wdth\" 90";
    "optical-sizing", "auto or none", "Let a variable font adapt to its rendered size.", "auto";
    "line-height icon-line-height", "Line height · multiplier", "Control vertical space per row.", "1.3";
    "letter-spacing word-spacing message-spacing", "Signed length · px or em", "Adjust spacing between characters or words.", "0.02em";
    "text-wrap", "wrap or balance", "Wrap normally or balance row lengths.", "balance";
    "long-wrap-threshold", "Letter count · ≥1", "Allow long words to split across rows.", "12";
    "display", "CSS display", "Show or hide the secondary text layer.", "none";
    "align message-align", "start, end, left, right or center", "Position text within the available width.", "center";
    "text-shadow active-text-shadow box-shadow", "CSS shadow list", "Draw shadows behind the text or panel.", "0 1px 4px #0008";
    "background stage-background", "CSS background", "Paint the surface behind the content.", "#ffffff10";
    "backdrop mask", "CSS layer", "Set the backdrop or mask behind the lyrics.", "none";
    "border", "CSS border", "Outline the panel.", "1px solid white";
    "box-sizing", "CSS box model", "Choose whether dimensions include padding and borders.", "border-box";
    "border-radius stage-radius", "Length · px or %", "Round the corners of the surface.", "12px";
    "stage-corners", "round or squircle", "Choose the stage card corner profile.", "round";
    "border-width stage-border-width", "Length · px", "Set outline thickness.", "1px";
    "gap icon-gap", "Length · px or em", "Leave space between adjacent items.", "0.5em";
    "inset credits-inset padding padding-inline padding-block padding-top padding-bottom icon-padding", "CSS length · px or em", "Reserve room inside the indicated edges.", "8px";
    "margin margin-inline margin-block margin-top icon-margin-right", "CSS length · px or em", "Leave space outside the indicated edges.", "8px";
    "content-left content-right content-top content-bottom", "Length · px or em", "Reserve space at this edge of scrollable content.", "16px";
    "fade fade-top fade-bottom", "Length · px or %", "Fade lyrics near the viewport edge.", "10%";
    "offset timing-offset", "Signed time · ms or s", "Advance the clock with positive values or delay it with negative ones.", "120ms";
    "target pip-target", "Viewport fraction · 0–1", "Position the lead line relative to the top of the view.", "0.4";
    "early-seconds", "Number · seconds", "Look ahead to group nearby lines.", "0.3";
    "passive-scroll-seconds-per-line", "Number · seconds per line", "Set the reading pace for untimed lyrics.", "3";
    "passive-scroll-bottom-pause-s passive-scroll-top-pause-s passive-scroll-reset-duration-s lyric-ending-threshold-s", "Number · seconds", "Set the interval for this phase of playback.", "2";
    "preplay", "plain or upcoming", "Choose the line appearance before playback.", "upcoming";
    "transition", "Time and easing", "Animate entering and leaving focus.", "300ms ease-out";
    "step filter-step scale-step opacity-step", "Time · ms or s, or duration ratio and cap", "Set time between adjacent focus values.", "400ms";
    "decoration-origin", "top or line", "Anchor the entrance to the top or the lyric line.", "line";
    "decoration-reveal", "Height · 0–10000px", "Set how much of the incoming decoration is revealed.", "500px";
    "decoration-from", "Transform", "Set the starting pose of the decoration.", "translateY(8px)";
    "label no-lyrics-text no-lyrics-icon", "Quoted string", "Supply the displayed label or symbol.", "\"Lyrics\"";
    "plate-scale plate-scale-y", "Multiplier · 0–4", "Scale the hover plate independently of the text.", "0.95";
    "plate-origin", "left, center, right or auto", "Anchor the hover plate as it expands.", "center";
    "plate-bands", "Tail fraction, slope, two widths in em", "Paint separate bands in the seek highlight.", ".81 .21 .3 0";
    "plate-clip", "Four x/y pairs · box fractions", "Clip clockwise from the top left.", "0 .1 1 0 .97 .9 0 1";
    "plate-keyframe", "Time fraction and two scales", "Add an intermediate pose to the hover plate.", ".6 .9 1.1";
    "icon blank-icon", "Icon", "Choose the interlude or blank-line marker.", "dots";
    "icon-origin", "Position · −4…4", "Set the pivot, with 0 at the left and 1 at the right.", "0.5";
    "blank-line-height", "Multiplier · 0.5–5", "Reserve height for an empty row.", "1";
    "pulse-origin", "bottom or center", "Choose the pivot for the interlude pulse.", "center";
    "pulse-from-scale", "Multiplier · 0.01–4", "Set the starting size of the pulse.", "0.8";
    "dot-direction", "inline or up", "Sweep across the dots or fill from below.", "up";
    "dot-start dot-end", "Coordinate · −12…36", "Position the sweep endpoints in a 24-unit square.", "12";
    "dot-wave", "Amplitude · 0–6", "Move dots vertically within the 24-unit icon.", "0.8";
    "dot-wavelength", "Length · 1–96 icon units", "Set the horizontal span of one oscillation.", "12";
    "dot-radius", "Radius · 0.1–6 icon units", "Set the size of each dot.", "2";
    "dot-spacing", "Distance · 0–12 icon units", "Space the dot centers.", "9";
    "dot-feather", "Length · 0.001–2 icon units", "Soften the moving fill boundary.", "0.5";
    "stroke-width", "Width · 0.1–2.5 icon units", "Set the thickness of the arc.", "1";
    "trim", "Time · ≥0 ms or s", "Shorten the end of ring playback.", "100ms";
    "duration-scale", "Multiplier · 0.01–100", "Stretch or compress the ring animation.", "1";
    "lobes", "Integer · 1–12", "Set the number of waves around the ring.", "6";
    "amplitude", "Length · 0–1.1 icon units", "Set radial displacement of the wave.", "0.5";
    "enabled animate-decoration-entry animate-scale animate-fade decoration-entry decoration-flow passive-scroll-enabled wobble", "Boolean", "Turn this animation or behavior on or off.", "true";
    "hide-instrumental-only", "Boolean", "Hide lyrics for tracks marked as instrumental.", "true";
    "hide-credits", "Boolean", "Omit the credits after the last line.", "true";
    "disable-richsync", "Boolean", "Use whole-line timing even when individual parts are timed.", "true";
    "stage-hide-portrait", "Boolean", "Hide the portrait in stage view.", "true";
    "hide-shadow-browsing", "Boolean", "Suppress shadows while browsing lyrics.", "true";
    "pause-pulse-browsing", "Boolean", "Freeze the interlude pulse during manual scrolling.", "true";
    "plate-lyrics-only", "Boolean", "Restrict the hover plate to the lyrics.", "true";
    "reverse", "Boolean", "Reverse the progress ring direction.", "true";
    "fit-content", "Boolean", "Fit the credit card to the width of its text.", "true";
};

pub const INPUTS: &[Guide] = guides! {
    "line.distance", "Number", "Signed distance from focus, negative for sung lines, positive for upcoming lines. Focus uses its configured step.", "scale: 1 + 0.1 * clamp(line.distance, 0, 1);";
    "line.progress", "Fraction · 0–1", "Fraction of the line sung, from 0 to 1. In focus it stays at 0 before the line and 1 afterward.", "opacity: line.progress;";
    "word.progress", "Fraction · 0–1", "Progress from the first part’s start through the last part’s end in this word.", "opacity: word.progress;";
    "syllable.progress", "Fraction · 0–1", "Progress through the current timed part.", "opacity: syllable.progress;";
    "letter.progress", "Fraction · 0–1", "Shared progress through the timed part. For an individual letter’s sweep use `highlight.progress`.", "opacity: letter.progress;";
    "time", "Number · seconds", "Playback position in seconds before lyric offsets. Pauses and seeks follow the player.", "scale: 1 + 0.1 * clamp(time, 0, 1);";
    "playback.rate", "Speed multiplier", "Playback speed, with 1 for normal speed.", "scale: 1 + 0.1 * clamp(playback.rate, 0, 1);";
    "viewport.width", "Length · CSS px", "Width of the lyrics canvas in CSS pixels.", "scale: 1 + 0.1 * clamp(viewport.width, 0, 1);";
    "viewport.height", "Length · CSS px", "Height of the lyrics canvas in CSS pixels.", "scale: 1 + 0.1 * clamp(viewport.height, 0, 1);";
    "scroll.velocity", "Speed · CSS px/s", "This line’s animated scroll speed in CSS pixels per second. Positive moves the text up. It is zero outside a glide.", "scale: 1 + 0.1 * clamp(scroll.velocity, 0, 1);";
    "line.words", "Integer · ≥0", "Number of words in the line, including any wrapped rows.", "scale: 1 + 0.1 * clamp(line.words, 0, 1);";
    "word.index", "Integer · ≥0", "Word index within the line.", "scale: 1 + 0.1 * clamp(word.index, 0, 1);";
    "word.syllables", "Integer · ≥0", "Number of separately timed parts in the word.", "scale: 1 + 0.1 * clamp(word.syllables, 0, 1);";
    "word.letters", "Integer · ≥0", "Number of visible characters in the whole word.", "scale: 1 + 0.1 * clamp(word.letters, 0, 1);";
    "syllable.index", "Integer · ≥0", "Zero-based index of the timed part within its word.", "scale: 1 + 0.1 * clamp(syllable.index, 0, 1);";
    "syllable.letters", "Integer · ≥0", "Number of visible characters in this timed part.", "scale: 1 + 0.1 * clamp(syllable.letters, 0, 1);";
    "line.elapsed", "Number · ms", "Signed milliseconds since this line started.", "when(line.elapsed > 500)";
    "line.duration", "Number · ms", "Total line duration in milliseconds.", "when(line.duration > 500)";
    "word.elapsed", "Number · ms", "Signed milliseconds since the first timed part of the word started.", "when(word.elapsed > 500)";
    "word.duration", "Number · ms", "Milliseconds from the first part’s onset through the end of the last part.", "when(word.duration > 500)";
    "syllable.elapsed", "Number · ms", "Signed milliseconds since the timed part started.", "when(syllable.elapsed > 500)";
    "syllable.duration", "Number · ms", "Sung duration in milliseconds, zero for line-synced lyrics.", "when(syllable.duration > 500)";
    "letter.index", "Integer · ≥0", "Letter index within the word.", "scale: 1 + 0.1 * clamp(letter.index, 0, 1);";
    "letter.syllable-index", "Integer · ≥0", "Letter index within the timed part.", "scale: 1 + 0.1 * clamp(letter.syllable-index, 0, 1);";
    "letter.duration", "Number · ms", "`syllable.duration / syllable.letters` in milliseconds, zero for line-synced lyrics.", "when(letter.duration > 500)";
    "letter.position", "Number · −1…1", "Visual position within the word, from −1 at the left to 1 at the right. A single centered letter is 0.", "scale: 1 + 0.1 * clamp(letter.position, 0, 1);";
    "highlight.start", "Number · ms", "Start of this letter’s visible sweep relative to the timed part, adjusted for lead and edge positions.", "when(highlight.start > 500)";
    "highlight.end", "Number · ms", "End of this letter’s visible sweep relative to the timed part. Zero for line-synced lyrics.", "when(highlight.end > 500)";
    "highlight.duration", "Number · ms", "Length of the visible sweep window after lead, duration and edge adjustments. This can differ from `letter.duration`.", "when(highlight.duration > 500)";
    "highlight.elapsed", "Number · ms", "Milliseconds since the highlight reached this letter. Negative values mean the sweep has yet to arrive.", "when(highlight.elapsed > 500)";
    "highlight.progress", "Fraction · 0–1", "Fraction of the letter’s sweep window, clamped to 0–1. With a zero-length window it switches from 0 to 1 at onset.", "opacity: highlight.progress;";
    "letter.highlight", "Fraction · 0–1", "Fraction of the letter’s sweep window, clamped to 0–1. With a zero-length window it switches from 0 to 1 at onset.", "opacity: letter.highlight;";
    "expression.pitch", "Pitch · −24…24 semitones", "Signed pitch cue in semitones, limited to −24 through 24.", "scale: 1 + 0.1 * clamp(expression.pitch, 0, 1);";
    "expression.intensity", "Fraction · 0–1", "Strength of the performance cue, from 0 to 1.", "opacity: expression.intensity;";
    "expression.emphasis", "Fraction · 0–1", "Stress placed on the current lyric, from 0 to 1.", "opacity: expression.emphasis;";
    "expression.stretch", "Fraction · 0–1", "Amount of vocal elongation, from 0 to 1.", "opacity: expression.stretch;";
};

pub const CONDITIONS: &[Guide] = guides! {
    "playing paused", "Playback state", "Match whether the player is running or paused.", "when playing { line { opacity: 1; } }";
    "hdr sdr", "Display range", "Match extended WebGPU output or its SDR fallback.", "when hdr { line { hdr-gain: 1.5; } }";
    "fullscreen windowed", "View state", "Match the current display mode.", "when fullscreen { line { font-size: 48px; } }";
    "richsync synced none", "Sync mode", "Match timed parts, timed lines or unsynced lyrics respectively.", "when richsync { word { fill: white; } }";
    "min-width max-width min-height max-height", "Viewport bound · px", "Match the viewport at or beyond this inclusive boundary.", "when min-width(900px) { line { font-size: 40px; } }";
};

pub const SINGER: &[&str] = &[
    "color",
    "active-color",
    "glow-color",
    "align",
    "plate-origin",
    "icon-origin",
    "icon-margin-right",
];

pub fn lookup<'a>(guides: &'a [Guide], name: &str) -> Option<&'a Guide> {
    guides
        .iter()
        .find(|g| g.names.split_ascii_whitespace().any(|s| s == name))
}

pub fn property(path: &str, name: &str) -> Option<Guide> {
    if crate::paint::axis(name) {
        return lookup(PROPERTIES, "axis-wdth").copied();
    }
    let id = match (path, name) {
        ("line", "lead-blur-duration") => "leadBlurDuration",
        ("line", "lead-blur-easing") => "leadBlurEasing",
        ("credits", "margin-top") => "creditsGap",
        (_, "filter-step") => "filterStep",
        (p, "feather") if p != "word highlight" => "paintFeather",
        ("stop" | "letter" | "syllable" | "word", "text-shadow") => "paintShadow",
        ("word pulse", "width") => "pulseWidth",
        ("word highlight", "duration") => "highlightDuration",
        ("instrumental ring", "gap") => "ringGap",
        ("singer", "plate-origin") => "singerPlateOrigin",
        ("empty", "animation") => "emptyAnimation",
        (_, "color" | "fill") => "textColor",
        (_, "easing") => "easing",
        (_, "duration" | "delay" | "fade-in" | "fade-out") => "transitionTime",
        (_, "min-duration" | "line-synced-animation-delay") => {
            return lookup(PROPERTIES, name).copied()
        }
        _ if name.ends_with("-duration") || name.ends_with("-delay") => "effectTime",
        _ if name.ends_with("-easing") => "effectEasing",
        _ if name.ends_with("-color") => "layerColor",
        _ if name.ends_with("-opacity") => "layerOpacity",
        _ => return lookup(PROPERTIES, name).copied(),
    };
    lookup(SPECIAL_PROPERTIES, id).copied()
}

pub const SPECIAL_PROPERTIES: &[Guide] = guides! {
    "leadBlurDuration", "Time · ms or s, ≥ 0", "Ease to the lead blur by focus activation. A formula can use the upcoming line’s duration.", "line.duration / 4";
    "leadBlurEasing", "Easing curve", "Shape the transition to lead-blur during lead-blur-duration.", "ease-out";
    "creditsGap", "Length · px or em, ≥ 0", "Leave room above the songwriter credits in scrolling layouts.", "1em";
    "filterStep", "Lines or time", "Use lines with a time to finish the upcoming line’s filter transition by focus activation.", "lines 500ms";
    "paintFeather", "Length · px", "Soften the moving sweep on a glyph.", "4px";
    "paintShadow", "X Y blur and color", "Animate one text shadow in pixels. Use shadow-color for a separate color track.", "0 2px 4px #0008";
    "pulseWidth", "Advance fraction · −0.25…0.25", "Expand or contract the text at the pulse peak.", "0.05";
    "highlightDuration", "Duration fraction", "Set sweep length relative to the timed part.", "1";
    "ringGap", "Distance · 0–20 icon units", "Separate the ends of the progress arc.", "2";
    "singerPlateOrigin", "left, right or center", "Override the seek plate pivot for this singer.", "right";
    "emptyAnimation", "Clip and time · ms or s", "Animate the empty message with a required duration.", "reveal 250ms";
    "textColor", "Solid color", "Set the text or active fill color.", "#ffffff";
    "easing", "Easing curve", "Control interpolation towards the next value.", "ease-out";
    "transitionTime", "Time · ms or s", "Set the length or start delay of this transition.", "300ms";
    "effectTime", "Time · ms or s", "Set the length or start delay of this effect.", "250ms";
    "effectEasing", "Easing curve", "Shape the rate of change during this phase.", "ease-out";
    "layerColor", "Solid color", "Override the color of this layer or state.", "#ffffff";
    "layerOpacity", "Number · 0–1", "Set visibility in this state, from transparent to opaque.", "0.8";
};

pub fn math_functions() -> impl Iterator<Item = &'static str> {
    FUNCTIONS
        .iter()
        .flat_map(|g| g.names.split_ascii_whitespace())
        .filter(|n| !matches!(*n, "combine" | "stagger" | "when" | "mix-color"))
}
