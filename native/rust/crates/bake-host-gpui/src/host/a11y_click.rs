//! An accessibility press (invoke, or toggle on a role without a native control) is a click, as
//! a browser's accessibility default action is. The app hears the pointer moving over the node,
//! `pointerdown`, `pointerup` and the click, and focus moves as a click moves it: a menu trigger
//! that opens on `pointerdown` opens, and a press on plain text takes focus from a text field.
//! When something else shows where the node is (an overlay over it, or a clip that scrolled it
//! away), a click there would not reach it, so the node itself hears the click's focus move,
//! pointer events and `press`.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_jsi::JsiValue;

use crate::a11y::{DesktopA11yNode, node_key_of};

use super::BakeDesktopHost;
use super::pointer::{ClickRoute, mouse_pointer_fields};

/// The point a click on a node shown at `frame` is made at: the middle of the part of it the
/// window shows. `None` when the window shows none of it.
pub fn click_point(frame: Frame, window: Frame) -> Option<(f32, f32)> {
    let left = frame.x.max(window.x);
    let top = frame.y.max(window.y);
    let right = (frame.x + frame.w).min(window.x + window.w);
    let bottom = (frame.y + frame.h).min(window.y + window.h);
    (right > left && bottom > top).then(|| ((left + right) / 2.0, (top + bottom) / 2.0))
}

fn frame_of(tree: &DesktopA11yNode, key: u64) -> Option<Frame> {
    if tree.node_key == key {
        return Some(tree.frame);
    }
    tree.children.iter().find_map(|c| frame_of(c, key))
}

impl BakeDesktopHost {
    /// Click `target` as assistive technology presses it. Where the window shows the node and a
    /// click there reaches it, that click is made. Otherwise (covered, or out of view) the node
    /// hears the same events at the middle of its box. Returns whether the app handled the click.
    pub(super) fn a11y_click(&mut self, target: *mut Node) -> bool {
        let window = Frame {
            x: 0.0,
            y: 0.0,
            w: self.doc.viewport_w,
            h: self.doc.viewport_h,
        };
        // Where the node shows: past the scroll of its scroll containers and inside a presented
        // sheet, as the accessibility tree places it.
        let frame = self
            .a11y_tree()
            .and_then(|tree| frame_of(&tree, node_key_of(target as usize)))
            .unwrap_or_default();
        if let Some((x, y)) = click_point(frame, window) {
            let reaches = match self.click_route(x, y) {
                ClickRoute::Node { hit, .. } => {
                    !hit.is_null() && unsafe { Self::is_descendant_of(hit, target) }
                }
                _ => false,
            };
            if reaches {
                // A hand moves the mouse there, presses and releases: the page runs what each
                // step scheduled (a menu opening on hover arms its outside-press handling)
                // before the next one, as it does between the input events of a real click.
                self.handle_pointer_move(x, y, false);
                self.settle();
                self.handle_pointer_down(x, y);
                self.settle();
                self.handle_pointer_up(x, y);
                return self.handle_click(x, y);
            }
        }
        let (x, y) = (frame.x + frame.w / 2.0, frame.y + frame.h / 2.0);
        self.dispatch_click_sequence(target, x, y)
    }

    /// Run the page's timers that are due, and show what they changed.
    fn settle(&mut self) {
        if self.flush_due_timers() > 0 {
            self.commit_current();
        }
    }

