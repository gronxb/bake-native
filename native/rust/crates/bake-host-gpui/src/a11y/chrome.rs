//! The native header and tab bar in the accessibility tree.
//!
//! A `<Header>` and a `<TabBar>` are one node each. Their title, bar buttons and tabs are painted
//! by the host from the node's payload, so the tree had a bar with nothing in it: a screen reader
//! had no title to read and no button or tab to press. Here each bar gets its parts as children,
//! at the place the window shows them: the title as a heading, a bar item as a button, a tab as a
//! tab.
//!
//! A part is not a node. Its key is its bar's key with the part's number in the bits above the
//! ones a node's key uses, so it stays the same from one tree to the next, and the host presses
//! the part a key names (`BakeDesktopHost::a11y_perform_action`).

use bake_core::style::Frame;

use super::DesktopA11yNode;
use crate::scene::{HeaderItemPaint, HeaderPaint, TabBarPaint};

/// A node's key is its address in these low bits (`AxNodeSnapshot::node_key`).
const NODE_KEY_BITS: u32 = 48;
const NODE_KEY_MASK: u64 = (1 << NODE_KEY_BITS) - 1;

/// The key of the bar node at `node_ptr`, as the tree has it.
pub(crate) fn bar_key(node_ptr: usize) -> u64 {
    node_ptr as u64 & NODE_KEY_MASK
}

/// The key of part `part` of the bar `bar`.
pub(crate) fn part_key(bar: u64, part: usize) -> u64 {
    (bar & NODE_KEY_MASK) | ((part as u64 + 1) << NODE_KEY_BITS)
}

/// The bar and the part a key names; `None` for the key of a node.
pub(crate) fn part_of(key: u64) -> Option<(u64, usize)> {
    let number = key >> NODE_KEY_BITS;
    (number != 0).then(|| (key & NODE_KEY_MASK, number as usize - 1))
}

/// What pressing a part tells the app: the bar's node and the item's id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ChromePress {
    HeaderItem { node_ptr: usize, id: String },
    Tab { node_ptr: usize, id: String },
}

/// A header's parts in order: the title, then the items on its left, then the ones on its right.
fn header_items(header: &HeaderPaint) -> impl Iterator<Item = &HeaderItemPaint> {
    header.left_items.iter().chain(header.right_items.iter())
}

/// The press the part `part` of the bar `bar` makes: `None` for a part that is not there, the
/// title, and a disabled item.
pub(crate) fn press_of(
    headers: &[HeaderPaint],
    tab_bars: &[TabBarPaint],
    bar: u64,
    part: usize,
) -> Option<ChromePress> {
    if let Some(header) = headers.iter().find(|h| bar_key(h.node_ptr) == bar) {
        let item = header_items(header).nth(part.checked_sub(1)?)?;
        return (!item.disabled)
            .then(|| ChromePress::HeaderItem { node_ptr: header.node_ptr, id: item.id.clone() });
    }
    let tabs = tab_bars.iter().find(|t| bar_key(t.node_ptr) == bar)?;
    let tab = tabs.items.get(part)?;
    (!tab.disabled).then(|| ChromePress::Tab { node_ptr: tabs.node_ptr, id: tab.id.clone() })
}

/// What an item is called: its title, else the id the app gave it (an icon has no title).
fn item_name<'a>(title: &'a str, id: &'a str) -> &'a str {
    if title.trim().is_empty() { id } else { title }
}

fn part(key: u64, role: &'static str, label: &str, frame: Frame) -> DesktopA11yNode {
    DesktopA11yNode {
        node_key: key,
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
        scrolls_x: false,
        scrolls_y: false,
        actions: Vec::new(),
        children: Vec::new(),
    }
}

/// A part the app hears a press of: it says so unless it is disabled. Its badge is its hint, not
/// its value: the value of a tab or a button is the state it is in (a tab's `1` reads as selected).
fn pressable(mut node: DesktopA11yNode, disabled: bool, badge: Option<&str>) -> DesktopA11yNode {
    node.disabled = disabled;
    node.hint = badge.unwrap_or("").to_owned();
    if !disabled {
        node.actions = vec!["invoke"];
    }
    node
}

