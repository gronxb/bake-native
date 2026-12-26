//! A field gets the focus back from a `Modal` that closes. The keyboard comes back with it only when it was open when the
//! `Modal` opened. An app's own `ref.focus()` opens it always.

mod support;
use bake_core::doc::KeyboardFrame;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::mock_doc;

/// What the host is told when the field gets the focus: first by `ref.focus()`, then by the `Modal` that closes.
fn asked_and_given_back(open_when_the_modal_opens: bool) -> (HostCall, HostCall) {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh }");
        let field = doc.create_node(Tag::TextInput);
        let modal = doc.create_node(Tag::Modal);
        let button = doc.create_node(Tag::View);
        doc.set_attr(button, "tabindex", Some("0"));
        doc.insert_node(doc.root, field, null_mut());
        doc.insert_node(doc.root, modal, null_mut());
        doc.insert_node(modal, button, null_mut());
        doc.commit(300., 240.);
        let view = MockViewId((*field).view as usize);
        let told = |calls: &[HostCall]| {
            let last = calls.iter().rev().find(|c| matches!(c, HostCall::SetFocus { view: v, .. } if *v == view));
            last.expect("SETUP: the host hears of the field's focus").clone()
        };

        doc.focus_node_from_script(field);
        let asked = told(&doc.host.calls);
        let open = KeyboardFrame { height: 100., target: 100., progress: 1., phase: 1, visible: true, ..Default::default() };
        doc.keyboard_frame(open);
        if !open_when_the_modal_opens {
            doc.keyboard_frame(KeyboardFrame::default());
        }

        doc.show_modal(modal);
        doc.commit(300., 240.);
        assert_eq!(doc.input.focused, button, "SETUP: the Modal has the focus");
        // Its button needs no keyboard, so the system closes it.
        doc.keyboard_frame(KeyboardFrame::default());
        doc.host.calls.clear();
        doc.hide_overlay(modal);
        doc.commit(300., 240.);
        assert_eq!(doc.input.focused, field, "the field has the focus again");
        (asked, told(&doc.host.calls))
    }
}

#[test]
fn a_closed_keyboard_stays_closed_when_a_modal_gives_the_focus_back() {
    let (asked, given_back) = asked_and_given_back(false);
    assert_ne!(given_back, asked, "the host cannot tell it from `ref.focus()`, which opens the keyboard");
}

#[test]
fn an_open_keyboard_comes_back_with_the_focus() {
    let (asked, given_back) = asked_and_given_back(true);
    assert_eq!(given_back, asked);
}
