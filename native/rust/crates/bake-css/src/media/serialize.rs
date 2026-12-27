//! The text of a media query list as CSSOM, section 4.2.1 ("serialize a media query list") writes it:
//! `matchMedia(query).media`.
//!
//! Limit: `calc()`, `min()`, `max()` and `clamp()` keep the text of the query. Chromium writes the simplified sum.

use std::fmt::Write;
use std::ops::Range;

use super::features;
use super::syntax::{self, Out};
use crate::text;
use crate::types::{ColorScheme, MediaEnvironment};

/// The serialized `list`. A query with a syntax error is `not all`.
pub fn media_text(list: &str) -> String {
    let blank = text::blank_comments(list).to_ascii_lowercase();
    if text::trim(&blank).is_empty() {
        return String::new();
    }
    // Which features and values are known does not depend on the environment.
    let any = MediaEnvironment::new(ColorScheme::Light, 0.0, 0.0);
    let feature = |s: &str| features::feature(s, &any);
    let mut texts = Vec::new();
    let mut from = 0;
    for query in text::split_top_level(&blank, b',') {
        // The pieces are trimmed. Only spaces and the comma stand between them.
        from += blank[from..].find(&query).unwrap_or(0);
        let out = Text { source: &list[from..from + query.len()], text: String::new() };
        texts.push(syntax::matches(&query, &feature, out).map_or_else(|_| "not all".to_owned(), |(_, out)| out.text));
        from += query.len();
    }
    texts.join(", ")
}

/// Writes a query while [`syntax::matches`] reads it.
struct Text<'a> {
    /// The query as it was given.
    source: &'a str,
    text: String,
}

impl Text<'_> {
    fn part(&mut self, part: &str) {
        if !self.text.is_empty() {
            self.text.push(' ');
        }
        self.text.push_str(part);
    }
}

impl Out for Text<'_> {
    fn inside(&self) -> Self {
        Text { source: self.source, text: String::new() }
    }

    fn word(&mut self, word: &str) {
        self.part(word);
    }

    fn group(&mut self, inside: Self) {
        self.part(&format!("({})", inside.text));
    }

    fn feature(&mut self, feature: &str, known: bool, at: Range<usize>) {
        if known {
            return self.part(&format!("({})", known_feature(feature)));
        }
        // What nobody knows stays as it was written.
        let written = &self.source[at];
        self.part(written);
    }
}

fn known_feature(feature: &str) -> String {
    if let Some((name, value)) = feature.split_once(':') {
        let name = text::trim(name);
        return format!("{name}: {}", value_text(text::trim(value), name.contains("aspect-ratio")));
    }
    let (operands, signs) = features::operands(feature);
    let ratio = operands.iter().any(|o| o.contains("aspect-ratio"));
    let mut out = String::new();
    for (i, operand) in operands.iter().enumerate() {
        if i > 0 {
            let _ = write!(out, " {} ", signs[i - 1]);
        }
        // An operand is the name of the feature, or a value.
        if operand.starts_with(|c: char| c.is_ascii_alphabetic()) && !operand.contains('(') {
            out.push_str(operand);
        } else {
            out.push_str(&value_text(operand, ratio));
        }
    }
    out
}

/// A number without zeros that say nothing (`08`, `.50em`), a ratio with both its numbers. The rest as it is.
fn value_text(value: &str, ratio: bool) -> String {
    if ratio {
        let (a, b) = value.split_once('/').unwrap_or((value, "1"));
        if let (Some(a), Some(b)) = (text::number(text::trim(a)), text::number(text::trim(b))) {
            // `0/0` stands for `1/0`.
            return format!("{} / {b}", if a == 0.0 && b == 0.0 { 1.0 } else { a });
        }
    }
    match text::dimension(value) {
        Some((number, unit)) => format!("{number}{unit}"),
        None => value.to_owned(),
    }
}
