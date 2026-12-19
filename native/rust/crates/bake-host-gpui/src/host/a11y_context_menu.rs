//! An accessibility show-menu on a node that holds no menu of its own is a secondary click on it,
//! as a browser opens a node's context menu for one: the app hears the secondary button go down
//! and up at the middle of the part of the node the window shows.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::style::Frame;

use crate::a11y::{DesktopA11yNode, node_key_of};

use super::BakeDesktopHost;
use super::a11y_click::click_point;

fn frame_of(tree: &DesktopA11yNode, key: u64) -> Option<Frame> {
    if tree.node_key == key {
        return Some(tree.frame);
    }
    tree.children.iter().find_map(|c| frame_of(c, key))
}

impl BakeDesktopHost {
    /// A secondary click on `target`. Returns whether the app heard it; `false` when the window
    /// shows none of the node.
    pub(super) fn a11y_context_menu(&mut self, target: *mut Node) -> bool {
        let window = Frame { x: 0.0, y: 0.0, w: self.doc.viewport_w, h: self.doc.viewport_h };
        let frame = self
            .a11y_tree()
            .and_then(|tree| frame_of(&tree, node_key_of(target as usize)))
            .unwrap_or_default();
        let Some((x, y)) = click_point(frame, window) else {
            return false;
        };
        let down = self.handle_secondary_button(x, y, true);
        let up = self.handle_secondary_button(x, y, false);
        down || up
    }
}

#[cfg(test)]
mod tests {
    use bake_core::style_keys::HANDLER_POINTER;
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    #[test]
    fn a_show_menu_on_plain_text_is_a_secondary_click_on_it() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(".area { width: 200px; height: 80px }");
        let js = format!(
            r#"
            var root = __bn.root();
            var area = __bn.create({div});
            __bn.className(area, "area");
            __bn.handlers(area, {pointer});
            __bn.insert(root, area, null);
            __bn.text(area, "Right-click here");
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "pointerdown" || type === "pointerup")
                    console.log("ev=" + type + ":" + (extra && extra.button));
                return 1;
            }};
            __bn.commit();
            "#,
            div = Tag::View as u32,
            pointer = HANDLER_POINTER,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_context_menu.js").expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        let tree = host.a11y_tree().expect("a tree");
        let fn_find = |n: &crate::a11y::DesktopA11yNode| n.label == "Right-click here" || n.value == "Right-click here";
        fn find(n: &crate::a11y::DesktopA11yNode, f: &dyn Fn(&crate::a11y::DesktopA11yNode) -> bool) -> Option<u64> {
            if f(n) {
                return Some(n.node_key);
            }
            n.children.iter().find_map(|c| find(c, f))
        }
        let key = find(&tree, &fn_find).expect("the area");
        let seen = host.logs().len();
        assert!(host.a11y_perform_action(key, "showMenu", None));
        let events: Vec<_> = host.logs()[seen..].iter().filter_map(|(_, m)| m.strip_prefix("ev=")).map(str::to_owned).collect();
        assert_eq!(events, ["pointerdown:2", "pointerup:2"]);
        assert!(host.doc.input.focused.is_null(), "a secondary click moves no focus");
    }
}