    /// `pointerdown`, `pointerup` and the click on `target` itself, the click's point being
    /// `(x, y)`, with focus moved first as a click on it moves it.
    fn dispatch_click_sequence(&mut self, target: *mut Node, x: f32, y: f32) -> bool {
        let focus = unsafe { self.nearest_focusable_ancestor(target) };
        self.set_focus_with_events(focus, false);
        let nearest = |mask: u32| unsafe {
            let mut cur = target;
            while !cur.is_null() && ((*cur).handlers & mask) == 0 {
                cur = (*cur).parent;
            }
            cur
        };
        let listening = nearest(HANDLER_POINTER);
        let pressable = nearest(HANDLER_PRESS);
        let scroll = if self.doc.root.is_null() {
            (0.0, 0.0)
        } else {
            unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
        };
        let Some(rt) = &self.runtime else {
            return false;
        };
        if !listening.is_null() {
            let down = JsiValue::Object(mouse_pointer_fields(x, y, scroll, 0, 1));
            rt.dispatch_event(listening, "pointerdown", 1.0, Some(&down));
        }
        let listening = nearest(HANDLER_POINTER);
        if !listening.is_null() {
            let up = JsiValue::Object(mouse_pointer_fields(x, y, scroll, 0, 0));
            rt.dispatch_event(listening, "pointerup", 1.0, Some(&up));
        }
        let pressable = if pressable.is_null() {
            nearest(HANDLER_PRESS)
        } else {
            pressable
        };
        let handled = !pressable.is_null() && rt.dispatch_event(pressable, "press", 0.0, None);
        self.commit_current();
        handled
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WINDOW: Frame = Frame {
        x: 0.0,
        y: 0.0,
        w: 400.0,
        h: 800.0,
    };

    fn frame(x: f32, y: f32, w: f32, h: f32) -> Frame {
        Frame { x, y, w, h }
    }

    #[test]
    fn a_click_lands_in_the_middle_of_what_the_window_shows_of_a_node() {
        assert_eq!(
            click_point(frame(10.0, 20.0, 100.0, 40.0), WINDOW),
            Some((60.0, 40.0))
        );
        // Half scrolled out at the bottom: the middle of the half that shows.
        assert_eq!(
            click_point(frame(0.0, 780.0, 40.0, 40.0), WINDOW),
            Some((20.0, 790.0))
        );
        // Mostly out at the left: the middle of the strip that shows, though the box's own
        // centre is outside the window.
        assert_eq!(
            click_point(frame(-90.0, 0.0, 100.0, 40.0), WINDOW),
            Some((5.0, 20.0))
        );
        // Out of view, or of no size: no point the window shows.
        assert_eq!(click_point(frame(0.0, 900.0, 40.0, 40.0), WINDOW), None);
        assert_eq!(click_point(frame(-50.0, 10.0, 40.0, 40.0), WINDOW), None);
        assert_eq!(
            click_point(frame(10.0, 10.0, 0.0, 40.0), WINDOW),
            None,
            "no area"
        );
        assert_eq!(
            click_point(frame(10.0, 820.0, 100.0, 40.0), WINDOW),
            None,
            "below the window"
        );
    }
}

#[cfg(test)]
mod host_tests {
    use bake_core::node::Node;
    use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    /// The events the page logged since `seen`, as `<type>@<name>`.
    fn take(host: &BakeDesktopHost, seen: &mut usize) -> String {
        let logs = host.logs();
        let out: Vec<&str> = logs[*seen..]
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev="))
            .collect();
        *seen = logs.len();
        out.join(",")
    }

