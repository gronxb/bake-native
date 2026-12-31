//! `pressin` and `pressout` for a mouse. A mouse press shows at once, so there is nothing to time:
//! it begins with the button and ends when the button or the mouse leaves the pressed node.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::doc::press_listener;
use bake_core::node::Node;

use super::BakeDesktopHost;

impl BakeDesktopHost {
    /// The button went down on the node `id`. Returns whether the app handled it.
    pub(super) fn press_in(&mut self, id: u64, x: f32, y: f32) -> bool {
        let Some(hit) = self.live_node(id) else { return false };
        let listening = unsafe { press_listener(hit) };
        if listening.is_null() {
            return false;
        }
        self.press_told = Some(unsafe { u64::from((*listening).layout_id) });
        self.send_press_event("pressin", listening, x, y, 1)
    }

    /// The press ended. If the node it was sent to is gone, JavaScript still knows who heard it.
    pub(super) fn press_out(&mut self, x: f32, y: f32, buttons: u8) -> bool {
        let Some(id) = self.press_told.take() else { return false };
        let node = self.live_node(id).unwrap_or(self.doc.root);
        !node.is_null() && self.send_press_event("pressout", node, x, y, buttons)
    }

    /// Whether the mouse, now over `hit`, is off the node whose press it holds.
    pub(super) fn off_pressed_node(&self, hit: *mut Node) -> bool {
        self.press_told
            .and_then(|id| self.live_node(id))
            .is_some_and(|node| unsafe { !Self::is_descendant_of(hit, node) })
    }

    fn send_press_event(&mut self, name: &str, node: *mut Node, x: f32, y: f32, buttons: u8) -> bool {
        // As for `pointerdown`: a listener reads the layout with the new `:active`.
        let (w, h) = (self.doc.viewport_w, self.doc.viewport_h);
        unsafe { self.doc.commit(w, h) };
        let payload = self.pointer_event_value(x, y, buttons);
        // The number is how long the press waited to show: a mouse press does not wait.
        self.runtime
            .as_ref()
            .is_some_and(|rt| rt.dispatch_event(node, name, 0.0, Some(&payload)))
    }
}

#[cfg(test)]
mod tests {
    use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS, HANDLER_PRESS_STATE};
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    /// A card that hears its press, 100 by 40, on an empty page. While it is pressed it is 60 high.
    fn host(on_event: &str) -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .card { width: 100px; height: 40px } .card:active { height: 60px }",
        );
        let js = format!(
            r#"
            var root = __bn.root(), card = __bn.create({view});
            __bn.className(card, "card");
            __bn.handlers(card, {mask});
            __bn.insert(root, card, null);
            globalThis.__bnDispatch = function(key, type, held, extra) {{
                if (/^(press|pressin|pressout|pointerdown|pointerup)$/.test(type)) {{
                    var at = key === __bn.key(card) ? "card" + __bn.rect(card).height : "other";
                    console.log("ev=" + type + "@" + at);
                }}
                {on_event}
                return 1;
            }};
            __bn.commit();
            "#,
            view = Tag::View as u32,
            mask = HANDLER_POINTER | HANDLER_PRESS | HANDLER_PRESS_STATE,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "press_events.js").unwrap();
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    fn events(host: &BakeDesktopHost) -> Vec<String> {
        host.logs().iter().filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned)).collect()
    }

    #[test]
    fn a_click_shows_the_press_ends_it_and_then_presses() {
        let mut host = host("");
        host.handle_pointer_down(10.0, 10.0);
        host.handle_pointer_up(10.0, 10.0);
        host.handle_click(10.0, 10.0);
        assert_eq!(
            events(&host),
            ["pointerdown@card60", "pressin@card60", "pointerup@card40", "pressout@card40", "press@card40"],
        );
    }

    #[test]
    fn a_mouse_that_leaves_the_node_ends_the_press_once() {
        let mut host = host("");
        host.handle_pointer_down(10.0, 10.0);
        host.handle_pointer_move(50.0, 20.0, true);
        assert!(!events(&host).iter().any(|e| e.starts_with("pressout")));
        host.handle_pointer_move(200.0, 200.0, true);
        host.handle_pointer_move(10.0, 10.0, true);
        host.handle_pointer_up(10.0, 10.0);
        let events = events(&host);
        assert_eq!(events.iter().filter(|e| e.starts_with("pressin")).count(), 1);
        assert_eq!(events.iter().filter(|e| e.starts_with("pressout")).count(), 1);
    }

    #[test]
    fn a_node_that_its_own_press_removed_still_lets_the_press_end() {
        let mut host = host(r#"if (type === "pressin") { __bn.remove(root, card); __bn.commit(); }"#);
        host.handle_pointer_down(10.0, 10.0);
        host.handle_pointer_up(10.0, 10.0);
        assert_eq!(events(&host), ["pointerdown@card60", "pressin@card60", "pointerup@other", "pressout@other"]);
    }

    #[test]
    fn a_press_on_the_empty_page_tells_nobody() {
        let mut host = host("");
        host.handle_pointer_down(200.0, 200.0);
        host.handle_pointer_up(200.0, 200.0);
        assert!(!events(&host).iter().any(|e| e.starts_with("pressin") || e.starts_with("pressout")));
    }
}
