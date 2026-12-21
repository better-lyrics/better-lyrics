use crate::{
    diagnostic::{error, unknown, Issue, Result},
    expression,
    motion::{arguments, number, time, Motion, FRAME},
    parser::{Block, Field},
    schema::{fields, Output, ROOT, SINGER},
    scope::Scope,
};
use std::collections::BTreeMap;

pub(crate) const LINE_EFFECTS: &[&str] = &[
    "opacity",
    "blur",
    "scale",
    "scale-x",
    "font-weight",
    "saturate",
    "sepia",
    "hue-rotate",
    "brightness",
];
// The palette belongs to the host. Resolve the token at the point of use so
// changing albums or moving to a secondary panel can pick up a new palette.
const ALBUM_PRIMARY: &str =
    "var(--blyrics-album-primary, var(--m3c-primary, var(--ts-primary-text-color, white)))";
const CONTAINER: &str = ".blyrics-container";

#[derive(Default, serde::Serialize)]
pub struct Rule {
    pub conditions: Vec<String>,
    pub values: BTreeMap<String, String>,
    pub settings: BTreeMap<String, String>,
    pub keyframes: BTreeMap<String, Vec<crate::motion::Keyframe>>,
}

#[derive(Default)]
struct Style {
    rule: Rule,
    declarations: BTreeMap<&'static str, Vec<String>>,
    comments: String,
    motion: Motion,
}
fn singer(name: &str) -> Option<&str> {
    let id = name.strip_prefix("singer(")?.strip_suffix(')')?;
    (!id.is_empty() && id.len() <= 64 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_'))
        .then_some(id)
}

impl Style {
    fn css(&mut self, selector: &'static str, key: &str, value: &str) {
        let value = if value == "album.primary" {
            ALBUM_PRIMARY
        } else {
            value
        };
        let palette;
        let value = if key.ends_with("color") && value.contains("album-primary(") {
            palette = value.replace("album-primary(", "var(--blyrics-album-primary, ");
            &palette
        } else {
            value
        };
        if selector == CONTAINER {
            self.rule.values.insert(key.into(), value.into());
        }
        self.declarations
            .entry(selector)
            .or_default()
            .push(format!("  {key}: {value};"));
    }
    fn put(&mut self, key: &str, value: &str) {
        self.css(CONTAINER, &format!("--blyrics-{key}"), value)
    }
    fn setting(&mut self, scope: &Scope, key: &str, value: &str, f: &Field) -> Result<()> {
        if value.contains([';', '$']) || value.contains("*/") || value.contains("/*") {
            return Err(f.invalid("Use a literal setting value."));
        }
        let mut v = value.to_owned();
        if key.starts_with("line-scroll-") {
            if key.ends_with("-duration") {
                if !time(value).is_some_and(|v| v >= 0.)
                    && !(value.starts_with("calc(") && value.ends_with(')'))
                {
                    return Err(f.invalid("Use a duration in ms or s, or calc(…)."));
                }
                v = value
                    .replace(
                        "abs(line.distance)",
                        "var(--blyrics-line-scroll-abs-relative-index)",
                    )
                    .replace("line.distance", "var(--blyrics-line-scroll-relative-index)");
            }
        } else if matches!(
            key,
            "disable-richsync"
                | "hide-credits"
                | "hide-instrumental-only"
                | "passive-scroll-enabled"
        ) {
            if !matches!(value, "true" | "false") {
                return Err(f.invalid("Expected true or false."));
            }
        } else if !number(value)
            .is_some_and(|n| n >= 0. && (key != "target-scroll-pos-ratio" || n <= 1.))
        {
            return Err(f.invalid(if key == "target-scroll-pos-ratio" {
                "Use a ratio from 0 to 1."
            } else {
                "Expected a non-negative number."
            }));
        }
        self.rule
            .settings
            .insert(format!("blyrics-{key}"), v.clone());
        if scope.scoped() && key == "target-scroll-pos-ratio" {
            self.put(key, &v);
            return Ok(());
        }
        if scope.scoped() {
            // The host activates the key in place, preserving order with global
            // declarations and user overrides. Keep calc() intact until scroll layout.
            self.comments += &format!("/* @lyrics-if {}; {key} = {v}; */\n", scope.conditions());
        } else {
            self.comments += &format!("/* blyrics-{key} = {v}; */\n");
        }
        Ok(())
    }
    fn variable(&mut self, key: &str, block: &Block, f: &Field) -> Result<()> {
        let mut value = f.value.as_str();
        if key.starts_with("animate-") {
            value = match value {
                "true" => "1",
                "false" => "0",
                _ => return Err(f.invalid("Expected true or false.")),
            };
        }
        match key {
            "pip-target-scroll-pos-ratio" | "word-active-opacity" | "word-upcoming-opacity" => {
                f.number(0., 1.)?;
            }
            "long-glow-threshold" => {
                f.number(0., 3600000.)?;
            }
            "font-weight-stages"
                if value != "exact"
                    && !value.parse::<u8>().is_ok_and(|n| (3..=17).contains(&n)) =>
            {
                return Err(f.invalid("Use exact or 3–17 weight stages."))
            }
            "word-pulse-scope" if !matches!(value, "word" | "letter") => {
                return Err(f.invalid("Choose word or letter."))
            }
            "word-pulse-weight" => {
                f.number(-800., 800.)?;
            }
            "word-pulse-width" => {
                f.number(-0.25, 0.25)?;
            }
            k if k.ends_with("-hdr-gain") => {
                f.number(1., 4.)?;
            }
            "expression-strength" => {
                f.number(0., 2.)?;
            }
            "line-stage-corners" if !matches!(value, "round" | "squircle") => {
                return Err(f.invalid("Use round or squircle."))
            }
            "credits-fit-content"
            | "line-hide-shadow-browsing"
            | "line-hover-plate-lyrics-only"
            | "line-stage-hide-portrait"
            | "ring-reverse"
            | "instrumental-pause-pulse-browsing"
                if !matches!(value, "true" | "false") =>
            {
                return Err(f.invalid("Expected true or false."))
            }
            "instrumental-align"
                if !matches!(value, "start" | "end" | "center" | "left" | "right") =>
            {
                return Err(f.invalid("Expected start, end, left, right or center."))
            }
            "line-preplay" if !matches!(value, "plain" | "upcoming") => {
                return Err(f.invalid("Use plain or upcoming."))
            }
            "line-hover-plate-origin" if !matches!(value, "left" | "right" | "center" | "auto") => {
                return Err(f.invalid("Use left, right, center or auto."))
            }
            "line-hover-plate-bands" | "line-hover-plate-keyframe" => {
                let points: Option<Vec<_>> = value.split_whitespace().map(number).collect();
                let valid = points.as_deref().is_some_and(|points| match points {
                    [t, x, y] if key == "line-hover-plate-keyframe" => {
                        *t > 0. && *t < 1. && (0.0..=4.).contains(x) && (0.0..=4.).contains(y)
                    }
                    [start, skew, left, right] if key == "line-hover-plate-bands" => {
                        (0.0..=1.).contains(start)
                            && skew.abs() <= 4.
                            && (0.0..=4.).contains(left)
                            && (0.0..=4.).contains(right)
                    }
                    _ => false,
                });
                if !valid {
                    return Err(f.invalid("Use a time fraction and two scales for a keyframe, or a split fraction, slope and two edge widths in em for bands."));
                }
            }
            "line-hover-plate-clip" => {
                let coords: Vec<_> = value.split_whitespace().collect();
                if coords.len() != 8
                    || coords
                        .iter()
                        .any(|v| !number(v).is_some_and(|n| (0.0..=1.).contains(&n)))
                {
                    return Err(f.invalid(
                        "Use four x y pairs from 0 to 1 in clockwise order from the top left.",
                    ));
                }
            }
            "line-hover-plate-scale" | "line-hover-plate-scale-y" => {
                f.number(0., 4.)?;
            }
            "instrumental-icon-origin" => {
                f.number(-4., 4.)?;
            }
            "instrumental-dot-wave" => {
                f.number(0., 6.)?;
            }
            "instrumental-dot-wavelength" => {
                f.number(1., 96.)?;
            }
            "instrumental-dot-start" | "instrumental-dot-end" => {
                f.number(-12., 36.)?;
            }
            "instrumental-dot-direction" if !matches!(value, "inline" | "up") => {
                return Err(f.invalid("Use inline or up."))
            }
            "instrumental-dot-radius" => {
                f.number(0.1, 6.)?;
            }
            "instrumental-dot-spacing" => {
                f.number(0., 12.)?;
            }
            "instrumental-dot-feather" => {
                f.number(0.001, 2.)?;
            }
            "instrumental-pulse-from-scale" => {
                f.number(0.01, 4.)?;
            }
            "instrumental-browsing-opacity" => {
                f.number(0., 1.)?;
            }
            "text-wrap" if !matches!(value, "balance" | "wrap") => {
                return Err(f.invalid("Use balance or wrap."))
            }
            "font-optical-sizing" if !matches!(value, "auto" | "none") => {
                return Err(f.invalid("Use auto or none."))
            }
            "stage-animate-decoration-entry"
            | "pip-animate-decoration-entry"
            | "decoration-flow"
                if !matches!(value, "true" | "false") =>
            {
                return Err(f.invalid("Expected a boolean."))
            }
            "credits-hover-opacity"
            | "stage-credits-opacity"
            | "pip-credits-opacity"
            | "backing-opacity" => {
                f.number(0., 1.)?;
            }
            "ring-gap" => {
                f.number(0., 20.)?;
            }
            "ring-duration-scale" => {
                f.number(0.01, 100.)?;
            }
            "ring-stroke-width" => {
                f.number(0.1, 2.5)?;
            }
            "line-lead-opacity" | "instrumental-pulse-from-opacity" => {
                f.number(0., 1.)?;
            }
            "instrumental-blank-line-height" => {
                f.number(0.5, 5.)?;
            }
            "instrumental-pulse-origin" if !matches!(value, "bottom" | "center") => {
                return Err(f.invalid("Use bottom or center."))
            }
            "decoration-origin" if !matches!(value, "top" | "line") => {
                return Err(f.invalid("Use top or line."))
            }
            "decoration-reveal"
                if !value
                    .strip_suffix("px")
                    .and_then(|v| v.parse::<f32>().ok())
                    .is_some_and(|n| (0.0..=10000.).contains(&n)) =>
            {
                return Err(f.invalid("Use a reveal height from 0px to 10000px."))
            }
            "decoration-duration"
            | "translation-delay"
            | "line-shadow-duration"
            | "line-hover-plate-duration"
            | "instrumental-enter-delay"
            | "instrumental-exit-delay"
            | "instrumental-opacity-duration"
            | "instrumental-pulse-delay"
            | "ring-delay"
            | "ring-trim"
            | "line-browsing-scale-duration"
            | "line-lead-blur-duration"
            | "line-browsing-blur-duration"
            | "line-browsing-duration"
            | "word-pulse-attack"
            | "word-pulse-settle"
            | "word-pulse-hold"
            | "ring-wave-duration"
            | "highlight-glow-min-duration"
                if !time(value).is_some_and(|n| n >= 0.) =>
            {
                return Err(f.invalid("Use a time in ms or s."))
            }
            _ if key.ends_with("color") && value.contains("gradient(") => {
                return Err(f.invalid("Use a solid lyric color. Text gradients are unavailable."))
            }
            "glow-color" if block.field("opacity").is_some() => return Ok(()),
            _ => (),
        }
        self.put(key, value);
        Ok(())
    }

    fn focus(&mut self, roots: &[&Block], path: &str, block: &Block, f: &Field) -> Result<()> {
        let name = f.name.as_str();
        let side = if path.ends_with(" before") {
            "-before"
        } else if path.ends_with(" after") {
            "-after"
        } else {
            ""
        };
        let key = |name: &str| {
            format!(
                "line-{}",
                if name == "font-weight" {
                    "weight"
                } else {
                    name
                }
            )
        };
        let lookup = |section: &str| {
            roots
                .iter()
                .rev()
                .find_map(|root| root.child(section)?.value(name))
        };
        let local_resting = roots
            .last()
            .and_then(|root| root.child("line")?.value(name));
        let resting = lookup("line");
        let active = lookup("line:active");
        let value = f.value.as_str();
        if matches!(name, "step" | "easing") {
            if side.is_empty() {
                self.put(&format!("line-effects-{name}"), value)
            } else {
                for effect in LINE_EFFECTS {
                    let kind = match *effect {
                        "opacity" | "scale" => *effect,
                        "brightness" | "saturate" | "sepia" | "hue-rotate" | "blur" => "filter",
                        _ => "",
                    };
                    if !kind.is_empty() && block.field(&format!("{kind}-{name}")).is_some() {
                        continue;
                    }
                    self.put(&format!("{}{side}-{name}", key(effect)), value)
                }
            }
        } else if expression::needs_program(value, "") {
            if path == "line:active"
                || roots.last().is_some_and(|root| {
                    root.child("line:active")
                        .is_some_and(|b| b.value(name).is_some())
                })
            {
                return Err(f.invalid("Use a formula without a separate active override."));
            }
            if path.starts_with("line focus") {
                if local_resting.is_some_and(|v| v.contains("line.distance")) {
                    return Err(f.invalid("Choose a focus block or a line.distance formula."));
                }
                self.put(
                    &format!("{}{side}", key(name)),
                    &expression::program(f, "line")?,
                );
                return Ok(());
            }
            if expression::needs_program(value, "line.distance") {
                let program = expression::program(f, "line")?;
                for side in ["before", "after"] {
                    self.put(&format!("{}-{side}", key(name)), &program);
                }
                return Ok(());
            }
            for (side, sign) in [("before", -1.), ("after", 1.)] {
                let xs: Vec<_> = (0..=32).map(|i| sign * i as f64).collect();
                let mut steps = expression::sample(f, "line.distance", &xs)?;
                while steps.len() > 1 && steps.last() == steps.get(steps.len() - 2) {
                    steps.pop();
                }
                self.put(&format!("{}-{side}", key(name)), &steps.join(" "));
            }
        } else if path.starts_with("line focus") {
            if local_resting.is_some_and(|v| v.contains("line.distance")) {
                return Err(f.invalid("Choose a focus list or a line.distance formula."));
            }
            for v in value.split_whitespace() {
                let v = if name == "blur" {
                    v.strip_suffix("px")
                        .or_else(|| v.strip_suffix("rem"))
                        .unwrap_or(v)
                } else {
                    v
                };
                if number(v).is_none() {
                    return Err(
                        f.invalid("Use space-separated numbers. Blur also accepts px and rem.")
                    );
                }
            }
            self.put(&format!("{}{side}", key(name)), value);
        } else {
            if resting.is_some_and(|v| v.contains("line.")) {
                return Err(f.invalid("Choose a formula or an active override."));
            }
            let scalar = if name == "blur" {
                value
                    .strip_suffix("px")
                    .or_else(|| value.strip_suffix("rem"))
                    .unwrap_or(value)
            } else {
                value
            };
            if number(scalar).is_none() && !value.starts_with('$') && !value.starts_with("var(") {
                return Err(f.invalid(
                    "Use a single value, a line.distance formula or a list inside focus.",
                ));
            }
            if name == "font-weight" {
                if path == "line" {
                    self.put("font-weight", value)
                }
                if active.is_none() {
                    return Ok(());
                }
            }
            let fallback = match name {
                "blur" | "sepia" | "hue-rotate" => "0",
                "font-weight" => "var(--blyrics-font-weight)",
                _ => "1",
            };
            if path == "line" || local_resting.is_none() {
                self.put(
                    &key(name),
                    &format!(
                        "{} {}",
                        active.unwrap_or(fallback),
                        resting.unwrap_or(fallback)
                    ),
                );
            }
        }
        Ok(())
    }

    fn field(
        &mut self,
        roots: &[&Block],
        scope: &Scope,
        path: &str,
        block: &Block,
        f: &Field,
    ) -> Result<()> {
        let name = f.name.as_str();
        let v = f.value.as_str();
        if (name == "step" || name.ends_with("-step")) && v.starts_with("duration") {
            let parts = v.split_whitespace().collect::<Vec<_>>();
            if !matches!(parts.as_slice(), ["duration",ratio,delay] if number(ratio).is_some_and(|x|x>0.) && time(delay).is_some_and(|x|x>=0.))
            {
                return Err(f.invalid("Use duration with a positive ratio and a nonnegative delay, e.g. duration 0.5 400ms."));
            }
        }
        if name == "font-size" && v.starts_with("responsive(") {
            let args = v
                .strip_prefix("responsive(")
                .and_then(|s| s.strip_suffix(')'))
                .unwrap_or("");
            let mut depth = 0i32;
            let values = args
                .split(|c| {
                    match c {
                        '(' => depth += 1,
                        ')' => depth -= 1,
                        _ => (),
                    }
                    c == ',' && depth == 0
                })
                .collect::<Vec<_>>();
            if values.len() < 2
                || values[0].trim().is_empty()
                || !values[1..].iter().all(|p| {
                    p.trim().split_once(' ').is_some_and(|(limit, size)| {
                        !size.trim().is_empty()
                            && limit
                                .strip_prefix("<=")
                                .unwrap_or(limit)
                                .strip_suffix("px")
                                .and_then(number)
                                .is_some_and(|n| n >= 0.)
                    })
                })
            {
                return Err(f.invalid(
                    "Use a default size and breakpoint pairs, e.g. responsive(2rem, 900px 3rem).",
                ));
            }
        }
        if let Some(id) = singer(path) {
            if name == "plate-origin" && !matches!(v, "left" | "center" | "right") {
                return Err(f.invalid("Choose left, center or right."));
            }
            if name == "icon-origin" {
                f.number(-4., 4.)?;
            }
            if !SINGER.contains(&name) {
                return Err(f.invalid("Use color, active-color, glow-color, align, plate-origin, icon-origin or icon-margin-right for a singer."));
            }
            if name == "align" && !matches!(v, "left" | "right" | "start" | "end" | "center") {
                return Err(f.invalid("Choose a singer alignment."));
            }
            if matches!(name, "icon-origin" | "icon-margin-right")
                && (v.starts_with("calc(") || expression::needs_program(v, ""))
            {
                let value = expression::program(
                    &Field {
                        name: "value".into(),
                        ..f.clone()
                    },
                    "line",
                )?;
                self.put(&format!("singer-{id}-{name}"), &value);
            } else {
                self.put(&format!("singer-{id}-{name}"), v);
            }
            return Ok(());
        }
        let target = path.replace("line focus", "focus").replace([' ', ':'], "-");
        let row = crate::paint::ROWS.contains(&path);
        let moving = crate::paint::motion_target(path);
        let animated = v != "album.primary"
            && (v.starts_with("mix-color(")
                || v.starts_with("combine(")
                || v.starts_with("calc(")
                || expression::needs_program(v, ""));
        if moving && crate::paint::axis(name) {
            return self.motion.paint(&target, f);
        }
        let spec = fields(path);
        let Some((_, output)) = spec.iter().find(|(n, _)| *n == name) else {
            return Err(unknown(
                &f.span,
                &format!("{path} property"),
                name,
                spec.iter().map(|x| x.0),
            ));
        };
        if moving
            && crate::paint::accepts(name)
            && !(name == "sepia" && path.starts_with("line") && !animated)
            && (matches!(output, Output::Special)
                || animated && !v.starts_with("var(") && v != "album.primary")
        {
            return self.motion.paint(&target, f);
        }
        if row && FRAME.contains(&name) && (matches!(output, Output::Special) || animated) {
            return self.motion.formula(&target, f);
        }
        if matches!(path, "word glow" | "word highlight")
            && (animated || name == "direction" && v != "auto")
        {
            let key = match (path, name) {
                ("word glow", "color") => Some("glow-color"),

                ("word glow", "long-color") | ("word highlight", "direction") => Some(name),
                _ => None,
            };
            if let Some(key) = key {
                return self.motion.paint(
                    "word",
                    &Field {
                        name: key.into(),
                        ..f.clone()
                    },
                );
            }
        }
        if name == "handoff" {
            if !crate::motion::time(v)
                .is_some_and(|n| n >= 0. && n <= if v.ends_with("ms") { 5000. } else { 5. })
            {
                return Err(f.invalid("Use a handoff between 0ms and 5s."));
            }
            self.put(&format!("{target}-handoff"), v);
            return Ok(());
        }
        if v == "album.primary" && !crate::schema::accepts_color(name) {
            return Err(f.invalid("Use album.primary as a color."));
        }
        let combine = v.starts_with("combine(")
            || v.starts_with('+') && (FRAME.contains(&name) && !crate::paint::accepts(name));
        if combine {
            crate::motion::combined(f, v)?;
        }
        let computed;
        let f = if (name == "step" || name.ends_with("-step"))
            && !v.starts_with("duration")
            && (v.starts_with("calc(") || expression::needs_program(v, ""))
        {
            let value = expression::program(
                &Field {
                    name: "value".into(),
                    ..f.clone()
                },
                "line",
            )?;
            computed = Field { value, ..f.clone() };
            &computed
        } else {
            f
        };
        let v = f.value.as_str();
        if path == "line:active"
            && name != "hdr-gain"
            && (combine
                || (FRAME.contains(&name) && !crate::paint::accepts(name))
                    && (v.starts_with("calc(")
                        || expression::needs_program(v, "")
                        || matches!(output, Output::Special) && !LINE_EFFECTS.contains(&name)))
        {
            return self.motion.formula("line", f);
        }
        if path.starts_with("line focus")
            && (combine
                || (!LINE_EFFECTS.contains(&name) || v.starts_with("calc("))
                    && (FRAME.contains(&name) && !crate::paint::accepts(name))
                    && name != "easing")
        {
            let target = path.replace("line focus", "focus").replace(' ', "-");
            return self.motion.formula(&target, f);
        }
        if path == "line" && !combine && LINE_EFFECTS.contains(&name) && v.contains("line.distance")
        {
            return self.focus(roots, path, block, f);
        }
        if matches!(path, "line" | "word" | "syllable" | "letter")
            && (FRAME.contains(&name) && !crate::paint::accepts(name))
            && (path != "line"
                || combine
                || matches!(name, "width" | "glow-radius" | "hdr-gain")
                || expression::needs_program(v, "")
                || v.starts_with("calc("))
        {
            return self.motion.formula(path, f);
        }
        let numeric_key = match (path, name, output) {
            ("line", "transition", _) => Some("scale-transition-duration"),
            ("word glow", "opacity", _) => Some("highlight-glow-opacity"),
            ("word highlight", "feather", _) => Some("highlight-swipe-feather"),
            (_, _, Output::Variable(key) | Output::Setting(key)) => Some(*key),
            _ => None,
        };
        if let Some(key) = numeric_key {
            let target = match path {
                "word pulse"
                    if block.value("scope") == Some("letter")
                        || v.contains("letter.")
                        || v.contains("highlight.") =>
                {
                    "letter"
                }
                path if path.starts_with("word") => "syllable",
                _ => "line",
            };
            let (v, easing) = if path == "line" && name == "transition" {
                arguments(v)
                    .last()
                    .filter(|end| {
                        matches!(
                            *end,
                            "linear" | "ease" | "ease-in" | "ease-out" | "ease-in-out"
                        ) || end.starts_with("cubic-bezier(")
                            || end.starts_with("steps(")
                    })
                    .map(|end| (v[..v.len() - end.len()].trim_end(), end))
                    .unwrap_or((v, ""))
            } else {
                (v, "")
            };
            let scroll_calc = path.starts_with("scroll")
                && v.starts_with("calc(")
                && !expression::inputs("line").any(|i| i != "line.distance" && v.contains(i));
            let uses_input = v.contains("letter.syllable-index")
                || v.split(|c: char| !c.is_ascii_alphabetic() && c != '.')
                    .any(|token| {
                        !token.is_empty() && expression::inputs("letter").any(|name| name == token)
                    });
            let mut depth = 0_u32;
            let math_function = ["calc(", "min(", "max(", "clamp(", "sin(", "cos(", "abs("]
                .iter()
                .any(|prefix| v.starts_with(prefix));
            let arithmetic = math_function
                || v.split_ascii_whitespace().any(|token| {
                    if depth == 0 && matches!(token, "+" | "-" | "*" | "/") {
                        return true;
                    }
                    for byte in token.bytes() {
                        match byte {
                            b'(' => depth += 1,
                            b')' => depth = depth.saturating_sub(1),
                            _ => {}
                        }
                    }
                    false
                });
            let css_units = ["var(", "rem", "vw", "vh", "cqw", "cqh"]
                .iter()
                .any(|s| v.contains(s))
                || math_function && (v.contains("px") || v.contains("em"));
            if !scroll_calc
                && !crate::schema::accepts_color(name)
                && (name.ends_with("timeline") || uses_input || arithmetic && !css_units)
            {
                let kind = if name.ends_with("timeline") {
                    "animation-timeline"
                } else {
                    "value"
                };
                let program = expression::program(
                    &Field {
                        name: kind.into(),
                        value: v.into(),
                        ..f.clone()
                    },
                    target,
                )?;
                if key.starts_with("line-scroll-") {
                    self.rule
                        .settings
                        .insert(format!("blyrics-{key}"), program.clone());
                }
                if path == "word glow" && name == "opacity" {
                    if let Some(color) = block.value("color") {
                        self.put(
                            "glow-color",
                            if color == "album.primary" {
                                ALBUM_PRIMARY
                            } else {
                                color
                            },
                        );
                    }
                }
                if !easing.is_empty() {
                    self.put("line-enter-easing", easing);
                    self.put("line-exit-easing", easing);
                }
                self.put(key, &program);
                return Ok(());
            }
        }
        match output {
            Output::Css(selector) => self.css(
                selector,
                if name == "align" { "text-align" } else { name },
                v,
            ),
            Output::Setting(key) => self.setting(scope, key, v, f)?,
            Output::Variable(key) => self.variable(key, block, f)?,
            Output::Nested => {
                return Err(f.invalid(format!("Write {name} {{ … }} as a nested section.")))
            }
            Output::Special => match (path, name) {
                (_, "animation" | "animation-timeline") => (),
                ("line", "transition") => {
                    let (t, easing) = v.split_once(char::is_whitespace).unwrap_or((v, ""));
                    if !time(t).is_some_and(|n| n >= 0.) {
                        return Err(f.invalid("Use a duration followed by an optional easing."));
                    }
                    self.put("scale-transition-duration", t);
                    if !easing.is_empty() {
                        self.put("line-enter-easing", easing);
                        self.put("line-exit-easing", easing);
                    }
                }
                ("word glow", "opacity") => {
                    let color = block
                        .value("color")
                        .ok_or_else(|| f.invalid("Set a glow color alongside opacity."))?;
                    let color = if color == "album.primary" {
                        ALBUM_PRIMARY
                    } else {
                        color
                    };
                    self.put(
                        "glow-color",
                        &format!(
                            "color-mix(in srgb, {color} {}%, transparent)",
                            f.number(0., 1.)? * 100.
                        ),
                    );
                }
                ("word highlight", "direction") => {
                    if v != "auto" {
                        return Err(f.invalid("Use auto to follow the text direction."));
                    }
                }
                ("word highlight", "progress") => {
                    if v != "word.progress"
                        || block.field("lead").is_some()
                        || block.field("duration").is_some()
                    {
                        return Err(f.invalid("Choose word.progress or custom lead and duration."));
                    }
                    self.setting(scope, "swipe-lead-ratio", "0", f)?;
                    self.setting(scope, "swipe-duration-ratio", "1", f)?;
                }
                ("word highlight", "feather") => {
                    if block.field("end-to").is_some() {
                        return Err(f.invalid("Choose either feather or end-to."));
                    }
                    let edge = number(block.value("start-to").unwrap_or("1"))
                        .ok_or_else(|| f.invalid("Use a numeric start-to with feather."))?;
                    self.put("highlight-swipe-start-to", &edge.to_string());
                    self.put(
                        "highlight-swipe-end-to",
                        &(edge + f.number(0., 1.)?).to_string(),
                    );
                }
                (
                    "line focus before" | "line focus after",
                    "scale-step" | "scale-easing" | "opacity-step" | "opacity-easing"
                    | "filter-step" | "filter-easing",
                ) => {
                    let side = path.split_whitespace().last().unwrap();
                    let (kind, field) = name.split_once('-').unwrap();
                    let effects: &[&str] = if kind == "filter" {
                        &["blur", "saturate", "brightness", "sepia", "hue-rotate"]
                    } else if kind == "scale" {
                        &["scale"]
                    } else {
                        &["opacity"]
                    };
                    for effect in effects {
                        self.put(&format!("line-{effect}-{side}-{field}"), v);
                    }
                }
                _ if LINE_EFFECTS.contains(&name) || matches!(name, "step" | "easing") => {
                    self.focus(roots, path, block, f)?
                }
                _ => return Err(f.invalid("Expected a progress formula.")),
            },
        }
        Ok(())
    }
    fn finish(self, scope: &Scope, rule: &mut Rule) -> String {
        let mut style = self;
        for (target, clips) in std::mem::take(&mut style.motion.clips) {
            let value = if clips.is_empty() {
                String::from("initial")
            } else {
                clips.join(", ")
            };
            style.put(&format!("{target}-animation"), &value);
        }
        style.rule.conditions = scope
            .conditions()
            .split_whitespace()
            .map(str::to_owned)
            .collect();
        style.rule.keyframes = style.motion.keyframes;
        *rule = style.rule;
        let mut out = style.comments;
        for (selector, fields) in style.declarations {
            out += &format!(
                "{} {{\n{}\n}}\n",
                scope.selector(selector),
                fields.join("\n")
            );
        }
        out + &style.motion.rules
    }
}

#[derive(Default)]
pub struct Compiler {
    pub warnings: Vec<Issue>,
    pub issues: Vec<Issue>,
    pub rules: Vec<Rule>,
}
impl Compiler {
    fn report(&mut self, issue: Issue) {
        if self.issues.len() < 24 {
            self.issues.push(issue)
        }
    }
    fn visit(
        &mut self,
        style: &mut Style,
        roots: &[&Block],
        scope: &Scope,
        path: &str,
        block: &Block,
    ) {
        let binds = crate::paint::ROWS.contains(&path)
            || matches!(path, "empty" | "line" | "word" | "syllable" | "letter");
        if binds && block.field("animation").is_none() {
            if let Err(e) = style.motion.bind(&path.replace(':', "-"), block) {
                self.report(e)
            }
        }
        for f in &block.fields {
            if binds && f.name == "animation" {
                if let Err(e) = style.motion.bind(&path.replace(':', "-"), block) {
                    self.report(e)
                }
            }
            if let Err(e) = style.field(roots, scope, path, block, f) {
                self.report(e)
            }
        }
        if path == "word pulse" {
            let name = format!(
                "bl-{}-pulse-{}",
                style.motion.index,
                style.motion.keyframes.len()
            );
            let mut peak = BTreeMap::new();
            for (key, channel) in [
                ("word-pulse-weight", "font-weight"),
                ("word-pulse-width", "width"),
            ] {
                if let Some(value) = style.rule.values.get(&format!("--blyrics-{key}")) {
                    peak.insert(channel.to_owned(), format!("+{value}"));
                }
            }
            let rest = peak
                .keys()
                .map(|k| (k.clone(), "+0".to_owned()))
                .collect::<BTreeMap<_, _>>();
            let phase = |mut values: BTreeMap<String, String>, phase: &str| {
                let key = format!("--blyrics-word-pulse-{phase}");
                if let Some(v) = style.rule.values.get(&key) {
                    values.insert("duration".into(), v.clone());
                }
                if let Some(v) = style.rule.values.get(&format!("{key}-easing")) {
                    values.insert("animation-timing-function".into(), v.clone());
                }
                values
            };
            let frames = [
                ("from", phase(rest.clone(), "attack")),
                ("attack", phase(peak.clone(), "hold")),
                ("release", phase(peak, "settle")),
                ("to", rest),
            ];
            style.motion.keyframes.insert(
                name.clone(),
                frames
                    .into_iter()
                    .map(|(offset, values)| crate::motion::Keyframe {
                        offset: offset.into(),
                        values,
                    })
                    .collect(),
            );
            style.put("word-pulse-animation", &name);
        }
        for child in &block.children {
            let nested = fields(path)
                .iter()
                .filter(|(_, o)| matches!(o, Output::Nested))
                .map(|(n, _)| *n);
            if nested.clone().any(|s| s == child.name) {
                self.visit(
                    style,
                    roots,
                    scope,
                    &format!("{path} {}", child.name),
                    child,
                );
            } else {
                self.report(unknown(
                    &child.span,
                    &format!("{path} section"),
                    &child.name,
                    nested,
                ))
            }
        }
    }
    pub fn block(
        &mut self,
        root: &Block,
        scope: &Scope,
        parent: Option<&Motion>,
        ancestors: &[&Block],
    ) -> String {
        if self.rules.len() >= 256 {
            self.report(error(&root.span, "LY005", "Too many conditional sections"));
            return String::new();
        }
        let mut roots = ancestors.to_vec();
        roots.push(root);
        let mut style = Style::default();
        let slot = self.rules.len();
        self.rules.push(Rule::default());
        style.motion.index = slot;
        if let Some(parent) = parent {
            style.motion.definitions.clone_from(&parent.definitions);
            style.motion.names.clone_from(&parent.names);
        }
        if let Some(f) = root.fields.first() {
            self.report(
                error(&f.span, "LY001", "Put properties inside a lyrics section")
                    .help("Try line { … } or word { … }."),
            )
        }
        for child in root
            .children
            .iter()
            .filter(|c| c.name.starts_with("@keyframes"))
        {
            if let Err(e) = style.motion.define(child) {
                self.report(e)
            }
        }
        let mut sections = BTreeMap::new();
        let mut variants = String::new();
        for child in &root.children {
            if self.issues.len() >= 24 {
                break;
            }
            let name = child.name.as_str();
            if name.starts_with("@keyframes") {
                continue;
            }
            if name.split_whitespace().next() == Some("when") {
                match scope.with(name, &child.span) {
                    Ok(next) => variants += &self.block(child, &next, Some(&style.motion), &roots),
                    Err(e) => self.report(e),
                }
                continue;
            }
            if !ROOT.contains(&name) && singer(name).is_none() {
                self.report(unknown(
                    &child.span,
                    "lyrics section",
                    name,
                    ROOT.iter().copied(),
                ));
                continue;
            }
            if let Some(first) = sections.insert(name, &child.span) {
                self.report(
                    error(&child.span, "LY004", format!("Duplicate section “{name}”"))
                        .previous(first),
                );
                continue;
            }
            let path = match name {
                "word:active" => "word",
                _ => name,
            };
            self.visit(&mut style, &roots, scope, path, child);
        }
        for (key, value) in style
            .motion
            .conflicts(&roots, &mut self.warnings, &mut self.issues)
        {
            style.put(&key, &value);
        }
        style.finish(scope, &mut self.rules[slot]) + &variants
    }
}