    /// A menu trigger that listens to pointer events and presses, and below it a second one that
    /// a box covers.
    fn host_with_triggers() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .t { display: block; width: 200px; height: 40px } \
             .cover { position: absolute; left: 0; top: 40px; width: 300px; height: 100px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var names = {{}};
            function make(tag, id, cls, mask) {{
                var n = __bn.create(tag);
                __bn.className(n, cls);
                __bn.attr(n, "aria-label", id);
                if (mask) __bn.handlers(n, mask);
                __bn.insert(root, n, null);
                names[__bn.key(n)] = id;
                return n;
            }}
            make({button}, "Open", "t", {mask});
            make({button}, "Covered", "t", {mask});
            make({div}, "cover", "cover", 0);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "pointerdown" || type === "pointerup" || type === "press")
                    console.log("ev=" + type + "@" + names[key]);
                return 1;
            }};
            __bn.commit();
            "#,
            button = Tag::Button as u32,
            div = Tag::Div as u32,
            mask = HANDLER_POINTER | HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_click_triggers.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    #[test]
    fn invoking_a_node_sends_what_a_click_on_it_sends() {
        let mut host = host_with_triggers();
        let mut seen = 0;
        let tree = host.a11y_tree().expect("a tree");
        let open = tree.find_by_role("button", Some("Open"))[0].clone();
        assert!(host.a11y_perform_action(open.node_key, "invoke", None));
        assert_eq!(
            take(&host, &mut seen),
            "pointerdown@Open,pointerup@Open,press@Open"
        );
        assert!(
            host.a11y_tree()
                .unwrap()
                .find_by_role("button", Some("Open"))[0]
                .focused
        );

        // A click where a covered node is shown reaches the cover: the node hears the click's
        // events itself.
        let covered = tree.find_by_role("button", Some("Covered"))[0].clone();
        assert!(host.a11y_perform_action(covered.node_key, "invoke", None));
        assert_eq!(
            take(&host, &mut seen),
            "pointerdown@Covered,pointerup@Covered,press@Covered"
        );
    }

    /// A field, a line of text, a menu trigger that opens on `pointerdown`, a button under a
    /// cover, a page tall enough to scroll under a fixed trigger, and a fixed popover. Each
    /// event but the pointer passing over and out is logged as `<type>@<name>`: a click that
    /// reaches its node starts with the mouse moving onto it.
    fn host_with_page() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .page { position: relative; width: 320px } \
             .box { width: 100px; height: 40px } \
             .cover { position: absolute; left: 0; top: 120px; width: 320px; height: 100px } \
             .spacer { height: 2000px } \
             .fixed { position: fixed; left: 200px; top: 10px; width: 100px; height: 40px } \
             .pop { position: fixed; left: 200px; top: 300px; width: 100px; height: 40px } \
             .grab { position: fixed; left: 200px; top: 100px; width: 100px; height: 40px } \
             .plain { position: fixed; left: 200px; top: 200px; width: 100px; height: 40px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var page = __bn.create({div});
            __bn.className(page, "page");
            __bn.insert(root, page, null);
            var names = {{}};
            function add(tag, name, handlers, cls) {{
                var n = __bn.create(tag);
                __bn.className(n, cls || "box");
                if (handlers) __bn.handlers(n, handlers);
                __bn.insert(page, n, null);
                names[__bn.key(n)] = name;
                return n;
            }}
            add({input}, "field", 0);
            add({div}, "text", 0);
            add({div}, "trigger", {pointer} | {press});
            add({button}, "hidden", {press});
            add({div}, "cover", 0, "cover");
            add({div}, "spacer", 0, "spacer");
            add({div}, "fixed", {pointer} | {press}, "fixed");
            add({div}, "pop", 0, "pop");
            add({button}, "grab", {pointer} | {press}, "grab");
            add({button}, "plain", {pointer} | {press}, "plain");
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "pointerover" || type === "pointerout") return 0;
                console.log("ev=" + type + "@" + (names[key] || key));
                // 2: the handler called preventDefault.
                return names[key] === "grab" && type === "pointerdown" ? 3 : 1;
            }};
            __bn.commit();
            "#,
            div = Tag::Div as u32,
            input = Tag::Input as u32,
            button = Tag::Button as u32,
            pointer = HANDLER_POINTER,
            press = HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_click_page.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    fn node(host: &BakeDesktopHost, i: usize) -> *mut Node {
        unsafe {
            let page = (&(*host.doc.root).children)[0];
            (&(*page).children)[i]
        }
    }

    fn press(host: &mut BakeDesktopHost, i: usize) -> bool {
        let key = crate::a11y::node_key_of(node(host, i) as usize);
        host.a11y_perform_action(key, "invoke", None)
    }

    #[test]
    fn a_press_is_a_click_with_its_pointer_events_and_focus_move() {
        let mut host = host_with_page();
        let mut seen = host.logs().len();

        press(&mut host, 2);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@trigger,pointerdown@trigger,pointerup@trigger,press@trigger",
            "a trigger that opens on pointerdown opens"
        );

        host.set_focus_with_events(node(&host, 0), false);
        take(&host, &mut seen);
        press(&mut host, 1);
        assert!(
            host.doc.input.focused.is_null(),
            "a press on plain text takes focus from the field, and the text takes none"
        );
    }

    #[test]
    fn a_covered_node_gets_the_click_focus_move_and_press() {
        let mut host = host_with_page();
        host.set_focus_with_events(node(&host, 0), false);
        let mut seen = host.logs().len();
        assert!(press(&mut host, 3));
        assert_eq!(
            take(&host, &mut seen),
            "blur@field,focus@hidden,press@hidden"
        );
        assert_eq!(
            host.doc.input.focused,
            node(&host, 3),
            "the button takes focus"
        );
    }

    #[test]
    fn a_fixed_trigger_over_a_scrolled_page_takes_the_click() {
        let mut host = host_with_page();
        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, 600.0) };
        host.commit_current();
        let mut seen = host.logs().len();
        press(&mut host, 6);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@fixed,pointerdown@fixed,pointerup@fixed,press@fixed"
        );
    }

    #[test]
    fn a_toggle_without_a_native_control_is_a_click() {
        let mut host = host_with_page();
        let mut seen = host.logs().len();
        let key = crate::a11y::node_key_of(node(&host, 2) as usize);
        host.a11y_perform_action(key, "toggle", None);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@trigger,pointerdown@trigger,pointerup@trigger,press@trigger"
        );
    }

    #[test]
    fn a_click_that_closes_a_popover_still_reaches_what_is_under_it() {
        let mut host = host_with_page();
        unsafe { host.doc.show_popover(node(&host, 7), true) };
        host.commit_current();
        let mut seen = host.logs().len();
        press(&mut host, 2);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@trigger,pointerdown@trigger,pointerup@trigger,dismiss@pop,press@trigger"
        );
        assert!(host.doc.overlays.entries.is_empty(), "the popover closed");
    }

    #[test]
    fn focus_moves_after_pointerdown_and_not_when_the_page_cancels_it() {
        let mut host = host_with_page();
        host.set_focus_with_events(node(&host, 0), false);
        let mut seen = host.logs().len();
        press(&mut host, 9);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@plain,pointerdown@plain,blur@field,focus@plain,pointerup@plain,press@plain",
            "focus moves once, after pointerdown"
        );

        host.set_focus_with_events(node(&host, 0), false);
        take(&host, &mut seen);
        press(&mut host, 8);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@grab,pointerdown@grab,pointerup@grab,press@grab"
        );
        assert_eq!(
            host.doc.input.focused,
            node(&host, 0),
            "a cancelled pointerdown keeps focus"
        );
    }
}
