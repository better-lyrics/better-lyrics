use crate::diagnostic::{error, unknown, Result, Span};

pub const CONDITIONS: &[&str] = &[
    "richsync",
    "synced",
    "none",
    "paused",
    "playing",
    "fullscreen",
    "windowed",
];

#[derive(Default, Clone)]
pub struct Scope {
    sync: Option<String>,
    playing: Option<bool>,
    fullscreen: Option<bool>,
}

impl Scope {
    pub fn with(&self, name: &str, span: &Span) -> Result<Self> {
        let mut scope = self.clone();
        let conflict = || {
            error(span, "LY008", "Conflicting state conditions")
                .help("Choose one sync type, playback state and display mode per scope.")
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
                "fullscreen" | "windowed" => {
                    if scope.fullscreen.replace(word == "fullscreen").is_some() {
                        return Err(conflict());
                    }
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
        self.sync.is_some() || self.playing.is_some() || self.fullscreen.is_some()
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
        terms.join(" ")
    }

    // Zero-specificity qualifiers let source order decide between matching states.
    pub fn selector(&self, selector: &str) -> String {
        let mut out = String::new();
        if let Some(full) = self.fullscreen {
            let condition =
                ":is(:fullscreen, :has(ytmusic-app-layout[player-fullscreened]:not([blyrics-dfs]), :fullscreen))";
            let condition = if full {
                condition.into()
            } else {
                format!(":not({condition})")
            };
            out += &format!(":where(:root{condition}) ");
        }
        let mut filter = String::new();
        if let Some(sync) = &self.sync {
            filter += &format!(
                r#":is([data-lyrics-source-sync="{sync}"],[data-sync="{sync}"]:not([data-lyrics-source-sync]))"#
            );
        }
        if let Some(playing) = self.playing {
            filter += if playing {
                "[data-lyrics-playing]"
            } else {
                ":not([data-lyrics-playing])"
            };
        }
        if filter.is_empty() {
            out += selector
        } else if selector == ".brs-host" {
            out += &format!(".brs-host:where(:has(.blyrics-container{filter}))")
        } else {
            out += &selector.replacen(
                ".blyrics-container",
                &format!(".blyrics-container:where({filter})"),
                1,
            )
        }
        out
    }
}