/// The parts of a header: its title as the page's heading, then one button for each item.
pub(crate) fn header_parts(header: &HeaderPaint) -> Vec<DesktopA11yNode> {
    let bar = bar_key(header.node_ptr);
    let mut parts = Vec::new();
    if !header.title.trim().is_empty() {
        let mut title = part(part_key(bar, 0), "heading", &header.title, header.bounds);
        title.heading_level = 1;
        title.value = header.subtitle.clone().unwrap_or_default();
        parts.push(title);
    }
    for (index, item) in header_items(header).enumerate() {
        let button = part(part_key(bar, index + 1), "button", item_name(&item.title, &item.id), item.hit_bounds);
        parts.push(pressable(button, item.disabled, item.badge.as_deref()));
    }
    parts
}

/// The parts of a tab bar: one tab for each item, the shown one selected.
pub(crate) fn tab_parts(tabs: &TabBarPaint) -> Vec<DesktopA11yNode> {
    let bar = bar_key(tabs.node_ptr);
    tabs.items
        .iter()
        .enumerate()
        .map(|(index, item)| {
            let mut tab = part(part_key(bar, index), "tab", item_name(&item.title, &item.id), item.hit_bounds);
            tab.selected = item.selected;
            pressable(tab, item.disabled, item.badge.as_deref())
        })
        .collect()
}

/// The smallest frame that holds every frame given; `None` for none.
fn union(frames: impl Iterator<Item = Frame>) -> Option<Frame> {
    frames.reduce(|a, b| {
        let (x, y) = (a.x.min(b.x), a.y.min(b.y));
        Frame { x, y, w: (a.x + a.w).max(b.x + b.w) - x, h: (a.y + a.h).max(b.y + b.h) - y }
    })
}

fn node_mut(tree: &mut DesktopA11yNode, key: u64) -> Option<&mut DesktopA11yNode> {
    if tree.node_key == key {
        return Some(tree);
    }
    tree.children.iter_mut().find_map(|child| node_mut(child, key))
}

