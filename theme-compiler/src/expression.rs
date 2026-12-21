use crate::diagnostic::{error, Issue, Result};
use crate::parser::Field;
use winnow::{ascii::float, token::take_while, Parser};

pub const CUES: [&str; 3] = [
    "expression.intensity",
    "expression.emphasis",
    "expression.stretch",
];

pub fn inputs(target: &str) -> impl Iterator<Item = &'static str> + '_ {
    [
        "time",
        "viewport.width",
        "viewport.height",
        "scroll.velocity",
        "playback.rate",
        "line.distance",
        "line.progress",
        "line.duration",
        "line.elapsed",
        "word.duration",
        "word.elapsed",
        "syllable.duration",
        "syllable.elapsed",
        "letter.index",
        "letter.syllable-index",
        "letter.duration",
        "line.words",
        "word.index",
        "word.syllables",
        "word.letters",
        "syllable.index",
        "syllable.letters",
        "letter.position",
        "letter.highlight",
        "highlight.start",
        "highlight.end",
        "highlight.duration",
        "highlight.elapsed",
        "highlight.progress",
        "expression.pitch",
        "word.progress",
        "syllable.progress",
        "letter.progress",
    ]
    .into_iter()
    .filter(
        move |input| match input.split_once('.').map(|(scope, _)| scope) {
            Some("word") => matches!(target, "word" | "syllable" | "letter"),
            Some("syllable") => matches!(target, "syllable" | "letter"),
            Some("letter" | "highlight") => target == "letter",
            _ => true,
        },
    )
    .chain(CUES)
}

// Single-axis formulas stay on the existing sampled curves. For independent
// inputs, emit bounded postfix instructions instead of a multidimensional grid.
pub fn needs_program(value: &str, axis: &str) -> bool {
    // A comparison is a step. Interpolating a sampled curve would smooth it.
    value.contains(['<', '>', '='])
        || value
            .split(|c: char| !c.is_ascii_alphabetic() && c != '.')
            .any(|name| {
                name == "time" || (name != axis && name.contains('.') && !name.starts_with('.'))
            })
}

// In program mode a constant has one value and a dynamic operand has
// none. This keeps constant arithmetic available for compile-time diagnostics.
struct Term {
    values: Vec<f64>,
    unit: &'static str,
}

struct Formula<'a> {
    field: &'a Field,
    rest: &'a str,
    target: &'a str,
    axis: Option<&'a str>,
    code: Vec<String>,
    samples: &'a [f64],
    terms: usize,
}

