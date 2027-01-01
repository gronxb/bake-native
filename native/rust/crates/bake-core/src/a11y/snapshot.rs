//! Applied native a11y computation and full subtree accessibility snapshots.

use super::name::{
    effective_expanded, effective_role, error_message_from, find_node_by_id, is_grid_row,
    label_element_name, labelled_control_from, name_from_children, referenced_from, referenced_text, resolve_labelled_by, root_of,
    undescribed_error,
};
use super::role::{role_name_from_author_only, AxRole, TriState};
use super::text_value::plain_child_text_value;
use super::{
    AppliedA11y, BAKE_A11Y_CHECKABLE, BAKE_A11Y_CHECKED, BAKE_A11Y_CLICKABLE, BAKE_A11Y_DISABLED,
    BAKE_A11Y_EXPANDED, BAKE_A11Y_HAS_EXPANDED, BAKE_A11Y_HEADING, BAKE_A11Y_HIDDEN,
    BAKE_A11Y_MODAL, BAKE_A11Y_SELECTED,
};
use crate::controls::ControlKind;
use crate::node::Node;
use crate::style::Frame;
use crate::style_keys::HANDLER_PRESS;
use crate::tags::Tag;

/// A box with the role `none` hears a press and has no action of its own: it is no element, so its children stay.
/// `find` gives the element with an id.
unsafe fn has_own_press(n: &Node, find: impl FnOnce(&str) -> *const Node) -> bool {
    n.handlers & HANDLER_PRESS != 0
        && !n.a11y.has_role_none()
        && (!super::names_another(n) || labelled_control_from(n, find).is_null())
}

fn control_checked_state(n: &Node) -> Option<bool> {
    n.control.as_ref().and_then(|c| {
        if matches!(
            c.kind,
            ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle
        ) {
            Some(c.checked)
        } else {
            None
        }
    })
}

fn is_clickable_role(role: AxRole) -> bool {
    matches!(
        role,
        AxRole::Button
            | AxRole::Link
            | AxRole::Tab
            | AxRole::MenuItem
            | AxRole::CheckBox
            | AxRole::Radio
            | AxRole::Switch
    )
}

/// Whether `node` takes its name from the text inside it, for the host and in the snapshot.
pub(crate) unsafe fn named_by_content(node: *const Node) -> bool {
    let role = effective_role(node);
    has_own_press(&*node, |id| find_node_by_id(root_of(node), id)) || has_role_named_by_content(node, role)
}

unsafe fn has_role_named_by_content(node: *const Node, role: AxRole) -> bool {
    is_clickable_role(role)
        || matches!(
            role,
            AxRole::Heading
                | AxRole::Option
                | AxRole::Tooltip
                | AxRole::MenuItemCheckBox
                | AxRole::MenuItemRadio
                | AxRole::Cell
                | AxRole::GridCell
                | AxRole::ColumnHeader
        )
        || is_grid_row(node, role)
}

/// A plain `<Text>` whose name is the text on the screen: the host answers with it when it is asked,
/// so a new text needs no new name. `word-break: break-all` and `text-wrap: balance | pretty` put breaks
/// into the shown text that are not in the app's.
pub(crate) fn shown_text_is_name(n: &Node) -> bool {
    n.kind == Tag::Text
        && n.a11y.label.is_none()
        && n.a11y.labelled_by.is_none()
        && n.handlers & HANDLER_PRESS == 0
        && n.computed.inherited.word_break != 1
        && !matches!(n.computed.inherited.text_wrap, 2 | 3)
        && AxRole::is_text(n)
}

pub unsafe fn compute_applied_a11y(node: *const Node) -> AppliedA11y {
    applied_a11y(node, None)
}

