//! The conditions of `@supports` that native answers: `(-bake-native: true)` and a probe of
//! `backdrop-filter`, alone or behind `not`.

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

/// `@supports` conditions that gate on the native host. None: any other condition.
pub(crate) fn native_gate(condition: &str) -> Option<bool> {
    let c: String = text::lower(condition).chars().filter(|c| !c.is_whitespace()).collect();
    if c == "(-bake-native:true)" {
        return Some(true);
    }
    if c == "not(-bake-native:true)" {
        return Some(false);
    }
    let lower = text::lower(text::trim(condition));
    let query = lower.strip_prefix("not ").unwrap_or(&lower).trim();
    let (name, value) = query.strip_prefix('(')?.strip_suffix(')')?.split_once(':')?;
    if !matches!(name.trim(), "backdrop-filter" | "-webkit-backdrop-filter") {
        return None;
    }
    let probe = text::function(value.trim()).is_some_and(|(func, args)| {
        func == "var" && args.trim().starts_with("--") && args.trim().len() > 2
    });
    Some((probe || backdrop_supported(value)) != lower.starts_with("not "))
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
            "(backdrop-filter: blur(1px)) or (backdrop-filter: url(#f))",
            "(-bake-native: true",
            "((-bake-native: true)",
            "(-bake-native: true))",
            "(not (-bake-native: true)",
            "not ((-bake-native: true)",
        ];
        check(&others.map(|condition| (condition, None)));
    }
}
