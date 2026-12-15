//! An accessibility press is a click. The app hears `pointerdown`, `pointerup` and `press`, and
//! focus moves as a click moves it: a press on a button or on plain text takes focus from a text
//! field, and a menu trigger that opens on `pointerdown` opens. When something else shows at the
//! node's centre (an overlay over it, or a clip that scrolled it away), a click there would not
//! reach it, so the node gets the click's focus move and `press` without the pointer events.

use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;

use super::BakeDesktopHost;

/// The centre of a node's box `(x, y, w, h)` when it has an area inside a `vw` × `vh` window.
pub(super) fn click_point(rect: (f32, f32, f32, f32), vw: f32, vh: f32) -> Option<(f32, f32)> {
    let (x, y, w, h) = rect;
    if !(w > 0.0 && h > 0.0) {
        return None;
    }
    let (cx, cy) = (x + w * 0.5, y + h * 0.5);
    (cx >= 0.0 && cy >= 0.0 && cx < vw && cy < vh).then_some((cx, cy))
}

impl BakeDesktopHost {
    /// Clicks `target` as assistive technology presses it. Returns whether it was pressed.
    pub(super) fn a11y_click(&mut self, target: *mut Node) -> bool {
        if let Some((x, y)) = self.point_that_reaches(target) {
            self.handle_pointer_down(x, y);
            self.handle_pointer_up(x, y);
            self.handle_click(x, y);
            return true;
        }
        let focus = unsafe { self.nearest_focusable_ancestor(target) };
        self.set_focus_with_events(focus, false);
        let mut cur = target;
        let mut pressed = false;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_PRESS) != 0 {
                pressed = self
                    .runtime
                    .as_ref()
                    .is_some_and(|rt| rt.dispatch_event(cur, "press", 0.0, None));
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        self.commit_current();
        pressed
    }

    /// The centre of `target`, when a click there lands on it or inside it.
    fn point_that_reaches(&self, target: *mut Node) -> Option<(f32, f32)> {
        // Where the node shows: past the scroll of its scroll containers, except where a fixed
        // box ignores it.
        let r = unsafe { bounding_client_rect(target) };
        let (x, y) = click_point((r.x, r.y, r.w, r.h), self.doc.viewport_w, self.doc.viewport_h)?;
        let hit = unsafe { self.hit_test_desktop(x, y) };
        let reaches = !hit.is_null() && unsafe { Self::is_descendant_of(hit, target) };
        reaches.then_some((x, y))
    }
}

#[cfg(test)]
mod tests {
    use super::click_point;

    #[test]
    fn a_click_lands_at_the_centre_of_a_box_inside_the_window() {
        assert_eq!(click_point((10.0, 20.0, 100.0, 40.0), 320.0, 480.0), Some((60.0, 40.0)));
        assert_eq!(click_point((10.0, 20.0, 0.0, 40.0), 320.0, 480.0), None, "no area");
        assert_eq!(click_point((10.0, 500.0, 100.0, 40.0), 320.0, 480.0), None, "below the window");
        assert_eq!(click_point((-90.0, 0.0, 100.0, 40.0), 320.0, 480.0), None, "centre left of it");
    }

    /// A field, a line of text, a menu trigger that opens on `pointerdown`, a button under a
    /// cover, and a page tall enough to scroll under a fixed trigger. Each event is logged as
    /// `<type>@<name>`.
    fn host_with_page() -> crate::host::BakeDesktopHost {
        use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .page { position: relative; width: 320px } \
             .box { width: 100px; height: 40px } \
             .cover { position: absolute; left: 0; top: 120px; width: 320px; height: 100px } \
             .spacer { height: 2000px } \
             .fixed { position: fixed; left: 200px; top: 10px; width: 100px; height: 40px } \
             .pop { position: fixed; left: 200px; top: 300px; width: 100px; height: 40px }",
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
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "pointerover" || type === "pointerout") return 0;
                console.log("ev=" + type + "@" + (names[key] || key));
                return 1;
            }};
            __bn.commit();
            "#,
            div = Tag::Div as u32,
            input = Tag::Input as u32,
            button = Tag::Button as u32,
            pointer = HANDLER_POINTER,
            press = HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_click.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    fn take(host: &crate::host::BakeDesktopHost, seen: &mut usize) -> String {
        let logs = host.logs();
        let out: Vec<&str> = logs[*seen..]
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev="))
            .collect();
        *seen = logs.len();
        out.join(",")
    }

    fn node(host: &crate::host::BakeDesktopHost, i: usize) -> *mut bake_core::node::Node {
        unsafe {
            let page = (&(*host.doc.root).children)[0];
            (&(*page).children)[i]
        }
    }

    fn press(host: &mut crate::host::BakeDesktopHost, i: usize) -> bool {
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
            "pointerdown@trigger,pointerup@trigger,press@trigger",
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
    fn a_covered_node_gets_the_press_without_pointer_events() {
        let mut host = host_with_page();
        host.set_focus_with_events(node(&host, 0), false);
        let mut seen = host.logs().len();
        assert!(press(&mut host, 3));
        assert_eq!(take(&host, &mut seen), "blur@field,focus@hidden,press@hidden");
        assert_eq!(host.doc.input.focused, node(&host, 3), "the button takes focus");
    }

    #[test]
    fn a_fixed_trigger_over_a_scrolled_page_takes_the_click() {
        let mut host = host_with_page();
        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, 600.0) };
        host.commit_current();
        let mut seen = host.logs().len();
        press(&mut host, 6);
        assert_eq!(take(&host, &mut seen), "pointerdown@fixed,pointerup@fixed,press@fixed");
    }

    #[test]
    fn a_toggle_without_a_native_control_is_a_click() {
        let mut host = host_with_page();
        let mut seen = host.logs().len();
        let key = crate::a11y::node_key_of(node(&host, 2) as usize);
        host.a11y_perform_action(key, "toggle", None);
        assert_eq!(take(&host, &mut seen), "pointerdown@trigger,pointerup@trigger,press@trigger");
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
            "pointerdown@trigger,pointerup@trigger,dismiss@pop,press@trigger"
        );
        assert!(host.doc.overlays.entries.is_empty(), "the popover closed");
    }
}
