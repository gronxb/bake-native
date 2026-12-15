//! Accessibility nodes for host-painted navigation chrome (`<Header>` and `<TabBar>`).
//!
//! The header title, its bar buttons and the tab bar items exist only in the chrome node's JSON
//! payload: the host paints them, so the DOM snapshot has no nodes for them. This module adds
//! them under their chrome node, so VoiceOver and UI Automation can read and press them, and
//! resolves a press on one back to the event a click on the painted item sends.

use bake_core::style::Frame;

use crate::a11y::DesktopA11yNode;
use crate::scene::{HeaderPaint, TabBarPaint};

/// Real node keys are node pointers masked to 48 bits.
const NODE_KEY_MASK: u64 = 0x0000_FFFF_FFFF_FFFF;
const SLOT_SHIFT: u32 = 48;
/// Item slots use bits 48..53, which keeps every key below 2^53 and exact as a JSON number.
const MAX_SLOT: usize = 31;

const HEADER_TITLE_SLOT: usize = 1;
const HEADER_SUBTITLE_SLOT: usize = 2;
const HEADER_FIRST_ITEM_SLOT: usize = 3;

fn item_key(bar_key: u64, slot: usize) -> u64 {
    bar_key | ((slot as u64) << SLOT_SHIFT)
}

fn bar_key(node_ptr: usize) -> u64 {
    node_ptr as u64 & NODE_KEY_MASK
}

/// Whether `key` names a chrome item added by [`attach_chrome_nodes`] rather than a DOM node.
pub fn is_chrome_item_key(key: u64) -> bool {
    key >> SLOT_SHIFT != 0
}

/// The event a press on a chrome item sends to its chrome node, with the item's id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChromePress {
    pub node_ptr: usize,
    pub event: &'static str,
    pub id: String,
}

/// Resolve a press on the chrome item `key`. `None` when the item is gone, disabled or not
/// pressable (the header title).
pub fn resolve_chrome_press(
    key: u64,
    headers: &[HeaderPaint],
    tabbars: &[TabBarPaint],
) -> Option<ChromePress> {
    if !is_chrome_item_key(key) {
        return None;
    }
    let (owner, slot) = (key & NODE_KEY_MASK, (key >> SLOT_SHIFT) as usize);
    if let Some(tb) = tabbars.iter().find(|tb| bar_key(tb.node_ptr) == owner) {
        let item = tb.items.get(slot - 1).filter(|it| !it.disabled)?;
        return Some(ChromePress { node_ptr: tb.node_ptr, event: "tabselect", id: item.id.clone() });
    }
    let hdr = headers.iter().find(|h| bar_key(h.node_ptr) == owner)?;
    let item = hdr
        .left_items
        .iter()
        .chain(&hdr.right_items)
        .nth(slot.checked_sub(HEADER_FIRST_ITEM_SLOT)?)
        .filter(|it| !it.disabled)?;
    Some(ChromePress { node_ptr: hdr.node_ptr, event: "headeritem", id: item.id.clone() })
}

/// Add the painted header and tab bar items as children of their chrome nodes in `tree`.
pub fn attach_chrome_nodes(tree: &mut DesktopA11yNode, headers: &[HeaderPaint], tabbars: &[TabBarPaint]) {
    if headers.is_empty() && tabbars.is_empty() {
        return;
    }
    if let Some(tb) = tabbars.iter().find(|tb| bar_key(tb.node_ptr) == tree.node_key) {
        attach_tabbar(tree, tb);
    } else if let Some(hdr) = headers.iter().find(|h| bar_key(h.node_ptr) == tree.node_key) {
        attach_header(tree, hdr);
    }
    for child in &mut tree.children {
        attach_chrome_nodes(child, headers, tabbars);
    }
}

fn attach_tabbar(node: &mut DesktopA11yNode, tb: &TabBarPaint) {
    if let Some(bounds) = tb.items.iter().map(|it| it.hit_bounds).reduce(union) {
        node.frame = bounds;
    }
    for (idx, it) in tb.items.iter().enumerate().take(MAX_SLOT) {
        let label = if it.title.is_empty() { &it.id } else { &it.title };
        let mut tab = item_node(item_key(node.node_key, idx + 1), "tab", label, it.hit_bounds);
        tab.selected = it.selected;
        tab.disabled = it.disabled;
        if !it.disabled {
            tab.actions = vec!["invoke"];
        }
        node.children.push(tab);
    }
}

fn attach_header(node: &mut DesktopA11yNode, hdr: &HeaderPaint) {
    // `<Header>` renders as a `<header>` (banner) on the web.
    if node.role == "generic" {
        node.role = "banner";
    }
    node.frame = hdr.bounds;
    let key = node.node_key;
    if !hdr.title.is_empty() {
        node.children.push(item_node(item_key(key, HEADER_TITLE_SLOT), "text", &hdr.title, hdr.bounds));
    }
    if let Some(sub) = hdr.subtitle.as_deref().filter(|s| !s.is_empty()) {
        node.children.push(item_node(item_key(key, HEADER_SUBTITLE_SLOT), "text", sub, hdr.bounds));
    }
    let items = hdr.left_items.iter().chain(&hdr.right_items);
    for (idx, it) in items.enumerate().take(MAX_SLOT + 1 - HEADER_FIRST_ITEM_SLOT) {
        let label = if it.title.is_empty() { &it.id } else { &it.title };
        let mut button =
            item_node(item_key(key, HEADER_FIRST_ITEM_SLOT + idx), "button", label, it.hit_bounds);
        button.disabled = it.disabled;
        if !it.disabled {
            button.actions = vec!["invoke"];
        }
        node.children.push(button);
    }
}