impl Formula<'_> {
    fn problem(&self, msg: impl std::fmt::Display) -> Issue {
        let start = self.field.at.end - self.rest.len();
        let len = self.rest.chars().next().map_or(0, char::len_utf8);
        error(&(start..start + len), "LY006", msg)
    }

    fn emit(&mut self, token: &str) {
        if self.axis.is_none() {
            self.code.push(token.to_owned());
        }
    }
    fn eat(&mut self, s: &str) -> bool {
        self.rest = self.rest.trim_start();
        if let Some(rest) = self.rest.strip_prefix(s) {
            self.rest = rest;
            true
        } else {
            false
        }
    }
    fn comparison(&mut self) -> Result<Term> {
        let mut lhs = self.sum()?;
        for (symbol, op) in [
            (">=", "ge"),
            ("<=", "le"),
            ("==", "eq"),
            ("!=", "ne"),
            (">", "gt"),
            ("<", "lt"),
        ] {
            if !self.eat(symbol) {
                continue;
            }
            let rhs = self.sum()?;
            if lhs.unit != rhs.unit {
                return Err(self.problem("Use matching units for comparisons"));
            }
            lhs.unit = "";
            if rhs.values.is_empty() {
                lhs.values.clear();
            }
            self.emit(op);
            for (a, b) in lhs.values.iter_mut().zip(rhs.values) {
                let yes = match op {
                    "ge" => *a >= b,
                    "le" => *a <= b,
                    "eq" => *a == b,
                    "ne" => *a != b,
                    "gt" => *a > b,
                    _ => *a < b,
                };
                *a = if yes { 1. } else { 0. };
            }
            break;
        }
        Ok(lhs)
    }

    fn sum(&mut self) -> Result<Term> {
        let mut lhs = self.product()?;
        loop {
            let sign = if self.eat("+") {
                1.
            } else if self.eat("-") {
                -1.
            } else {
                break;
            };
            let rhs = self.product()?;
            if lhs.unit != rhs.unit {
                return Err(self.problem("Use matching units for addition and subtraction"));
            }
            if rhs.values.is_empty() {
                lhs.values.clear();
            }
            self.emit(if sign > 0. { "add" } else { "sub" });
            for (a, b) in lhs.values.iter_mut().zip(rhs.values) {
                *a += sign * b;
            }
        }
        Ok(lhs)
    }
    fn product(&mut self) -> Result<Term> {
        let mut lhs = self.primary()?;
        loop {
            let divide = if self.eat("*") {
                false
            } else if self.eat("/") {
                true
            } else {
                break;
            };
            let rhs = self.primary()?;
            if !rhs.unit.is_empty() {
                if divide || !lhs.unit.is_empty() {
                    return Err(self.problem("Use a unitless factor or divisor"));
                }
                lhs.unit = rhs.unit;
            }
            if divide && self.axis.is_none() && rhs.values.first() == Some(&0.) {
                return Err(self.problem("Division by zero"));
            }
            if rhs.values.is_empty() {
                lhs.values.clear();
            }
            self.emit(if divide { "div" } else { "mul" });
            for (a, b) in lhs.values.iter_mut().zip(rhs.values) {
                *a = if divide { *a / b } else { *a * b };
            }
        }
        Ok(lhs)
    }
    fn primary(&mut self) -> Result<Term> {
        self.terms += 1;
        if self.terms > 64 {
            return Err(self.problem("Formula exceeds 64 terms"));
        }
        if self.eat("-") {
            let mut arg = self.primary()?;
            self.emit("neg");
            for v in &mut arg.values {
                *v = -*v;
            }
            return Ok(arg);
        }
        if self.eat("calc(") || self.eat("(") {
            let arg = self.comparison()?;
            if !self.eat(")") {
                return Err(self.problem("Expected )"));
            }
            return Ok(arg);
        }
        // Keep the e in an em unit out of the exponent parser. A failed
        // numeric parse must also leave the input untouched for identifiers.
        let prefix = self.rest.split_once("em").map_or(self.rest, |(v, _)| v);
        if let Ok((tail, n)) = float::<_, f64, ()>.parse_peek(prefix) {
            self.rest = &self.rest[prefix.len() - tail.len()..];
            if !n.is_finite() || n.abs() > f32::MAX as f64 || (n != 0. && n as f32 == 0.) {
                return Err(self.problem("Number out of range"));
            }
            let n = if self.eat("ms") || self.eat("deg") {
                n
            } else if self.eat("s") {
                n * 1000.
            } else if self.eat("%") {
                n / 100.
            } else {
                n
            };
            if self.axis.is_none() {
                self.code.push((n as f32).to_string());
            }
            let unit = if self.eat("px") {
                "px"
            } else if self.eat("em") {
                "em"
            } else {
                ""
            };
            return Ok(Term {
                values: vec![n; self.samples.len().max(1)],
                unit,
            });
        }
        let ident = take_while::<_, _, ()>(1.., |ch: char| ch.is_ascii_alphabetic() || ch == '.')
            .parse_next(&mut self.rest)
            .map_err(|_| self.problem("Expected a number, function or input"))?;
        let ident = if ident == "letter.syllable" && self.rest.starts_with("-index") {
            self.rest = &self.rest["-index".len()..];
            "letter.syllable-index"
        } else {
            ident
        };
        if self.axis == Some(ident)
            || (self.axis.is_none() && inputs(self.target).any(|name| name == ident))
        {
            self.emit(ident);
            return Ok(Term {
                values: self.samples.into(),
                unit: "",
            });
        }
        if ident == "pi" {
            self.emit("pi");
            return Ok(Term {
                values: vec![std::f64::consts::PI; self.samples.len().max(1)],
                unit: "",
            });
        }
        let arity = match ident {
            "sin" | "cos" | "abs" => 1,
            "min" | "max" => 2,
            "clamp" => 3,
            _ => {
                let end = self.field.at.end - self.rest.len();
                return Err(error(
                    &(end - ident.len()..end),
                    "LY006",
                    format!("Unknown input or function “{ident}”"),
                )
                .help(format!(
                    "Available inputs are {}.",
                    inputs(self.target).collect::<Vec<_>>().join(", ")
                )));
            }
        };
        if !self.eat("(") {
            return Err(self.problem("Expected ( after function name"));
        }
        let mut arg = self.comparison()?;
        if arity == 1 {
            if ident != "abs" && !arg.unit.is_empty() {
                return Err(self.problem("Angles must be unitless"));
            }
            self.emit(ident);
            for v in &mut arg.values {
                *v = match ident {
                    "sin" => v.sin(),
                    "cos" => v.cos(),
                    _ => v.abs(),
                };
            }
        }
        for pos in 1..arity {
            if !self.eat(",") {
                return Err(self.problem(format!("{ident} expects {arity} arguments")));
            }
            let other = self.comparison()?;
            if other.unit != arg.unit {
                return Err(self.problem("Use matching units for function arguments"));
            }
            if other.values.is_empty() {
                arg.values.clear();
            }
            self.emit(if ident == "min" || pos == 2 {
                "min"
            } else {
                "max"
            });
            for (a, b) in arg.values.iter_mut().zip(other.values) {
                *a = if ident == "min" || pos == 2 {
                    a.min(b)
                } else {
                    a.max(b)
                };
            }
        }
        if !self.eat(")") {
            return Err(self.problem("Expected ) after function arguments"));
        }
        Ok(arg)
    }
}

