//! What a native control's own state adds to its accessibility node: a password field's text
//! is never readable, and a range input has a step.

/// The character a password field shows for each character typed, on screen and to assistive
/// technology.
pub const SECURE_MASK: char = '\u{2022}';

/// What a password field tells assistive technology its value is: one [`SECURE_MASK`] per
/// character, so its length is known and its text is not.
pub fn masked_value(value: &str) -> String {
    value.chars().map(|_| SECURE_MASK).collect()
}

/// The step of an `<input type="range">` from its `step` attribute: 1 when it has none or one
/// that is no positive number (HTML's default step), and no step for `step="any"`.
pub fn range_input_step(step_attr: Option<&str>) -> Option<f64> {
    let step = step_attr.map(str::trim).unwrap_or("");
    if step.eq_ignore_ascii_case("any") {
        return None;
    }
    Some(
        step.parse::<f64>()
            .ok()
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(1.0),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_masked_value_keeps_the_length_and_none_of_the_text() {
        assert_eq!(masked_value(""), "");
        assert_eq!(masked_value("hunter2"), "\u{2022}".repeat(7));
        // One mask per character, not per byte.
        assert_eq!(masked_value("pä한🙂").chars().count(), 4);
        assert!(!masked_value("secret").contains(|c: char| c.is_alphanumeric()));
    }

    #[test]
    fn a_range_input_steps_by_its_step_attribute_and_by_one_without_it() {
        assert_eq!(range_input_step(None), Some(1.0));
        assert_eq!(range_input_step(Some("")), Some(1.0));
        assert_eq!(range_input_step(Some("0.25")), Some(0.25));
        assert_eq!(range_input_step(Some(" 5 ")), Some(5.0));
        assert_eq!(range_input_step(Some("any")), None);
        assert_eq!(range_input_step(Some("ANY")), None);
        // HTML falls back to the default step for a step that is no positive number.
        for bad in ["0", "-2", "abc", "NaN", "inf"] {
            assert_eq!(range_input_step(Some(bad)), Some(1.0), "{bad}");
        }
    }
}