fn union(a: Frame, b: Frame) -> Frame {
    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
    Frame { x, y, w: (a.x + a.w).max(b.x + b.w) - x, h: (a.y + a.h).max(b.y + b.h) - y }
}

fn item_node(node_key: u64, role: &'static str, label: &str, frame: Frame) -> DesktopA11yNode {
    DesktopA11yNode {
        node_key,
        role,
        label: label.to_owned(),
        value: String::new(),
        value_text: String::new(),
        hint: String::new(),
        test_id: String::new(),
        frame,
        disabled: false,
        focused: false,
        selected: false,
        modal: false,
        busy: false,
        invalid: false,
        required: false,
        has_popup: None,
        checked: None,
        checked_mixed: false,
        pressed: None,
        expanded: None,
        heading_level: 0,
        live_region: None,
        range_min: None,
        range_max: None,
        range_now: None,
        actions: Vec::new(),
        children: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::{parse_header_paint, parse_tabbar_paint};

    const BAR: usize = 0x7000_1234_5670;
    const HDR: usize = 0x7000_1234_9990;

    fn root_with(children: Vec<DesktopA11yNode>) -> DesktopA11yNode {
        let mut root = item_node(1, "generic", "", Frame::default());
        root.children = children;
        root
    }

    fn fixtures() -> (Vec<HeaderPaint>, Vec<TabBarPaint>) {
        let tb = parse_tabbar_paint(
            BAR,
            r#"{"selected":"b","tabs":[{"id":"a","title":"Inbox"},{"id":"b","label":"Settings"},{"id":"c","disabled":true}]}"#,
            Frame { x: 0.0, y: 430.0, w: 300.0, h: 50.0 },
            false,
        )
        .unwrap();
        let hdr = parse_header_paint(
            HDR,
            r#"{"title":"Mail","subtitle":"3 new","leftItems":[{"id":"back","title":"Back"}],"rightItems":[{"id":"x","systemImage":"plus","disabled":true}]}"#,
            Frame { x: 0.0, y: 0.0, w: 300.0, h: 44.0 },
            0.0,
            false,
        )
        .unwrap();
        (vec![hdr], vec![tb])
    }

    #[test]
    fn tab_bar_items_become_tabs_with_state_frames_and_actions() {
        let (headers, tabbars) = fixtures();
        let mut tree = root_with(vec![item_node(bar_key(BAR), "tablist", "", Frame::default())]);
        attach_chrome_nodes(&mut tree, &headers, &tabbars);
        let list = &tree.children[0];
        assert_eq!(list.frame, Frame { x: 0.0, y: 430.0, w: 300.0, h: 50.0 });
        let got: Vec<_> = list
            .children
            .iter()
            .map(|t| (t.role, t.label.as_str(), t.selected, t.disabled, t.actions.clone()))
            .collect();
        assert_eq!(
            got,
            [
                ("tab", "Inbox", false, false, vec!["invoke"]),
                ("tab", "Settings", true, false, vec!["invoke"]),
                ("tab", "c", false, true, vec![]),
            ]
        );
        assert_eq!(list.children[1].frame, tabbars[0].items[1].hit_bounds);
    }

    #[test]
    fn header_becomes_a_banner_with_title_subtitle_and_buttons() {
        let (headers, tabbars) = fixtures();
        let mut tree = root_with(vec![item_node(bar_key(HDR), "generic", "", Frame::default())]);
        attach_chrome_nodes(&mut tree, &headers, &tabbars);
        let banner = &tree.children[0];
        assert_eq!(banner.role, "banner");
        let got: Vec<_> = banner.children.iter().map(|c| (c.role, c.label.as_str(), c.disabled)).collect();
        assert_eq!(
            got,
            [("text", "Mail", false), ("text", "3 new", false), ("button", "Back", false), ("button", "x", true)]
        );
    }

    #[test]
    fn presses_resolve_to_the_click_event_and_skip_disabled_or_static_items() {
        let (headers, tabbars) = fixtures();
        let mut tree = root_with(vec![
            item_node(bar_key(HDR), "generic", "", Frame::default()),
            item_node(bar_key(BAR), "tablist", "", Frame::default()),
        ]);
        attach_chrome_nodes(&mut tree, &headers, &tabbars);
        let press = |k| resolve_chrome_press(k, &headers, &tabbars).map(|p| (p.node_ptr, p.event, p.id));
        let [title, subtitle, back, plus] = [0, 1, 2, 3].map(|i| tree.children[0].children[i].node_key);
        let [inbox, settings, locked] = [0, 1, 2].map(|i| tree.children[1].children[i].node_key);
        assert_eq!(press(inbox), Some((BAR, "tabselect", "a".to_owned())));
        assert_eq!(press(settings), Some((BAR, "tabselect", "b".to_owned())));
        assert_eq!(press(back), Some((HDR, "headeritem", "back".to_owned())));
        for k in [locked, plus, title, subtitle, bar_key(BAR), item_key(bar_key(BAR), 9)] {
            assert_eq!(press(k), None, "key {k:#x}");
        }
        for k in [inbox, settings, locked, title, back] {
            assert!(is_chrome_item_key(k) && k < 1 << 53);
        }
        assert!(!is_chrome_item_key(bar_key(BAR)));
    }
}
