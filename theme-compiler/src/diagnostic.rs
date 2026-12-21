use codespan_reporting::diagnostic::{Diagnostic, Label};
use serde::Serialize;
use std::ops::Range;

pub type Span = Range<usize>;
pub type Result<T> = std::result::Result<T, Issue>;

pub struct Issue {
    report: Box<Diagnostic<()>>,
    replacement: Option<String>,
}

#[derive(Serialize)]
pub struct Message {
    code: String,
    message: String,
    pub(crate) from: usize,
    pub(crate) to: usize,
    help: Vec<String>,
    pub(crate) replacement: Option<String>,
    related: Vec<Related>,
}

#[derive(Serialize)]
struct Related {
    from: usize,
    to: usize,
    message: String,
}

pub fn error(span: &Span, code: &str, message: impl std::fmt::Display) -> Issue {
    Issue {
        report: Box::new(
            Diagnostic::error()
                .with_code(code)
                .with_message(message)
                .with_label(Label::primary((), span.clone())),
        ),
        replacement: None,
    }
}

pub fn unknown<'a>(
    span: &Span,
    what: &str,
    name: &str,
    choices: impl Iterator<Item = &'a str>,
) -> Issue {
    let choices: Vec<_> = choices.take(256).collect();
    let issue = error(span, "LY002", format!("Unknown {what} “{name}”"));
    if choices.is_empty() {
        return issue;
    }
    if name.len() <= 128 {
        let limit = (name.len() / 3).clamp(1, 3);
        let found = choices
            .iter()
            .filter(|s| s.len() <= 128)
            .map(|s| (strsim::osa_distance(name, s), *s))
            .filter(|(d, _)| *d <= limit)
            .min_by_key(|x| x.0);
        if let Some((_, suggestion)) = found {
            return issue
                .fix(suggestion)
                .help(format!("Did you mean “{suggestion}”?"));
        }
    }
    issue.help(format!(
        "Choose from {}.",
        choices
            .iter()
            .take(10)
            .copied()
            .collect::<Vec<_>>()
            .join(", ")
    ))
}

impl Issue {
    pub fn help(mut self, note: impl ToString) -> Self {
        self.report.notes.push(note.to_string());
        self
    }
    pub fn fix(mut self, replacement: &str) -> Self {
        self.replacement = Some(replacement.into());
        self
    }
    pub fn previous(mut self, span: &Span) -> Self {
        self.report
            .labels
            .push(Label::secondary((), span.clone()).with_message("First declared here"));
        self
    }
    pub fn message(&self, source: &str) -> Message {
        let units = |offset: usize| source[..offset].encode_utf16().count();
        let labels = &self.report.labels;
        Message {
            code: self.report.code.clone().unwrap_or_default(),
            message: self.report.message.clone(),
            from: units(labels[0].range.start),
            to: units(labels[0].range.end),
            help: self.report.notes.clone(),
            replacement: self.replacement.clone(),
            related: labels[1..]
                .iter()
                .map(|label| Related {
                    from: units(label.range.start),
                    to: units(label.range.end),
                    message: label.message.clone(),
                })
                .collect(),
        }
    }
}
