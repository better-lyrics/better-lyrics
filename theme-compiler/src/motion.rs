use crate::{
    diagnostic::{error, unknown, Result},
    expression,
    parser::{Block, Field},
};
use std::collections::{BTreeMap, BTreeSet};

pub const FRAME: &[&str] = &[
    "translate-x",
    "translate-y",
    "scale",
    "scale-x",
    "scale-y",
    "font-weight",
    "opacity",
    "glow",
    "transform",
    "easing",
];
use expression::CUES;

pub fn number(s: &str) -> Option<f64> {
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}
pub fn time(s: &str) -> Option<f64> {
    s.strip_suffix("ms")
        .or_else(|| s.strip_suffix('s'))
        .and_then(number)
}
fn valid_transform(s: &str) -> bool {
    let Some((name, v)) = s.strip_suffix(')').and_then(|v| v.split_once('(')) else {
        return false;
    };
    match name {
        "translateX" | "translateY" => {
            v == "0"
                || v.strip_suffix("px")
                    .or_else(|| v.strip_suffix("em"))
                    .and_then(number)
                    .is_some()
        }
        "scale" | "scaleX" | "scaleY" => number(v).is_some(),
        _ => false,
    }
}

#[derive(serde::Serialize, Default)]
pub struct Keyframe {
    pub offset: String,
    pub values: BTreeMap<String, String>,
}

fn frame<'a>(
    frames: &mut Vec<Keyframe>,
    offset: &str,
    fields: impl Iterator<Item = (&'a Field, &'a str)>,
) -> Result<String> {
    let mut values = BTreeMap::new();
    let mut out = String::new();
    let mut motion = Vec::new();
    for (field, v) in fields {
        let name = field.name.as_str();
        let function = match name {
            "translate-x" => "translateX",
            "translate-y" => "translateY",
            "scale-x" => "scaleX",
            "scale-y" => "scaleY",
            "scale" => "scale",
            "opacity" | "font-weight" | "glow" => {
                if !number(v).is_some_and(|n| match name {
                    "font-weight" => (1.0..=1000.).contains(&n),
                    "opacity" => (0.0..=1.).contains(&n),
                    _ => (0.0..=4.).contains(&n),
                }) {
                    return Err(field.invalid("Use weight 1–1000, opacity 0–1 or glow 0–4."));
                }
                let key = if name == "glow" {
                    "--blyrics-glow-multiplier"
                } else {
                    name
                };
                values.insert(key.to_owned(), v.to_owned());
                out += &format!("{key}: {v}; ");
                continue;
            }
            "easing" => {
                values.insert("animation-timing-function".into(), v.to_owned());
                out += &format!("animation-timing-function: {v}; ");
                continue;
            }
            "transform" => {
                if !v.split_whitespace().all(valid_transform) {
                    return Err(field.invalid(
                        "Use translateX/Y in px or em and numeric scale, scaleX or scaleY.",
                    ));
                }
                motion.push(v.to_owned());
                continue;
            }
            _ => {
                return Err(unknown(
                    &field.span,
                    "keyframe property",
                    name,
                    FRAME.iter().copied(),
                ))
            }
        };
        let transform = format!("{function}({v})");
        if !valid_transform(&transform) {
            return Err(field.invalid("Use px or em for translations and a number for scale."));
        }
        motion.push(transform);
    }
    if !motion.is_empty() {
        values.insert("transform".into(), motion.join(" "));
        out += &format!("transform: {}; ", motion.join(" "));
    }
    frames.push(Keyframe {
        offset: offset.into(),
        values,
    });
    Ok(format!("{{ {out}}}"))
}

#[derive(Default)]
pub struct Motion {
    pub rules: String,
    pub keyframes: BTreeMap<String, Vec<Keyframe>>,
    pub clips: BTreeMap<String, Vec<String>>,
    pub names: BTreeMap<String, usize>,
    pub index: usize,
}

