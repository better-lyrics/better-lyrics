use crate::{
    diagnostic::Result,
    expression,
    motion::{arguments, combined, number, Keyframe, Motion},
    parser::Field,
};
use std::collections::BTreeMap;

pub const ROWS: &[&str] = &[
    "backing",
    "romanization",
    "translation",
    "instrumental",
    "credits",
    "line:hover",
];
pub const COLORS: &[&str] = &[
    "color",
    "unsung-color",
    "past-color",
    "upcoming-color",
    "active-color",
    "backing-color",
    "glow-color",
    "long-color",
    "background",
    "border-color",
    "backdrop",
    "plate-accent-color",
    "plate-tail-color",
    "shadow-color",
];
pub const EXTRA: &[&str] = &[
    "rotate",
    "skew-x",
    "skew-y",
    "transform-origin",
    "sepia",
    "glow-opacity",
    "radius-to",
    "feather",
    "direction",
    "text-shadow",
    "shadow-x",
    "shadow-y",
    "shadow-blur",
    "border-radius",
    "border-width",
    "plate-scale",
    "plate-scale-y",
    "plate-origin",
    "plate-clip",
    "plate-bands",
    "plate-keyframe",
    "axis-wdth",
    "axis-ROND",
    "axis-opsz",
    "axis-slnt",
];
pub fn motion_target(path: &str) -> bool {
    ROWS.contains(&path)
        || matches!(
            path,
            "word"
                | "syllable"
                | "line"
                | "letter"
                | "line focus"
                | "line focus before"
                | "line focus after"
        )
}

pub fn axis(key: &str) -> bool {
    key.strip_prefix("axis-").is_some_and(|tag| {
        tag.len() == 4 && tag.bytes().all(|b| b.is_ascii_alphanumeric()) && tag != "wght"
    })
}
pub fn accepts(key: &str) -> bool {
    COLORS.contains(&key) || EXTRA.contains(&key) || axis(key)
}
pub fn exclusive(name: &str) -> bool {
    COLORS.contains(&name)
        || matches!(
            name,
            "easing"
                | "transform"
                | "text-shadow"
                | "transform-origin"
                | "plate-origin"
                | "plate-clip"
                | "plate-bands"
                | "plate-keyframe"
        )
        || axis(name)
}

fn scalar(f: &Field, v: &str, target: &str) -> Result<String> {
    let v = v.strip_suffix("deg").unwrap_or(v);
    if let Some(n) = number(v.strip_suffix("px").unwrap_or(v)) {
        return Ok(n.to_string());
    }
    expression::program(
        &Field {
            name: "value".into(),
            value: v.into(),
            ..f.clone()
        },
        target,
    )
}
fn color(f: &Field, v: &str, target: &str) -> Result<String> {
    let literal = |s: &str| {
        !s.contains('|')
            && (color::parse_color(s).is_ok()
                || s.eq_ignore_ascii_case("currentcolor")
                || s.ends_with(')')
                    && [
                        "color-mix(",
                        "light-dark(",
                        "var(",
                        "color(from ",
                        "oklab(from ",
                        "oklch(from ",
                    ]
                    .iter()
                    .any(|prefix| s.starts_with(prefix)))
    };
    if let Some(inner) = v
        .strip_prefix("mix-color(")
        .and_then(|s| s.strip_suffix(')'))
    {
        let mut depth = 0;
        let args = inner
            .split(|c| {
                match c {
                    '(' => depth += 1,
                    ')' => depth -= 1,
                    _ => {}
                }
                c == ',' && depth == 0
            })
            .map(str::trim)
            .collect::<Vec<_>>();
        if let [a, b, t] = args.as_slice() {
            if literal(a) && literal(b) {
                return Ok(format!("{a}|{b}|{}", scalar(f, t, target)?));
            }
        }
        return Err(f.invalid("Use mix-color(color, color, fraction)."));
    }
    if literal(v) {
        Ok(v.into())
    } else {
        Err(f.invalid("Use a CSS color or mix-color(#ff8040, #80c0ff, line.progress)."))
    }
}

