//! Doc::commit owns the focus paint and host notification in doc/commit.rs.
//!
//!     doc.show_modal(modal)  // next commit paints the first visible control
//!     doc.hide_overlay(modal) // next commit restores the opener and clears the control
//!     doc.focus_node(b, false) // next commit paints b and clears a
//!
//! For every commit changing focus, both live endpoints must be clean on return,
//! with the computed and host colors dictated by :focus. Both patches and the
//! focus handoff must precede commit end. A mounted direct command is synchronous
//! (Android batch contract). Commit-driven focus needs the newly attached views.
//! The stylesheet supplies the expected colors and widths independently of the
//! resolver. Removed endpoints have no host view to patch.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, overlay::CloseAction, tags::Tag};
use bake_host::{FocusChange, HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WHITE: u32 = 0xffffffff;
const GREEN: u32 = 0xff42e58b;

unsafe fn button(doc: &mut MockDoc, parent: *mut Node) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, "action");
    doc.set_attr(node, "tabindex", Some("0"));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn page(layout: bool) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(
        ".action { width: 40px; height: 20px; background-color: white }
         .action:focus { background-color: #42e58b }
         .hidden { display: none }",
    );
    if layout {
        doc.load_stylesheet(".action:focus { width: 70px }");
    }
    let root = doc.root;
    let opener = button(&mut doc, root);
    doc.commit(320., 400.);
    doc.focus_node(opener, false);
    doc.commit(320., 400.);
    doc.host.calls.clear();
    (doc, opener)
}

unsafe fn modal(doc: &mut MockDoc, explicit: bool) -> (*mut Node, *mut Node) {
    let modal = doc.create_node(Tag::Modal);
    if explicit {
        doc.set_attr(modal, "data-bake-level", Some("1"));
        doc.set_attr(modal, "aria-modal", Some("true"));
    }
    doc.insert_node(doc.root, modal, null_mut());
    let hidden = button(doc, modal);
    doc.set_class_list(hidden, "hidden");
    (modal, button(doc, modal))
}

unsafe fn id(node: *mut Node) -> MockViewId {
    MockViewId((*node).view as usize)
}

unsafe fn check(doc: &MockDoc, old: *mut Node, new: *mut Node, layout: bool, direct: bool) {
    assert_eq!(doc.input.focused, new);
    let calls = &doc.host.calls;
    let mut focus = Vec::new();
    for (node, focused) in [(old, false), (new, true)] {
        if node.is_null() {
            continue;
        }
        let view = id(node);
        let expected = if focused { GREEN } else { WHITE };
        assert_eq!((*node).dirty, 0, "dirty endpoint, focused={focused}");
        assert_eq!(
            (*node).computed.background_color,
            expected,
            "focused={focused}"
        );
        assert_eq!(
            doc.host.views[&view].frame.unwrap().w,
            if layout && focused { 70. } else { 40. }
        );
        let colors: Vec<_> = calls
            .iter()
            .filter_map(|call| match call {
                HostCall::SetVisual { view: v, visual } if *v == view => Some(visual.bg_argb),
                _ => None,
            })
            .collect();
        assert_eq!(colors, [expected], "one patch, focused={focused}");
        let focused = if focused { FocusChange::Focus } else { FocusChange::Blur };
        focus.push(HostCall::SetFocus { view, focused });
    }
    assert_eq!(calls.last(), Some(&HostCall::OnCommitEnd));
    assert_eq!(
        calls
            .iter()
            .filter(|c| matches!(c, HostCall::OnCommitEnd))
            .count(),
        1
    );
    assert_eq!(
        calls
            .iter()
            .filter(|c| matches!(c, HostCall::SetFocus { .. }))
            .count(),
        focus.len()
    );
    if direct {
        assert!(calls.starts_with(&focus));
    } else {
        assert!(calls[..calls.len() - 1].ends_with(&focus));
    }
}

#[test]
fn auto_focus_after_resolving_visibility_before_first_paint() {
    unsafe {
        for layout in [false, true] {
            for explicit in [true, false] {
                let (mut doc, opener) = page(layout);
                let (modal, action) = modal(&mut doc, explicit);
                doc.show_modal(modal);
                doc.commit(320., 400.);
                check(&doc, opener, action, layout, false);
            }
        }
    }
}

#[test]
fn restore_repaints_the_previous_target_too() {
    unsafe {
        for layout in [false, true] {
            for explicit in [true, false] {
                let (mut doc, opener) = page(layout);
                let (modal, action) = modal(&mut doc, explicit);
                doc.show_modal_from(modal, opener);
                doc.commit(320., 400.);
                // Establish the starting paint independently of auto-focus.
                doc.focus_node(action, false);
                doc.commit(320., 400.);
                assert_eq!((*action).computed.background_color, GREEN);
                doc.host.calls.clear();
                if explicit {
                    doc.hide_overlay(modal);
                } else {
                    assert!(matches!(
                        doc.request_close(),
                        CloseAction::DismissNode { .. }
                    ));
                }
                doc.commit(320., 400.);
                check(&doc, action, opener, layout, false);
            }
        }
    }
}

