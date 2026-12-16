//! A native `<select>`'s options as a menu assistive technology opens and chooses from
//! ([`crate::a11y::select_menu`] lays it out). The menu is the accessibility tree's alone: the
//! window draws none.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::{ControlKind, SelectOptions};
use bake_core::node::Node;

use crate::a11y::node_key_of;
use crate::a11y::select_menu::OptionsPart;

use super::BakeDesktopHost;
use super::test_bridge::find_live_node;

impl BakeDesktopHost {
    /// Opens the options menu of `target` when it is a select with options. Returns whether it
    /// opened.
    pub(super) fn a11y_show_options(&mut self, target: *mut Node) -> bool {
        if unsafe { Self::select_options(target) }.is_none_or(|o| o.options.is_empty()) {
            return false;
        }
        self.a11y_options_open = node_key_of(target as usize);
        self.commit_current();
        true
    }

    /// A press on the menu or one of its items. An item chooses its option, as a change of the
    /// select's value, and closes the menu; the menu itself does nothing.
    pub(super) fn a11y_options_action(&mut self, part: OptionsPart, action: &str) -> bool {
        let OptionsPart::Item { select, index } = part else {
            return false;
        };
        if self.a11y_options_open != select || !matches!(action, "invoke" | "toggle") {
            return false;
        }
        self.a11y_options_open = 0;
        let target = unsafe { find_live_node(self.doc.root, |n| node_key_of(n as *const Node as usize) == select) };
        let value = unsafe { Self::select_options(target) }.and_then(|o| o.options.into_iter().nth(index)).map(|(v, _)| v);
        let Some(value) = value else {
            self.commit_current();
            return false;
        };
        self.a11y_perform_action(select, "setValue", Some(&value))
    }

    /// The options of `node` when it is a live select.
    unsafe fn select_options(node: *mut Node) -> Option<SelectOptions> {
        if node.is_null() || (*node).control.as_ref().is_none_or(|c| c.kind != ControlKind::Select) {
            return None;
        }
        SelectOptions::parse((*node).custom.as_ref()?.payload.as_deref()?)
    }
}

#[cfg(test)]
mod tests {
    use bake_core::tags::Tag;

    use crate::a11y::DesktopA11yNode;
    use crate::host::BakeDesktopHost;

    fn host_with_select() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var size = __bn.create({select});
            __bn.attr(size, "aria-label", "Size");
            __bn.customPayload(size, JSON.stringify({{ options: [{{ value: "s", label: "Small" }}, {{ value: "m", label: "Medium" }}] }}));
            __bn.insert(root, size, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "change") console.log("change=" + extra);
                return 1;
            }};
            __bn.commit();
            "#,
            select = Tag::Select as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_options.js").expect("eval");
        host.build_scene(400.0, 800.0, 1.0);
        host
    }

    fn size(host: &BakeDesktopHost) -> DesktopA11yNode {
        host.a11y_tree().expect("a tree").find_by_role("combobox", Some("Size"))[0].clone()
    }

    #[test]
    fn a_select_shows_its_options_as_a_menu_and_an_item_chooses_one() {
        let mut host = host_with_select();
        let select = size(&host);
        assert_eq!(select.options, ["Small", "Medium"]);
        assert!(select.children.is_empty(), "the menu is closed");

        assert!(host.a11y_perform_action(select.node_key, "showOptions", None));
        let open = size(&host);
        assert_eq!(open.expanded, Some(true));
        let items: Vec<_> = open.children[0].children.iter().map(|i| (i.role, i.label.clone(), i.selected)).collect();
        assert_eq!(items, [("menuitem", "Small".to_owned(), true), ("menuitem", "Medium".to_owned(), false)]);

        let medium = open.children[0].children[1].node_key;
        let seen = host.logs().len();
        assert!(host.a11y_perform_action(medium, "invoke", None));
        let after = size(&host);
        assert_eq!(after.value, "Medium");
        assert!(after.children.is_empty(), "choosing closes the menu");
        assert!(host.logs()[seen..].iter().any(|(_, m)| m == "change=m"), "the page hears the change");

        // A closed menu's item chooses nothing, and anything else done closes an open menu.
        assert!(!host.a11y_perform_action(medium, "invoke", None));
        assert!(host.a11y_perform_action(select.node_key, "showOptions", None));
        host.a11y_perform_action(select.node_key, "focus", None);
        assert!(size(&host).children.is_empty());
    }
}
