//! The options of a native `<select>` as a menu assistive technology opens. The desktop host
//! draws no option list for a select, so a pop-up button on macOS shows its options the way
//! AppKit's does: pressed, it holds a menu with an item per option, and pressing an item chooses
//! that option and closes the menu. The menu and its items are no document nodes: their keys
//! are the select's with a place past every bar part's.

use bake_core::style::Frame;

use super::DesktopA11yNode;
use super::chrome::{chrome_part_key, split_chrome_part_key};

/// The place of a select's menu; its items follow it. Bar parts take the places below.
const MENU_PLACE: u16 = 0x8000;
/// The height of one item of the menu, which is laid out below the select.
const ITEM_HEIGHT: f32 = 24.0;

/// What a key names when it is a part of a select's options menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OptionsPart {
    Menu { select: u64 },
    Item { select: u64, index: usize },
}

/// The key of the item for option `index` of the select whose key is `select`.
pub fn option_item_key(select: u64, index: usize) -> u64 {
    chrome_part_key(select, MENU_PLACE + 1 + index as u16)
}

/// The part of a select's options menu `key` names, or `None` for any other key.
pub fn split_options_key(key: u64) -> Option<OptionsPart> {
    let (select, place) = split_chrome_part_key(key)?;
    match place {
        MENU_PLACE => Some(OptionsPart::Menu { select }),
        p if p > MENU_PLACE => Some(OptionsPart::Item { select, index: usize::from(p - MENU_PLACE - 1) }),
        _ => None,
    }
}

/// The menu of `select`'s options, laid out below it, one item per option, the chosen one
/// selected.
pub fn options_menu(select: &DesktopA11yNode) -> DesktopA11yNode {
    let f = select.frame;
    let items: Vec<DesktopA11yNode> = select
        .options
        .iter()
        .take(usize::from(u16::MAX - MENU_PLACE))
        .enumerate()
        .map(|(index, label)| DesktopA11yNode {
            node_key: option_item_key(select.node_key, index),
            role: "menuitem",
            label: label.clone(),
            selected: *label == select.value,
            frame: Frame { x: f.x, y: f.y + f.h + index as f32 * ITEM_HEIGHT, w: f.w, h: ITEM_HEIGHT },
            actions: vec!["invoke"],
            ..Default::default()
        })
        .collect();
    DesktopA11yNode {
        node_key: chrome_part_key(select.node_key, MENU_PLACE),
        role: "menu",
        frame: Frame { x: f.x, y: f.y + f.h, w: f.w, h: items.len() as f32 * ITEM_HEIGHT },
        children: items,
        ..Default::default()
    }
}

/// Puts the menu of the select whose key is `select` under that select in `tree`. Returns
/// whether the select is there.
pub fn attach_options_menu(tree: &mut DesktopA11yNode, select: u64) -> bool {
    if tree.node_key == select && !tree.options.is_empty() {
        let menu = options_menu(tree);
        tree.expanded = Some(true);
        tree.children.push(menu);
        return true;
    }
    tree.children.iter_mut().any(|c| attach_options_menu(c, select))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn select() -> DesktopA11yNode {
        DesktopA11yNode {
            node_key: 0x1234,
            role: "combobox",
            value: "Banana".into(),
            options: vec!["Apple".into(), "Banana".into()],
            frame: Frame { x: 10.0, y: 100.0, w: 200.0, h: 30.0 },
            ..Default::default()
        }
    }

    #[test]
    fn a_menu_item_per_option_below_the_select_and_keys_that_name_them() {
        let menu = options_menu(&select());
        assert_eq!(menu.role, "menu");
        let names: Vec<_> = menu.children.iter().map(|c| (c.role, c.label.as_str(), c.selected)).collect();
        assert_eq!(names, [("menuitem", "Apple", false), ("menuitem", "Banana", true)]);
        assert_eq!(menu.children[1].frame.y, 130.0 + ITEM_HEIGHT);
        assert_eq!(split_options_key(menu.node_key), Some(OptionsPart::Menu { select: 0x1234 }));
        assert_eq!(
            split_options_key(menu.children[1].node_key),
            Some(OptionsPart::Item { select: 0x1234, index: 1 })
        );
        // A document node's key and a bar part's are no part of a menu.
        assert_eq!(split_options_key(0x1234), None);
        assert_eq!(split_options_key(chrome_part_key(0x1234, 2)), None);
    }

    #[test]
    fn the_menu_goes_under_its_select_wherever_it_is() {
        let mut root = DesktopA11yNode { node_key: 1, role: "generic", ..Default::default() };
        root.children.push(DesktopA11yNode { node_key: 2, role: "generic", children: vec![select()], ..Default::default() });
        assert!(attach_options_menu(&mut root, 0x1234));
        let s = &root.children[0].children[0];
        assert_eq!(s.expanded, Some(true));
        assert_eq!(s.children[0].children.len(), 2);
        assert!(!attach_options_menu(&mut root, 0x9999), "no such select");
    }
}
