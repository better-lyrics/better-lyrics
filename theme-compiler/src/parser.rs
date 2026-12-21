use crate::diagnostic::{error, Issue, Result, Span};
use std::collections::BTreeMap;

#[derive(Clone)]
pub struct Field {
    pub name: String,
    pub span: Span,
    pub value: String,
    pub at: Span,
}
impl Field {
    pub fn invalid(&self, help: impl ToString) -> Issue {
        error(
            &self.at,
            "LY003",
            format!("Invalid value for {}", self.name),
        )
        .help(help)
    }
    pub fn number(&self, min: f64, max: f64) -> Result<f64> {
        self.value
            .parse()
            .ok()
            .filter(|n| (min..=max).contains(n))
            .ok_or_else(|| self.invalid(format!("Use a number between {min} and {max}.")))
    }
}
pub struct Block {
    pub name: String,
    pub span: Span,
    pub end: usize,
    pub fields: Vec<Field>,
    pub children: Vec<Block>,
}

impl Block {
    pub fn field(&self, name: &str) -> Option<&Field> {
        self.fields.iter().find(|f| f.name == name)
    }
    pub fn value(&self, name: &str) -> Option<&str> {
        self.field(name).map(|f| f.value.as_str())
    }
    pub fn child(&self, name: &str) -> Option<&Block> {
        self.children.iter().find(|b| b.name == name)
    }
    fn declaration(
        &mut self,
        text: &str,
        span: Span,
        scalars: &BTreeMap<String, String>,
    ) -> Result<()> {
        let syntax = || {
            error(&span, "LY001", "Expected a declaration")
                .help("Write property: value; inside a lyrics section.")
        };
        let (key, raw) = text.split_once(':').ok_or_else(syntax)?;
        let name = key.trim_end();
        let value = raw.trim_start();
        if name.is_empty()
            || value.is_empty()
            || !crate::paint::axis(name)
                && !name.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
        {
            return Err(syntax());
        }
        let at = span.end - value.len()..span.end;
        let value = scalars.get(value).map_or(value, String::as_str);
        let key_span = span.start..span.start + name.len();
        if let Some(first) = self.field(name) {
            return Err(
                error(&key_span, "LY004", format!("Duplicate property “{name}”"))
                    .previous(&first.span),
            );
        }
        if self.fields.len() >= 128 {
            return Err(error(&span, "LY005", "Too many properties in this section"));
        }
        self.fields.push(Field {
            name: name.into(),
            span: key_span,
            value: value.into(),
            at,
        });
        Ok(())
    }
}

fn renamed(span: Span, old: &str, new: &str) -> Issue {
    error(&span, "LY006", format!("Replace “{old}” with “{new}”.")).fix(new)
}

fn is_scalar(value: &str) -> bool {
    if matches!(value, "true" | "false" | "exact") {
        return true;
    }
    let number = ["rem", "em", "px", "ms", "s", "%"]
        .iter()
        .find_map(|unit| value.strip_suffix(unit))
        .unwrap_or(value);
    value.len() <= 64 && number.parse::<f64>().is_ok_and(f64::is_finite)
}

pub struct Document {
    pub blocks: Vec<Block>,
    pub cursor: Vec<String>,
    pub pending: String,
}

