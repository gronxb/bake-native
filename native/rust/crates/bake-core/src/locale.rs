//! The app's language: the one tag of the app's `locales` (`bake.config.ts`) a root renders in,
//! its writing direction, and the language `Intl` uses when the app names none.
//!
//! Every native host resolves it here, once when a root opens, so the first screen it opens and
//! `locale()` in JavaScript cannot disagree. The web resolves with `packages/core/src/locale.js`;
//! `tests/locale/cases.json` keeps both equal. The host owns persistent storage and
//! passes the values in.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

static SAVED: LazyLock<Mutex<HashMap<String, Option<String>>>> = LazyLock::new(Mutex::default);

/// All roots of one app see the first saved choice of this launch, including no choice.
/// Without a storage key the caller's value is only for this resolution.
pub fn saved_for_launch(
    key: Option<String>,
    read: impl FnOnce() -> Option<String>,
) -> Option<String> {
    let Some(key) = key else { return read() };
    SAVED
        .lock()
        .unwrap()
        .entry(key)
        .or_insert_with(read)
        .clone()
}

/// Drop this app's snapshot when the host explicitly forgets its saved language.
pub fn forget_saved_locale(key: &str) {
    SAVED.lock().unwrap().remove(key);
}

/// A parsed language tag: `language[-Script][-REGION]`, `_` accepted for `-`. Other subtags
/// and extensions are ignored.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Tag {
    language: String,
    script: Option<String>,
    region: Option<String>,
}

impl Tag {
    fn parse(tag: &str) -> Option<Tag> {
        let mut parts = tag.split(['-', '_']).filter(|p| !p.is_empty());
        let language = parts.next()?;
        if !(2..=8).contains(&language.len()) || !language.chars().all(|c| c.is_ascii_alphabetic())
        {
            return None;
        }
        let mut t = Tag {
            language: language.to_ascii_lowercase(),
            script: None,
            region: None,
        };
        for p in parts {
            if t.script.is_none()
                && t.region.is_none()
                && p.len() == 4
                && p.chars().all(|c| c.is_ascii_alphabetic())
            {
                let mut s = p.to_ascii_lowercase();
                s[..1].make_ascii_uppercase();
                t.script = Some(s);
            } else if t.region.is_none()
                && ((p.len() == 2 && p.chars().all(|c| c.is_ascii_alphabetic()))
                    || (p.len() == 3 && p.chars().all(|c| c.is_ascii_digit())))
            {
                t.region = Some(p.to_ascii_uppercase());
            } else {
                break;
            }
        }
        Some(t)
    }

    /// The script, or the one the language is written in by default where it has several
    /// (CLDR likely subtags: Chinese by region, Serbian in Cyrillic).
    fn script(&self) -> Option<&str> {
        if let Some(s) = &self.script {
            return Some(s);
        }
        match self.language.as_str() {
            "zh" => Some(match self.region.as_deref() {
                Some("TW" | "HK" | "MO") => "Hant",
                _ => "Hans",
            }),
            "sr" => Some("Cyrl"),
            _ => None,
        }
    }
}

/// The tag of `supported` a user who wants `want` sees: the exact tag, else one with the same
/// language and script (preferring one without a region, then the earliest), else none.
fn find<'a>(want: &str, supported: &[&'a str]) -> Option<&'a str> {
    let want = Tag::parse(want)?;
    let tags: Vec<(&'a str, Tag)> = supported
        .iter()
        .filter_map(|tag| Some((*tag, Tag::parse(tag)?)))
        .collect();
    if let Some((tag, _)) = tags.iter().find(|(_, tag)| *tag == want) {
        return Some(tag);
    }
    let same =
        |tag: &&(&'a str, Tag)| tag.1.language == want.language && tag.1.script() == want.script();
    tags.iter()
        .filter(same)
        .find(|(_, tag)| tag.region.is_none())
        .or_else(|| tags.iter().find(same))
        .map(|(tag, _)| *tag)
}

/// Writing direction of `tag`: right to left for a right-to-left script, given or the
/// language's own (`ar`, `he`, `fa`, `ur`, ...); left to right otherwise.
fn is_rtl(tag: &str) -> bool {
    let Some(t) = Tag::parse(tag) else {
        return false;
    };
    if let Some(s) = &t.script {
        return matches!(
            s.as_str(),
            "Arab" | "Hebr" | "Thaa" | "Syrc" | "Nkoo" | "Adlm" | "Rohg" | "Mand" | "Samr"
        );
    }
    matches!(
        t.language.as_str(),
        "ar" | "he"
            | "iw"
            | "fa"
            | "ur"
            | "ps"
            | "sd"
            | "ug"
            | "ckb"
            | "yi"
            | "ji"
            | "dv"
            | "syr"
            | "arc"
            | "nqo"
            | "mzn"
            | "glk"
            | "lrc"
    )
}

/// `"rtl"` or `"ltr"` ([`is_rtl`]).
fn dir(tag: &str) -> &'static str {
    if is_rtl(tag) { "rtl" } else { "ltr" }
}

/// What a host knows about the user's language when a root opens.
#[derive(Clone, Copy, Debug, Default)]
pub struct Languages<'a> {
    /// The language the embedding app gives this root; empty: none.
    pub host: &'a str,
    /// The app's saved choice (`setLocale`); empty: none.
    pub saved: &'a str,
    /// The system's languages, most preferred first.
    pub system: &'a [&'a str],
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AppLocale {
    /// One of the app's `locales`: what `locale()` returns.
    pub tag: String,
    /// `"rtl"` or `"ltr"`, from `tag` and never from the device.
    pub dir: &'static str,
    /// Whether `tag` is the first of `locales`, the only one `bake build` bakes first screens in.
    pub is_default: bool,
    /// The language of an `Intl` call without one, where the bundle carries the language data.
    pub intl: String,
    /// What to tell the developer when the embedding app gave a language `locales` does not have.
    pub host_unmatched: Option<String>,
}

