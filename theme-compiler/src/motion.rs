use crate::{
    diagnostic::{error, unknown, Result},
    expression,
    parser::{Block, Field},
};
use std::collections::{BTreeMap, BTreeSet};

pub static FRAME: std::sync::LazyLock<Vec<&str>> = std::sync::LazyLock::new(|| {
    let mut fields = vec![
        "translate-x",
        "translate-y",
        "scale",
        "scale-x",
        "scale-y",
        "width",
        "letter-spacing",
        "glow-radius",
        "blur",
        "saturate",
        "brightness",
        "hue-rotate",
        "font-weight",
        "opacity",
        "glow",
        "hdr-gain",
        "transform",
        "easing",
    ];
    fields.extend_from_slice(crate::paint::EXTRA);
    fields.extend_from_slice(crate::paint::COLORS);
    fields
});
use expression::CUES;

pub(crate) fn arguments(value: &str) -> impl Iterator<Item = &str> {
    let mut depth = 0usize;
    value
        .split(move |c: char| {
            if c == '(' {
                depth += 1;
            } else if c == ')' {
                depth = depth.saturating_sub(1);
            }
            depth == 0 && c.is_whitespace()
        })
        .filter(|arg| !arg.is_empty())
}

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

pub fn combined<'a>(field: &Field, v: &'a str) -> Result<Option<&'a str>> {
    let inner = v
        .strip_prefix("combine(")
        .and_then(|s| s.strip_suffix(')'))
        .or_else(|| v.strip_prefix('+'));
    if inner.is_some()
        && (!FRAME.contains(&field.name.as_str()) || crate::paint::exclusive(&field.name))
    {
        return Err(field.invalid("Only numeric motion properties can use combine()."));
    }
    Ok(inner.map(str::trim))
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
        if matches!(name, "font-size" | "line-height") {
            return Err(
                field.invalid("Keep font-size and line-height static. Animate scale instead.")
            );
        }
        if crate::paint::accepts(name) {
            let mut encoded = BTreeMap::new();
            crate::paint::encode(field, "letter", &mut encoded)?;
            for (k, v) in encoded {
                out += &format!("{k}: {v}; ");
                values.insert(k, v);
            }
            continue;
        }
        let combined = combined(field, v)?;
        let v = combined.unwrap_or(v);
        let function = match name {
            "width" | "letter-spacing" | "blur" | "glow-radius" | "brightness" | "saturate"
            | "hue-rotate" => {
                let scalar = match name {
                    "blur" | "glow-radius" => v.strip_suffix("px"),
                    "letter-spacing" => v.strip_suffix("em").or_else(|| v.strip_suffix("px")),
                    "hue-rotate" => Some(v.strip_suffix("deg").unwrap_or(v)),
                    _ => Some(v),
                };
                if v != "0" && scalar.and_then(number).is_none() {
                    return Err(field.invalid("Use px for radii, px or em for spacing, degrees for hue and a number otherwise."));
                }
                let value = if combined.is_some() {
                    format!("+{v}")
                } else {
                    v.into()
                };
                values.insert(name.into(), value.clone());
                out += &format!("{name}: {value}; ");
                continue;
            }
            "translate-x" => "translateX",
            "translate-y" => "translateY",
            "scale-x" => "scaleX",
            "scale-y" => "scaleY",
            "scale" => "scale",
            "hdr-gain" => {
                if !number(v).is_some_and(|n| (1.0..=4.).contains(&n)) {
                    return Err(field.invalid("Use an HDR gain from 1 to 4."));
                }
                values.insert(name.to_owned(), v.to_owned());
                out += &format!("{name}: {v}; ");
                continue;
            }
            "opacity" | "font-weight" | "glow" => {
                if !number(v).is_some_and(|n| match name {
                    "font-weight" if combined.is_some() => n.abs() <= 1000.,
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
                let v = if combined.is_some() && name == "font-weight" {
                    format!("+{v}")
                } else {
                    v.to_owned()
                };
                values.insert(key.to_owned(), v.clone());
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
    pub definitions: BTreeMap<String, crate::conflict::Source>,
    pub sources: BTreeMap<String, Vec<crate::conflict::Source>>,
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
        let dynamic = block
            .children
            .iter()
            .flat_map(|stop| &stop.fields)
            .filter(|f| {
                FRAME.contains(&f.name.as_str())
                    && !crate::paint::accepts(&f.name)
                    && !matches!(f.name.as_str(), "easing" | "transform")
                    && {
                        let value = combined(f, &f.value).ok().flatten().unwrap_or(&f.value);
                        let scalar = ["px", "em", "deg"]
                            .iter()
                            .find_map(|unit| value.strip_suffix(unit))
                            .unwrap_or(value);
                        number(scalar).is_none()
                    }
            })
            .map(|f| f.name.as_str())
            .collect::<BTreeSet<_>>();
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
                stop.fields
                    .iter()
                    .filter(|f| !dynamic.contains(f.name.as_str()))
                    .map(|f| (f, f.value.as_str())),
            )?;
            for field in stop
                .fields
                .iter()
                .filter(|f| dynamic.contains(f.name.as_str()))
            {
                let combined = combined(field, &field.value)?;
                let normalized = Field {
                    value: combined.unwrap_or(&field.value).into(),
                    ..field.clone()
                };
                let mut program = expression::program(&normalized, "letter")?;
                if combined.is_some() {
                    program = program.replacen("formula(", "formula(+", 1);
                }
                self.keyframes
                    .get_mut(&format!("bl-{}-{name}", self.index))
                    .unwrap()
                    .last_mut()
                    .unwrap()
                    .values
                    .insert(field.name.clone(), program);
            }
            rules += &format!("{} {css}\n", stop.name);
        }
        self.definitions.insert(
            name.to_string(),
            crate::conflict::Source {
                fields: block
                    .children
                    .iter()
                    .flat_map(|b| b.fields.iter().cloned())
                    .collect(),
                ..Default::default()
            },
        );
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
            } else if f.value != target {
                suffix = format!(" {}", expression::program(f, target)?);
            }
        }
        let Some(f) = animation else { return Ok(()) };
        let clips = self.clips.entry(target.into()).or_default();
        if f.value == "none" {
            self.sources.remove(target);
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
            let mut args = arguments(clip);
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
            if let Some(stops) = self.keyframes.get(&format!("bl-{index}-{name}")) {
                for value in stops
                    .iter()
                    .flat_map(|s| s.values.values())
                    .filter(|v| v.contains("formula("))
                {
                    if let Some(input) =
                        value
                            .trim_end_matches(')')
                            .split_whitespace()
                            .find(|token| {
                                expression::inputs("letter").any(|i| i == *token)
                                    && !expression::inputs(target).any(|i| i == *token)
                            })
                    {
                        return Err(f.invalid(format!("{input} is unavailable on {target}.")));
                    }
                }
            }
            let mut normalized = name.to_owned();
            let mut programs = String::new();
            let mut times = 0;
            let mut seen = BTreeSet::new();
            for arg in args {
                if !suffix.is_empty() {
                    return Err(f.invalid("A cue or formula supplies its own timing."));
                }
                let stagger = arg
                    .strip_prefix("stagger(")
                    .and_then(|s| s.strip_suffix(')'));
                let value = stagger.unwrap_or(arg);
                if target != "empty"
                    && (value.starts_with("calc(")
                        || expression::needs_program(value, "") && time(value).is_none())
                {
                    let key = if stagger.is_some() {
                        if !seen.insert("stagger") {
                            return Err(f.invalid("Duplicate stagger."));
                        }
                        "stagger"
                    } else {
                        times += 1;
                        if times > 2 {
                            return Err(f.invalid("Use a duration and optional delay."));
                        }
                        normalized.push_str(" 1ms");
                        if times == 1 {
                            "duration"
                        } else {
                            "delay"
                        }
                    };
                    let field = Field {
                        name: key.into(),
                        value: value.into(),
                        ..f.clone()
                    };
                    programs.push(' ');
                    programs += &expression::program(&field, target)?;
                    continue;
                }
                normalized.push(' ');
                normalized += arg;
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
            self.sources.entry(target.into()).or_default().push(
                self.definitions
                    .get(name)
                    .cloned()
                    .unwrap_or_default()
                    .bound(
                        spec.trim(),
                        timeline.is_some() || !programs.is_empty() || seen.contains("stagger"),
                    ),
            );
            clips.push(format!("bl-{index}-{normalized}{suffix}{guard}{programs}"));
        }
        Ok(())
    }

    pub fn formula(&mut self, target: &str, f: &Field) -> Result<()> {
        self.sources
            .entry(target.into())
            .or_default()
            .push(crate::conflict::Source {
                fields: [f.clone()].into(),
                ..Default::default()
            });
        let scope = if target.starts_with("focus") {
            "line"
        } else {
            target
        };
        if f.name == "hdr-gain" {
            let value = combined(f, &f.value)?.unwrap_or(&f.value);
            if number(value).is_some_and(|n| !(1.0..=4.).contains(&n)) {
                return Err(f.invalid("Use an HDR gain from 1 to 4."));
            }
        }
        let progress = format!("{scope}.progress");
        let axis = if f.value.contains(&progress) {
            Some(progress.as_str())
        } else {
            CUES.iter()
                .copied()
                .find(|c| target != "line" && f.value.contains(c))
        };
        let clips = self.clips.entry(target.into()).or_default();
        if clips.len() >= 16 {
            return Err(f.invalid("Use at most 16 animations on this target."));
        }
        if let Some(value) = combined(f, &f.value)? {
            let field = Field {
                value: value.into(),
                ..f.clone()
            };
            let program = expression::program(&field, scope)?;
            clips.push(program.replacen("formula(", "formula(+", 1));
            return Ok(());
        }
        if target.starts_with("focus")
            || matches!(
                f.name.as_str(),
                "glow-radius"
                    | "hdr-gain"
                    | "width"
                    | "letter-spacing"
                    | "blur"
                    | "brightness"
                    | "saturate"
                    | "hue-rotate"
            )
            || f.value.starts_with("calc(")
        {
            clips.push(expression::program(f, scope)?);
            return Ok(());
        }
        let Some(input) = axis.filter(|a| !expression::needs_program(&f.value, a)) else {
            clips.push(expression::program(f, scope)?);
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
