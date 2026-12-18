//! Pure accessible text-value extraction for text-only author-named containers.
//!
//! Roles like `status`, `alert`, `log`, `paragraph`, and `note` derive their accessible name from
//! author attributes only (`aria-label` / `aria-labelledby`), while desktop bridges expose their
//! displayed text via `AxNodeSnapshot::value`. When that text lives in child text nodes (React JSX
//! or dynamic Octane expressions) rather than `Node::text`, this module extracts it without
//! flattening interactive or semantically distinct descendants.

use super::role::AxRole;
use super::snapshot::AxNodeSnapshot;

pub(super) fn is_text_value_author_named_role(role: AxRole) -> bool {
    matches!(
        role,
        AxRole::Status | AxRole::Alert | AxRole::Log | AxRole::Paragraph | AxRole::Note
    )
}

fn has_interactive_or_live_state(snap: &AxNodeSnapshot) -> bool {
    snap.disabled
        || snap.focused
        || snap.focusable
        || snap.selected
        || snap.modal
        || snap.busy
        || snap.invalid
        || snap.required
        || snap.has_popup.is_some()
        || snap.checked.is_some()
        || snap.checked_mixed
        || snap.pressed.is_some()
        || snap.expanded.is_some()
        || snap.live_region != 0
        || snap.range_min.is_some()
        || snap.range_max.is_some()
        || snap.range_now.is_some()
}

fn collect_plain_text_snapshot(snap: &AxNodeSnapshot, out: &mut String) -> bool {
    if has_interactive_or_live_state(snap) {
        return false;
    }
    match snap.role {
        AxRole::Text => {
            if !snap.hint.is_empty() || !snap.value_text.is_empty() {
                return false;
            }
            let text = if !snap.label.trim().is_empty() {
                snap.label.trim()
            } else {
                snap.value.trim()
            };
            if !text.is_empty() {
                if !out.is_empty() {
                    out.push(' ');
                }
                out.push_str(text);
            }
            snap.children
                .iter()
                .all(|c| collect_plain_text_snapshot(c, out))
        }
        AxRole::Generic => {
            if !snap.test_id.is_empty()
                || !snap.label.is_empty()
                || !snap.value.is_empty()
                || !snap.hint.is_empty()
                || !snap.value_text.is_empty()
            {
                return false;
            }
            snap.children
                .iter()
                .all(|c| collect_plain_text_snapshot(c, out))
        }
        _ => false,
    }
}

/// For text-only author-named containers (`status`, `alert`, `log`, `paragraph`, `note`), join
/// descendant text when every descendant is plain text or an anonymous non-interactive `generic`
/// wrapper, leaving containers with interactive or non-text children untouched.
pub(super) fn plain_child_text_value(role: AxRole, children: &[AxNodeSnapshot]) -> Option<String> {
    if !is_text_value_author_named_role(role) || children.is_empty() {
        return None;
    }
    let mut out = String::new();
    for child in children {
        if !collect_plain_text_snapshot(child, &mut out) {
            return None;
        }
    }
    if out.is_empty() { None } else { Some(out) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::Frame;

    fn snap(role: AxRole) -> AxNodeSnapshot {
        AxNodeSnapshot {
            node_key: 1,
            role,
            label: String::new(),
            value: String::new(),
            value_text: String::new(),
            hint: String::new(),
            test_id: String::new(),
            text: String::new(),
            frame: Frame::default(),
            disabled: false,
            focused: false,
            focusable: false,
            selected: false,
            modal: false,
            busy: false,
            invalid: false,
            required: false,
            has_popup: None,
            checked: None,
            checked_mixed: false,
            pressed: None,
            expanded: None,
            heading_level: 0,
            live_region: 0,
            range_min: None,
            range_max: None,
            range_now: None,
            children: Vec::new(),
        }
    }

    fn text_snap(label: &str) -> AxNodeSnapshot {
        let mut s = snap(AxRole::Text);
        s.label = label.into();
        s
    }

    #[test]
    fn joins_plain_text_and_nested_anonymous_generic_wrappers() {
        let mut wrapper = snap(AxRole::Generic);
        wrapper.children.push(text_snap("  of 3 "));
        let children = vec![text_snap(" Step 1 "), wrapper];
        for role in [
            AxRole::Status,
            AxRole::Alert,
            AxRole::Log,
            AxRole::Paragraph,
            AxRole::Note,
        ] {
            assert_eq!(
                plain_child_text_value(role, &children).as_deref(),
                Some("Step 1 of 3")
            );
        }
        assert_eq!(plain_child_text_value(AxRole::Region, &children), None);
        assert_eq!(plain_child_text_value(AxRole::Status, &[text_snap("   ")]), None);
    }

    #[test]
    fn rejects_interactive_or_semantically_marked_descendants() {
        let mut btn = snap(AxRole::Button);
        btn.label = "Undo".into();
        assert_eq!(
            plain_child_text_value(AxRole::Status, &[text_snap("Saved"), btn]),
            None
        );

        let mut test_id_generic = snap(AxRole::Generic);
        test_id_generic.test_id = "inner".into();
        test_id_generic.children.push(text_snap("Ready"));
        assert_eq!(
            plain_child_text_value(AxRole::Status, &[test_id_generic]),
            None
        );

        let mut labeled_generic = snap(AxRole::Generic);
        labeled_generic.label = "Badge".into();
        assert_eq!(
            plain_child_text_value(AxRole::Status, &[labeled_generic]),
            None
        );

        let mut focusable_generic = snap(AxRole::Generic);
        focusable_generic.focusable = true;
        focusable_generic.children.push(text_snap("Ready"));
        assert_eq!(
            plain_child_text_value(AxRole::Status, &[focusable_generic]),
            None
        );

        let mut expanded_generic = snap(AxRole::Generic);
        expanded_generic.expanded = Some(false);
        expanded_generic.children.push(text_snap("Details"));
        assert_eq!(
            plain_child_text_value(AxRole::Status, &[expanded_generic]),
            None
        );
    }
}