impl Motion {
    pub fn define(&mut self, block: &Block) -> Result<()> {
        let name = block
            .name
            .strip_prefix("@keyframes")
            .unwrap_or_default()
            .trim();
        if name.is_empty()
            || name.len() > 128
            || !block.name.starts_with("@keyframes ")
            || !name.bytes().enumerate().all(|(i, c)| {
                c.is_ascii_alphabetic() || c == b'_' || (i > 0 && (c.is_ascii_digit() || c == b'-'))
            })
        {
            return Err(error(
                &block.span,
                "LY007",
                "Expected @keyframes followed by a name",
            ));
        }
        if self.names.len() >= 256 {
            return Err(error(&block.span, "LY005", "Too many named animations"));
        }
        if self.names.insert(name.into(), self.index) == Some(self.index) {
            return Err(error(&block.span, "LY004", "Duplicate keyframe name"));
        }
        if !block.fields.is_empty() || !(1..=256).contains(&block.children.len()) {
            return Err(error(
                &block.span,
                "LY007",
                "Use 1 to 256 stops inside @keyframes",
            ));
        }
        let mut rules = format!("@keyframes bl-{}-{name} {{\n", self.index);
        for stop in &block.children {
            let valid = |s: &str| {
                matches!(s, "from" | "to")
                    || s.strip_suffix('%')
                        .and_then(number)
                        .is_some_and(|n| (0.0..=100.).contains(&n))
            };
            if !stop.children.is_empty()
                || stop.fields.is_empty()
                || stop
                    .name
                    .split(',')
                    .enumerate()
                    .any(|(i, s)| i >= 64 || !valid(s.trim()))
            {
                return Err(error(&stop.span, "LY007", "Invalid keyframe stop")
                    .help("Use from, to or 0% through 100% and at least one property."));
            }
            let css = frame(
                self.keyframes
                    .entry(format!("bl-{}-{name}", self.index))
                    .or_default(),
                &stop.name,
                stop.fields.iter().map(|f| (f, f.value.as_str())),
            )?;
            rules += &format!("{} {css}\n", stop.name);
        }
        self.rules += &rules;
        self.rules += "}\n";
        Ok(())
    }

