//! Where the focus goes when layers open and close. The rules are the same on the web:
//!
//! 1. The focus may be in the top layer that traps it and in every layer above that one. Tab goes
//!    through all of them in stack order, first the trapping layer.
//! 2. A layer that closes with the focus inside gives it to the control that had it when the layer
//!    opened. If that control is in a layer that closed in the same change, it goes on to the
//!    opener of that layer, and so on. An overlay without an opener gives the focus to the layer
//!    that traps it, and to nothing when there is none.
//! 3. If the focus is in another layer that stays open, it does not move.
//!
//! `modal_window.rs` has the test for rule 3 below a closing modal.
mod support;
use bake_core::{node::Node, overlay::CloseAction, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const MODAL: bool = false;
const OVERLAY: bool = true;

struct Screen {
    doc: Box<MockDoc>,
    /// The first control of the page. No layer is opened from it, so it is always a wrong answer.
    first: *mut Node,
    opener: *mut Node,
}

unsafe fn button(doc: &mut MockDoc, parent: *mut Node) -> *mut Node {
    unsafe {
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "tabindex", Some("0"));
        doc.insert_node(parent, node, null_mut());
        node
    }
}

unsafe fn screen() -> Screen {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let first = button(&mut doc, root);
        let opener = button(&mut doc, root);
        doc.commit(320., 400.);
        Screen { doc, first, opener }
    }
}

impl Screen {
    /// Open a layer in `parent` from `opener`, with two controls in it. Returns the layer and them.
    unsafe fn open(&mut self, parent: *mut Node, pass: bool, level: &str, opener: *mut Node) -> [*mut Node; 3] {
        unsafe {
            let doc = &mut self.doc;
            doc.focus_node(opener, false);
            let layer = doc.create_node(Tag::Modal);
            doc.set_attr(layer, "data-bake-level", Some(level));
            if pass {
                doc.set_attr(layer, "data-bake-pass", Some("true"));
            } else {
                doc.set_attr(layer, "aria-modal", Some("true"));
            }
            doc.insert_node(parent, layer, null_mut());
            let controls = [button(doc, layer), button(doc, layer)];
            doc.show_modal_from(layer, opener);
            doc.commit(320., 400.);
            [layer, controls[0], controls[1]]
        }
    }

    unsafe fn focus(&mut self, node: *mut Node) {
        unsafe {
            self.doc.focus_node(node, false);
            self.doc.commit(320., 400.);
            assert_eq!(self.doc.input.focused, node);
        }
    }

    /// Close the layers in this order in one change.
    unsafe fn close(&mut self, layers: &[*mut Node], remove: bool) {
        unsafe {
            for &layer in layers {
                if remove {
                    let parent = (*layer).parent;
                    if !parent.is_null() {
                        self.doc.remove_node(parent, layer);
                    }
                } else {
                    self.doc.hide_overlay(layer);
                }
            }
            self.doc.commit(320., 400.);
        }
    }

