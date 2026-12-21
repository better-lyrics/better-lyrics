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
    pub(crate) window: Window,
}

#[derive(Clone, Default)]
pub(crate) enum Window {
    #[default]
    Target,
    Dynamic,
    Fixed(f64, f64),
}

fn seconds(s: &str) -> Option<f64> {
    crate::motion::time(s).map(|v| if s.ends_with("ms") { v * 0.001 } else { v })
}

impl Source {
    pub fn bound(mut self, spec: &str, dynamic: bool) -> Self {
        let (args, guard) = spec.split_once("when(").unwrap_or((spec, ""));
        self.guard = guard
            .strip_suffix(')')
            .unwrap_or(guard)
            .split_whitespace()
            .collect();
        if dynamic {
            self.window = Window::Dynamic;
        } else {
            let mut times = crate::motion::arguments(args).skip(1).filter_map(seconds);
            if let Some(duration) = times.next() {
                let start = times.next().unwrap_or(0.);
                let repeats = crate::motion::arguments(args)
                    .skip(1)
                    .find_map(|s| s.parse::<u16>().ok())
                    .unwrap_or(1);
                self.window = Window::Fixed(start, start + duration * f64::from(repeats));
            }
        }
        self
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Overlap {
    Never,
    Unknown,
    Always,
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
    let timing = match (&a.window, &b.window) {
        (Window::Fixed(x, y), Window::Fixed(u, v)) if y <= u || v <= x => return Overlap::Never,
        (Window::Fixed(..), Window::Fixed(..)) | (Window::Target, Window::Target) => {
            Overlap::Always
        }
        _ => Overlap::Unknown,
    };
    if a.guard == b.guard {
        return timing;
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

fn components(field: &Field) -> Vec<&str> {
    match field.name.as_str() {
        "color" => vec![
            "unsung-color",
            "active-color",
            "past-color",
            "upcoming-color",
            "backing-color",
        ],
        "scale" => vec!["scale-x", "scale-y"],
        "text-shadow" => vec!["shadow-x", "shadow-y", "shadow-blur", "shadow-color"],
        "transform" => field
            .value
            .split_whitespace()
            .flat_map(|op| match op.split_once('(').map(|p| p.0) {
                Some("translateX") => &["translate-x"][..],
                Some("translateY") => &["translate-y"],
                Some("scaleX") => &["scale-x"],
                Some("scaleY") => &["scale-y"],
                Some("scale") => &["scale-x", "scale-y"],
                _ => &[],
            })
            .copied()
            .collect(),
        name => vec![name],
    }
}

fn writes(source: &Source) -> BTreeMap<&str, &Field> {
    let mut result = BTreeMap::new();
    for f in source
        .fields
        .iter()
        .filter(|f| combined(f, &f.value).ok().flatten().is_none())
    {
        for key in components(f) {
            result
                .entry(key)
                .and_modify(|previous| {
                    if f.name == "transform" {
                        *previous = f
                    }
                })
                .or_insert(f);
        }
    }
    result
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
            let mut axes = std::collections::BTreeSet::new();
            for field in sources
                .iter()
                .flat_map(|s| s.fields.iter())
                .filter(|f| crate::paint::axis(&f.name))
            {
                axes.insert(&field.name);
                if axes.len() > 4 {
                    errors.push(error(
                        &field.at,
                        "LY003",
                        "Animate at most four font axes on one target.",
                    ));
                    break;
                }
            }
            let mut prior: Vec<(&Source, BTreeMap<&str, &Field>)> = Vec::new();
            let mut plan = Vec::new();
            let mut touched = std::collections::BTreeSet::new();
            let mut conflict = false;
            for source in sources {
                let channels: std::collections::BTreeSet<_> = source
                    .fields
                    .iter()
                    .flat_map(components)
                    .filter(|&key| key != "easing")
                    .collect();
                conflict |= !touched.is_disjoint(&channels);
                touched.extend(channels);
                let fields = writes(source);
                let mut mask = std::collections::BTreeSet::new();
                let mut conflicts = BTreeMap::new();
                for (&channel, &field) in &fields {
                    let name = field.name.as_str();
                    if name != "easing" {
                        mask.insert(channel);
                    }
                    if target == "line"
                        && (focus.is_some_and(|b| b.field(name).is_some())
                            || self.sources.get("focus").is_some_and(|v| {
                                v.iter().any(|s| s.fields.iter().any(|f| f.name == name))
                            }))
                    {
                        conflict = true;
                    }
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
                    let candidates = prior
                        .iter()
                        .filter_map(|(s, previous)| {
                            let earlier = *previous.get(channel)?;
                            if channel == "easing"
                                && !fields
                                    .keys()
                                    .any(|&key| key != "easing" && previous.contains_key(key))
                            {
                                return None;
                            }
                            let relation = overlap(s, source);
                            (relation != Overlap::Never).then_some((earlier, relation))
                        })
                        .chain(builtin.map(|f| (f, Overlap::Always)));
                    for (earlier, relation) in candidates {
                        let exclusive =
                            crate::paint::exclusive(&earlier.name) || crate::paint::exclusive(name);
                        let priority = (exclusive, relation);
                        let entry = conflicts.entry(name).or_insert((priority, field, earlier));
                        if priority > entry.0 {
                            *entry = (priority, field, earlier);
                        }
                    }
                }
                conflict |= !conflicts.is_empty();
                for (name, ((exclusive, relation), field, earlier)) in conflicts {
                    if errors.len() >= 24 {
                        break;
                    }
                    if exclusive {
                        let issue = error(
                            &field.at,
                            "LY009",
                            format!("Overlapping {name} values on {target}"),
                        )
                        .previous(&earlier.span);
                        let help =
                            "Choose disjoint time windows or mutually exclusive when conditions.";
                        let issue = issue.help(help);
                        if relation == Overlap::Always {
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
                prior.push((source, fields));
                plan.push(if mask.is_empty() {
                    "-".into()
                } else {
                    mask.into_iter().collect::<Vec<_>>().join("+")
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
    fn color_overlaps_each_text_channel_but_not_glow() {
        let check = |first: &str, second: &str, clips: &str| {
            compile(&format!(
                "@lyrics {{
                @keyframes a {{ to {{ {first}: red; }} }}
                @keyframes b {{ to {{ {second}: blue; }} }}
                letter {{ animation: {clips}; }}
            }}"
            ))
        };
        for channel in [
            "unsung-color",
            "active-color",
            "past-color",
            "upcoming-color",
            "backing-color",
        ] {
            for clips in ["a, b", "b, a"] {
                let result = check("color", channel, clips);
                assert_eq!(result.errors.len(), 1, "{channel} {clips}");
                assert_eq!(
                    serde_json::to_value(&result.errors[0]).unwrap()["code"],
                    "LY009"
                );
            }
        }
        assert!(check("unsung-color", "active-color", "a, b")
            .errors
            .is_empty());
        assert!(check("color", "glow-color", "a, b").errors.is_empty());
        assert!(check("color", "active-color", "a 100ms, b 100ms 100ms")
            .errors
            .is_empty());
        let dynamic = check("color", "active-color", "a calc(letter.duration), b");
        assert!(dynamic.errors.is_empty());
        assert_eq!(dynamic.warnings.len(), 1);
    }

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

#[cfg(test)]
mod overlap_tests {
    use crate::compile;

    #[test]
    fn definite_transform_conflicts_win_across_clips_and_axes() {
        for first in ["translateY(1px)", "translateX(1px)"] {
            let result = compile(&format!(
                "@lyrics {{
                @keyframes a {{ to {{ transform: {first}; }} }}
                @keyframes b {{ to {{ translate-y: 2px; }} }}
                @keyframes c {{ to {{ transform: translateX(3px) translateY(4px); }} }}
                letter {{ animation: a calc(letter.duration), b, c; }}
            }}"
            ));
            assert_eq!(result.errors.len(), 1, "{first}");
        }
    }

    #[test]
    fn independent_easing_curves_in_adjacent_windows() {
        let result = compile(
            "@lyrics {
            @keyframes a { to { opacity: 0.2; easing: ease-in; } }
            @keyframes b { to { scale: 2; easing: ease-in; } }
            @keyframes c { to { opacity: 0.6; easing: linear; } }
            @keyframes d { to { scale: 1.5; easing: ease-out; } }
            letter { animation: a 100ms, b 100ms, c 100ms 200ms, d 100ms 200ms; }
        }",
        );
        assert!(result.errors.is_empty() && result.warnings.is_empty());
    }

    #[test]
    fn formula_timing_never_becomes_a_fixed_window() {
        for args in [
            "calc(word.duration)",
            "word.duration 200ms",
            "100ms calc(word.duration)",
        ] {
            let result = compile(&format!(
                "@lyrics {{
                @keyframes a {{ to {{ transform: scale(2); }} }}
                @keyframes b {{ to {{ transform: scale(3); }} }}
                word {{ animation: a {args}, b 100ms 500ms; }}
            }}"
            ));
            assert!(result.errors.is_empty(), "{args}");
            assert_eq!(result.warnings.len(), 1, "{args}");
        }
    }

    #[test]
    fn transform_components_are_checked_in_either_order() {
        for list in ["a, b", "b, a"] {
            let check = |component: &str| {
                compile(&format!(
                    "@lyrics {{
                @keyframes a {{ to {{ transform: translateY(10px) scaleX(2); }} }}
                @keyframes b {{ to {{ {component}; }} }}
                letter {{ animation: {list}; }}
            }}"
                ))
            };
            assert!(!check("translate-y: 20px").errors.is_empty());
            assert!(!check("scale: 1.2").errors.is_empty());
            let independent = check("translate-x: 10px");
            assert!(independent.errors.is_empty() && independent.warnings.is_empty());
        }
    }
}
