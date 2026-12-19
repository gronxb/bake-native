//! W3C CSS Box Alignment Level 3 per-property keyword parser for
//! `align-content`, `justify-content`, `align-items`, `align-self`, `justify-items`, `justify-self`.

use crate::text;

use super::prop::Prop;

fn is_overflow_pos(w: &str) -> bool {
    matches!(w, "safe" | "unsafe")
}

fn is_content_dist(w: &str) -> bool {
    matches!(w, "space-between" | "space-around" | "space-evenly" | "stretch")
}

fn is_content_pos(w: &str) -> bool {
    matches!(w, "center" | "start" | "end" | "flex-start" | "flex-end")
}

fn is_self_pos(w: &str) -> bool {
    matches!(w, "center" | "start" | "end" | "self-start" | "self-end" | "flex-start" | "flex-end")
}

fn is_left_right(w: &str) -> bool {
    matches!(w, "left" | "right")
}

fn baseline_keyword(words: &[&str]) -> Option<&'static str> {
    match words {
        ["baseline"] | ["first", "baseline"] => Some("baseline"),
        ["last", "baseline"] => Some("last-baseline"),
        _ => None,
    }
}

/// Parses a lowercased CSS Box Alignment keyword value for `prop`, returning the normalized
/// keyword stored in `Spec::Kw`.
pub(crate) fn parse_align(prop: Prop, t: &str) -> Option<String> {
    let words = text::split_spaces(t);
    if words.is_empty() || words.len() > 2 {
        return None;
    }
    let kw: &str = match prop {
        Prop::AlignContent => {
            if let Some(b) = baseline_keyword(&words) {
                b
            } else {
                match words.as_slice() {
                    ["normal"] => "normal",
                    [w] if is_content_dist(w) || is_content_pos(w) => w,
                    [ov, w] if is_overflow_pos(ov) && is_content_pos(w) => w,
                    _ => return None,
                }
            }
        }
        Prop::JustifyContent => match words.as_slice() {
            ["normal"] => "normal",
            [w] if is_content_dist(w) || is_content_pos(w) || is_left_right(w) => w,
            [ov, w] if is_overflow_pos(ov) && (is_content_pos(w) || is_left_right(w)) => w,
            _ => return None,
        },
        Prop::AlignItems => {
            if let Some(b) = baseline_keyword(&words) {
                b
            } else {
                match words.as_slice() {
                    ["normal"] | ["stretch"] => words[0],
                    [w] if is_self_pos(w) => w,
                    [ov, w] if is_overflow_pos(ov) && is_self_pos(w) => w,
                    _ => return None,
                }
            }
        }
        Prop::AlignSelf => {
            if let Some(b) = baseline_keyword(&words) {
                b
            } else {
                match words.as_slice() {
                    ["auto"] | ["normal"] | ["stretch"] => words[0],
                    [w] if is_self_pos(w) => w,
                    [ov, w] if is_overflow_pos(ov) && is_self_pos(w) => w,
                    _ => return None,
                }
            }
        }
        Prop::JustifyItems => {
            if let Some(b) = baseline_keyword(&words) {
                b
            } else {
                match words.as_slice() {
                    ["normal"] | ["stretch"] => words[0],
                    ["legacy"] => "normal",
                    ["legacy", w] | [w, "legacy"] if matches!(*w, "left" | "right" | "center") => w,
                    [w] if is_self_pos(w) || is_left_right(w) => w,
                    [ov, w] if is_overflow_pos(ov) && (is_self_pos(w) || is_left_right(w)) => w,
                    _ => return None,
                }
            }
        }
        Prop::JustifySelf => {
            if let Some(b) = baseline_keyword(&words) {
                b
            } else {
                match words.as_slice() {
                    ["auto"] | ["normal"] | ["stretch"] => words[0],
                    [w] if is_self_pos(w) || is_left_right(w) => w,
                    [ov, w] if is_overflow_pos(ov) && (is_self_pos(w) || is_left_right(w)) => w,
                    _ => return None,
                }
            }
        }
        _ => return None,
    };
    Some(kw.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_per_property_alignment_values() {
        assert_eq!(parse_align(Prop::AlignContent, "space-between").as_deref(), Some("space-between"));
        assert_eq!(parse_align(Prop::AlignContent, "first baseline").as_deref(), Some("baseline"));
        assert_eq!(parse_align(Prop::AlignContent, "last baseline").as_deref(), Some("last-baseline"));
        assert_eq!(parse_align(Prop::AlignContent, "safe center").as_deref(), Some("center"));

        assert_eq!(parse_align(Prop::JustifyContent, "left").as_deref(), Some("left"));
        assert_eq!(parse_align(Prop::JustifyContent, "unsafe right").as_deref(), Some("right"));

        assert_eq!(parse_align(Prop::AlignItems, "self-end").as_deref(), Some("self-end"));
        assert_eq!(parse_align(Prop::AlignSelf, "auto").as_deref(), Some("auto"));

        assert_eq!(parse_align(Prop::JustifyItems, "legacy").as_deref(), Some("normal"));
        assert_eq!(parse_align(Prop::JustifyItems, "legacy left").as_deref(), Some("left"));
        assert_eq!(parse_align(Prop::JustifyItems, "right legacy").as_deref(), Some("right"));
        assert_eq!(parse_align(Prop::JustifySelf, "safe right").as_deref(), Some("right"));
    }

    #[test]
    fn rejects_invalid_cross_property_and_malformed_alignment_values() {
        for (prop, bad) in [
            (Prop::AlignContent, "auto"),
            (Prop::AlignContent, "left"),
            (Prop::AlignContent, "self-start"),
            (Prop::AlignContent, "legacy"),
            (Prop::AlignContent, "end unsafe"),
            (Prop::AlignContent, "normal safe"),
            (Prop::JustifyContent, "auto"),
            (Prop::JustifyContent, "baseline"),
            (Prop::JustifyContent, "first baseline"),
            (Prop::JustifyContent, "last baseline"),
            (Prop::JustifyContent, "self-start"),
            (Prop::JustifyContent, "legacy left"),
            (Prop::AlignItems, "auto"),
            (Prop::AlignItems, "left"),
            (Prop::AlignItems, "space-between"),
            (Prop::AlignItems, "legacy"),
            (Prop::AlignItems, "legacy left"),
            (Prop::AlignItems, "normal unsafe"),
            (Prop::AlignSelf, "left"),
            (Prop::AlignSelf, "safe auto"),
            (Prop::AlignSelf, "space-around"),
            (Prop::AlignSelf, "legacy center"),
            (Prop::JustifyItems, "auto"),
            (Prop::JustifyItems, "space-evenly"),
            (Prop::JustifyItems, "end unsafe"),
            (Prop::JustifyItems, "unsafe auto"),
            (Prop::JustifySelf, "legacy"),
            (Prop::JustifySelf, "legacy left"),
            (Prop::JustifySelf, "space-between"),
            (Prop::JustifySelf, "start safe"),
        ] {
            assert_eq!(parse_align(prop, bad), None, "expected None for {}: {bad}", prop.name());
        }
    }
}
