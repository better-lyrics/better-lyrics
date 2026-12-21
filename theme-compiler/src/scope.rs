use crate::diagnostic::{error, unknown, Result, Span};

pub const CONDITIONS: &[&str] = &[
    "richsync",
    "synced",
    "none",
    "paused",
    "playing",
    "fullscreen",
    "windowed",
    "hdr",
    "sdr",
    "min-width(900px)",
    "max-width(899px)",
    "min-height(600px)",
    "max-height(599px)",
];

#[derive(Default, Clone)]
pub struct Scope {
    sync: Option<String>,
    playing: Option<bool>,
    fullscreen: Option<bool>,
    hdr: Option<bool>,
    viewport: Vec<String>,
}

impl Scope {
    pub fn with(&self, name: &str, span: &Span) -> Result<Self> {
        let mut scope = self.clone();
        let conflict = || {
            error(span, "LY008", "Conflicting state conditions")
                .help("Choose one sync type, playback state, view and dynamic range per scope.")
        };
        let mut words = name.split_whitespace().skip(1);
        while let Some(word) = words.next() {
            match word {
                "richsync" | "synced" | "none" => {
                    if scope.sync.replace(word.into()).is_some() {
                        return Err(conflict());
                    }
                }
                "playing" | "paused" => {
                    if scope.playing.replace(word == "playing").is_some() {
                        return Err(conflict());
                    }
                }
                "hdr" | "sdr" => {
                    if scope.hdr.replace(word == "hdr").is_some() {
                        return Err(conflict());
                    }
                }
                "fullscreen" | "windowed" => {
                    if scope.fullscreen.replace(word == "fullscreen").is_some() {
                        return Err(conflict());
                    }
                }
                _ if word.contains('(') => {
                    let (kind, raw) = word.split_once('(').unwrap();
                    let limit = raw
                        .strip_suffix("px)")
                        .filter(|v| {
                            v.bytes().all(|b| b.is_ascii_digit() || b == b'.') && !v.ends_with('.')
                        })
                        .and_then(|v| v.parse::<f32>().ok());
                    if !matches!(
                        kind,
                        "min-width" | "max-width" | "min-height" | "max-height"
                    ) || !limit.is_some_and(|v| (0.0..=100000.).contains(&v))
                    {
                        return Err(error(
                            span,
                            "LY008",
                            "Expected a viewport condition such as min-width(900px)",
                        ));
                    }
                    if scope
                        .viewport
                        .iter()
                        .any(|v| v.split_once('(').unwrap().0 == kind)
                    {
                        return Err(conflict());
                    }
                    scope.viewport.push(word.into());
                }
                _ => {
                    let start = span.start + name.find(word).unwrap_or_default();
                    return Err(unknown(
                        &(start..start + word.len()),
                        "state",
                        word,
                        CONDITIONS.iter().copied(),
                    ));
                }
            }
            match words.next() {
                None => return Ok(scope),
                Some("and") => (),
                _ => return Err(error(span, "LY008", "Combine state conditions with “and”")),
            }
        }
        Err(error(span, "LY008", "Missing condition").help("Try when paused and fullscreen { … }."))
    }

    pub fn scoped(&self) -> bool {
        self.sync.is_some()
            || self.playing.is_some()
            || self.fullscreen.is_some()
            || self.hdr.is_some()
            || !self.viewport.is_empty()
    }

    pub fn conditions(&self) -> String {
        let mut terms = Vec::new();
        if let Some(sync) = &self.sync {
            terms.push(sync.as_str());
        }
        if let Some(playing) = self.playing {
            terms.push(if playing { "playing" } else { "paused" });
        }
        if let Some(full) = self.fullscreen {
            terms.push(if full { "fullscreen" } else { "windowed" });
        }
        if let Some(hdr) = self.hdr {
            terms.push(if hdr { "hdr" } else { "sdr" });
        }
        terms.extend(self.viewport.iter().map(String::as_str));
        terms.join(" ")
    }

    pub fn selector(&self, selector: &str) -> String {
        if !self.scoped() {
            return selector.to_owned();
        }
        let mut filter = String::new();
        if let Some(sync) = &self.sync {
            filter += &format!(r#"[data-lyrics-source-sync="{sync}"]"#);
        }
        for (state, attr) in [
            (self.playing, "data-lyrics-playing"),
            (self.fullscreen, "data-lyrics-fullscreen"),
            (self.hdr, "data-lyrics-hdr"),
        ] {
            if let Some(enabled) = state {
                if enabled {
                    filter += &format!("[{attr}]");
                } else {
                    filter += &format!(":not([{attr}])");
                }
            }
        }
        for term in &self.viewport {
            filter += &format!(r#"[data-lyrics-viewport~="{term}"]"#);
        }
        if selector == ".brs-host" {
            format!(".brs-host:where({filter})")
        } else {
            format!(":where(.brs-host{filter}) > {selector}")
        }
    }
}
