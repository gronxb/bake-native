//! The conditions of `@supports` that native answers: `(-bake-native: true)` and a probe of
//! `backdrop-filter`, alone, behind `not` or joined.

use crate::properties::{self, Prop};
use crate::text;

/// A backdrop can only be sampled by the blur compositor. Use the declaration
/// parser for length validation, including the ban on negative radii and percentages.
pub(crate) fn backdrop_supported(value: &str) -> bool {
    let value = text::trim(value);
    if properties::wide(&text::lower(value)).is_some() || value.eq_ignore_ascii_case("none") {
        return true;
    }
    !value.is_empty()
        && properties::parse(Prop::BackdropFilter, value).is_some()
        && text::split_top_level(value, b' ').iter().filter(|op| !op.is_empty()).all(|op| {
            text::function(op).is_some_and(|(name, _)| name.eq_ignore_ascii_case("blur"))
        })
}

/// What is between the brackets when the first one closes at the last character. `(a) and (b)` has none.
fn in_brackets(query: &str) -> Option<&str> {
    let last = query.len().checked_sub(1)?;
    (query.starts_with('(') && text::matching_paren(query.as_bytes(), 0) == Some(last))
        .then(|| text::trim(&query[1..last]))
}

fn after_not(query: &str) -> Option<&str> {
    query.strip_prefix("not").filter(|rest| rest.starts_with(char::is_whitespace)).map(text::trim)
}

/// `@supports` conditions that gate on the native host. None: any other condition.
/// Brackets around a condition, as Tailwind writes them in development, do not change its answer.
pub(crate) fn native_gate(condition: &str) -> Option<bool> {
    let condition = text::lower(condition);
    let query = text::trim(&condition);
    // A browser reads `not(` as a function. This one spelling was always taken as web only.
    if let Some(rest) = query.strip_prefix("not(")
        && rest.chars().filter(|c| !c.is_whitespace()).eq("-bake-native:true)".chars())
    {
        return Some(false);
    }
    answer(query)
}

/// `not (a)`, `(a)`, `(a) and (b)` or `(a) or (b)`: an answer only when every part has one.
fn answer(query: &str) -> Option<bool> {
    if let Some(rest) = after_not(query) {
        return in_brackets(rest).and_then(part).map(|yes| !yes);
    }
    let mut rest = query;
    let mut joined_by: Option<&str> = None;
    let mut whole: Option<bool> = None;
    loop {
        let close = rest.starts_with('(').then(|| text::matching_paren(rest.as_bytes(), 0))??;
        let next = part(text::trim(&rest[1..close]))?;
        whole = Some(match (whole, joined_by) {
            (Some(yes), Some("and")) => yes && next,
            (Some(yes), _) => yes || next,
            (None, _) => next,
        });
        rest = text::trim(&rest[close + 1..]);
        if rest.is_empty() {
            return whole;
        }
        let word = ["and", "or"].into_iter().find(|word| {
            rest.strip_prefix(*word).is_some_and(|after| after.starts_with(char::is_whitespace))
        })?;
        // `and` beside `or` needs brackets.
        if joined_by.is_some_and(|before| before != word) {
            return None;
        }
        joined_by = Some(word);
        rest = text::trim(&rest[word.len()..]);
    }
}