pub fn encode(f: &Field, target: &str, values: &mut BTreeMap<String, String>) -> Result<()> {
    let relative = combined(f, &f.value)?;
    let v = relative.unwrap_or(&f.value);
    let mut put = |key: &str, raw: &str| -> Result<()> {
        let value = if COLORS.contains(&key) {
            color(f, raw, target)?
        } else {
            scalar(f, raw, target)?
        };
        let sign = if relative.is_some() { "+" } else { "" };
        values.insert(format!("--paint-{key}"), format!("{sign}{value}"));
        Ok(())
    };
    match f.name.as_str() {
        key @ ("plate-clip" | "plate-bands" | "plate-keyframe") => {
            let n = match key {
                "plate-clip" => 8,
                "plate-bands" => 4,
                _ => 3,
            };
            let args = arguments(v).collect::<Vec<_>>();
            if args.len() != n {
                return Err(f.invalid(format!("Use {n} values for {key}.")));
            }
            for (i, arg) in args.into_iter().enumerate() {
                put(&format!("{key}-{i}"), arg)?
            }
        }
        "plate-origin" => put(
            "plate-origin",
            match v {
                "left" => "0",
                "center" => "0.5",
                "right" => "1",
                _ => v,
            },
        )?,
        "transform-origin" => {
            let args = arguments(v).collect::<Vec<_>>();
            let [x, y] = args.as_slice() else {
                return Err(f.invalid("Give two origin fractions or percentages."));
            };
            for (key, arg) in [("origin-x", x), ("origin-y", y)] {
                if let Some(percent) = arg.strip_suffix('%').and_then(number) {
                    put(key, &(percent / 100.).to_string())?
                } else {
                    put(key, arg)?
                }
            }
        }
        "text-shadow" => {
            let args = arguments(v).collect::<Vec<_>>();
            let [x, y, blur, c] = args.as_slice() else {
                return Err(f.invalid("Use x y blur color for an animated shadow."));
            };
            for (key, arg) in [
                ("shadow-x", x),
                ("shadow-y", y),
                ("shadow-blur", blur),
                ("shadow-color", c),
            ] {
                put(key, arg)?
            }
        }
        key => put(key, v)?,
    }
    Ok(())
}

