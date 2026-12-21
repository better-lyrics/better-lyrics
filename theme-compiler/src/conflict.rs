use crate::{
    diagnostic::{error, Issue},
    motion::{combined, Motion},
    parser::{Block, Field},
};
use std::collections::BTreeMap;

#[derive(Clone, Default)]
pub struct Source {
    pub fields: std::rc::Rc<[Field]>,
    pub guard: String,
    pub interval: Option<(f64, f64)>,
}

fn seconds(s: &str) -> Option<f64> {
    crate::motion::time(s).map(|v| if s.ends_with("ms") { v * 0.001 } else { v })
}

impl Source {
    pub fn bound(mut self, spec: &str, timeline: bool) -> Self {
        let (args, guard) = spec.split_once("when(").unwrap_or((spec, ""));
        self.guard = guard
            .strip_suffix(')')
            .unwrap_or(guard)
            .split_whitespace()
            .collect();
        if !timeline {
            let mut times = args.split_whitespace().skip(1).filter_map(seconds);
            if let Some(duration) = times.next() {
                let start = times.next().unwrap_or(0.);
                let repeats = args
                    .split_whitespace()
                    .skip(1)
                    .find_map(|s| s.parse::<u16>().ok())
                    .unwrap_or(1);
                if !args.contains("stagger(") && !args.contains("calc(") {
                    self.interval = Some((start, start + duration * f64::from(repeats)));
                }
            }
        }
        self
    }
}

#[derive(PartialEq)]
enum Overlap {
    Unknown,
    Always,
    Never,
}

fn comparison(s: &str) -> Option<(&str, bool, f64, bool)> {
    for op in [">=", "<=", ">", "<"] {
        if let Some((left, right)) = s.split_once(op) {
            let v = seconds(right)
                .map(|s| s * 1000.)
                .or_else(|| right.parse().ok())?;
            return Some((left, op.starts_with('>'), v, op.len() == 2));
        }
    }
    None
}
fn overlap(a: &Source, b: &Source) -> Overlap {
    if let (Some((x, y)), Some((u, v))) = (a.interval, b.interval) {
        if y <= u || v <= x {
            return Overlap::Never;
        }
    }
    if a.guard == b.guard {
        return Overlap::Always;
    }
    if let (Some((x, up, p, eq)), Some((y, other, q, inc))) =
        (comparison(&a.guard), comparison(&b.guard))
    {
        if x == y && up != other && (if up { p > q } else { q > p } || p == q && !(eq && inc)) {
            return Overlap::Never;
        }
    }
    Overlap::Unknown
}

