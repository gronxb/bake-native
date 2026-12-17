//! Applied native a11y computation and full subtree accessibility snapshots.

use super::name::{
    collect_descendant_text, effective_expanded, effective_role, error_message_text, find_node_by_id,
    is_grid_row,
    label_element_name, resolve_labelled_by, root_of,
};
use super::role::{heading_level_for_tag, role_name_from_author_only, AxRole, TriState};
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

fn resolve_heading_level(n: &Node) -> u8 {
    if n.a11y.heading_level > 0 {
        n.a11y.heading_level
    } else {
        heading_level_for_tag(n.kind)
    }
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

fn is_snapshot_content_named_role(role: AxRole) -> bool {
    matches!(
        role,
        AxRole::Button
            | AxRole::Link
            | AxRole::Tab
            | AxRole::MenuItem
            | AxRole::MenuItemCheckBox
            | AxRole::MenuItemRadio
            | AxRole::CheckBox
            | AxRole::Radio
            | AxRole::Switch
            | AxRole::Heading
            | AxRole::Option
            | AxRole::Tooltip
            | AxRole::Cell
            | AxRole::GridCell
            | AxRole::ColumnHeader
    )
}

pub unsafe fn compute_applied_a11y(node: *const Node) -> AppliedA11y {
    if node.is_null() {
        return AppliedA11y::default();
    }
    let n = &*node;
    let role = effective_role(node);
    let heading_level = resolve_heading_level(n);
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
    let clickable = (n.kind != Tag::Label && (n.handlers & HANDLER_PRESS) != 0)
        || is_clickable_role(role);
    let is_heading = role == AxRole::Heading || heading_level > 0;
    let mut flags = 0u32;
    if n.a11y.hidden || n.computed.is_hidden() || n.generated == Some(crate::node::GeneratedKind::Marker) {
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
    if n.a11y.modal || matches!(n.kind, Tag::Modal | Tag::Dialog) {
        flags |= BAKE_A11Y_MODAL;
    }
    if clickable {
        flags |= BAKE_A11Y_CLICKABLE;
    }
    if is_heading {
        flags |= BAKE_A11Y_HEADING;
    }

    let label = if let Some(lbl) = n.a11y.label.as_deref() {
        lbl.to_owned()
    } else {
        let by = resolve_labelled_by(node);
        let labels = if by.is_empty() {
            label_element_name(node)
        } else {
            String::new()
        };
        if !by.is_empty() {
            by
        } else if !labels.is_empty() {
            labels
        } else if let Some(txt) = n.text.as_deref().filter(|s| !s.trim().is_empty()) {
            crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform).into_owned()
        } else if clickable
            || is_heading
            || matches!(role, AxRole::Cell | AxRole::GridCell | AxRole::ColumnHeader)
            || is_grid_row(node, role)
        {
            let mut buf = String::new();
            for &c in &n.children {
                collect_descendant_text(c, &mut buf);
            }
            buf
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
        error: error_message_text(node),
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
    if n.computed.is_hidden() || n.a11y.hidden || crate::node::is_list_slot_unbound(node) {
        return None;
    }
    let f = n.applied.frame.unwrap_or_default();
    let (lx, ly) = crate::node::list_slot_offset(node);
    let abs_frame = Frame {
        x: origin_x + f.x + lx + n.computed.transform.tx,
        y: origin_y + f.y + ly + n.computed.transform.ty,
        w: f.w,
        h: f.h,
    };
    let role = effective_role(node);
    let heading_level = resolve_heading_level(n);

    let label = if let Some(lbl) = n.a11y.label.as_deref() {
        lbl.to_owned()
    } else {
        let by = resolve_labelled_by(node);
        let labels = if by.is_empty() {
            label_element_name(node)
        } else {
            String::new()
        };
        if !by.is_empty() {
            by
        } else if !labels.is_empty() {
            labels
        } else if !role_name_from_author_only(role) || is_grid_row(node, role) {
            if let Some(txt) = n.text.as_deref().filter(|s| !s.trim().is_empty()) {
                crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform)
                    .into_owned()
            } else if (n.kind != Tag::Label && (n.handlers & HANDLER_PRESS) != 0)
                || is_snapshot_content_named_role(role)
                || is_grid_row(node, role)
            {
                let mut buf = String::new();
                for &c in &n.children {
                    collect_descendant_text(c, &mut buf);
                }
                buf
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
    let value = n
        .a11y
        .value
        .as_deref()
        .or_else(|| n.control.as_ref().map(|c| c.value.as_str()))
        .or_else(|| {
            if role_name_from_author_only(role) {
                n.text.as_deref()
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
        (abs_frame.x - n.scroll_x, abs_frame.y - n.scroll_y)
    };
    let mut children = Vec::new();
    for &c in &n.children {
        if (*c).is_generated() {
            continue;
        }
        if let Some(snap) = build_a11y_snapshot(c, child_x, child_y, focused_node) {
            children.push(snap);
        }
    }

    let node_key = (node as usize as u64) & 0x0000_FFFF_FFFF_FFFF;
    let mut hint = n.a11y.hint.as_deref().unwrap_or("").to_owned();
    if hint.is_empty() {
        if let Some(ids) = n.a11y.described_by.as_deref() {
            let root_ptr = root_of(node);
            for id in ids.split_whitespace() {
                let target = find_node_by_id(root_ptr, id);
                if !target.is_null() {
                    collect_descendant_text(target, &mut hint);
                }
            }
        }
    }
    // An invalid field's error is part of its description, after any other (Chromium).
    let error = error_message_text(node);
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
            n.text.as_deref().unwrap_or("").to_owned()
        },
        frame: abs_frame,
        disabled: n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled),
        focused: node == focused_node,
        focusable: crate::events::is_focusable(node),
        selected: n.a11y.selected,
        modal: n.a11y.modal || matches!(n.kind, Tag::Modal | Tag::Dialog),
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
            let mut doc = crate::doc::Doc::new(
                crate::doc::HostCallbacks::default(),
                std::ptr::null_mut(),
            );
            let button = doc.create_node(Tag::Button);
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
    fn pressing_a_label_does_not_turn_it_into_a_button_that_hides_its_checkbox() {
        unsafe {
            let mut doc = crate::doc::Doc::new(
                crate::doc::HostCallbacks::default(),
                std::ptr::null_mut(),
            );
            let label = doc.create_node(Tag::Label);
            doc.set_handlers(label, HANDLER_PRESS);
            doc.insert_node(doc.root, label, std::ptr::null_mut());
            let button = doc.create_node(Tag::Button);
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
            let mut doc = crate::doc::Doc::new(
                crate::doc::HostCallbacks::default(),
                std::ptr::null_mut(),
            );
            doc.load_stylesheet(".cap { text-transform: capitalize; }");
            let label = doc.create_node(crate::tags::Tag::Label);
            doc.set_class_list(label, "cap");
            doc.insert_node(doc.root, label, std::ptr::null_mut());

            let radio = doc.create_node(crate::tags::Tag::Button);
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
            let mut doc = crate::doc::Doc::new(
                crate::doc::HostCallbacks::default(),
                std::ptr::null_mut(),
            );
            // 1. aria-labelledby referencing an aria-hidden="true" heading (cmdk CommandGroup pattern)
            let hidden_head = doc.create_node(crate::tags::Tag::Div);
            doc.set_attr(hidden_head, "id", Some("grp-heading"));
            doc.set_attr(hidden_head, "aria-hidden", Some("true"));
            doc.set_text(hidden_head, "Suggestions");
            doc.insert_node(doc.root, hidden_head, std::ptr::null_mut());

            let grp = doc.create_node(crate::tags::Tag::Div);
            doc.set_attr(grp, "role", Some("group"));
            doc.set_attr(grp, "aria-labelledby", Some("grp-heading"));
            doc.insert_node(doc.root, grp, std::ptr::null_mut());

            // 2. <h3> with empty own text wrapping a <button> (Radix AccordionHeader pattern)
            let h3 = doc.create_node(crate::tags::Tag::H3);
            doc.set_text(h3, "");
            doc.insert_node(doc.root, h3, std::ptr::null_mut());

            let btn = doc.create_node(crate::tags::Tag::Button);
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
            let cell = doc.create_node(crate::tags::Tag::Div);
            doc.set_attr(cell, "role", Some("gridcell"));
            let cell_btn = doc.create_node(crate::tags::Tag::Button);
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
            let mut doc = crate::doc::Doc::new(
                crate::doc::HostCallbacks::default(),
                std::ptr::null_mut(),
            );
            doc.load_stylesheet(
                ".track { position: relative; width: 200px; height: 20px; }
                 .wrap { position: absolute; left: 75%; top: 0; width: 12px; height: 12px; transform: translateX(-75%); }
                 .thumb { width: 12px; height: 12px; }",
            );
            let track = doc.create_node(crate::tags::Tag::Div);
            doc.set_class_list(track, "track");
            doc.insert_node(doc.root, track, std::ptr::null_mut());

            let wrap = doc.create_node(crate::tags::Tag::Span);
            doc.set_class_list(wrap, "wrap");
            doc.insert_node(track, wrap, std::ptr::null_mut());

            let thumb = doc.create_node(crate::tags::Tag::Span);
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
}
