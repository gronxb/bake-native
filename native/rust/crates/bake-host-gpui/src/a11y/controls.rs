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

/// What a `<select>` tells assistive technology its value is: the label of the option it shows,
/// the first one's while none is chosen (a select always shows one), as a browser reports it.
/// `None` for a select whose options the host does not know.
pub fn select_shown_label(node: &bake_core::node::Node, value: &str) -> Option<String> {
    let payload = node.custom.as_ref()?.payload.as_deref()?;
    let options = bake_core::controls::SelectOptions::parse(payload)?;
    (!options.options.is_empty()).then(|| options.selected_label(value).to_owned())
}

/// The labels of a select's options, in order.
pub fn select_option_labels(node: &bake_core::node::Node) -> Vec<String> {
    node.custom
        .as_ref()
        .and_then(|c| c.payload.as_deref())
        .and_then(bake_core::controls::SelectOptions::parse)
        .map(|o| o.options.into_iter().map(|(_, label)| label).collect())
        .unwrap_or_default()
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

    #[test]
    fn a_select_reports_the_label_of_the_option_it_shows() {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(400.0, 800.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var size = __bn.create({select});
            __bn.attr(size, "aria-label", "Size");
            __bn.customPayload(size, JSON.stringify({{ options: [{{ value: "s", label: "Small" }}, {{ value: "m", label: "Medium" }}] }}));
            __bn.insert(root, size, null);
            globalThis.__bnDispatch = function() {{ return 1; }};
            __bn.commit();
            "#,
            select = Tag::Select as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_select.js")
            .expect("eval");
        host.build_scene(400.0, 800.0, 1.0);
        let value = |host: &crate::host::BakeDesktopHost| {
            host.a11y_tree()
                .expect("a tree")
                .find_by_role("combobox", Some("Size"))[0]
                .value
                .clone()
        };
        // Nothing chosen: it shows its first option.
        assert_eq!(value(&host), "Small");
        let key = host
            .a11y_tree()
            .unwrap()
            .find_by_role("combobox", Some("Size"))[0]
            .node_key;
        assert!(host.a11y_perform_action(key, "setValue", Some("m")));
        assert_eq!(value(&host), "Medium");
    }
}