    /// Which control has the focus, by name, so that a failure can be read.
    fn focused(&self, names: &[(*mut Node, &'static str)]) -> &'static str {
        let focused = self.doc.input.focused;
        let own = [(self.first, "first of the page"), (self.opener, "opener"), (null_mut(), "nothing")];
        own.iter().chain(names).find(|(node, _)| *node == focused).map_or("another control", |(_, name)| *name)
    }
}

#[test]
fn an_overlay_that_closes_with_the_focus_gives_it_back_to_its_opener() {
    for remove in [false, true] {
        for place in ["on the page", "beside a modal", "inside a modal"] {
            unsafe {
                let mut s = screen();
                let (root, a) = (s.doc.root, s.opener);
                let (parent, opener) = if place == "on the page" {
                    (root, a)
                } else {
                    let [modal, _, second] = s.open(root, MODAL, "0", a);
                    (if place == "inside a modal" { modal } else { root }, second)
                };
                let [overlay, _, field] = s.open(parent, OVERLAY, "1", opener);
                s.focus(field);
                s.close(&[overlay], remove);
                let expected = if place == "on the page" { "opener" } else { "opener in the modal" };
                assert_eq!(s.focused(&[(opener, "opener in the modal")]), expected, "{place}, remove={remove}");
            }
        }
    }
}

#[test]
fn an_overlay_that_closes_without_the_focus_leaves_it_where_it_is() {
    for remove in [false, true] {
        unsafe {
            let mut s = screen();
            let (root, a) = (s.doc.root, s.opener);
            let [_, in_modal, second] = s.open(root, MODAL, "0", a);
            let [overlay, ..] = s.open(root, OVERLAY, "1", second);
            s.focus(in_modal);
            s.close(&[overlay], remove);
            assert_eq!(s.focused(&[(in_modal, "same control")]), "same control", "remove={remove}");
        }
    }
}

#[test]
fn two_modals_closed_in_one_change_give_the_focus_to_the_opener_of_the_first() {
    for remove in [false, true] {
        for nested in [false, true] {
            for upper_first in [true, false] {
                unsafe {
                    let mut s = screen();
                    let (root, a) = (s.doc.root, s.opener);
                    let [lower, _, second] = s.open(root, MODAL, "0", a);
                    let [upper, ..] = s.open(if nested { lower } else { root }, MODAL, "1", second);
                    s.close(&if upper_first { [upper, lower] } else { [lower, upper] }, remove);
                    assert_eq!(s.focused(&[]), "opener", "upper_first={upper_first} nested={nested} remove={remove}");
                }
            }
        }
    }
}

/// The opener of the second modal goes first, in a change of its own.
#[test]
fn a_modal_whose_opener_closed_earlier_gives_the_focus_to_the_opener_of_that_one() {
    for remove in [false, true] {
        unsafe {
            let mut s = screen();
            let (root, a) = (s.doc.root, s.opener);
            let [lower, _, second] = s.open(root, MODAL, "0", a);
            let [upper, in_upper, _] = s.open(root, MODAL, "1", second);
            s.close(&[lower], remove);
            assert_eq!(s.focused(&[(in_upper, "second modal")]), "second modal", "remove={remove}");
            s.close(&[upper], remove);
            assert_eq!(s.focused(&[]), "opener", "remove={remove}");
        }
    }
}

/// A modal that stays open gets the focus back where the user left it, not where the overlay was.
#[test]
fn a_modal_does_not_take_a_control_of_an_overlay_for_its_own_last_focus() {
    unsafe {
        let mut s = screen();
        let (root, a) = (s.doc.root, s.opener);
        let [_, _, m2] = s.open(root, MODAL, "0", a);
        s.focus(m2);
        let [_, _, in_overlay] = s.open(root, OVERLAY, "1", m2);
        let [upper, ..] = s.open(root, MODAL, "2", in_overlay);
        s.doc.remove_node((*in_overlay).parent, in_overlay);
        s.close(&[upper], true);
        assert_eq!(s.focused(&[(m2, "last of the modal")]), "last of the modal");
    }
}

/// The renderer removes one view that has both layers in it.
#[test]
fn two_modals_removed_with_their_parent_give_the_focus_to_the_opener_of_the_first() {
    for upper_first in [true, false] {
        unsafe {
            let mut s = screen();
            let (root, a) = (s.doc.root, s.opener);
            let parent = s.doc.create_node(Tag::View);
            s.doc.insert_node(root, parent, null_mut());
            let [lower, _, second] = s.open(parent, MODAL, "0", a);
            let [upper, ..] = s.open(parent, MODAL, "1", second);
            if upper_first {
                s.doc.insert_node(parent, lower, null_mut());
                assert_eq!((*parent).children, [upper, lower]);
            }
            s.close(&[parent], true);
            assert_eq!(s.focused(&[]), "opener", "upper_first={upper_first}");
        }
    }
}

/// A modal, an overlay opened from it and a second modal opened from the overlay.
#[test]
fn the_focus_goes_on_through_every_layer_that_closed() {
    const ORDERS: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for remove in [false, true] {
        for order in ORDERS {
            // With `all` false the first modal stays, and the focus goes to its control.
            for all in [true, false] {
                unsafe {
                    let mut s = screen();
                    let (root, a) = (s.doc.root, s.opener);
                    let [modal, _, in_modal] = s.open(root, MODAL, "0", a);
                    let [overlay, _, in_overlay] = s.open(root, OVERLAY, "1", in_modal);
                    let [upper, ..] = s.open(root, MODAL, "2", in_overlay);
                    let layers: Vec<_> =
                        order.iter().filter(|&&i| all || i != 0).map(|&i| [modal, overlay, upper][i]).collect();
                    s.close(&layers, remove);
                    let expected = if all { "opener" } else { "control in the modal" };
                    assert_eq!(
                        s.focused(&[(in_modal, "control in the modal")]),
                        expected,
                        "order={order:?} all={all} remove={remove}"
                    );
                }
            }
        }
    }
}

#[test]
fn the_focus_goes_back_to_a_control_in_another_overlay_above_the_modal() {
    for upper in [OVERLAY, MODAL] {
        for remove in [false, true] {
            unsafe {
                let mut s = screen();
                let (root, a) = (s.doc.root, s.opener);
                let [_, _, in_modal] = s.open(root, MODAL, "0", a);
                let [_, _, in_overlay] = s.open(root, OVERLAY, "1", in_modal);
                let [layer, _, field] = s.open(root, upper, "2", in_overlay);
                s.focus(field);
                s.close(&[layer], remove);
                assert_eq!(
                    s.focused(&[(in_overlay, "control in the overlay")]),
                    "control in the overlay",
                    "upper is an overlay={upper} remove={remove}"
                );
            }
        }
    }
}

#[test]
fn tab_goes_through_the_modal_and_every_layer_above_it() {
    for nested in [false, true] {
        unsafe {
            let mut s = screen();
            let (root, a) = (s.doc.root, s.opener);
            s.open(root, OVERLAY, "0", a);
            let [modal, m1, m2] = s.open(root, MODAL, "1", a);
            let [_, o1, o2] = s.open(if nested { modal } else { root }, OVERLAY, "2", m2);
            // The last control of the modal comes after a nested overlay in the tree.
            let m3 = button(&mut s.doc, modal);
            s.focus(m1);
            let mut ring: Vec<_> = (0..5).map(|_| s.doc.focus_next(false)).collect();
            assert_eq!(ring, [m2, m3, o1, o2, m1], "nested={nested}");
            ring = (0..5).map(|_| s.doc.focus_next(true)).collect();
            assert_eq!(ring, [o2, o1, m3, m2, m1], "nested={nested}: backwards");
        }
    }
}

/// A message that closes must not focus the first field of the page and open the keyboard.
#[test]
fn an_overlay_without_an_opener_leaves_no_focus_on_the_page() {
    for remove in [false, true] {
        for opener_goes in [false, true] {
            unsafe {
                let mut s = screen();
                let root = s.doc.root;
                // Opened while nothing had the focus, or by a control that goes in the same change.
                let opener = if opener_goes { button(&mut s.doc, root) } else { null_mut() };
                let [overlay, _, field] = s.open(root, OVERLAY, "0", opener);
                s.focus(field);
                if opener_goes {
                    if remove {
                        s.doc.remove_node(root, overlay);
                    } else {
                        s.doc.hide_overlay(overlay);
                    }
                    s.close(&[opener], true);
                } else {
                    s.close(&[overlay], remove);
                }
                assert_eq!(s.focused(&[]), "nothing", "opener_goes={opener_goes} remove={remove}");
            }
        }
    }
}

#[test]
fn an_overlay_without_an_opener_gives_the_focus_to_the_modal_below_it() {
    for remove in [false, true] {
        for had_last in [false, true] {
            unsafe {
                let mut s = screen();
                let (root, a) = (s.doc.root, s.opener);
                let [_, m1, m2] = s.open(root, MODAL, "0", a);
                if had_last && remove {
                    s.focus(m2);
                } else if had_last {
                    // A tap on a phone: the host moves the focus and reports it.
                    s.doc.focus_reported(m2, true);
                    s.doc.commit(320., 400.);
                }
                let [overlay, _, field] = s.open(root, OVERLAY, "2", null_mut());
                s.focus(field);
                s.close(&[overlay], remove);
                let expected = if had_last { "last of the modal" } else { "first of the modal" };
                let names = [(m1, "first of the modal"), (m2, "last of the modal")];
                assert_eq!(s.focused(&names), expected, "remove={remove}");
            }
        }
    }
}

/// A modal that opens and closes before the next commit never took the focus.
#[test]
fn a_modal_that_opens_and_closes_in_one_change_leaves_the_focus_in_an_overlay() {
    unsafe {
        let mut s = screen();
        let (root, a) = (s.doc.root, s.opener);
        let [_, _, field] = s.open(root, OVERLAY, "0", a);
        s.focus(field);
        let modal = s.doc.create_node(Tag::Modal);
        s.doc.set_attr(modal, "data-bake-level", Some("1"));
        s.doc.set_attr(modal, "aria-modal", Some("true"));
        s.doc.insert_node(root, modal, null_mut());
        button(&mut s.doc, modal);
        s.doc.show_modal(modal);
        s.close(&[modal], false);
        assert_eq!(s.focused(&[(field, "field")]), "field");
    }
}

/// The host closes a plain modal by itself. A layer with a lower level was opened from inside it.
#[test]
fn a_modal_that_the_host_closes_hands_its_opener_on() {
    unsafe {
        let mut s = screen();
        let (root, a) = (s.doc.root, s.opener);
        let modal = s.doc.create_node(Tag::Modal);
        s.doc.insert_node(root, modal, null_mut());
        let in_modal = button(&mut s.doc, modal);
        s.doc.show_modal_from(modal, a);
        s.doc.commit(320., 400.);
        let [overlay, _, field] = s.open(root, OVERLAY, "-1", in_modal);
        assert!(matches!(s.doc.request_close(), CloseAction::DismissNode { node, .. } if node == modal));
        s.doc.remove_node(root, modal);
        s.doc.commit(320., 400.);
        s.focus(field);
        s.close(&[overlay], true);
        assert_eq!(s.focused(&[]), "opener");
    }
}

#[test]
fn a_removed_modal_does_not_count_as_modal_any_more() {
    unsafe {
        let mut s = screen();
        let (root, a) = (s.doc.root, s.opener);
        let [modal, ..] = s.open(root, MODAL, "0", a);
        assert!((*modal).element_state.contains(bake_css::ElementState::MODAL));
        s.close(&[modal], true);
        // A removed node stays out of the tree, also when JS inserts it again.
        s.doc.insert_node(root, modal, null_mut());
        s.doc.commit(320., 400.);
        assert!(!(*root).children.contains(&modal));
        assert!(!(*modal).element_state.contains(bake_css::ElementState::MODAL));
    }
}