/// What is between two brackets: a condition again, or a declaration.
fn part(inner: &str) -> Option<bool> {
    if inner.starts_with('(') || after_not(inner).is_some() {
        return answer(inner);
    }
    let (name, value) = inner.split_once(':')?;
    let value = text::trim(value);
    match text::trim(name) {
        "-bake-native" if value == "true" => Some(true),
        "backdrop-filter" | "-webkit-backdrop-filter" => {
            let probe = text::function(value)
                .is_some_and(|(func, args)| func == "var" && args.trim().starts_with("--") && args.trim().len() > 2);
            Some(probe || backdrop_supported(value))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::native_gate;

    #[track_caller]
    fn check(rows: &[(&str, Option<bool>)]) {
        let got: Vec<_> = rows.iter().map(|&(condition, _)| (condition, native_gate(condition))).collect();
        assert_eq!(got, rows);
    }

    #[test]
    fn brackets_around_a_condition_do_not_change_its_answer() {
        check(&[
            ("(-bake-native: true)", Some(true)),
            ("not (-bake-native: true)", Some(false)),
            ("not\n(-bake-native: true)", Some(false)),
            ("not(-bake-native: true)", Some(false)),
            // Tailwind writes this one for `@import ... supports(not (-bake-native: true))`.
            ("(not (-bake-native: true))", Some(false)),
            ("((-bake-native: true))", Some(true)),
            ("( ( ( -bake-native : true ) ) )", Some(true)),
            ("not ((-bake-native: true))", Some(false)),
            ("((not ((-BAKE-NATIVE:TRUE))))", Some(false)),
            ("(backdrop-filter: blur(1px))", Some(true)),
            ("(not (backdrop-filter: blur(1px)))", Some(false)),
            ("((backdrop-filter: blur(1px)))", Some(true)),
            ("(not (backdrop-filter: url(#f)))", Some(true)),
            ("((-webkit-backdrop-filter: var(--tw)))", Some(true)),
        ]);
    }

    #[test]
    fn two_times_not_is_yes() {
        check(&[
            ("not (not (-bake-native: true))", Some(true)),
            ("(not (not (-bake-native: true)))", Some(true)),
            ("not (not (not (-bake-native: true)))", Some(false)),
            ("not (not (backdrop-filter: blur(1px)))", Some(true)),
        ]);
    }

    #[test]
    fn a_joined_condition_has_an_answer_when_every_part_has_one() {
        check(&[
            // Tailwind writes this pair in production, with and without the outer brackets.
            ("(-webkit-backdrop-filter: blur(4px)) or (backdrop-filter: blur(4px))", Some(true)),
            ("((-webkit-backdrop-filter:var(--tw)) or (backdrop-filter:var(--tw)))", Some(true)),
            ("(backdrop-filter: url(#f)) or (backdrop-filter: blur(1px))", Some(true)),
            ("(backdrop-filter: blur(1px)) or (backdrop-filter: url(#f))", Some(true)),
            ("(backdrop-filter: url(#f)) or (-webkit-backdrop-filter: url(#f))", Some(false)),
            ("(-bake-native: true) and (backdrop-filter: blur(1px))", Some(true)),
            ("(-bake-native: true)\nAND\n(backdrop-filter: url(#f))", Some(false)),
            ("(not (-bake-native: true)) and (backdrop-filter: blur(1px))", Some(false)),
            ("(not (-bake-native: true)) or (backdrop-filter: blur(1px))", Some(true)),
            ("not ((-bake-native: true) and (backdrop-filter: blur(1px)))", Some(false)),
            ("(backdrop-filter: none) and (-bake-native: true) and (backdrop-filter: url(#f))", Some(false)),
            ("((backdrop-filter: url(#f)) or (-bake-native: true)) and (backdrop-filter: none)", Some(true)),
        ]);
    }

    #[test]
    fn any_other_condition_has_no_answer() {
        let others = [
            "",
            "()",
            "not",
            "not ()",
            "-bake-native: true",
            "not -bake-native: true",
            "(-bake-native: false)",
            "(display: grid)",
            "(not (display: grid))",
            "not not (-bake-native: true)",
            "(not (-bake-native: true)) and (display: grid)",
            "(-bake-native: true) or (display: flex)",
            "not (-bake-native: true) and (display: grid)",
            "((-bake-native: true) or (display: flex))",
            "(backdrop-filter: blur(1px)) and (display: grid)",
            "(-bake-native: true) and (backdrop-filter: blur(1px)) or (backdrop-filter: none)",
            "(-bake-native: true) and not (backdrop-filter: blur(1px))",
            "not (-bake-native: true) or (-bake-native: true)",
            "(-bake-native: true) and",
            "(-bake-native: true) and()",
            "(-bake-native: true) or(-bake-native: true)",
            "(-bake-native: true) (-bake-native: true)",
            "and (-bake-native: true)",
            "(-bake-native: true",
            "((-bake-native: true)",
            "(-bake-native: true))",
            "(not (-bake-native: true)",
            "not ((-bake-native: true)",
        ];
        check(&others.map(|condition| (condition, None)));
    }
}
