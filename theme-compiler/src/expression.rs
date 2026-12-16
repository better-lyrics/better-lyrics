use crate::diagnostic::{error, Issue, Result};
use crate::parser::Field;
use winnow::{ascii::float, token::take_while, Parser};

struct Term {
    values: Vec<f64>,
    unit: &'static str,
}

struct Formula<'a> {
    field: &'a Field,
    rest: &'a str,
    input: &'a str,
    samples: &'a [f64],
    terms: usize,
}

impl Formula<'_> {
    fn problem(&self, msg: impl std::fmt::Display) -> Issue {
        let start = self.field.at.end - self.rest.len();
        let len = self.rest.chars().next().map_or(0, char::len_utf8);
        error(&(start..start + len), "LY006", msg).help(format!(
            "This formula uses {}. Use one input per property.",
            self.input
        ))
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
            for v in &mut arg.values {
                *v = -*v;
            }
            return Ok(arg);
        }
        if self.eat("(") {
            let arg = self.sum()?;
            if !self.eat(")") {
                return Err(self.problem("Expected )"));
            }
            return Ok(arg);
        }
        if let Ok(n) = float::<_, f64, ()>(&mut self.rest) {
            let unit = if self.eat("px") {
                "px"
            } else if self.eat("em") {
                "em"
            } else {
                ""
            };
            return Ok(Term {
                values: vec![n; self.samples.len()],
                unit,
            });
        }
        let ident = take_while::<_, _, ()>(1.., |ch: char| ch.is_ascii_alphabetic() || ch == '.')
            .parse_next(&mut self.rest)
            .map_err(|_| self.problem("Expected a number, function or input"))?;
        if ident == self.input {
            return Ok(Term {
                values: self.samples.into(),
                unit: "",
            });
        }
        if ident == "pi" {
            return Ok(Term {
                values: vec![std::f64::consts::PI; self.samples.len()],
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
                .help(format!("Use {} for this track.", self.input)));
            }
        };
        if !self.eat("(") {
            return Err(self.problem("Expected ( after function name"));
        }
        let mut arg = self.sum()?;
        if arity == 1 {
            if ident != "abs" && !arg.unit.is_empty() {
                return Err(self.problem("Angles must be unitless"));
            }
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
            let other = self.sum()?;
            if other.unit != arg.unit {
                return Err(self.problem("Use matching units for function arguments"));
            }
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

pub fn sample(field: &Field, input: &str, samples: &[f64]) -> Result<Vec<String>> {
    if field.value.len() > 1024 {
        return Err(field.invalid("Formula exceeds 1024 bytes."));
    }
    let mut formula = Formula {
        field,
        rest: &field.value,
        input,
        samples,
        terms: 0,
    };
    let term = formula.sum()?;
    if !formula.rest.trim().is_empty() {
        return Err(formula.problem("Unexpected formula token"));
    }
    let valid = match field.name.as_str() {
        "translate-x" | "translate-y" => matches!(term.unit, "px" | "em"),
        "blur" => term.unit != "em",
        _ => term.unit.is_empty(),
    };
    if !valid {
        return Err(field.invalid(
            "Use px or em for translations, px for blur and unitless factors elsewhere.",
        ));
    }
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