#[test]
fn restore_repaints_focus_outside_the_closing_modal() {
    unsafe {
        let (mut doc, opener) = page(false);
        let root = doc.root;
        let outside = button(&mut doc, root);
        let (modal, _) = modal(&mut doc, true);
        doc.show_modal_from(modal, opener);
        doc.commit(320., 400.);

        // Closing the modal invalidates its subtree, but not this sibling.
        doc.focus_node(outside, false);
        doc.commit(320., 400.);
        assert_eq!((*outside).computed.background_color, GREEN);
        doc.host.calls.clear();

        doc.hide_overlay(modal);
        doc.commit(320., 400.);
        check(&doc, outside, opener, false, false);
    }
}

#[test]
fn direct_focus_and_blur_paint_in_the_next_commit() {
    unsafe {
        for layout in [false, true] {
            let (mut doc, first) = page(layout);
            let root = doc.root;
            let second = button(&mut doc, root);
            doc.commit(320., 400.);
            doc.host.calls.clear();
            doc.focus_node(second, false);
            doc.commit(320., 400.);
            check(&doc, first, second, layout, true);
            doc.host.calls.clear();
            doc.focus_node(null_mut(), false);
            doc.commit(320., 400.);
            check(&doc, second, null_mut(), layout, true);
        }
    }
}

#[test]
fn focus_before_mount_reaches_the_created_view() {
    unsafe {
        let (mut doc, first) = page(false);
        let root = doc.root;
        let second = button(&mut doc, root);
        doc.focus_node(second, false);
        doc.commit(320., 400.);
        check(&doc, first, second, false, false);
    }
}

#[test]
fn removed_opener_falls_back_to_last_focus_in_the_lower_modal() {
    unsafe {
        let (mut doc, opener) = page(false);
        let (lower, first) = modal(&mut doc, true);
        let last = button(&mut doc, lower);
        let trigger = button(&mut doc, lower);
        doc.show_modal(lower);
        doc.commit(320., 400.);
        doc.host.calls.clear();
        assert_eq!(doc.focus_next(false), last);
        doc.commit(320., 400.);
        check(&doc, first, last, false, true);

        let (upper, action) = modal(&mut doc, true);
        doc.show_modal_from(upper, trigger);
        doc.commit(320., 400.);
        doc.remove_node(lower, trigger);
        doc.host.calls.clear();
        doc.hide_overlay(upper);
        doc.commit(320., 400.);
        check(&doc, action, last, false, false);

        // Removing the focused subtree releases its views before the handoff.
        doc.remove_node(doc.root, lower);
        doc.host.calls.clear();
        doc.commit(320., 400.);
        check(&doc, null_mut(), opener, false, false);
        // A retained handle to a removed view cannot take focus back.
        doc.host.calls.clear();
        assert_eq!(doc.focus_node(last, false), (opener, opener));
        doc.commit(320., 400.);
        assert!(doc.host.calls.is_empty());
    }
}

#[test]
fn plain_modal_without_a_live_opener_preserves_current_focus() {
    unsafe {
        for request in [false, true] {
            let (mut doc, opener) = page(false);
            let (modal, action) = modal(&mut doc, false);
            doc.show_modal(modal);
            doc.commit(320., 400.);
            doc.remove_node(doc.root, opener);
            doc.host.calls.clear();
            if request {
                doc.request_close();
            } else {
                doc.hide_overlay(modal);
            }
            doc.commit(320., 400.);
            assert_eq!(doc.input.focused, action);
            assert_eq!((*action).computed.background_color, GREEN);
            assert_eq!((*action).dirty, 0);
            assert!(
                !doc.host
                    .calls
                    .iter()
                    .any(|c| matches!(c, HostCall::SetFocus { .. }))
            );
        }
    }
}

#[test]
fn empty_modal_blurs_and_invalidates_a_clean_sibling() {
    unsafe {
        let (mut doc, opener) = page(false);
        doc.load_stylesheet(".action:focus + .indicator { background-color: #42e58b }");
        let indicator = doc.create_node(Tag::View);
        doc.set_class_list(indicator, "indicator");
        doc.insert_node(doc.root, indicator, null_mut());
        doc.commit(320., 400.);
        assert_eq!((*indicator).computed.background_color, GREEN);
        let modal = doc.create_node(Tag::Modal);
        doc.insert_node(doc.root, modal, null_mut());
        doc.host.calls.clear();
        doc.show_modal(modal);
        doc.commit(320., 400.);
        check(&doc, opener, null_mut(), false, false);
        assert_eq!((*indicator).computed.background_color, 0);
        assert_eq!((*indicator).dirty, 0);
    }
}
