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

    fn host_with_bottom_anchored_modal_textbox(
        page_w: f32,
        page_h: f32,
        page_top: f32,
    ) -> crate::host::BakeDesktopHost {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(page_w, page_h, 1.0);
        host.set_modal_insets([page_top, 0.0, 0.0, 0.0]);
        host.load_stylesheet(
            "body { margin: 0 } \
             bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh; display: flex; flex-direction: column; justify-content: flex-end; box-sizing: border-box } \
             .sheet { display: flex; flex-direction: column; height: 200px; padding: 20px; box-sizing: border-box } \
             .field { width: 240px; height: 48px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var modal = __bn.create({modal});
            __bn.attr(modal, "aria-label", "Bottom sheet");
            var sheet = __bn.create({view});
            __bn.attr(sheet, "class", "sheet");
            var input = __bn.create({input});
            __bn.attr(input, "class", "field");
            __bn.attr(input, "aria-label", "Sheet input");
            __bn.insert(sheet, input, null);
            __bn.insert(modal, sheet, null);
            __bn.insert(root, modal, null);
            __bn.commit();
            __bn.showModal(modal);
            __bn.commit();
            "#,
            modal = Tag::Modal as u32,
            view = Tag::View as u32,
            input = Tag::TextInput as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_bottom_modal.js")
            .expect("eval");
        host
    }

    fn painted_frame_for(scene: &crate::scene::SceneFrame, node_key: u64) -> Frame {
        scene
            .records
            .iter()
            .find(|r| crate::a11y::node_key_of(r.node_ptr) == node_key)
            .expect("painted modal textbox record")
            .world_aabb()
    }

    #[test]
    fn first_frame_modal_a11y_matches_painted_rect_on_windows() {
        // Windows path: TITLEBAR_HEIGHT = 34.0, page 400x800, window 400x834.
        let win_page_top = crate::TITLEBAR_HEIGHT;
        let win_h = 800.0 + win_page_top;
        let mut win_host = host_with_bottom_anchored_modal_textbox(400.0, 800.0, win_page_top);
        assert!(win_host.sync_modal_layer(400.0, win_h, true));
        let win_tree = win_host
            .a11y_tree_in_window(win_page_top)
            .expect("windows a11y tree");
        let win_field = win_tree.find_by_role("textbox", Some("Sheet input"))[0];
        let win_field_key = win_field.node_key;
        let win_field_frame = win_field.frame;
        let win_scene = win_host.build_modal_scene(400.0, win_h);
        let win_painted = painted_frame_for(&win_scene, win_field_key);

        assert!(
            ((win_field_frame.y + win_page_top) - win_painted.y).abs() <= 0.5,
            "Windows first-frame modal a11y y ({}) must match painted window y ({}) (diff = {})",
            win_field_frame.y + win_page_top,
            win_painted.y,
            (win_field_frame.y + win_page_top) - win_painted.y,
        );
        for scale in [1.0, 1.5] {
            let a11y_px = crate::a11y_windows::frame_to_client_rect_px(
                win_field_frame,
                win_page_top,
                scale,
            );
            let drawn_px =
                crate::a11y_windows::frame_to_client_rect_px(win_painted, 0.0, scale);
            assert_eq!(
                a11y_px, drawn_px,
                "Windows UIA client rect must match painted modal rect at scale {scale}"
            );
        }
    }

    #[test]
    fn first_frame_modal_a11y_matches_painted_rect_on_macos() {
        // macOS path: page_top = 38.0, page 400x800, window 400x838.
        let mac_page_top = 38.0;
        let mac_h = 800.0 + mac_page_top;
        let mut mac_host = host_with_bottom_anchored_modal_textbox(400.0, 800.0, mac_page_top);
        assert!(mac_host.sync_modal_layer(400.0, mac_h, true));
        let mac_tree = mac_host
            .a11y_tree_in_window(mac_page_top)
            .expect("macOS a11y tree");
        let mac_field = mac_tree.find_by_role("textbox", Some("Sheet input"))[0];
        let mac_field_key = mac_field.node_key;
        let mac_field_frame = mac_field.frame;
        let mac_scene = mac_host.build_modal_scene(400.0, mac_h);
        let mac_painted = painted_frame_for(&mac_scene, mac_field_key);

        let mac_window_y = mac_field_frame.y + mac_page_top;
        assert!(
            (mac_window_y - mac_painted.y).abs() <= 0.5,
            "macOS first-frame modal a11y y ({mac_window_y}) must match painted window y ({}) (diff = {})",
            mac_painted.y,
            mac_window_y - mac_painted.y,
        );
        for flipped in [false, true] {
            let a11y_local_y = crate::a11y_macos::view_local_y(
                mac_window_y,
                mac_field_frame.h,
                mac_h as f64,
                flipped,
            );
            let drawn_local_y = crate::a11y_macos::view_local_y(
                mac_painted.y,
                mac_painted.h,
                mac_h as f64,
                flipped,
            );
            assert!(
                (a11y_local_y - drawn_local_y).abs() <= 0.5,
                "macOS view_local_y(flipped={flipped}) mismatch: a11y={a11y_local_y}, drawn={drawn_local_y}",
            );
        }
    }

    #[test]
    fn sync_modal_layer_is_zero_cost_when_unchanged_and_commits_on_transitions() {
        use bake_core::tags::Tag;
        let page_top = crate::TITLEBAR_HEIGHT;
        let mut host = crate::host::BakeDesktopHost::new(400.0, 800.0, 1.0);
        host.set_modal_insets([page_top, 0.0, 0.0, 0.0]);
        host.load_stylesheet(
            "body { margin: 0 } \
             bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh; display: flex; flex-direction: column; justify-content: flex-end; box-sizing: border-box } \
             .sheet { display: flex; flex-direction: column; height: 200px; padding: 20px; box-sizing: border-box } \
             .field { width: 240px; height: 48px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var modal = __bn.create({modal});
            __bn.attr(modal, "aria-label", "Bottom sheet");
            var sheet = __bn.create({view});
            __bn.attr(sheet, "class", "sheet");
            var input = __bn.create({input});
            __bn.attr(input, "class", "field");
            __bn.attr(input, "aria-label", "Sheet input");
            __bn.insert(sheet, input, null);
            __bn.insert(modal, sheet, null);
            __bn.insert(root, modal, null);
            __bn.commit();
            globalThis.__modal = modal;
            "#,
            modal = Tag::Modal as u32,
            view = Tag::View as u32,
            input = Tag::TextInput as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_modal_lifecycle.js")
            .expect("eval");
        host.build_scene(400.0, 800.0, 1.0);

        // 1. Ordinary non-modal frame: zero layout cost.
        let runs_idle = host.doc.layout_runs;
        assert!(!host.sync_modal_layer(400.0, 800.0 + page_top, true));
        assert_eq!(host.doc.layout_runs, runs_idle);

        // 2. Open modal -> sync_modal_layer commits once for the new modal viewport.
        let modal_ptr = unsafe {
            let root = host.doc.root;
            (&(*root).children)[0]
        };
        unsafe { host.doc.show_modal(modal_ptr) };
        host.commit_current();
        let runs_before_open = host.doc.layout_runs;
        assert!(host.sync_modal_layer(400.0, 800.0 + page_top, true));
        assert!(host.doc.layout_runs > runs_before_open);

        // 3. Steady modal frame (unchanged window size): zero redundant layout cost.
        let runs_steady = host.doc.layout_runs;
        assert!(host.sync_modal_layer(400.0, 800.0 + page_top, true));
        assert_eq!(host.doc.layout_runs, runs_steady);

        // 4. Window resize while modal is open -> commits and updates a11y to new height.
        let resized_h = 900.0;
        let runs_before_resize = host.doc.layout_runs;
        assert!(host.sync_modal_layer(400.0, resized_h, true));
        assert!(host.doc.layout_runs > runs_before_resize);
        let resized_tree = host.a11y_tree_in_window(page_top).expect("resized tree");
        let resized_field = resized_tree.find_by_role("textbox", Some("Sheet input"))[0];
        let resized_scene = host.build_modal_scene(400.0, resized_h);
        let resized_painted = painted_frame_for(&resized_scene, resized_field.node_key);
        assert!(
            ((resized_field.frame.y + page_top) - resized_painted.y).abs() <= 0.5,
            "Resized modal a11y y ({}) must match painted y ({})",
            resized_field.frame.y + page_top,
            resized_painted.y,
        );

        // 5. Modal closes -> clears modal viewport and commits once; next ordinary frame is free.
        unsafe { host.doc.hide_overlay(modal_ptr) };
        host.commit_current();
        assert!(!host.sync_modal_layer(400.0, resized_h, true));
        assert!(!host.separate_modal_layer());
        assert!(host.doc.modal_viewport().is_none());
        let runs_after_close = host.doc.layout_runs;
        assert!(!host.sync_modal_layer(400.0, resized_h, true));
        assert_eq!(host.doc.layout_runs, runs_after_close);
    }
}