fn parse(
    field: &Field,
    target: &str,
    axis: Option<&str>,
    samples: &[f64],
) -> Result<(Term, Vec<String>)> {
    if field.value.len() > 1024 {
        return Err(field.invalid("Formula exceeds 1024 bytes."));
    }
    let mut formula = Formula {
        field,
        rest: &field.value,
        target,
        axis,
        code: Vec::new(),
        samples,
        terms: 0,
    };
    let mut term = formula.comparison()?;
    if term.unit.is_empty()
        && term.values == [0.]
        && matches!(
            field.name.as_str(),
            "translate-x" | "translate-y" | "letter-spacing" | "glow-radius"
        )
    {
        term.unit = "px";
    }
    if !formula.rest.trim().is_empty() {
        return Err(formula.problem("Unexpected formula token"));
    }
    if formula.code.len() > 128 {
        return Err(field.invalid("Formula exceeds 128 instructions."));
    }
    let valid = match field.name.as_str() {
        "value" => true,
        "translate-x" | "translate-y" | "letter-spacing" => matches!(term.unit, "px" | "em"),
        "blur" => term.unit != "em",
        "glow-radius" => term.unit == "px",
        _ => term.unit.is_empty(),
    };
    if !valid {
        return Err(field.invalid(
            "Use px or em for translations, px for blur or glow radius and unitless factors elsewhere.",
        ));
    }
    Ok((term, formula.code))
}

pub fn program(field: &Field, target: &str) -> Result<String> {
    let (term, code) = parse(field, target, None, &[])?;
    let unit = if term.unit.is_empty() {
        "number"
    } else {
        term.unit
    };
    Ok(format!("formula({} {unit} {})", field.name, code.join(" ")))
}

pub fn sample(field: &Field, input: &str, samples: &[f64]) -> Result<Vec<String>> {
    let (term, _) = parse(
        field,
        input.split('.').next().unwrap(),
        Some(input),
        samples,
    )?;
    term.values
        .into_iter()
        .zip(samples)
        .map(|(v, x)| {
            if !v.is_finite() || v.abs() > 1e6 {
                return Err(field.invalid(format!("Value out of range at {input} = {x}.")));
            }
            let n = (v * 1e5).round() / 1e5;
            Ok(format!("{}{}", if n == 0. { 0. } else { n }, term.unit))
        })
        .collect()
}
