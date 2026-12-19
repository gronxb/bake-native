//! Where a presented sheet is in the accessibility tree. The host shows a non-modal
//! `<dialog open>` as a sheet centred in the window, wherever the page lays the dialog out, so
//! the frames of the dialog and of everything in it are where the sheet is shown.

use bake_core::style::Frame;

use super::DesktopA11yNode;

/// Moves the node `key` and everything under it, so that the node's frame starts where `shown`
/// starts. Nothing else moves. Returns whether the tree has the node.
pub fn place_subtree_at(tree: &mut DesktopA11yNode, key: u64, shown: Frame) -> bool {
    let Some(node) = find_mut(tree, key) else {
        return false;
    };
    let (dx, dy) = (shown.x - node.frame.x, shown.y - node.frame.y);
    shift(node, dx, dy);
    true
}

/// Moves the node `key` and everything under it by `(dx, dy)`. Nothing else moves. Returns
/// whether the tree has the node.
pub fn move_subtree_by(tree: &mut DesktopA11yNode, key: u64, dx: f32, dy: f32) -> bool {
    let Some(node) = find_mut(tree, key) else {
        return false;
    };
    shift(node, dx, dy);
    true
}

fn find_mut(node: &mut DesktopA11yNode, key: u64) -> Option<&mut DesktopA11yNode> {
    if node.node_key == key {
        return Some(node);
    }
    node.children.iter_mut().find_map(|c| find_mut(c, key))
}

fn shift(node: &mut DesktopA11yNode, dx: f32, dy: f32) {
    node.frame.x += dx;
    node.frame.y += dy;
    for child in &mut node.children {
        shift(child, dx, dy);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(key: u64, x: f32, y: f32, children: Vec<DesktopA11yNode>) -> DesktopA11yNode {
        DesktopA11yNode {
            node_key: key,
            frame: Frame {
                x,
                y,
                w: 10.0,
                h: 10.0,
            },
            children,
            ..DesktopA11yNode::default()
        }
    }

    fn origins(tree: &DesktopA11yNode) -> Vec<(u64, f32, f32)> {
        let mut out = vec![(tree.node_key, tree.frame.x, tree.frame.y)];
        for child in &tree.children {
            out.extend(origins(child));
        }
        out
    }

    #[test]
    fn the_sheet_and_what_is_in_it_move_together_and_the_page_stays() {
        let field = node(4, 20.0, 730.0, vec![node(5, 24.0, 734.0, vec![])]);
        let sheet = node(3, 0.0, 700.0, vec![field]);
        let mut tree = node(1, 0.0, 0.0, vec![node(2, 16.0, 40.0, vec![]), sheet]);
        let shown = Frame {
            x: 8.0,
            y: 300.0,
            w: 10.0,
            h: 10.0,
        };

        assert!(place_subtree_at(&mut tree, 3, shown));
        assert_eq!(
            origins(&tree),
            [
                (1, 0.0, 0.0),
                (2, 16.0, 40.0),
                (3, 8.0, 300.0),
                (4, 28.0, 330.0),
                (5, 32.0, 334.0),
            ]
        );
    }

    /// A sheet the page lays out at the bottom of the window, with a button in it. A click the
    /// button gets is logged as `press`, and a click that closes the sheet as `dismiss`.
    fn host_with_open_sheet() -> crate::host::BakeDesktopHost {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(400.0, 800.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } bake-modal { position: absolute; inset: auto 0 0 0; box-sizing: border-box; height: 200px; border: 0; padding: 20px } [role=button] { width: 80px; height: 40px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var sheet = __bn.create({dialog});
            __bn.attr(sheet, "open", "");
            __bn.attr(sheet, "aria-label", "Edit name");
            var done = __bn.create({button});
            __bn.attr(done, "role", "button");
            __bn.attr(done, "aria-label", "Done");
            __bn.handlers(done, {press});
            __bn.insert(sheet, done, null);
            __bn.insert(root, sheet, null);
            globalThis.__bnDispatch = function(key, type) {{
                if (type === "press" || type === "dismiss")
                    console.log("ev=" + type + "@" + (key === __bn.key(done) ? "done" : "sheet"));
                return 1;
            }};
            __bn.commit();
            "#,
            dialog = Tag::Modal as u32,
            button = Tag::View as u32,
            press = bake_core::style_keys::HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_sheet.js")
            .expect("eval");
        host.build_scene(400.0, 800.0, 1.0);
        host
    }

    #[test]
    fn a_click_in_the_middle_of_a_sheet_button_s_frame_presses_that_button() {
        let mut host = host_with_open_sheet();
        let tree = host.a11y_tree().expect("a live tree");
        let sheet = tree.find_by_role("dialog", Some("Edit name"))[0].frame;
        let done = tree.find_by_role("button", Some("Done"))[0].frame;

        // The sheet is 200px tall, in the middle of the 800px window, and the button keeps its
        // place in it.
        assert_eq!(
            (sheet.x, sheet.y, sheet.w, sheet.h),
            (0.0, 300.0, 400.0, 200.0)
        );
        assert_eq!((done.x, done.y, done.w, done.h), (20.0, 320.0, 80.0, 40.0));

        host.handle_click(done.x + done.w / 2.0, done.y + done.h / 2.0);
        let events: Vec<String> = host
            .logs()
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned))
            .collect();
        assert_eq!(events, ["press@done"]);
    }

    #[test]
    fn a_node_the_tree_does_not_have_moves_nothing() {
        let mut tree = node(1, 0.0, 0.0, vec![node(2, 16.0, 40.0, vec![])]);
        let before = origins(&tree);
        assert!(!place_subtree_at(&mut tree, 9, Frame::default()));
        assert_eq!(origins(&tree), before);
    }

    #[test]
    fn a_modal_drawn_over_the_whole_window_is_placed_where_that_layer_shows_it() {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(400.0, 800.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } [role=button] { display: block; width: 80px; height: 40px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var page = __bn.create({button});
            __bn.attr(page, "role", "button");
            __bn.attr(page, "aria-label", "Open");
            __bn.insert(root, page, null);
            var dialog = __bn.create({dialog});
            __bn.attr(dialog, "aria-label", "Note");
            var close = __bn.create({button});
            __bn.attr(close, "role", "button");
            __bn.attr(close, "aria-label", "Close");
            __bn.insert(dialog, close, null);
            __bn.insert(root, dialog, null);
            __bn.commit();
            __bn.showModal(dialog);
            __bn.commit();
            "#,
            dialog = Tag::Modal as u32,
            button = Tag::View as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_modal_layer.js")
            .expect("eval");
        host.build_scene(400.0, 800.0, 1.0);
        let frame = |tree: &DesktopA11yNode, role: &str, name: &str| {
            tree.find_by_role(role, Some(name))[0].frame
        };
        let laid_out = host.a11y_tree().expect("a tree");

        // The modal shares the page's layer: the window shows everything where it is laid out.
        let shown = host.a11y_tree_in_window(34.0).expect("a tree");
        assert_eq!(
            frame(&shown, "button", "Close"),
            frame(&laid_out, "button", "Close")
        );

        // Its own layer starts at the window's top, 34 above the page.
        host.set_separate_modal_layer(true);
        let shown = host.a11y_tree_in_window(34.0).expect("a tree");
        let close = frame(&laid_out, "button", "Close");
        assert_eq!(
            frame(&shown, "button", "Close"),
            Frame {
                y: close.y - 34.0,
                ..close
            }
        );
        assert_eq!(
            frame(&shown, "button", "Open"),
            frame(&laid_out, "button", "Open")
        );
    }
}
