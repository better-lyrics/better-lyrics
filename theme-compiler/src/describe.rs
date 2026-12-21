use crate::{
    expression, motion, parser,
    schema::{self, lookup, Guide},
};
use serde::Serialize;

#[derive(Serialize)]
pub struct Documentation {
    pub label: String,
    pub key: String,
    pub target: String,
    pub example: String,
    pub definition: Option<(usize, usize)>,
    pub kind: &'static str,
    pub detail: String,
    pub markdown: String,
}

#[derive(Serialize)]
pub struct Hover {
    pub from: usize,
    pub to: usize,
    pub docs: Documentation,
}

fn message_key(kind: &str, guide: &Guide) -> String {
    let id = guide
        .names
        .split_ascii_whitespace()
        .next()
        .unwrap()
        .replace(['@', ':', '-', '.'], "_");
    format!("options_editor_docs_{kind}_{id}")
}

fn entry(name: &str, kind: &'static str, target: &str, guide: &Guide) -> Documentation {
    let detail = format!("{} · {target}", guide.value);
    let example = if kind == "property" {
        format!("{name}: {};", guide.example)
    } else {
        guide.example.to_owned()
    };
    Documentation {
        label: name.into(),
        key: message_key(kind, guide),
        target: target.into(),
        example: example.clone(),
        definition: None,
        kind,
        detail,
        markdown: format!("{}\n\n`{example}`", guide.meaning),
    }
}

fn definitions(source: &str, start: usize) -> Option<Vec<Documentation>> {
    let doc = parser::parse(source, true).ok()?;
    let mut scope = doc
        .blocks
        .iter()
        .find(|b| b.span.start <= start && start <= b.end)?;
    let mut names = std::collections::BTreeMap::new();
    loop {
        for block in &scope.children {
            if let Some(name) = block.name.strip_prefix("@keyframes ") {
                names.insert(name.trim(), block);
            }
        }
        let Some(child) = scope
            .children
            .iter()
            .find(|b| b.name.starts_with("when ") && b.span.start <= start && start <= b.end)
        else {
            break;
        };
        scope = child;
    }
    Some(
        names
            .into_iter()
            .map(|(name, block)| {
                let line = 1 + source[..block.span.start].matches('\n').count();
                Documentation {
                    label: name.into(),
                    key: "options_editor_docs_definition".into(),
                    target: "animation".into(),
                    example: format!("animation: {name} 320ms;"),
                    definition: Some((line, block.children.len())),
                    kind: "function",
                    detail: "Keyframes · animation".into(),
                    markdown: format!(
                        "Defined on line {line} with {} stops.\n\n`animation: {name} 320ms;`",
                        block.children.len()
                    ),
                }
            })
            .collect(),
    )
}

fn animation_name(pending: &str) -> bool {
    pending.split_once(':').is_some_and(|(k, v)| {
        k.trim() == "animation"
            && (v.trim().is_empty() || v.trim_end().ends_with(','))
            && v.matches('(').count() == v.matches(')').count()
    })
}

fn describe(path: &str, pending: &str, name: &str) -> Option<Documentation> {
    if pending.trim_start().starts_with("when ") {
        return lookup(schema::CONDITIONS, name.split('(').next()?)
            .map(|g| entry(name, "keyword", "when", g));
    }
    if let Some((key, _)) = pending.split_once(':') {
        let key = key.trim();
        if key.ends_with("easing")
            || (key == "transition" && lookup(schema::EASINGS, name).is_some())
        {
            return lookup(schema::EASINGS, name).map(|g| entry(name, "keyword", key, g));
        }
        if name == "album.primary" && schema::accepts_color(key) {
            return Some(Documentation {
                label: name.into(),
                key: "options_editor_docs_album".into(),
                target: key.into(),
                definition: None,
                example: format!("{key}: album.primary;"),
                kind: "variable",
                detail: "Color · album palette".into(),
                markdown: format!("Use the album’s primary color.\n\n`{key}: album.primary;`"),
            });
        }
        if let Some(g) = lookup(schema::INPUTS, name) {
            let targets = if expression::inputs("line").any(|i| i == name) {
                "all targets and focus"
            } else if expression::inputs("word").any(|i| i == name) {
                "word, syllable, letter"
            } else if expression::inputs("syllable").any(|i| i == name) {
                "syllable, letter"
            } else {
                "letter"
            };
            return Some(entry(name, "variable", targets, g));
        }
        let target = match name {
            "when" | "stagger" => "animation",
            "combine" => "motion, focus and stops",
            "mix-color" => "animated colors",
            _ => "numeric formulas",
        };
        return lookup(schema::FUNCTIONS, name).map(|g| entry(name, "function", target, g));
    }
    let nested = schema::fields(path)
        .iter()
        .any(|(key, out)| *key == name && matches!(out, schema::Output::Nested));
    if path.is_empty() || nested || path == "@keyframes" {
        let target = if path.is_empty() { "@lyrics" } else { path };
        return lookup(schema::SECTIONS, name).map(|g| entry(name, "keyword", target, g));
    }
    let valid = match path {
        "stop" => motion::FRAME.contains(&name),
        "singer" => schema::SINGER.contains(&name),
        _ => schema::fields(path).iter().any(|(k, _)| *k == name),
    };
    if !(valid || crate::paint::axis(name) && (path == "stop" || crate::paint::motion_target(path)))
    {
        return None;
    }
    schema::property(path, name).map(|g| entry(name, "property", path, &g))
}

