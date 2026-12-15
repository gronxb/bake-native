//! Assistive technology invoking a node does what a user's click on it does: the app hears the
//! pointer moving over it, `pointerdown`, `pointerup` and the click, so a control that acts on
//! `pointerdown` (a menu trigger, a select's option) acts on an invoke too. As a browser does
//! for its accessibility default action.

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
    /// Invoke `target` as a click on it does. Where the window shows the node and a click there
    /// reaches it, that click is made. Otherwise (covered, or out of view) the node hears the
    /// same events at the middle of its box. Returns whether the app handled the click.
    pub(super) fn invoke_as_click(&mut self, target: *mut Node) -> bool {
        let window = Frame {
            x: 0.0,
            y: 0.0,
            w: self.doc.viewport_w,
            h: self.doc.viewport_h,
        };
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
    /// `(x, y)`, with focus moved to it first.
    fn dispatch_click_sequence(&mut self, target: *mut Node, x: f32, y: f32) -> bool {
        self.set_focus_with_events(target, false);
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
        // Out of view, or of no size: no point the window shows.
        assert_eq!(click_point(frame(0.0, 900.0, 40.0, 40.0), WINDOW), None);
        assert_eq!(click_point(frame(-50.0, 10.0, 40.0, 40.0), WINDOW), None);
        assert_eq!(click_point(frame(10.0, 10.0, 0.0, 40.0), WINDOW), None);
    }
}

#[cfg(test)]
mod host_tests {
    use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    /// A menu trigger that listens to pointer events and presses, and below it a second one that
    /// a box covers. Each event is logged as `<type>@<id>`.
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
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_invoke.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    fn events(host: &BakeDesktopHost) -> Vec<String> {
        host.logs()
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned))
            .collect()
    }

    #[test]
    fn invoking_a_node_sends_what_a_click_on_it_sends() {
        let mut host = host_with_triggers();
        let tree = host.a11y_tree().expect("a tree");
        let open = tree.find_by_role("button", Some("Open"))[0].clone();
        assert!(host.a11y_perform_action(open.node_key, "invoke", None));
        assert_eq!(
            events(&host),
            ["pointerdown@Open", "pointerup@Open", "press@Open"]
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
            events(&host)[3..],
            ["pointerdown@Covered", "pointerup@Covered", "press@Covered"]
        );
    }
}