impl Motion {
    pub fn conflicts(
        &self,
        roots: &[&Block],
        warnings: &mut Vec<Issue>,
        errors: &mut Vec<Issue>,
    ) -> Vec<(String, String)> {
        let mut result = vec![];
        let word = roots
            .iter()
            .rev()
            .flat_map(|r| &r.children)
            .find(|b| matches!(b.name.as_str(), "word" | "word:active"));
        let pulse = roots
            .iter()
            .rev()
            .flat_map(|r| &r.children)
            .filter(|b| matches!(b.name.as_str(), "word" | "word:active"))
            .flat_map(|w| &w.children)
            .find(|b| b.name == "pulse");
        let focus = roots
            .iter()
            .rev()
            .flat_map(|r| &r.children)
            .filter(|b| b.name == "line")
            .flat_map(|l| &l.children)
            .find(|c| c.name == "focus");
        for (target, sources) in &self.sources {
            let mut touched = std::collections::BTreeSet::new();
            let mut seen: BTreeMap<&str, Vec<(&Source, &Field)>> = BTreeMap::new();
            let mut plan = Vec::new();
            let mut conflict = false;
            for source in sources {
                let mut mask = Vec::new();
                for field in source.fields.iter() {
                    let name = field.name.as_str();
                    if name == "easing"
                        && !sources.iter().any(|other| {
                            !std::ptr::eq(source, other)
                                && other.fields.iter().any(|f| f.name == "easing")
                                && source.fields.iter().any(|f| {
                                    f.name != "easing"
                                        && combined(f, &f.value).ok().flatten().is_none()
                                        && other.fields.iter().any(|g| {
                                            g.name == f.name
                                                && combined(g, &g.value).ok().flatten().is_none()
                                        })
                                })
                        })
                    {
                        continue;
                    }
                    if target == "line"
                        && (focus.is_some_and(|b| b.field(name).is_some())
                            || self.sources.get("focus").is_some_and(|v| {
                                v.iter().any(|s| s.fields.iter().any(|f| f.name == name))
                            }))
                    {
                        conflict = true;
                    }
                    if touched.contains(name) {
                        conflict = true;
                    }
                    if combined(field, &field.value).ok().flatten().is_some() {
                        continue;
                    }
                    if mask.contains(&name) {
                        continue;
                    }
                    mask.push(name);
                    let siblings: &[&str] = match name {
                        "scale" => &["scale-x", "scale-y"],
                        "scale-x" | "scale-y" => &["scale"],
                        _ => &[],
                    };
                    let sibling = siblings
                        .iter()
                        .filter_map(|s| seen.get(s))
                        .flatten()
                        .find_map(|(s, f)| {
                            let relation = overlap(s, source);
                            (!std::ptr::eq(*s, source) && relation != Overlap::Never)
                                .then_some((*f, relation))
                        });
                    let entries = seen.entry(name).or_default();
                    let prior = entries.iter().rev().find_map(|(s, f)| {
                        let overlap = overlap(s, source);
                        (overlap != Overlap::Never).then_some((*f, overlap))
                    });
                    let builtin = match name {
                        "font-weight" | "width" => pulse
                            .filter(|p| p.field("scope").map_or("word", |f| &f.value) == target)
                            .and_then(|p| {
                                p.field(if name == "width" { "width" } else { "weight" })
                            }),
                        "glow" | "glow-radius" if target == "word" => word
                            .and_then(|b| b.children.iter().find(|c| c.name == "glow"))
                            .and_then(|g| g.field("enabled"))
                            .filter(|f| f.value == "true"),
                        "scale" | "scale-x" | "scale-y" | "translate-x" | "translate-y"
                        | "transform"
                            if target
                                == word
                                    .and_then(|w| w.field("wobble-scope"))
                                    .map_or("word", |f| f.value.as_str()) =>
                        {
                            word.and_then(|b| b.field("wobble"))
                                .filter(|f| f.value == "true")
                        }
                        _ => None,
                    };
                    conflict |= !entries.is_empty();
                    entries.push((source, field));
                    if let Some((earlier, overlap)) = prior
                        .or(sibling)
                        .or_else(|| builtin.map(|f| (f, Overlap::Always)))
                    {
                        conflict = true;
                        if errors.len() >= 24 {
                            continue;
                        }
                        if matches!(name, "transform" | "easing" | "color") {
                            let issue = error(
                                &field.at,
                                "LY009",
                                format!("Overlapping {name} values on {target}"),
                            )
                            .previous(&earlier.span);
                            let help="Choose disjoint time windows or mutually exclusive when conditions.";
                            let issue = issue.help(help);
                            if overlap == Overlap::Always {
                                errors.push(issue)
                            } else if warnings.len() < 24 {
                                warnings.push(issue)
                            }
                        } else {
                            for stop in source.fields.iter().filter(|f| {
                                f.name == name && combined(f, &f.value).ok().flatten().is_none()
                            }) {
                                if warnings.len() >= 24 {
                                    break;
                                }
                                let message = format!("Overlapping {name} values on {target}");
                                let replacement = format!("combine({})", stop.value);
                                let help =
                                    "The later value wins. Use combine() to stack contributions.";
                                warnings.push(
                                    error(&stop.at, "LY009", message)
                                        .previous(&earlier.span)
                                        .help(help)
                                        .fix(&replacement),
                                );
                            }
                        }
                    }
                }
                touched.extend(
                    source
                        .fields
                        .iter()
                        .filter(|f| f.name != "easing")
                        .map(|f| f.name.as_str()),
                );
                plan.push(if mask.is_empty() {
                    "-".into()
                } else {
                    mask.join("+")
                });
            }
            if conflict {
                result.push((format!("{target}-layers"), plan.join(" ")));
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use crate::compile;
    #[test]
    fn declaration_order_and_fixes() {
        let compiled=compile("@lyrics { @keyframes dim { to { opacity: 0.2; } } letter { opacity: 0.6; animation: dim; handoff: 120ms; } }");
        assert!(compiled.errors.is_empty());
        assert_eq!(compiled.warnings.len(), 1);
        assert_eq!(
            compiled.warnings[0].replacement.as_deref(),
            Some("combine(0.2)")
        );
        let css = &compiled.blocks[0].css;
        assert!(css.contains("letter-layers: opacity opacity"));
        assert!(css.contains("letter-handoff: 120ms"));
        assert!(css.find("formula(opacity").unwrap() < css.find("bl-0-dim").unwrap());
        let pulse=compile("@lyrics { @keyframes lift { to { font-weight: 800; } } word { pulse { scope: word; weight: 100; } animation: lift; } }");
        assert_eq!(pulse.warnings.len(), 1);
    }
    #[test]
    fn scoped_replacement_drops_previous_layers() {
        let result = compile(
            "@lyrics {
            @keyframes a { to { opacity: 0.3; } }
            @keyframes b { to { scale: 1.3; } }
            letter { animation: a, a; }
            when paused { letter { animation: a, b; } }
        }",
        );
        assert_eq!(
            result.rules[0].values["--blyrics-letter-layers"],
            "opacity opacity"
        );
        assert_eq!(result.rules[1].values["--blyrics-letter-layers"], "");
    }

    #[test]
    fn transforms_require_disjoint_intervals_or_guards() {
        let check = |list: &str| {
            compile(&format!("@lyrics {{ @keyframes a {{ to {{ transform: scale(1.5); }} }} @keyframes b {{ to {{ transform: scale(2); }} }} letter {{ animation: {list}; }} }}"))
        };
        assert!(!check("a, b").errors.is_empty());
        for list in [
            "a 200ms, b 300ms 200ms",
            "a when(letter.duration > 100ms), b when(letter.duration <= 100ms)",
        ] {
            let result = check(list);
            assert!(
                result.errors.is_empty() && result.warnings.is_empty(),
                "{list}"
            );
        }
        let result = check("a when(letter.duration > 100ms), b when(word.duration > 200ms)");
        assert!(result.errors.is_empty());
        assert_eq!(result.warnings.len(), 1);
    }
}