pub fn path(doc: &parser::Document) -> String {
    let parts = crate::path(doc);
    match parts.first() {
        Some(s) if s.starts_with("@keyframes ") => if parts.len() == 1 {
            "@keyframes"
        } else {
            "stop"
        }
        .into(),
        Some(s) if s.starts_with("singer(") => "singer".into(),
        _ => parts.join(" "),
    }
}

pub fn options(source: &str, token: &str, suffix: &str) -> Vec<Documentation> {
    let Ok(doc) = parser::parse(source, true) else {
        return vec![];
    };
    let path = path(&doc);
    let pending = doc.pending.strip_suffix(token).unwrap_or(&doc.pending);
    if animation_name(pending) && !doc.cursor.is_empty() {
        return definitions(
            &format!("{source}{suffix}"),
            source.len().saturating_sub(token.len()),
        )
        .unwrap_or_default();
    }
    crate::candidates(&doc, token)
        .into_iter()
        .filter_map(|name| describe(&path, pending, name))
        .collect()
}

pub fn hover(source: &str, offset: usize) -> Option<Hover> {
    let mut units = 0;
    let pos = source.char_indices().find_map(|(byte, c)| {
        units += c.len_utf16();
        (units > offset).then_some(byte)
    })?;
    let is_name = |c: char| c.is_ascii_alphanumeric() || matches!(c, '@' | '_' | '-' | '.');
    let mut start = source[..pos].trim_end_matches(is_name).len();
    let mut end = source.len() - source[pos..].trim_start_matches(is_name).len();
    if start == end {
        return None;
    }
    for selector in [
        "line:active",
        "line:hover",
        "line:rtl",
        "word:active",
        "credits:hover",
    ] {
        let Some((base, state)) = selector.split_once(':') else {
            continue;
        };
        if source[start..].starts_with(selector) {
            end = start + selector.len();
            break;
        }
        if source[start..end] == *state && source[..start].ends_with(&format!("{base}:")) {
            start -= base.len() + 1;
            break;
        }
    }
    let token = &source[start..end];
    if token.contains('-') && token.contains('.') {
        let mut part = start;
        for item in token.split('-') {
            if source[part..].starts_with("letter.syllable-index")
                && (part..part + "letter.syllable-index".len()).contains(&pos)
            {
                start = part;
                end = part + "letter.syllable-index".len();
                break;
            }
            if (part..part + item.len()).contains(&pos) {
                start = part;
                end = part + item.len();
                break;
            }
            part += item.len() + 1;
        }
    }
    let name = &source[start..end];
    let prefix = &source[..start];
    let doc = parser::parse(prefix, true).ok()?;
    let pending = doc.pending.as_str();
    let docs = if name == "@lyrics"
        && parser::parse(&format!("{prefix}@lyrics {{"), true)
            .ok()?
            .cursor
            .len()
            == 1
    {
        entry(
            name,
            "keyword",
            "stylesheet",
            lookup(schema::SECTIONS, name)?,
        )
    } else if doc.cursor.is_empty() {
        return None;
    } else if pending.trim() == "@keyframes" || animation_name(pending) {
        definitions(source, start)?
            .into_iter()
            .find(|d| d.label == name)?
    } else {
        describe(&path(&doc), pending, name)?
    };
    let from = prefix.encode_utf16().count();
    Some(Hover {
        from,
        to: from + name.len(),
        docs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fmt::Write;

    fn at(source: &str, token: &str) -> Hover {
        let start = source[..source.rfind(token).unwrap()]
            .encode_utf16()
            .count();
        let h = hover(source, start + 1).unwrap_or_else(|| panic!("missing {token} in {source}"));
        assert_eq!((h.from, h.to), (start, start + token.len()));
        h
    }

    #[test]
    fn contextual_docs() {
        let source="/* 🎶 */\n@lyrics {\n @keyframes lift { from { glow: 1; easing: ease-in; } to { scale: 2; } }
        word { highlight { duration: 1; } glow { radius-to: 0px; } pulse { attack: 200ms; width: 0.1; } }
        letter { animation: lift when(max(letter.duration, 2) > 10); animation-timeline: clamp(letter.syllable-index, 0, 1); }
        line:hover { scale: 1.1; } }";
        for token in [
            "@lyrics",
            "@keyframes",
            "from",
            "word",
            "highlight",
            "glow",
            "radius-to",
            "pulse",
            "attack",
            "when",
            "max",
            "letter.duration",
            "animation-timeline",
            "clamp",
            "letter.syllable-index",
            "ease-in",
            "line:hover",
        ] {
            let docs = at(source, token).docs;
            assert!(docs.markdown.contains('`'), "{token}");
        }
        for name in ["letter", "animation"] {
            at("@lyrics { letter { animation: lift; } }", name);
        }
        assert!(at(source, "width").docs.detail.contains("−0.25"));
        assert!(at(
            "@lyrics { word { highlight { duration: 1; } } }",
            "duration"
        )
        .docs
        .detail
        .contains("fraction"));
        assert!(at(source, "lift").docs.markdown.contains("line 3"));
        assert!(
            at("@lyrics { @keyframes lift { to { glow: 2; } } }", "glow")
                .docs
                .detail
                .contains("0–4")
        );
        assert!(at(
            "@lyrics { when playing { line { opacity: 0.5; } } }",
            "playing"
        )
        .docs
        .detail
        .contains("Playback"));
        for s in [
            "body { color: white; }",
            "@lyrics { line { /* color */ } }",
            "@lyrics { panel { no-lyrics-text: \"color\"; } }",
        ] {
            assert!(hover(s, s.find("color").unwrap()).is_none());
        }
    }

    #[test]
    fn credits_and_pre_activation_help() {
        let source = "@lyrics {
            line { lead-blur: 0px; lead-blur-duration: line.duration / 4; lead-blur-easing: ease-out;
                focus { after { blur: 0px 9px; filter-step: lines 1s; } }
            }
            credits { margin-top: 1em; }
            credits:hover { color: white; opacity: 0.9; }
        }";
        let result = crate::compile(source);
        assert!(result.errors.is_empty());
        let vars = &result.rules[0].values;
        assert!(vars["--blyrics-line-lead-blur-duration"].contains("line.duration"));
        assert_eq!(vars["--blyrics-line-lead-blur-easing"], "ease-out");
        assert_eq!(vars["--blyrics-line-blur-after-step"], "lines 1s");
        assert_eq!(vars["--blyrics-credits-margin-top"], "1em");
        assert_eq!(vars["--blyrics-credits-hover-opacity"], "0.9");
        assert_eq!(vars["--blyrics-credits-hover-color"], "white");
        for name in [
            "lead-blur-duration",
            "lead-blur-easing",
            "filter-step",
            "margin-top",
            "credits:hover",
        ] {
            assert_eq!(at(source, name).docs.label, name);
        }
        for bad in [
            "line { lead-blur-duration: -1ms; }",
            "credits:hover { opacity: 2; }",
        ] {
            assert!(!crate::compile(&format!("@lyrics {{ {bad} }}"))
                .errors
                .is_empty());
        }
    }

    #[test]
    fn custom_axis_help_in_directional_focus() {
        for direction in ["before", "after"] {
            let source =
                format!("@lyrics {{ line {{ focus {{ {direction} {{ axis-GRAD: 40; }} }} }} }}");
            assert!(crate::compile(&source).errors.is_empty());
            assert_eq!(at(&source, "axis-GRAD").docs.label, "axis-GRAD");
        }
    }

    #[test]
    fn range_and_gain_help() {
        for name in ["hdr", "sdr"] {
            assert!(at(&format!("@lyrics {{ when {name} {{ }} }}"), name)
                .docs
                .detail
                .contains("Display range"));
        }
        for scope in ["letter", "line { focus", "@keyframes flare { to"] {
            let prefix = format!("@lyrics {{ {scope} {{ ");
            let h = at(&format!("{prefix}hdr-gain: 2; }} }} }}"), "hdr-gain");
            assert!(h.docs.detail.contains("1–4"));
            assert!(options(&prefix, "", "")
                .iter()
                .any(|d| d.label == "hdr-gain" && d.detail == h.docs.detail));
        }
    }

    #[test]
    fn formula_tokens_and_completion_info_match() {
        at(
            "@lyrics { letter { animation: lift when(max(1, letter.duration) > 10); } }",
            "letter.duration",
        );
        let source="@lyrics { letter { animation-timeline: clamp(letter.index-letter.syllable-index,0,1); } }";
        for name in ["letter.index", "letter.syllable-index", "clamp"] {
            let h = at(source, name);
            let choice = options("@lyrics { letter { animation-timeline: ", "", "")
                .into_iter()
                .find(|d| d.label == name)
                .unwrap();
            assert_eq!(choice.markdown, h.docs.markdown);
            assert_eq!(choice.detail, h.docs.detail);
        }
    }

    #[test]
    fn incomplete_scopes_keep_keyframe_names() {
        let src =
            "@lyrics { @keyframes _Lift2 { to { scale: 1; } } when playing { letter { animation: ";
        for token in ["", "_Li", "_Lift2"] {
            let options = options(&format!("{src}{token}"), token, "");
            assert_eq!(options[0].label, "_Lift2");
        }
        assert!(at(&format!("{src}_Lift2"), "_Lift2")
            .docs
            .markdown
            .contains("line 1"));
    }

    #[test]
    fn delay_example_compiles() {
        let guide = schema::property("panel", "line-synced-animation-delay").unwrap();
        let source = format!(
            "@lyrics {{ panel {{ line-synced-animation-delay: {}; }} }}",
            guide.example
        );
        assert!(crate::compile(&source).errors.is_empty());
    }

    #[test]
    fn scoped_definitions() {
        let s="@lyrics {\n@keyframes rise { to { scale: 1; } }\nwhen playing {\n@keyframes rise { to { scale: 2; } }\nword { animation: rise; } } }";
        let (before, after) = s.split_at(s.rfind("rise").unwrap());
        assert!(options(before, "", after)[0].markdown.contains("line 4"));
        assert!(at(s, "rise").docs.markdown.contains("line 4"));
        assert!(at(s, "@keyframes").docs.detail.contains("Named"));
    }

    fn section(table: &mut String, path: &str, keys: Vec<&str>) {
        let mut sub = Vec::new();
        for key in &keys {
            let doc = describe(path, "", key).unwrap_or_else(|| panic!("missing {path} {key}"));
            if doc.kind == "keyword" {
                sub.push(format!("{path} {key}"))
            }
        }
        let names = keys
            .iter()
            .map(|key| format!("`{key}`"))
            .collect::<Vec<_>>()
            .join(", ");
        writeln!(table, "| `{path}` | {names} |").unwrap();
        for child in sub {
            section(
                table,
                &child,
                schema::fields(&child).iter().map(|f| f.0).collect(),
            );
        }
    }

    #[test]
    fn guide_matches_schema() {
        let mut table =
            String::from("| Section | Properties and nested sections |\n| --- | --- |\n");
        for &root in schema::ROOT {
            describe("", "", root).unwrap_or_else(|| panic!("missing {root}"));
            if !matches!(root, "@keyframes" | "word:active") {
                section(
                    &mut table,
                    root,
                    schema::fields(root).iter().map(|f| f.0).collect(),
                );
            }
        }
        section(&mut table, "singer", schema::SINGER.to_vec());
        section(&mut table, "stop", motion::FRAME.to_vec());
        let mut inputs = String::from("| Input | Available on | Meaning |\n| --- | --- | --- |\n");
        for g in schema::INPUTS {
            let targets = ["line", "word", "syllable", "letter"]
                .into_iter()
                .filter(|t| expression::inputs(t).any(|i| i == g.names))
                .collect::<Vec<_>>();
            assert!(!targets.is_empty());
            let scope = if targets.len() == 4 {
                "All targets and focus".into()
            } else {
                format!("`{}`", targets.join("`, `"))
            };
            writeln!(inputs, "| `{}` | {scope} | {} |", g.names, g.meaning).unwrap();
        }
        for input in expression::inputs("letter") {
            assert!(lookup(schema::INPUTS, input).is_some(), "{input}")
        }
        let mut functions =
            String::from("| Function or easing | Value | Example |\n| --- | --- | --- |\n");
        for g in schema::FUNCTIONS.iter().chain(schema::EASINGS) {
            let names = g.names.replace(' ', "`, `");
            writeln!(functions, "| `{names}` | {} | `{}` |", g.value, g.example).unwrap();
        }
        let guide = include_str!("../../STYLING.md");
        let skill = include_str!("../../STYLING-SKILL.md");
        for name in crate::paint::EXTRA
            .iter()
            .chain(crate::paint::COLORS)
            .chain(crate::paint::ROWS)
        {
            assert!(skill.contains(&format!("`{name}`")), "{name}");
        }
        let rename = guide.split_once("| Previous spelling |").unwrap().1;
        assert!(skill.contains(rename.split_once("\n\n").unwrap().0));
        for input in expression::inputs("letter") {
            if input.ends_with(".index")
                || input.ends_with(".letters")
                || matches!(
                    input,
                    "line.words" | "word.syllables" | "letter.syllable-index" | "letter.duration"
                )
            {
                assert!(skill.contains(&format!("`{input}`")), "{input}");
            }
        }
        if std::env::var_os("UPDATE_LYRICS_GUIDE").is_some() {
            let mut new = guide.to_owned();
            for text in [table, inputs, functions] {
                let start = new.find(text.lines().next().unwrap()).unwrap();
                let end = start + new[start..].find("\n\n").unwrap();
                new.replace_range(start..end, text.trim_end());
            }
            std::fs::write("../STYLING.md", new).unwrap();
        } else {
            assert!(
                guide.contains(&table) && guide.contains(&inputs) && guide.contains(&functions),
                "Run UPDATE_LYRICS_GUIDE=1 cargo test guide_matches_schema"
            );
        }
    }
    #[test]
    fn editor_messages_match_schema() {
        let messages = include_str!("../../_locales/en/messages.json");
        let catalog: serde_json::Value = serde_json::from_str(messages).unwrap();
        let mut additions = String::new();
        for (kind, guides) in [
            ("keyword", schema::SECTIONS),
            ("keyword", schema::CONDITIONS),
            ("keyword", schema::EASINGS),
            ("function", schema::FUNCTIONS),
            ("variable", schema::INPUTS),
            ("property", schema::PROPERTIES),
            ("property", schema::SPECIAL_PROPERTIES),
        ] {
            for g in guides {
                let base = message_key(kind, g);
                for (suffix, text, part) in [
                    ("", g.meaning, "Explanation"),
                    ("_type", g.value, "Value type"),
                ] {
                    let key = format!("{base}{suffix}");
                    if catalog[&key].is_null() && std::env::var_os("UPDATE_LYRICS_GUIDE").is_some()
                    {
                        let description = format!(
                            "{part} for {} in Rics editor help. Keep code identifiers unchanged.",
                            g.names
                        );
                        let message = serde_json::to_string(text).unwrap();
                        let description = serde_json::to_string(&description).unwrap();
                        write!(
                            additions,
                            ",\n  \"{key}\": {{\n    \"message\": {message},\n    \"description\": {description}\n  }}"
                        ).unwrap();
                    } else {
                        assert_eq!(catalog[&key]["message"], text, "{key}");
                        assert!(catalog[&key]["description"].is_string(), "{key}");
                    }
                }
            }
        }
        if !additions.is_empty() {
            let start = messages.trim_end().strip_suffix('}').unwrap().trim_end();
            std::fs::write(
                "../_locales/en/messages.json",
                format!("{start}{additions}\n}}\n"),
            )
            .unwrap();
        }
    }
}