/// The app's language: the first of the host's value, the saved choice and the system's languages
/// that `locales` has, else the first of `locales`. An app without `locales` has `en` only.
pub fn app_locale(languages: Languages<'_>, locales: &[&str]) -> AppLocale {
    let locales = if locales.is_empty() { &["en"] } else { locales };
    let preferred: Vec<&str> = [languages.host, languages.saved]
        .into_iter()
        .filter(|tag| !tag.is_empty())
        .chain(languages.system.iter().copied())
        .collect();
    let tag = preferred
        .iter()
        .find_map(|want| find(want, locales))
        .unwrap_or(locales[0]);
    AppLocale {
        tag: tag.to_owned(),
        dir: dir(tag),
        is_default: tag == locales[0],
        intl: intl_locale(languages.system, locales),
        host_unmatched: (!languages.host.is_empty() && find(languages.host, locales).is_none())
            .then(|| {
                format!(
                    "The host app sets the language \"{}\", which `locales` in bake.config.ts ({}) \
                     does not have. This screen opens in \"{tag}\".",
                    languages.host,
                    locales.join(", "),
                )
            }),
    }
}

/// The language of an `Intl` call without one, as on the web the system's and not the app's: the
/// first system language the bundle has data for (the data of `locales`), with its own region.
/// The script must match too: `zh-TW` never gets the data of `zh-Hans`. None: the first of `locales`.
///
/// `Intl` finds data by cutting subtags off the end (ECMA-402 `BestAvailableLocale`), so the tag is
/// written so that this reaches the data: `zh-TW` as `zh-Hant-TW` for `zh-Hant`, and `en-US` itself
/// for `en-GB` when that is the only English there is.
fn intl_locale(system: &[&str], locales: &[&str]) -> String {
    let found = |want: &&str| Some((Tag::parse(want)?, find(want, locales)?));
    let Some((want, data)) = system.iter().find_map(found) else {
        return locales[0].to_owned();
    };
    let reaches = |tag: &str| {
        locales.iter().any(|locale| {
            tag.strip_prefix(locale)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
        })
    };
    let written = |script: Option<&str>| {
        let parts = [Some(want.language.as_str()), script, want.region.as_deref()];
        parts.into_iter().flatten().collect::<Vec<_>>().join("-")
    };
    [want.script.as_deref(), want.script()]
        .into_iter()
        .map(written)
        .find(|tag| reaches(tag))
        .unwrap_or_else(|| data.to_owned())
}

#[cfg(test)]
mod tests {
    use super::{Languages, app_locale, dir};
    use serde_json::Value;

    fn cases(key: &str) -> Vec<Value> {
        let all: Value =
            serde_json::from_str(include_str!("../../../../../tests/locale/cases.json")).unwrap();
        all[key].as_array().unwrap().clone()
    }

    fn strings(value: &Value) -> Vec<&str> {
        let list = value.as_array().map_or(&[][..], Vec::as_slice);
        list.iter().map(|tag| tag.as_str().unwrap()).collect()
    }

    fn text<'a>(value: &'a Value, key: &str) -> &'a str {
        value[key].as_str().unwrap_or_default()
    }

    #[test]
    fn the_language_of_every_shared_case() {
        for key in ["resolve", "saved", "host"] {
            let cases = cases(key);
            assert!(!cases.is_empty());
            for case in &cases {
                let system = strings(&case["preferred"]);
                let locales = strings(&case["supported"]);
                let languages = Languages {
                    host: text(case, "host"),
                    saved: text(case, "saved"),
                    system: &system,
                };
                let got = app_locale(languages, &locales);
                assert_eq!(got.tag, text(case, "locale"), "{case}");
                assert_eq!(got.dir, dir(&got.tag), "{case}");
                assert_eq!(got.is_default, got.tag == locales[0], "{case}");
                let unmatched = case["unmatched"].as_bool().unwrap_or(false);
                assert_eq!(got.host_unmatched.is_some(), unmatched, "{case}");
            }
        }
    }

    #[test]
    fn intl_keeps_the_language_of_the_system() {
        for case in &cases("intl") {
            let system = strings(&case["preferred"]);
            let locales = strings(&case["supported"]);
            // Neither the embedding app nor the saved choice changes it.
            for host in ["", locales[0]] {
                let languages = Languages {
                    host,
                    saved: locales[locales.len() - 1],
                    system: &system,
                };
                assert_eq!(
                    app_locale(languages, &locales).intl,
                    text(case, "intl"),
                    "{case}"
                );
            }
        }
    }

    #[test]
    fn directions_of_the_shared_cases() {
        for case in &cases("dir") {
            assert_eq!(dir(text(case, "locale")), text(case, "dir"), "{case}");
        }
    }

    #[test]
    fn an_app_without_locales_is_english_and_left_to_right() {
        let languages = Languages {
            system: &["ar-EG"],
            ..Languages::default()
        };
        let got = app_locale(languages, &[]);
        assert_eq!(
            (got.tag.as_str(), got.dir, got.is_default),
            ("en", "ltr", true)
        );
    }
}