    pub fn bind(&mut self, target: &str, block: &Block) -> Result<()> {
        let timeline = block.field("animation-timeline");
        let animation = block.field("animation");
        let mut suffix = String::new();
        if let Some(f) = timeline {
            if animation.is_none() {
                return Err(f.invalid("Add animation in the same section."));
            }
            if target != "line" && CUES.contains(&f.value.as_str()) {
                suffix = format!(" expression({})", &f.value["expression.".len()..]);
            } else if f.value != target && !(target == "letter" && f.value == "cluster") {
                suffix = format!(" {}", expression::program(f, target)?);
            }
        }
        let Some(f) = animation else { return Ok(()) };
        let clips = self.clips.entry(target.into()).or_default();
        if f.value == "none" {
            clips.clear();
            return Ok(());
        }
        // A guard can contain functions with commas. Only outer commas start clips.
        let mut depth = 0usize;
        let mut next = f.at.start;
        for spec in f.value.split(|c| match c {
            '(' => {
                depth += 1;
                false
            }
            ')' => {
                depth = depth.saturating_sub(1);
                false
            }
            ',' => depth == 0,
            _ => false,
        }) {
            if clips.len() >= 16 {
                return Err(f.invalid("Use at most 16 animations on this target."));
            }
            let spec_start = next;
            next += spec.len() + 1;
            let mut clip = spec.trim();
            let mut guard = String::new();
            if let Some((head, condition)) = clip.split_once("when(") {
                if !head.ends_with(char::is_whitespace) {
                    return Err(f.invalid("Separate the animation name and when(…) with a space."));
                }
                let value = condition
                    .strip_suffix(')')
                    .ok_or_else(|| f.invalid("Place when(…) last in the animation."))?;
                let start = spec_start + spec.trim_end().len() - 1 - value.len();
                let field = Field {
                    name: "when".into(),
                    span: f.span.clone(),
                    value: value.into(),
                    at: start..start + value.len(),
                };
                guard = format!(" {}", expression::program(&field, target)?);
                clip = head.trim();
            }
            let mut args = clip.split_whitespace();
            let name = args
                .next()
                .ok_or_else(|| f.invalid("Expected a keyframe name."))?;
            let Some(index) = self.names.get(name) else {
                let start = spec_start + spec.len() - spec.trim_start().len();
                return Err(unknown(
                    &(start..start + name.len()),
                    "keyframes",
                    name,
                    self.names.keys().map(String::as_str),
                )
                .help("Declare @keyframes in the same @lyrics block."));
            };
            let mut times = 0;
            let mut seen = BTreeSet::new();
            for arg in args {
                if !suffix.is_empty() {
                    return Err(f.invalid("A cue or formula supplies its own timing."));
                }
                let kind = if let Some(t) = time(arg) {
                    times += 1;
                    if times > 2 || (times == 1 && t <= 0.) {
                        return Err(f.invalid("Use a positive duration and optional delay."));
                    }
                    continue;
                } else if arg == "alternate" {
                    "alternate"
                } else if arg
                    .strip_prefix("stagger(")
                    .and_then(|s| s.strip_suffix(')'))
                    .and_then(time)
                    .is_some()
                {
                    "stagger"
                } else if arg.parse::<u16>().is_ok_and(|v| (1..=256).contains(&v)) {
                    "repeat"
                } else {
                    return Err(f.invalid(format!("Unknown animation option “{arg}”.")));
                };
                if !seen.insert(kind) {
                    return Err(f.invalid(format!("Duplicate {kind}.")));
                }
            }
            if target == "empty" && (times == 0 || !guard.is_empty() || seen.contains("stagger")) {
                return Err(f.invalid("Give the empty message a duration and optional delay, without guards or stagger."));
            }
            clips.push(format!("bl-{index}-{clip}{suffix}{guard}"));
        }
        Ok(())
    }

    pub fn formula(&mut self, target: &str, f: &Field) -> Result<()> {
        let progress = format!("{target}.progress");
        let axis = if f.value.contains(&progress) {
            Some(progress.as_str())
        } else if target == "letter" && f.value.contains("cluster.progress") {
            Some("cluster.progress")
        } else {
            CUES.iter()
                .copied()
                .find(|c| target != "line" && f.value.contains(c))
        };
        let clips = self.clips.entry(target.into()).or_default();
        if clips.len() >= 16 {
            return Err(f.invalid("Use at most 16 animations on this target."));
        }
        if f.name == "glow-radius" {
            clips.push(expression::program(f, target)?);
            return Ok(());
        }
        let Some(input) = axis.filter(|a| !expression::needs_program(&f.value, a)) else {
            if !expression::inputs(target).any(|name| f.value.contains(name)) {
                return Err(f.invalid(format!("Expected {target}.progress or a supported input.")));
            }
            clips.push(expression::program(f, target)?);
            return Ok(());
        };
        let samples: Vec<_> = (0..=32).map(|i| i as f64 / 32.).collect();
        let values = expression::sample(f, input, &samples)?;
        let name = format!("bl-curve-{}-{target}-{}", self.index, clips.len());
        let mut rules = format!("@keyframes {name} {{\n");
        for (x, v) in samples.iter().zip(values) {
            let css = frame(
                self.keyframes.entry(name.clone()).or_default(),
                &format!("{}%", x * 100.),
                std::iter::once((f, v.as_str())),
            )?;
            rules += &format!("{}% {css}\n", x * 100.);
        }
        self.rules += &rules;
        self.rules += "}\n";
        clips.push(if let Some(channel) = input.strip_prefix("expression.") {
            format!("{name} expression({channel})")
        } else {
            name
        });
        Ok(())
    }
}
