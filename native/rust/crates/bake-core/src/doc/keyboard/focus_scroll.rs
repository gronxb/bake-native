//! `KeyboardAwareScrollView`: scrolls the focused field clear of the keyboard, and back on hide.
use super::*;

/// `bindKeyboard` kind: how far the clearance is, and what to do.
pub const SCROLL_FOCUS: u8 = 8;
/// Follows the keyboard when it moves, and scrolls at once when it is at rest.
const REVEAL: f32 = 0.;
/// Focus moved while the keyboard is open.
const REVEAL_SMOOTH: f32 = 1.;
const RESTORE: f32 = 2.;
const FORGET: f32 = 3.;

impl DocCore {
    /// How far `scroller` has to scroll to show `field` `gap` above a keyboard of `height`. 0 for a
    /// field that it does not contain: scrolling would move the page and not the field.
    pub(super) unsafe fn reveal(&self, field: *mut Node, scroller: *mut Node, height: f64, gap: f32) -> f32 {
        if !scrolls_with(field, scroller) {
            return 0.;
        }
        let rect = self.node_rect(field);
        let port = self.node_rect(scroller);
        // The keyboard covers the lower end of the layer that holds the field. A Modal has the coordinates and
        // the size of the window, a page those of its root.
        let layer = self.modal_viewport().filter(|_| self.is_in_window_layer(field));
        let layer_h = layer.map_or(self.viewport_h, |size| size.1);
        reveal_delta(rect.y, rect.y + rect.h, port.y, port.y + port.h, layer_h - height as f32, gap)
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// # Safety
    /// The node must be live and owned by this document. Call on the document thread.
    pub unsafe fn scroll_to_focus(&mut self, scroller: *mut Node, gap: f32, action: f32) {
        let frame = self.keyboard.frame;
        let hiding = self.keyboard.hiding;
        let field = self.input.focused;
        let scroll_top = self.scroll_top(scroller);
        let Some(b) = self.keyboard.bindings.iter_mut().find(|b|
            b.kind == SCROLL && !b.suspended && (*b.node).parent == scroller
        ) else { return };
        let content = b.node;
        let from = (*scroller).scroll_y;
        if action == FORGET {
            b.origin = None;
        } else if action == RESTORE {
            let Some(origin) = b.origin else { return };
            if hiding {
                self.bind_keyboard(scroller, SCROLL_PLAN, 0., origin);
            } else {
                b.origin = None;
                if scroll_top != origin {
                    let y = (*scroller).offset_of((0., origin)).1;
                    self.scroll_now(scroller, (*scroller).scroll_x, y, false);
                }
            }
        } else if !hiding && (action == REVEAL || action == REVEAL_SMOOTH) && contains_node(content, field) {
            let delta = self.reveal(field, scroller, frame.target.max(frame.height), gap);
            if delta != 0. {
                if let Some(b) = self.keyboard.bindings.iter_mut().find(|b| b.node == content) {
                    b.origin.get_or_insert(scroll_top);
                }
            }
            if action == REVEAL && matches!(frame.phase, WILL_SHOW | MOVE) {
                // Also without a distance: the end of the motion measures again.
                self.bind_keyboard(scroller, SCROLL_PLAN, gap, delta);
            } else if delta != 0. {
                self.scroll_now(scroller, (*scroller).scroll_x, from + delta, action == REVEAL_SMOOTH);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::{HostCall, MockHostConfig};
    use std::ptr::null_mut;

    fn frame(phase: u8, height: f64) -> KeyboardFrame {
        let target = if phase == WILL_HIDE { 0. } else { 300. };
        KeyboardFrame { height, phase, progress: height / 300., target, visible: height > 0., ..Default::default() }
    }

    struct Page {
        doc: Box<Doc<MockHostConfig>>,
        scroll: *mut Node,
        content: *mut Node,
        fields: Vec<*mut Node>,
    }

    /// An 800 px window, a page of 1200 px scrolled by 100, and 40 px fields at `tops` in it.
    unsafe fn page(position: &str, tops: &[f64]) -> Page {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let mut view = |parent: Option<*mut Node>, tag: Tag, style: &str| {
            let node = doc.create_baked_node(tag);
            let parent = parent.unwrap_or(doc.root);
            doc.insert_node(parent, node, null_mut());
            doc.set_attr(node, "style", Some(style));
            node
        };
        let scroll = view(None, Tag::ScrollView, &format!("position:{position};height:100%"));
        let content = view(Some(scroll), Tag::View, "height:1200px;flex-shrink:0");
        let field = |top| format!("position:absolute;box-sizing:border-box;height:40px;top:{top}px");
        let fields = tops.iter().map(|top| view(Some(content), Tag::TextInput, &field(top))).collect();
        doc.bind_keyboard(content, SCROLL, 20., 0.);
        doc.commit(390., 800.);
        doc.set_scroll_offset(scroll, 0., 100.);
        Page { doc, scroll, content, fields }
    }

    // The offsets are those of the renderers' own calculation before the core did it.
    #[test]
    fn a_contained_field_ends_where_it_always_did() {
        unsafe {
            let Page { mut doc, scroll, content, fields } = page("relative", &[680., 800., 700.]);
            // The keyboard opens now.
            doc.focus_node(fields[0], true);
            doc.keyboard_frame(frame(WILL_SHOW, 0.));
            doc.scroll_to_focus(scroll, 20., REVEAL);
            doc.keyboard_frame(frame(MOVE, 150.));
            assert_eq!(((*content).keyboard_y, (*scroll).scroll_y), (-70., 100.));
            doc.keyboard_frame(frame(SHOWN, 300.));
            doc.scroll_to_focus(scroll, 20., REVEAL);
            assert_eq!((*scroll).scroll_y, 240.);
            // Focus moves while it is open: down, and to a field that is in view already.
            for (field, y) in [(fields[1], 360.), (fields[2], 360.)] {
                doc.host.calls.clear();
                doc.focus_node(field, true);
                doc.scroll_to_focus(scroll, 20., REVEAL_SMOOTH);
                assert_eq!((*scroll).scroll_y, y);
                let scrolled = doc.host.calls.iter().any(|c| matches!(c, HostCall::SetScrollTo { animated: true, .. }));
                assert_eq!(scrolled, field == fields[1]);
            }
            // The user scrolls, and the page goes back to where it was at first.
            doc.scroll_to(scroll, 0., 380., false);
            doc.commit(390., 800.); // The focus has moved, so the scroll waits for the commit.
            doc.keyboard_frame(frame(WILL_HIDE, 300.));
            doc.scroll_to_focus(scroll, 0., RESTORE);
            doc.keyboard_frame(frame(MOVE, 150.));
            assert_eq!(((*content).keyboard_y, (*scroll).scroll_y), (140., 380.));
            doc.keyboard_frame(KeyboardFrame::default());
            assert_eq!((*scroll).scroll_y, 100.);
            doc.scroll_to_focus(scroll, 0., RESTORE);
            doc.scroll_to(scroll, 0., 50., false);
            doc.scroll_to_focus(scroll, 0., RESTORE);
            assert_eq!((*scroll).scroll_y, 50., "restored once");
        }
    }

    #[test]
    fn a_field_that_the_scroller_does_not_contain_never_moves_the_page() {
        unsafe {
            for open in [false, true] {
                let Page { mut doc, scroll, content, fields } = page("static", &[580.]);
                if open { doc.keyboard_frame(frame(SHOWN, 300.)); }
                doc.focus_node(fields[0], true);
                doc.host.calls.clear();
                let action = if open { REVEAL_SMOOTH } else { REVEAL };
                for (phase, height) in [(WILL_SHOW, 0.), (MOVE, 150.), (SHOWN, 300.)] {
                    if !open { doc.keyboard_frame(frame(phase, height)); }
                    if phase != MOVE { doc.scroll_to_focus(scroll, 20., action); }
                    assert_eq!(((*content).keyboard_y, (*scroll).scroll_y), (0., 100.), "open: {open}, {phase}");
                }
                assert!(!doc.host.calls.iter().any(|c| matches!(c, HostCall::SetScrollTo { y, .. } if *y != 100.)));
                // Nothing to undo: what the user scrolls stays.
                doc.scroll_to(scroll, 0., 150., false);
                doc.keyboard_frame(frame(WILL_HIDE, 300.));
                doc.scroll_to_focus(scroll, 0., RESTORE);
                doc.keyboard_frame(KeyboardFrame::default());
                doc.scroll_to_focus(scroll, 0., RESTORE);
                assert_eq!((*scroll).scroll_y, 150.);
            }
        }
    }

    #[test]
    fn the_first_offset_survives_a_new_clearance_and_is_forgotten_on_request() {
        unsafe {
            for (action, end) in [(RESTORE, 100.), (FORGET, 240.)] {
                let Page { mut doc, scroll, content, fields } = page("relative", &[680.]);
                doc.focus_node(fields[0], true);
                doc.keyboard_frame(frame(SHOWN, 300.)); // no phase before it
                doc.scroll_to_focus(scroll, 20., REVEAL);
                assert_eq!((*scroll).scroll_y, 240.);
                doc.bind_keyboard(content, SCROLL, 30., 0.);
                doc.keyboard_frame(KeyboardFrame::default());
                doc.scroll_to_focus(scroll, 0., action);
                assert_eq!((*scroll).scroll_y, end);
                doc.scroll_to_focus(scroll, 0., RESTORE);
                assert_eq!((*scroll).scroll_y, end);
            }
        }
    }

    /// A root of 700 px starts 100 px below the top of an 800 px window. The Modal fills the window, and the
    /// keyboard covers 300 px of both. It starts at 100 + 700 - 300 in the window, so the field ends at 480.
    #[test]
    fn a_field_in_a_modal_clears_the_keyboard_of_the_window_and_not_of_a_lower_root() {
        unsafe {
            for (in_modal, opens_now, scrolled, bottom) in [
                (true, true, 240., 480.),
                (true, false, 240., 480.),
                // The control: the same field in the page, in the coordinates of the root (700 - 300 - 20).
                (false, true, 340., 380.),
                (false, false, 340., 380.),
            ] {
                let what = format!("in a Modal: {in_modal}, the keyboard opens now: {opens_now}");
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.set_modal_viewport(390., 800., 0., 0., 0., 0.);
                let mut parent = doc.root;
                if in_modal {
                    let modal = doc.create_baked_node(Tag::Modal);
                    doc.insert_node(parent, modal, null_mut());
                    doc.set_attr(modal, "style", Some("position:fixed;top:0;left:0;width:390px;height:800px"));
                    doc.show_modal(modal);
                    parent = modal;
                }
                let height = if in_modal { 800 } else { 700 };
                let page = format!("position:relative;flex-shrink:0;height:{height}px");
                let mut nodes = [null_mut(); 3];
                for (node, tag, style) in [
                    (0, Tag::ScrollView, page.as_str()),
                    (1, Tag::View, "height:1400px;flex-shrink:0"),
                    (2, Tag::TextInput, "position:absolute;box-sizing:border-box;height:40px;top:680px"),
                ] {
                    nodes[node] = doc.create_baked_node(tag);
                    doc.insert_node(parent, nodes[node], null_mut());
                    doc.set_attr(nodes[node], "style", Some(style));
                    parent = nodes[node];
                }
                let [scroll, content, field] = nodes;
                doc.bind_keyboard(content, SCROLL, 20., 0.);
                doc.commit(390., 700.);
                doc.set_scroll_offset(scroll, 0., 100.);
                assert_eq!(doc.node_rect(field).y, 580., "{what}");
                if opens_now {
                    doc.focus_node(field, true);
                    doc.keyboard_frame(frame(WILL_SHOW, 0.));
                    doc.scroll_to_focus(scroll, 20., REVEAL);
                    doc.keyboard_frame(frame(MOVE, 150.));
                    let way = ((100. - scrolled) / 2., 100.);
                    assert_eq!(((*content).keyboard_y, (*scroll).scroll_y), way, "{what}, on the way");
                    doc.keyboard_frame(frame(SHOWN, 300.));
                    doc.scroll_to_focus(scroll, 20., REVEAL);
                } else {
                    doc.keyboard_frame(frame(SHOWN, 300.));
                    doc.focus_node(field, true);
                    doc.scroll_to_focus(scroll, 20., REVEAL_SMOOTH);
                }
                let rect = doc.node_rect(field);
                assert_eq!(((*scroll).scroll_y, rect.y + rect.h), (scrolled, bottom), "{what}");
            }
        }
    }

    unsafe fn view(doc: &mut Doc<MockHostConfig>, parent: *mut Node, kind: Tag) -> *mut Node {
        let node = doc.create_baked_node(kind);
        doc.insert_node(parent, node, null_mut());
        node
    }

    /// Scrolling would move the page and not the field, so the page does not move, also not on the way
    /// there. Controls: a scroller that holds the field, also when an inner scroller between does not.
    #[test]
    fn a_scroller_that_does_not_hold_the_focused_field_stays_where_it_is() {
        for (position, inner, top, halfway, scrolled, bottom) in [
            ("static", false, 580., 0., 100., 620.),
            ("static", true, 580., 0., 100., 620.),
            ("relative", false, 680., -70., 240., 480.),
            ("relative", true, 680., -70., 240., 480.),
        ] {
            unsafe {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                let root = doc.root;
                let scroll = view(&mut doc, root, Tag::ScrollView);
                let content = view(&mut doc, scroll, Tag::View);
                doc.set_attr(scroll, "style", Some(&format!("position:{position};height:100%")));
                doc.set_attr(content, "style", Some("height:1200px;flex-shrink:0"));
                let mut parent = content;
                if inner {
                    let inner = view(&mut doc, content, Tag::ScrollView);
                    parent = view(&mut doc, inner, Tag::View);
                    doc.set_attr(inner, "style", Some("height:300px;flex-shrink:0"));
                    doc.set_attr(parent, "style", Some("height:900px;flex-shrink:0"));
                    doc.set_scroll_offset(inner, 0., 50.);
                }
                let field = view(&mut doc, parent, Tag::TextInput);
                doc.set_attr(field, "style", Some("position:absolute;box-sizing:border-box;height:40px"));
                doc.set_style(field, StyleKey::Top, top, UNIT_POINT);
                doc.bind_keyboard(content, SCROLL, 20., 0.);
                doc.commit(390., 800.);
                doc.focus_node(field, true);
                doc.set_scroll_offset(scroll, 0., 100.);
                let case = format!("{position}, inner: {inner}");
                assert_eq!(doc.node_rect(field).y, 580., "{case}: the same place on the screen");
                doc.keyboard_frame(frame(WILL_SHOW, 1.));
                // The plan of a renderer that looks at that place only: 20 px above a keyboard at 500.
                doc.bind_keyboard(scroll, SCROLL_PLAN, 20., 140.);
                let mut way = vec![];
                for height in [75., 150., 225.] {
                    doc.keyboard_frame(frame(MOVE, height));
                    way.push(((*content).keyboard_y, (*scroll).scroll_y));
                }
                doc.keyboard_frame(frame(SHOWN, 300.));
                let rect = doc.node_rect(field);
                assert_eq!(
                    (way, (*scroll).scroll_y, rect.y + rect.h),
                    (vec![(halfway / 2., 100.), (halfway, 100.), (halfway * 1.5, 100.)], scrolled, bottom),
                    "{case}"
                );
            }
        }
    }
}