/// Gives each bar of the tree its parts, and the frame the window shows the bar at (the page lays
/// a bar out where it stands in the document; the host pins it to an edge of the window).
pub(crate) fn attach_chrome(tree: &mut DesktopA11yNode, headers: &[HeaderPaint], tab_bars: &[TabBarPaint]) {
    for header in headers {
        if let Some(node) = node_mut(tree, bar_key(header.node_ptr)) {
            node.frame = header.bounds;
            node.children.splice(0..0, header_parts(header));
        }
    }
    for tabs in tab_bars {
        if let Some(node) = node_mut(tree, bar_key(tabs.node_ptr)) {
            if let Some(frame) = union(tabs.items.iter().map(|item| item.hit_bounds)) {
                node.frame = frame;
            }
            node.children.splice(0..0, tab_parts(tabs));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::TabBarItemPaint;

    const HEADER: usize = 0x1_0000_1000;
    const TABS: usize = 0x1_0000_2000;

    fn frame(x: f32, y: f32, w: f32, h: f32) -> Frame {
        Frame { x, y, w, h }
    }

    fn item(id: &str, title: &str, x: f32) -> HeaderItemPaint {
        HeaderItemPaint {
            id: id.to_owned(),
            title: title.to_owned(),
            system_image: None,
            badge: None,
            disabled: false,
            hit_bounds: frame(x, 0.0, 44.0, 44.0),
        }
    }

    fn header() -> HeaderPaint {
        let mut star = item("star", "", 300.0);
        star.system_image = Some("star.fill".to_owned());
        star.badge = Some("3".to_owned());
        let mut add = item("add", "Add", 346.0);
        add.disabled = true;
        HeaderPaint {
            node_ptr: HEADER,
            bounds: frame(0.0, 0.0, 390.0, 44.0),
            title: "Contacts".to_owned(),
            subtitle: Some("12 people".to_owned()),
            large_title: false,
            collapsed: false,
            transparent: false,
            shadow_visible: true,
            bg_argb: 0,
            tint_argb: 0,
            title_argb: 0,
            divider_argb: 0,
            left_items: vec![item("back", "Back", 0.0)],
            right_items: vec![star, add],
        }
    }

    fn tab(id: &str, title: &str, x: f32, selected: bool) -> TabBarItemPaint {
        TabBarItemPaint {
            id: id.to_owned(),
            title: title.to_owned(),
            badge: None,
            disabled: false,
            selected,
            icon_path: None,
            selected_icon_path: None,
            hit_bounds: frame(x, 794.0, 130.0, 50.0),
        }
    }

    fn tab_bar() -> TabBarPaint {
        let mut inbox = tab("inbox", "Inbox", 130.0, false);
        inbox.badge = Some("2".to_owned());
        let mut about = tab("about", "About", 260.0, false);
        about.disabled = true;
        TabBarPaint {
            node_ptr: TABS,
            items: vec![tab("home", "Home", 0.0, true), inbox, about],
            labeled: true,
            bg_argb: 0,
            tint_argb: 0,
            inactive_tint_argb: 0,
            divider_argb: 0,
        }
    }

    #[test]
    fn a_part_key_names_its_bar_and_its_part_and_is_never_a_node_key() {
        let bar = bar_key(HEADER);
        assert_eq!(part_of(bar), None, "a node's key names no part");
        for part in [0, 1, 7, 4000] {
            let key = part_key(bar, part);
            assert_ne!(key, bar);
            assert_eq!(part_of(key), Some((bar, part)));
        }
        assert_ne!(part_key(bar, 1), part_key(bar_key(TABS), 1), "the same part of another bar");
        // A node's address keeps to its bits, so no node's key collides with a part's.
        assert_eq!(bar_key(usize::MAX) >> NODE_KEY_BITS, 0);
    }

    #[test]
    fn a_header_has_its_title_as_a_heading_and_each_item_as_a_button() {
        let parts = header_parts(&header());
        let seen: Vec<_> = parts.iter().map(|p| (p.role, p.label.as_str(), p.hint.as_str())).collect();
        assert_eq!(
            seen,
            [
                ("heading", "Contacts", ""),
                ("button", "Back", ""),
                // An icon has no title: it is called by the id the app gave it, and hints its badge.
                ("button", "star", "3"),
                ("button", "Add", ""),
            ]
        );
        assert_eq!(parts[0].value, "12 people", "the subtitle");
        assert!(parts[1..].iter().all(|item| item.value.is_empty()), "a badge is no value");
        assert_eq!(parts[0].heading_level, 1);
        assert_eq!(parts[0].frame, frame(0.0, 0.0, 390.0, 44.0));
        assert!(parts[0].actions.is_empty(), "a title takes no press");
        assert_eq!(parts[2].frame, frame(300.0, 0.0, 44.0, 44.0));
        assert_eq!(parts[2].actions, ["invoke"]);
        assert!(parts[3].disabled && parts[3].actions.is_empty());

        let mut untitled = header();
        untitled.title = "  ".to_owned();
        assert_eq!(header_parts(&untitled)[0].role, "button", "no heading without a title");
        // The items keep their keys whether or not a title stands before them.
        assert_eq!(header_parts(&untitled)[0].node_key, parts[1].node_key);
    }

    #[test]
    fn a_tab_bar_has_each_item_as_a_tab_and_says_which_one_shows() {
        let parts = tab_parts(&tab_bar());
        let seen: Vec<_> = parts.iter().map(|p| (p.role, p.label.as_str(), p.selected, p.disabled)).collect();
        assert_eq!(
            seen,
            [("tab", "Home", true, false), ("tab", "Inbox", false, false), ("tab", "About", false, true)]
        );
        assert_eq!(parts[1].hint, "2");
        assert!(parts.iter().all(|tab| tab.value.is_empty()), "a badge is no value");
        assert_eq!(parts[1].frame, frame(130.0, 794.0, 130.0, 50.0));
        assert_eq!(parts[1].actions, ["invoke"]);
        assert!(parts[2].actions.is_empty());
    }

    #[test]
    fn pressing_a_part_names_the_item_the_app_hears() {
        let (headers, tab_bars) = (vec![header()], vec![tab_bar()]);
        let press = |key: u64| {
            let (bar, part) = part_of(key).expect("a part's key");
            press_of(&headers, &tab_bars, bar, part)
        };
        let header_keys: Vec<u64> = header_parts(&headers[0]).iter().map(|p| p.node_key).collect();
        assert_eq!(press(header_keys[0]), None, "the title");
        assert_eq!(press(header_keys[1]), Some(ChromePress::HeaderItem { node_ptr: HEADER, id: "back".into() }));
        assert_eq!(press(header_keys[2]), Some(ChromePress::HeaderItem { node_ptr: HEADER, id: "star".into() }));
        assert_eq!(press(header_keys[3]), None, "a disabled item");

        let tab_keys: Vec<u64> = tab_parts(&tab_bars[0]).iter().map(|p| p.node_key).collect();
        assert_eq!(press(tab_keys[0]), Some(ChromePress::Tab { node_ptr: TABS, id: "home".into() }));
        assert_eq!(press(tab_keys[1]), Some(ChromePress::Tab { node_ptr: TABS, id: "inbox".into() }));
        assert_eq!(press(tab_keys[2]), None, "a disabled tab");

        // A part that is not there, and a bar that is not there.
        assert_eq!(press_of(&headers, &tab_bars, bar_key(HEADER), 9), None);
        assert_eq!(press_of(&headers, &tab_bars, bar_key(TABS), 3), None);
        assert_eq!(press_of(&headers, &tab_bars, bar_key(0x1_0000_3000), 0), None);
    }

    #[test]
    fn each_bar_in_the_tree_gets_its_parts_and_the_frame_the_window_shows_it_at() {
        let mut tree = part(1, "generic", "", frame(0.0, 0.0, 390.0, 844.0));
        let mut header_node = part(bar_key(HEADER), "generic", "", frame(0.0, 0.0, 390.0, 96.0));
        header_node.children.push(part(5, "text", "inside", frame(0.0, 0.0, 10.0, 10.0)));
        // The page lays the tab bar out after its content, far below the window.
        let tabs_node = part(bar_key(TABS), "tablist", "", frame(0.0, 2400.0, 390.0, 50.0));
        tree.children = vec![header_node, part(9, "button", "Save", frame(0.0, 100.0, 80.0, 30.0)), tabs_node];

        attach_chrome(&mut tree, &[header()], &[tab_bar()]);

        let header_node = &tree.children[0];
        assert_eq!(header_node.frame, frame(0.0, 0.0, 390.0, 44.0));
        let labels: Vec<_> = header_node.children.iter().map(|c| c.label.as_str()).collect();
        assert_eq!(labels, ["Contacts", "Back", "star", "Add", "inside"], "its parts, then what it held");
        assert_eq!(tree.children[1].children.len(), 0, "another node is left alone");
        let tabs_node = &tree.children[2];
        assert_eq!(tabs_node.frame, frame(0.0, 794.0, 390.0, 50.0), "at the foot of the window");
        assert_eq!(tabs_node.children.len(), 3);

        // A bar the tree does not have (hidden from accessibility) gets nothing, and nothing breaks.
        let mut bare = part(1, "generic", "", frame(0.0, 0.0, 390.0, 844.0));
        attach_chrome(&mut bare, &[header()], &[tab_bar()]);
        assert!(bare.children.is_empty());
    }
}