impl Motion {
    pub fn paint(&mut self, target: &str, f: &Field) -> Result<()> {
        let scope = if target.starts_with("focus") {
            "line"
        } else {
            target
        };
        let mut values = BTreeMap::new();
        encode(f, scope, &mut values)?;
        let clips = self.clips.entry(target.into()).or_default();
        if clips.len() >= 16 {
            return Err(f.invalid("Use at most 16 animations on this target."));
        }
        let name = format!("bl-{}-paint-{}-{}", self.index, target, clips.len());
        let declarations = values
            .iter()
            .map(|(k, v)| format!("{k}: {v}; "))
            .collect::<String>();
        self.rules += &format!("@keyframes {name} {{ from, to {{ {declarations}}} }}\n");
        self.keyframes.insert(
            name.clone(),
            vec![Keyframe {
                offset: "from, to".into(),
                values,
            }],
        );
        self.sources
            .entry(target.into())
            .or_default()
            .push(crate::conflict::Source {
                fields: [f.clone()].into(),
                ..Default::default()
            });
        clips.push(format!("{name} formula(animation-timeline number 0)"));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::compile;
    #[test]
    fn paint_tracks_bind_to_every_row() {
        let theme=compile("@lyrics {
            @keyframes tint { from { color: #f00; } to { color: #00f; rotate: combine(15deg); sepia: 0.5; text-shadow: 0 2px 6px #00f; transform-origin: 50% 80%; } }
            line { background: mix-color(#ff0000,#00ff00,line.progress); focus { color: mix-color(#fff,#333,abs(line.distance)); } }
            line:hover { animation: tint; }
            word { animation: tint; glow { color: mix-color(#f00,#00f,word.progress); } highlight { direction: word.progress * 30; } }
            letter { axis-ROND: 50; axis-GRAD: 40; skew-x: 5deg; }
            translation { animation: tint; }
            romanization { animation: tint; }
            credits { animation: tint; }
            backing { animation: tint; }
            instrumental { animation: tint; }
        }");
        assert!(
            theme.errors.is_empty(),
            "{}",
            serde_json::to_string(&theme.errors).unwrap()
        );
        let rule = &theme.rules[0];
        for target in [
            "line",
            "line-hover",
            "word",
            "letter",
            "focus",
            "translation",
            "romanization",
            "credits",
            "backing",
            "instrumental",
        ] {
            assert!(
                rule.values
                    .contains_key(&format!("--blyrics-{target}-animation")),
                "{target}"
            );
        }
        let stops = &rule.keyframes["bl-0-tint"];
        assert_eq!(stops[1].values["--paint-origin-y"], "0.8");
        assert_eq!(stops[1].values["--paint-rotate"], "+15");
        assert_eq!(stops[1].values["--paint-shadow-blur"], "6");
    }
    #[test]
    fn axis_caps_and_color_completions() {
        let result=compile("@lyrics { letter { axis-GRAD: 0; axis-opsz: 14; axis-ROND: 50; axis-wdth: 110; axis-slnt: -5; } }");
        assert!(!result.errors.is_empty());
        let color = "@lyrics { @keyframes tint { from { active-color: ";
        assert!(crate::completions(color, "").contains(&"mix-color"));
        let inputs = crate::completions(&format!("{color}mix-color(#fff, #000, "), "");
        assert!(inputs.contains(&"letter.progress"));
        let axes = crate::completions("@lyrics { translation { axis-GRAD: ", "");
        assert!(axes.contains(&"line.progress") && !axes.contains(&"letter.progress"));
    }
    #[test]
    fn documented_example_and_animated_plate_compile() {
        let guide = include_str!("../../STYLING.md");
        let sample = guide
            .split_once("### Animating ink and secondary rows")
            .unwrap()
            .1
            .split_once("```css")
            .unwrap()
            .1
            .split_once("```")
            .unwrap()
            .0;
        for src in [sample,"@lyrics {
            @keyframes plate { to { plate-bands: 0.4 0.1 1 2; plate-origin: center; plate-clip: 0 0 1 0 1 1 0 1; plate-keyframe: 0.3 0.5 0.9; } }
            line:hover { animation: plate; background: mix-color(#000,#fff,line.progress); }
        }"] {
            let result=compile(src);
            assert!(result.errors.is_empty(),"{src}");
        }
    }
    #[test]
    fn paint_colors_preserve_css_literals_and_nested_mix_arguments() {
        for value in [
            "orange",
            "gray",
            "rebeccapurple",
            "currentColor",
            "hsla(120, 50%, 40%, 0.5)",
            "lab(50% 20 10)",
            "color(display-p3 1 0 0)",
            "color-mix(in srgb, red 25%, blue)",
        ] {
            let src=format!("@lyrics {{ @keyframes tint {{ to {{ active-color: {value}; shadow-color: mix-color({value}, orange, letter.progress); }} }} letter {{ animation: tint; }} }}");
            let result = compile(&src);
            assert!(result.errors.is_empty(), "{value}");
            let values = &result.rules[0].keyframes["bl-0-tint"][0].values;
            assert_eq!(values["--paint-active-color"], value);
            assert!(values["--paint-shadow-color"].starts_with(&format!("{value}|orange|")));
        }
    }
    #[test]
    fn rejects_invalid_paint_and_conflicting_colors() {
        for value in [
            "axis-wght: 300",
            "axis-notag: 20",
            "color: combine(#f00)",
            "color: mix-color(#fff,#zzz,0)",
            "color: unknowncolor",
            "color: mix-color(orange,blue)",
            "text-shadow: 5px",
            "#bad: 2",
            "font-size: 3px",
            "line-height: 2",
        ] {
            assert!(
                !compile(&format!(
                    "@lyrics {{ @keyframes a {{ to {{ {value}; }} }} }}"
                ))
                .errors
                .is_empty(),
                "{value}"
            );
        }
        let theme=compile("@lyrics { @keyframes a { to { active-color: #f00; } } @keyframes b { to { active-color: #00f; } } word { animation: a, b; } }");
        assert!(!theme.errors.is_empty());
    }
}