// Only top-level @lyrics blocks belong to this grammar. Keep offsets in bytes while
// scanning, including when blanking comments. Convert to UTF-16 once at the JS boundary.
pub fn parse(source: &str, partial: bool) -> Result<Document> {
    let mut doc = Document {
        blocks: Vec::new(),
        cursor: Vec::new(),
        pending: String::new(),
    };
    let mut scalars = BTreeMap::<String, String>::new();
    let mut stack: Vec<Block> = Vec::new();
    let mut page = Vec::new();
    let (mut start, mut count) = (0, 0);
    let mut groups = Vec::new();
    let mut colon = false;
    let mut clean = source.to_owned();
    let bytes = source.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        if c == b'\\' {
            i += 2;
            continue;
        }
        if matches!(c, b'"' | b'\'') {
            let quote = i;
            i += 1;
            while i < bytes.len() && bytes[i] != c {
                i += if bytes[i] == b'\\' { 2 } else { 1 };
            }
            if i >= bytes.len() {
                if partial {
                    return Ok(doc);
                }
                return Err(error(&(quote..quote + 1), "LY001", "Unclosed string"));
            }
            i += 1;
            continue;
        }
        if c == b'/'
            && (bytes.get(i + 1) == Some(&b'*')
                || (bytes.get(i + 1) == Some(&b'/') && groups.is_empty()))
        {
            let line = bytes[i + 1] == b'/';
            let delim = if line { "\n" } else { "*/" };
            let end = source[i + 2..]
                .find(delim)
                .map(|pos| i + 2 + pos + delim.len());
            let Some(end) = end else {
                if partial {
                    return Ok(doc);
                }
                if line {
                    break;
                }
                return Err(error(&(i..i + 2), "LY001", "Unclosed comment")
                    .help("End this comment with */."));
            };
            if source[start..i].trim().is_empty() {
                start = end;
            } else {
                clean.replace_range(i..end, &" ".repeat(end - i));
            }
            i = end;
            continue;
        }
        if !partial
            && colon
            && matches!(c, b'c' | b'l')
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'.')
        {
            let token = source[i..]
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '.')
                .next()
                .unwrap();
            let replacement = match token {
                "cluster.index" => Some("letter.index"),
                "cluster.count" => Some("word.letters"),
                "cluster.progress" => Some("letter.progress"),
                "cluster.duration" => Some("letter.duration"),
                "letter.count" => Some("syllable.letters"),
                "cluster"
                    if clean[start..i]
                        .split_once(':')
                        .is_some_and(|(name, value)| {
                            matches!(name.trim(), "animation-timeline" | "scope")
                                && value.trim().is_empty()
                        }) =>
                {
                    Some("letter")
                }
                _ => None,
            };
            if let Some(new) = replacement {
                return Err(renamed(i..i + token.len(), token, new));
            }
        }
        i += 1;
        if matches!(c, b'(' | b'[') {
            groups.push(i - 1);
        }
        if c == b':' && !stack.is_empty() && groups.is_empty() {
            if colon {
                return Err(error(
                    &(i - 1..i),
                    "LY001",
                    "Unexpected second colon in a declaration",
                )
                .help("End the previous declaration with a semicolon."));
            }
            colon = true;
        }
        if matches!(c, b')' | b']')
            && groups.pop().map(|pos| bytes[pos]) != Some(if c == b')' { b'(' } else { b'[' })
        {
            return Err(error(
                &(i - 1..i),
                "LY001",
                format!("Unexpected closing {}", char::from(c)),
            ));
        }
        if !groups.is_empty() || !matches!(c, b'{' | b'}' | b';') {
            continue;
        }
        colon = false;
        let raw = &clean[start..i - 1];
        let text = raw.trim();
        let from = i - 1 - raw.trim_start().len();
        let span = from..from + text.len();
        start = i;
        if stack.is_empty() && (!page.is_empty() || text != "@lyrics" || c != b'{') {
            if page.is_empty() && c == b';' && text.starts_with('$') {
                if let Some((name, raw_value)) = text.split_once(':') {
                    let name = name.trim_end();
                    let raw_value = raw_value.trim();
                    let value = scalars.get(raw_value).map_or(raw_value, String::as_str);
                    if is_scalar(value) {
                        scalars.insert(name.to_owned(), value.to_owned());
                    } else {
                        scalars.remove(name);
                    }
                }
            }
            if text.split_whitespace().next() == Some("@lyrics") {
                return Err(error(&span, "LY001", "Expected a top-level @lyrics block")
                    .help("Place @lyrics { … } outside CSS rules and media queries."));
            }
            if c == b'{' {
                page.push(i - 1)
            }
            if c == b'}' && page.pop().is_none() {
                return Err(error(&(i - 1..i), "LY001", "Unexpected closing brace"));
            }
            continue;
        }
        count += 1;
        if count > 8192 || doc.blocks.len() >= 128 {
            return Err(error(&span, "LY005", "Theme exceeds the lyrics rule limit"));
        }
        if c == b'{' {
            if text.is_empty() || stack.len() >= 8 {
                return Err(error(&span, "LY001", "Expected a named lyrics section"));
            }
            if !partial && text == "cluster" {
                return Err(renamed(span, text, "letter"));
            }
            stack.push(Block {
                name: text.into(),
                span,
                end: 0,
                fields: Vec::new(),
                children: Vec::new(),
            });
        } else if let Some(parent) = stack.last_mut() {
            if !text.is_empty() {
                parent.declaration(text, span, &scalars)?;
            }
            if c == b'}' {
                let mut block = stack.pop().unwrap();
                block.end = i;
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(block)
                } else {
                    doc.blocks.push(block)
                }
            }
        }
    }
    doc.pending = clean[start..].trim_start().into();
    if partial {
        doc.cursor = stack.iter().map(|b| b.name.clone()).collect();
        while let Some(mut block) = stack.pop() {
            block.end = source.len();
            if let Some(parent) = stack.last_mut() {
                parent.children.push(block);
            } else {
                doc.blocks.push(block);
            }
        }
    } else if let Some(&open) = groups.last() {
        let what = if bytes[open] == b'(' {
            "parenthesis"
        } else {
            "bracket"
        };
        return Err(
            error(&(open..open + 1), "LY001", format!("Unclosed {what}"))
                .help(format!("Add a closing {what}.")),
        );
    } else if let Some(&open) = page.last() {
        return Err(
            error(&(open..open + 1), "LY001", "Unclosed CSS block").help("Add a closing brace.")
        );
    } else if let Some(block) = stack.last() {
        return Err(error(
            &block.span,
            "LY001",
            format!("Unclosed {} block", block.name),
        )
        .help("Add a closing brace."));
    } else if doc.pending.trim() == "@lyrics" {
        return Err(error(
            &(start..source.len()),
            "LY001",
            "Expected { after @lyrics",
        ));
    }
    Ok(doc)
}