/// [`compute_applied_a11y`] with the labels of the page by their `for` and the elements that others name by their id, so
/// that no element searches the page for them.
pub(crate) unsafe fn applied_a11y(node: *const Node, references: Option<&crate::doc::references::References>) -> AppliedA11y {
    if node.is_null() {
        return AppliedA11y::default();
    }
    let n = &*node;
    let find = |id: &str| references.map_or_else(|| find_node_by_id(root_of(node), id), |references| references.first(node, id));
    let role = effective_role(node);
    let heading_level = role.level(n);
    let checked = n
        .a11y
        .checked
        .or_else(|| match n.a11y.pressed {
            Some(TriState::True) => Some(true),
            Some(TriState::False) => Some(false),
            _ => None,
        })
        .or_else(|| control_checked_state(n));
    // A label forwards a press to its control. Exposing it as another button would
    // turn the wrapper into an accessibility leaf and hide the control's checked state.
    let clickable = has_own_press(n, find)
        || is_clickable_role(role);
    let is_heading = role == AxRole::Heading;
    let mut flags = 0u32;
    if n.a11y.hidden || n.computed.is_hidden() {
        flags |= BAKE_A11Y_HIDDEN;
    }
    if n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled) {
        flags |= BAKE_A11Y_DISABLED;
    }
    if let Some(chk) = checked {
        flags |= BAKE_A11Y_CHECKABLE;
        if chk {
            flags |= BAKE_A11Y_CHECKED;
        }
    }
    if n.a11y.selected {
        flags |= BAKE_A11Y_SELECTED;
    }
    if let Some(exp) = effective_expanded(node) {
        flags |= BAKE_A11Y_HAS_EXPANDED;
        if exp {
            flags |= BAKE_A11Y_EXPANDED;
        }
    }
    if n.a11y.modal || n.kind == Tag::Modal {
        flags |= BAKE_A11Y_MODAL;
    }
    if clickable {
        flags |= BAKE_A11Y_CLICKABLE;
    }
    if is_heading {
        flags |= BAKE_A11Y_HEADING;
    }

    let host_answers = n.applied.view_kind == Some(crate::tags::VIEW_KIND_TEXT) && shown_text_is_name(n);
    let label = if let Some(lbl) = n.a11y.label.as_deref() {
        lbl.to_owned()
    } else if host_answers {
        String::new()
    } else {
        let by = referenced_from(n.a11y.labelled_by.as_deref(), find);
        let labels = if by.is_empty() {
            label_element_name(node, references)
        } else {
            String::new()
        };
        if !by.is_empty() {
            by
        } else if !labels.is_empty() {
            labels
        } else if let Some(txt) = n.text_outside_children().filter(|s| !s.trim().is_empty()) {
            crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform).into_owned()
        } else if clickable || has_role_named_by_content(node, role) {
            name_from_children(node)
        } else if role == AxRole::Region {
            n.get_attr("title")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("")
                .to_owned()
        } else {
            String::new()
        }
    };

    let value = n
        .a11y
        .value
        .as_deref()
        .or_else(|| n.control.as_ref().map(|c| c.value.as_str()))
        .unwrap_or("")
        .to_owned();

    let test_id = n
        .a11y
        .test_id
        .as_deref()
        .or(n.id.as_deref())
        .unwrap_or("")
        .to_owned();

    AppliedA11y {
        role: role as u8,
        heading_level,
        flags,
        label,
        value,
        test_id,
        error: error_message_from(node, find),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AxNodeSnapshot {
    pub node_key: u64,
    pub role: AxRole,
    pub label: String,
    pub value: String,
    pub value_text: String,
    pub hint: String,
    pub test_id: String,
    /// The element's own text (`Node::text`: what Chromium shows as its static text child).
    pub text: String,
    pub frame: Frame,
    pub disabled: bool,
    pub focused: bool,
    /// Whether keyboard focus can move to the node ([`crate::events::is_focusable`]: a control,
    /// or any element with a `tabindex` of 0 or more, such as a separator that steps its panels).
    pub focusable: bool,
    pub selected: bool,
    pub modal: bool,
    pub busy: bool,
    pub invalid: bool,
    pub required: bool,
    pub has_popup: Option<String>,
    pub checked: Option<bool>,
    pub checked_mixed: bool,
    pub pressed: Option<TriState>,
    pub expanded: Option<bool>,
    pub heading_level: u8,
    pub live_region: u8,
    pub range_min: Option<f64>,
    pub range_max: Option<f64>,
    pub range_now: Option<f64>,
    pub children: Vec<AxNodeSnapshot>,
}

/// Build an accessibility snapshot for a node subtree in screen coordinates.
pub unsafe fn build_a11y_snapshot(
    node: *const Node,
    origin_x: f32,
    origin_y: f32,
    focused_node: *const Node,
) -> Option<AxNodeSnapshot> {
    if node.is_null() {
        return None;
    }
    let n = &*node;
    if n.computed.is_hidden() || n.a11y.hidden || n.page_box().is_some() || crate::node::is_list_slot_unbound(node) {
        return None;
    }
    let f = n.applied.frame.unwrap_or_default();
    let (lx, ly) = crate::node::list_slot_offset(node);
    let (px, py) = crate::paint_order::passed_scroll(node);
    let abs_frame = Frame {
        x: origin_x + px + f.x + lx + n.presented_transform().tx,
        y: origin_y + py + f.y + ly + n.presented_transform().ty,
        w: f.w,
        h: f.h,
    };
    let role = effective_role(node);
    let heading_level = role.level(n);

    let label = if let Some(lbl) = n.a11y.label.as_deref() {
        lbl.to_owned()
    } else {
        let by = resolve_labelled_by(node);
        let labels = if by.is_empty() {
            label_element_name(node, None)
        } else {
            String::new()
        };
        if !by.is_empty() {
            by
        } else if !labels.is_empty() {
            labels
        } else if !role_name_from_author_only(role) || is_grid_row(node, role) {
            if let Some(txt) = n.text_outside_children().filter(|s| !s.trim().is_empty()) {
                crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform)
                    .into_owned()
            } else if named_by_content(node) {
                name_from_children(node)
            } else {
                String::new()
            }
        } else if role == AxRole::Region {
            n.get_attr("title")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("")
                .to_owned()
        } else {
            String::new()
        }
    };
    let mut value = n
        .a11y
        .value
        .as_deref()
        .or_else(|| n.control.as_ref().map(|c| c.value.as_str()))
        .or_else(|| {
            if role_name_from_author_only(role) {
                n.text_outside_children().filter(|s| !s.trim().is_empty())
            } else {
                None
            }
        })
        .unwrap_or("")
        .to_owned();
    let test_id = n
        .a11y
        .test_id
        .as_deref()
        .or(n.id.as_deref())
        .unwrap_or("")
        .to_owned();

    // A scrolled box's children are where it shows them: their frames move up and left by its
    // scroll offset, as Chromium's AX bounds do. The root's (the page's) scroll is the hosts':
    // they place the page's frames in its scroll view.
    let (child_x, child_y) = if n.parent.is_null() {
        (abs_frame.x, abs_frame.y)
    } else {
        let scroll = n.shown_scroll();
        (abs_frame.x - scroll.0, abs_frame.y - scroll.1)
    };
    let mut children = Vec::new();
    for &c in crate::reading_order::reading_order(n).iter() {
        if let Some(snap) = build_a11y_snapshot(c, child_x, child_y, focused_node) {
            children.push(snap);
        }
    }
    if value.is_empty() && n.a11y.value.is_none() && n.control.is_none() {
        if let Some(child_text) = plain_child_text_value(role, &children) {
            value = child_text;
        }
    }

    let node_key = super::reach::node_key(node);
    let mut hint = n.a11y.hint.as_deref().unwrap_or("").to_owned();
    let described_by = n.a11y.described_by.as_deref().filter(|_| hint.is_empty());
    if described_by.is_some() {
        hint = referenced_text(node, described_by);
    }
    // The error of an invalid field follows its description: macOS and Windows have no other way to get it. Chromium gives
    // a relation instead. What the description names already is not said again.
    let error = undescribed_error(node, described_by);
    if !error.is_empty() {
        if !hint.is_empty() {
            hint.push(' ');
        }
        hint.push_str(&error);
    }
    let is_range_ctrl = n.control.as_ref().is_some_and(|c| {
        matches!(
            c.kind,
            ControlKind::Slider | ControlKind::Progress | ControlKind::Meter
        )
    });
    let range_min = n.a11y.range_min.or_else(|| {
        if is_range_ctrl {
            n.control.as_ref().map(|c| c.min)
        } else {
            None
        }
    });
    let range_max = n.a11y.range_max.or_else(|| {
        if is_range_ctrl {
            n.control.as_ref().map(|c| c.max)
        } else {
            None
        }
    });
    let range_now = n.a11y.range_now.or_else(|| {
        if is_range_ctrl {
            n.control.as_ref().map(|c| c.numeric_value)
        } else {
            None
        }
    });
    let value_text = n.a11y.value_text.as_deref().unwrap_or("").to_owned();
    Some(AxNodeSnapshot {
        node_key,
        role,
        label,
        value,
        value_text,
        hint,
        test_id,
        text: if role == AxRole::Text {
            String::new()
        } else {
            n.text_outside_children().unwrap_or("").to_owned()
        },
        frame: abs_frame,
        disabled: n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled),
        focused: node == focused_node,
        focusable: crate::events::is_focusable(node),
        selected: n.a11y.selected,
        modal: n.a11y.modal || n.kind == Tag::Modal,
        busy: n.a11y.busy,
        invalid: n.a11y.invalid,
        required: n.a11y.required,
        has_popup: n.a11y.has_popup.as_deref().map(|s| s.to_owned()),
        checked: n.a11y.checked.or_else(|| control_checked_state(n)),
        checked_mixed: n.a11y.checked_mixed,
        pressed: n.a11y.pressed,
        expanded: effective_expanded(node),
        heading_level,
        live_region: n.a11y.live_region,
        range_min,
        range_max,
        range_now,
        children,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toggle_buttons_expose_pressed_state_to_native_hosts() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            let button = doc.create_node(Tag::View);
            doc.set_attr(button, "role", Some("button"));
            doc.insert_node(doc.root, button, std::ptr::null_mut());
            let mask = BAKE_A11Y_CHECKABLE | BAKE_A11Y_CHECKED;
            for (pressed, expected) in [
                (Some("true"), mask),
                (Some("false"), BAKE_A11Y_CHECKABLE),
                (None, 0),
            ] {
                doc.set_attr(button, "aria-pressed", pressed);
                assert_eq!(compute_applied_a11y(button).flags & mask, expected);
            }
        }
    }

    #[test]
    fn a_pressable_text_with_nested_text_keeps_its_own_action() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            let text = doc.create_node(Tag::Text);
            let run = doc.create_node(Tag::Text);
            doc.set_text(run, "Details");
            doc.set_handlers(text, HANDLER_PRESS);
            doc.insert_node(text, run, std::ptr::null_mut());
            doc.insert_node(doc.root, text, std::ptr::null_mut());
            assert_ne!(compute_applied_a11y(text).flags & BAKE_A11Y_CLICKABLE, 0);
        }
    }

    #[test]
    fn pressing_a_label_does_not_turn_it_into_a_button_that_hides_its_checkbox() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            let label = doc.create_node(Tag::Text);
            doc.set_handlers(label, HANDLER_PRESS);
            doc.insert_node(doc.root, label, std::ptr::null_mut());
            let button = doc.create_node(Tag::View);
            doc.set_handlers(button, HANDLER_PRESS);
            doc.set_attr(button, "role", Some("checkbox"));
            doc.insert_node(label, button, std::ptr::null_mut());
            let caption = doc.create_node(Tag::Text);
            doc.set_text(caption, "Accept terms");
            doc.insert_node(label, caption, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            assert_eq!(compute_applied_a11y(label).flags & BAKE_A11Y_CLICKABLE, 0);
            let control = compute_applied_a11y(button);
            assert_ne!(control.flags & BAKE_A11Y_CLICKABLE, 0);
            assert_eq!(control.label, "Accept terms");
        }
    }

    #[test]
    fn label_accessible_name_applies_css_text_transform() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            doc.load_stylesheet(".cap { text-transform: capitalize; }");
            let label = doc.create_node(crate::tags::Tag::Text);
            doc.set_handlers(label, HANDLER_PRESS);
            doc.set_class_list(label, "cap");
            doc.insert_node(doc.root, label, std::ptr::null_mut());

            let radio = doc.create_node(crate::tags::Tag::View);
            doc.set_handlers(radio, HANDLER_PRESS);
            doc.set_attr(radio, "role", Some("radio"));
            doc.insert_node(label, radio, std::ptr::null_mut());

            let txt = doc.create_node(crate::tags::Tag::Text);
            doc.set_text(txt, "comfortable");
            doc.insert_node(label, txt, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let a11y = compute_applied_a11y(radio);
            assert_eq!(a11y.label, "Comfortable");
        }
    }

    #[test]
    fn aria_labelledby_reads_aria_hidden_target_and_heading_reads_button_child() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            // 1. aria-labelledby referencing an aria-hidden="true" heading (cmdk CommandGroup pattern)
            let hidden_head = doc.create_node(crate::tags::Tag::View);
            doc.set_attr(hidden_head, "id", Some("grp-heading"));
            doc.set_attr(hidden_head, "aria-hidden", Some("true"));
            doc.set_text(hidden_head, "Suggestions");
            doc.insert_node(doc.root, hidden_head, std::ptr::null_mut());

            let grp = doc.create_node(crate::tags::Tag::View);
            doc.set_attr(grp, "role", Some("group"));
            doc.set_attr(grp, "aria-labelledby", Some("grp-heading"));
            doc.insert_node(doc.root, grp, std::ptr::null_mut());

            // 2. <h3> with empty own text wrapping a <button> (Radix AccordionHeader pattern)
            let h3 = doc.create_node(crate::tags::Tag::Text);
            doc.set_attr(h3, "role", Some("heading"));
            doc.set_attr(h3, "aria-level", Some("3"));
            doc.set_text(h3, "");
            doc.insert_node(doc.root, h3, std::ptr::null_mut());

            let btn = doc.create_node(crate::tags::Tag::View);
            doc.set_attr(btn, "role", Some("button"));
            let txt = doc.create_node(crate::tags::Tag::Text);
            doc.set_text(txt, "What are your shipping options?");
            doc.insert_node(btn, txt, std::ptr::null_mut());
            doc.insert_node(h3, btn, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let grp_snap = build_a11y_snapshot(grp, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(
                grp_snap.label, "Suggestions",
                "aria-labelledby must read aria-hidden target"
            );
            let h3_snap = build_a11y_snapshot(h3, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(
                h3_snap.label, "What are your shipping options?",
                "heading with empty own text must read descendant button"
            );

            // 3. role="gridcell" computes accessible name from contents (Calendar day cell)
            let cell = doc.create_node(crate::tags::Tag::View);
            doc.set_attr(cell, "role", Some("gridcell"));
            let cell_btn = doc.create_node(crate::tags::Tag::View);
            doc.set_attr(cell_btn, "role", Some("button"));
            doc.set_attr(cell_btn, "aria-label", Some("Saturday, December 12th, 2026"));
            doc.insert_node(cell, cell_btn, std::ptr::null_mut());
            doc.insert_node(doc.root, cell, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let cell_snap = build_a11y_snapshot(cell, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(
                cell_snap.label, "Saturday, December 12th, 2026",
                "gridcell must derive name from contents"
            );
        }
    }

    #[test]
    fn a11y_snapshot_includes_css_transform_translation() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            doc.load_stylesheet(
                ".track { position: relative; width: 200px; height: 20px; }
                 .wrap { position: absolute; left: 75%; top: 0; width: 12px; height: 12px; transform: translateX(-75%); }
                 .thumb { width: 12px; height: 12px; }",
            );
            let track = doc.create_node(crate::tags::Tag::View);
            doc.set_class_list(track, "track");
            doc.insert_node(doc.root, track, std::ptr::null_mut());

            let wrap = doc.create_node(crate::tags::Tag::Text);
            doc.set_class_list(wrap, "wrap");
            doc.insert_node(track, wrap, std::ptr::null_mut());

            let thumb = doc.create_node(crate::tags::Tag::Text);
            doc.set_class_list(thumb, "thumb");
            doc.set_attr(thumb, "role", Some("slider"));
            doc.set_attr(thumb, "aria-label", Some("Maximum"));
            doc.insert_node(wrap, thumb, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let snap = build_a11y_snapshot(doc.root, 0.0, 0.0, std::ptr::null()).unwrap();
            let track_snap = &snap.children[0];
            let slider = &track_snap.children[0].children[0];
            assert_eq!(slider.label, "Maximum");
            // left: 75% of 200px = 150px; translateX(-75% of 12px) = -9px -> track.x + 141px.
            let expected_x = track_snap.frame.x + 141.0;
            assert!(
                (slider.frame.x - expected_x).abs() < 0.01,
                "expected x={expected_x}, got {}",
                slider.frame.x
            );
            assert!((slider.frame.w - 12.0).abs() < 0.01);
        }
    }

    #[test]
    fn compute_applied_a11y_handles_null_pointer_and_trivial_check() {
        unsafe {
            let applied = compute_applied_a11y(std::ptr::null());
            assert!(applied.is_trivial());
            assert!(build_a11y_snapshot(std::ptr::null(), 0.0, 0.0, std::ptr::null()).is_none());
        }
    }

    #[test]
    fn text_only_author_named_containers_populate_value_from_child_text() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            // Dynamic Octane / React JSX: <div role="status"> with child Tag::Text matches own text.
            let status = doc.create_node(Tag::View);
            doc.set_attr(status, "role", Some("status"));
            let status_txt = doc.create_node(Tag::Text);
            doc.set_text(status_txt, "Ready");
            doc.insert_node(status, status_txt, std::ptr::null_mut());
            doc.insert_node(doc.root, status, std::ptr::null_mut());

            // Static own text on <div role="status"> for 1:1 parity check.
            let static_status = doc.create_node(Tag::View);
            doc.set_attr(static_status, "role", Some("status"));
            doc.set_text(static_status, "Ready");
            doc.insert_node(doc.root, static_status, std::ptr::null_mut());

            // alert, log, note, and paragraph with child Tag::Text and nested <span> wrappers.
            let alert = doc.create_node(Tag::View);
            doc.set_attr(alert, "role", Some("alert"));
            let alert_span = doc.create_node(Tag::Text);
            let alert_txt = doc.create_node(Tag::Text);
            doc.set_text(alert_txt, "Connection lost");
            doc.insert_node(alert_span, alert_txt, std::ptr::null_mut());
            doc.insert_node(alert, alert_span, std::ptr::null_mut());
            doc.insert_node(doc.root, alert, std::ptr::null_mut());

            let log = doc.create_node(Tag::View);
            doc.set_attr(log, "role", Some("log"));
            let log_span1 = doc.create_node(Tag::Text);
            doc.set_text(log_span1, "Step 1");
            let log_span2 = doc.create_node(Tag::Text);
            let log_txt2 = doc.create_node(Tag::Text);
            doc.set_text(log_txt2, "of 3");
            doc.insert_node(log_span2, log_txt2, std::ptr::null_mut());
            doc.insert_node(log, log_span1, std::ptr::null_mut());
            doc.insert_node(log, log_span2, std::ptr::null_mut());
            doc.insert_node(doc.root, log, std::ptr::null_mut());

            let paragraph = doc.create_node(Tag::Text);
            doc.set_attr(paragraph, "role", Some("paragraph"));
            let p_span = doc.create_node(Tag::Text);
            let p_txt = doc.create_node(Tag::Text);
            doc.set_text(p_txt, "Sprint 08");
            doc.insert_node(p_span, p_txt, std::ptr::null_mut());
            doc.insert_node(paragraph, p_span, std::ptr::null_mut());
            doc.insert_node(doc.root, paragraph, std::ptr::null_mut());

            let note = doc.create_node(Tag::View);
            doc.set_attr(note, "role", Some("note"));
            let note_txt = doc.create_node(Tag::Text);
            doc.set_text(note_txt, "Saved locally");
            doc.insert_node(note, note_txt, std::ptr::null_mut());
            doc.insert_node(doc.root, note, std::ptr::null_mut());

            doc.commit(200.0, 200.0);

            let status_snap = build_a11y_snapshot(status, 0.0, 0.0, std::ptr::null()).unwrap();
            let static_snap =
                build_a11y_snapshot(static_status, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(status_snap.label, "");
            assert_eq!(status_snap.value, "Ready");
            assert_eq!(status_snap.label, static_snap.label);
            assert_eq!(status_snap.value, static_snap.value);

            let alert_snap = build_a11y_snapshot(alert, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(alert_snap.label, "");
            assert_eq!(alert_snap.value, "Connection lost");

            let log_snap = build_a11y_snapshot(log, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(log_snap.label, "");
            assert_eq!(log_snap.value, "Step 1 of 3");

            let p_snap = build_a11y_snapshot(paragraph, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(p_snap.role, AxRole::Paragraph);
            assert_eq!(p_snap.label, "");
            assert_eq!(p_snap.value, "Sprint 08");

            let note_snap = build_a11y_snapshot(note, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(note_snap.label, "");
            assert_eq!(note_snap.value, "Saved locally");
        }
    }

    #[test]
    fn text_only_author_named_containers_do_not_flatten_interactive_or_override_explicit_attrs() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            // Interactive <button> child inside role="status" must NOT be flattened into value.
            let status_with_btn = doc.create_node(Tag::View);
            doc.set_attr(status_with_btn, "role", Some("status"));
            let saved_txt = doc.create_node(Tag::Text);
            doc.set_text(saved_txt, "Saved");
            let undo_btn = doc.create_node(Tag::View);
            doc.set_attr(undo_btn, "role", Some("button"));
            let undo_txt = doc.create_node(Tag::Text);
            doc.set_text(undo_txt, "Undo");
            doc.insert_node(undo_btn, undo_txt, std::ptr::null_mut());
            doc.insert_node(status_with_btn, saved_txt, std::ptr::null_mut());
            doc.insert_node(status_with_btn, undo_btn, std::ptr::null_mut());
            doc.insert_node(doc.root, status_with_btn, std::ptr::null_mut());

            // Explicit aria-label and explicit aria-valuetext must be preserved.
            let labeled = doc.create_node(Tag::View);
            doc.set_attr(labeled, "role", Some("status"));
            doc.set_attr(labeled, "aria-label", Some("Progress"));
            let labeled_txt = doc.create_node(Tag::Text);
            doc.set_text(labeled_txt, "2 of 4 shipped");
            doc.insert_node(labeled, labeled_txt, std::ptr::null_mut());
            doc.insert_node(doc.root, labeled, std::ptr::null_mut());

            let explicit_val = doc.create_node(Tag::View);
            doc.set_attr(explicit_val, "role", Some("status"));
            doc.set_attr(explicit_val, "aria-valuetext", Some("Custom value"));
            let ev_txt = doc.create_node(Tag::Text);
            doc.set_text(ev_txt, "Ignored child");
            doc.insert_node(explicit_val, ev_txt, std::ptr::null_mut());
            doc.insert_node(doc.root, explicit_val, std::ptr::null_mut());

            doc.commit(200.0, 200.0);

            let btn_snap =
                build_a11y_snapshot(status_with_btn, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(btn_snap.label, "");
            assert_eq!(btn_snap.value, "");

            let labeled_snap = build_a11y_snapshot(labeled, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(labeled_snap.label, "Progress");
            assert_eq!(labeled_snap.value, "2 of 4 shipped");

            let ev_snap = build_a11y_snapshot(explicit_val, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(ev_snap.value, "Custom value");
            assert_eq!(ev_snap.value_text, "Custom value");
        }
    }

    /// The element of the native control, and the box that `Slider` draws with CSS on desktop.
    #[test]
    fn aria_hidden_takes_a_slider_out_of_the_tree() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            for tag in [crate::tags::Tag::Slider, crate::tags::Tag::View] {
                let slider = doc.create_node(tag);
                doc.set_attr(slider, "role", Some("slider"));
                doc.set_attr(slider, "aria-label", Some("Volume"));
                doc.insert_node(doc.root, slider, std::ptr::null_mut());
                for (value, hidden) in [(None, false), (Some("true"), true), (Some("false"), false)] {
                    doc.set_attr(slider, "aria-hidden", value);
                    doc.commit(200.0, 200.0);
                    assert_eq!(compute_applied_a11y(slider).flags & BAKE_A11Y_HIDDEN != 0, hidden);
                    assert_eq!(build_a11y_snapshot(slider, 0.0, 0.0, std::ptr::null()).is_none(), hidden);
                }
            }
        }
    }
}
