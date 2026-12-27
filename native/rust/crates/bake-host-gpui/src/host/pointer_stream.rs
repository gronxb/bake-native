//! Who a mouse's `pointermove` and `pointerup` are sent to.
//!
//! The host sends a pointer event to the nearest node with pointer handlers at or above the
//! node under the mouse, since no other node listens. A node that called `setPointerCapture`
//! must get the pointer's events wherever the mouse is: over a node with no handlers, over the
//! title bar, outside the window. The renderer keeps the capture table and sends a captured
//! pointer's event to the capturing node whatever node the host names, so the host's part is to
//! deliver every event of a press. A mouse can only be captured while its button is held
//! (Pointer Events: capture needs the active buttons state and ends with `pointerup`), so
//! outside a press an event over no listening node has nobody to hear it.

/// Who gets one `pointermove` or `pointerup`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PointerRecipient<N> {
    /// This node, the nearest one with pointer handlers under the mouse. The renderer sends the
    /// event to the capturing node instead while one holds the pointer.
    Node(N),
    /// No node is named: the renderer sends the event to the capturing node if there is one.
    CaptureOnly,
    /// Nobody can be listening.
    Nobody,
}

/// The recipient of a `pointermove` or `pointerup`, given the nearest node with pointer
/// handlers under the mouse and whether the event belongs to a press of the primary button
/// (the button is held, or this is the release that ends the press).
pub(super) fn pointer_recipient<N>(
    listening_under_mouse: Option<N>,
    in_press: bool,
) -> PointerRecipient<N> {
    match listening_under_mouse {
        Some(node) => PointerRecipient::Node(node),
        None if in_press => PointerRecipient::CaptureOnly,
        None => PointerRecipient::Nobody,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_listening_node_under_the_mouse_gets_the_event_pressed_or_not() {
        assert_eq!(
            pointer_recipient(Some("card"), false),
            PointerRecipient::Node("card")
        );
        assert_eq!(
            pointer_recipient(Some("card"), true),
            PointerRecipient::Node("card")
        );
    }

    #[test]
    fn during_a_press_an_event_over_no_listener_still_reaches_a_capturing_node() {
        assert_eq!(
            pointer_recipient::<&str>(None, true),
            PointerRecipient::CaptureOnly
        );
    }

    #[test]
    fn outside_a_press_an_event_over_no_listener_goes_nowhere() {
        assert_eq!(
            pointer_recipient::<&str>(None, false),
            PointerRecipient::Nobody
        );
    }

    /// A 100px card with pointer handlers at the top left of a page with none. Every event the
    /// host sends is logged as `<type>@<card|none>`.
    fn host_with_card() -> crate::host::BakeDesktopHost {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet("body { margin: 0 } .page { width: 320px; height: 480px } .card { width: 100px; height: 100px }");
        let js = format!(
            r#"
            var root = __bn.root();
            var page = __bn.create({div});
            __bn.className(page, "page");
            var card = __bn.create({div});
            __bn.className(card, "card");
            __bn.handlers(card, {pointer});
            __bn.insert(page, card, null);
            __bn.insert(root, page, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "pointerover") return 0;
                console.log("ev=" + type + "@" + (key === __bn.key(card) ? "card" : key === 0 ? "none" : key)
                    + ":" + extra.buttons);
                if (type === "pointermove") console.log("move=" + extra.clientX + "," + extra.clientY);
                return 1;
            }};
            __bn.commit();
            "#,
            div = Tag::View as u32,
            pointer = bake_core::style_keys::HANDLER_POINTER,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "pointer_stream.js")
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

    #[test]
    fn a_positioned_child_sends_the_pointer_and_click_to_its_logical_parent() {
        use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
        let mut host = crate::host::BakeDesktopHost::new(320., 480., 1.);
        host.load_stylesheet(
            "body { margin:0 } .row { width:80px; height:60px }
             .badge { position:relative; left:100px; width:40px; height:40px }",
        );
        let js = format!(
            r#"
            var row = __bn.create(0), badge = __bn.create(0);
            __bn.className(row, "row");
            __bn.className(badge, "badge");
            __bn.handlers(row, {});
            __bn.insert(row, badge, null);
            __bn.insert(__bn.root(), row, null);
            globalThis.__bnDispatch = function(key, type) {{
              if (/^(pointerdown|pointermove|pointerup|press)$/.test(type))
                console.log("ev=" + type + (key === __bn.key(row) ? "@row" : "@other"));
              return 1;
            }};
            __bn.commit();
            "#,
            HANDLER_POINTER | HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "lifted_pointer.js").expect("eval");
        host.build_scene(320., 480., 1.);
        let mut seen = host.logs().len();
        host.handle_pointer_down(110., 20.);
        host.handle_pointer_move(111., 20., true);
        host.handle_pointer_up(111., 20.);
        host.handle_click(111., 20.);
        assert_eq!(take(&host, &mut seen), "pointerdown@row,pointermove@row,pointerup@row,press@row");
    }

    #[test]
    fn a_lifted_badge_gives_the_card_one_pointer_stream_and_the_row_one_click() {
        use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
        let mut host = crate::host::BakeDesktopHost::new(320., 480., 1.);
        host.load_stylesheet(
            "body { margin:0 } .card { position:relative; width:160px; height:120px }
             .row { width:120px; height:80px } .badge { position:relative; width:40px; height:40px }",
        );
        let js = format!(r#"
            var b = __bn, card = b.create(0), row = b.create(0), badge = b.create(0);
            b.className(card, "card"); b.className(row, "row"); b.className(badge, "badge");
            b.handlers(card, {HANDLER_POINTER}); b.handlers(row, {HANDLER_PRESS});
            b.insert(row, badge, null); b.insert(card, row, null); b.insert(b.root(), card, null);
            globalThis.__bnDispatch = function(key, type) {{
              if (/^(pointerdown|pointerup|press)$/.test(type))
                console.log("ev=" + type + (key === b.key(card) ? "@card" : key === b.key(row) ? "@row" : "@other"));
              return 1;
            }};
            b.commit();
        "#);
        host.boot_hermes_and_eval(js.as_bytes(), "mixed_path.js").expect("eval");
        host.build_scene(320., 480., 1.);
        let mut seen = host.logs().len();
        host.handle_pointer_down(20., 20.);
        host.handle_pointer_up(20., 20.);
        host.handle_click(20., 20.);
        assert_eq!(take(&host, &mut seen), "pointerdown@card,pointerup@card,press@row");
    }

    #[test]
    fn a_press_delivers_its_moves_and_its_release_after_the_mouse_leaves_the_pressed_node() {
        let mut host = host_with_card();
        let mut seen = host.logs().len();

        host.handle_pointer_down(50.0, 50.0);
        host.handle_pointer_move(80.0, 60.0, true);
        assert_eq!(
            take(&host, &mut seen),
            "pointerdown@card:1,pointermove@card:1"
        );
        // Off the card, over a node with no pointer handlers, then outside the window.
        host.handle_pointer_move(200.0, 300.0, true);
        host.handle_pointer_move(-40.0, 900.0, true);
        assert_eq!(
            take(&host, &mut seen),
            "pointermove@none:1,pointermove@none:1"
        );
        // Released off the card: the release is delivered, and ends the press.
        host.handle_pointer_up(200.0, 300.0);
        assert_eq!(take(&host, &mut seen), "pointerup@none:0");
        host.handle_pointer_move(210.0, 300.0, false);
        host.handle_pointer_up(210.0, 300.0);
        assert_eq!(
            take(&host, &mut seen),
            "",
            "no press: nobody over there listens"
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_release_delivers_a_missing_drag_endpoint_before_capture_ends() {
        let mut host = host_with_card();
        let mut seen = host.logs().len();
        host.handle_pointer_down(50.0, 50.0);
        host.handle_pointer_move(50.0, 43.0, true);
        take(&host, &mut seen);
        host.handle_mouse_release(200.0, 300.0);
        assert_eq!(take(&host, &mut seen), "pointermove@none:1,pointerup@none:0");
        assert!(host.logs().iter().any(|(_, line)| line == "move=200,300"));

        host.handle_pointer_down(50.0, 50.0);
        host.handle_pointer_move(75.0, 80.0, true);
        host.handle_mouse_release(75.0, 80.0);
        assert_eq!(
            take(&host, &mut seen),
            "pointerdown@card:1,pointermove@card:1,pointerup@card:0"
        );
        host.handle_pointer_down(50.0, 50.0);
        host.handle_mouse_release(50.0, 50.0);
        assert_eq!(take(&host, &mut seen), "pointerdown@card:1,pointerup@card:0");
    }

    #[test]
    fn a_release_over_the_pressed_node_is_sent_to_it() {
        let mut host = host_with_card();
        let mut seen = host.logs().len();
        host.handle_pointer_down(50.0, 50.0);
        host.handle_pointer_up(60.0, 50.0);
        assert_eq!(
            take(&host, &mut seen),
            "pointerdown@card:1,pointerup@card:0"
        );
    }

    #[test]
    fn a_button_held_from_outside_the_page_is_no_press_of_the_page() {
        let mut host = host_with_card();
        let mut seen = host.logs().len();
        // The button went down elsewhere (the title bar): the page saw no pointerdown.
        host.handle_pointer_move(200.0, 300.0, true);
        assert_eq!(take(&host, &mut seen), "");
        host.handle_pointer_move(50.0, 50.0, true);
        assert_eq!(take(&host, &mut seen), "pointermove@card:1");
    }
}
