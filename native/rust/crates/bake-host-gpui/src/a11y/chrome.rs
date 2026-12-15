//! The native `<Header>` and `<TabBar>` in the accessibility tree.
//!
//! The host paints both bars from a JSON payload, so the document has one node for a whole bar
//! and none for what a user sees in it. This module gives the bar's node its parts as children:
//! a header's title (a heading) and bar buttons, a tab bar's tabs. Each part has a key of its
//! own, made from the bar's key and the part's place, and [`resolve_chrome_invoke`] turns a
//! part's key back into the event a click on that part sends.

use bake_core::style::Frame;

use super::DesktopA11yNode;
use crate::scene::{HeaderItemPaint, HeaderPaint, TabBarItemPaint, TabBarPaint};

/// A document node's key is its address, which fits the low 48 bits.
const NODE_KEY_BITS: u32 = 48;
const NODE_KEY_MASK: u64 = (1 << NODE_KEY_BITS) - 1;

/// The place of a header's title. Its bar buttons follow, left ones first.
const HEADER_TITLE_PLACE: u16 = 1;
const HEADER_FIRST_ITEM_PLACE: u16 = 2;
/// The place of a tab bar's first tab.
const TAB_FIRST_PLACE: u16 = 1;

/// The key a document node has in the tree.
pub fn node_key_of(node_ptr: usize) -> u64 {
    node_ptr as u64 & NODE_KEY_MASK
}

/// The key of the part at `place` (1 or more) of the bar whose node has `bar_key`.
pub fn chrome_part_key(bar_key: u64, place: u16) -> u64 {
    (u64::from(place) << NODE_KEY_BITS) | (bar_key & NODE_KEY_MASK)
}

/// The bar's key and the part's place for a key [`chrome_part_key`] made; `None` for the key
/// of a document node.
pub fn split_chrome_part_key(key: u64) -> Option<(u64, u16)> {
    let place = (key >> NODE_KEY_BITS) as u16;
    (place != 0).then_some((key & NODE_KEY_MASK, place))
}

/// Whether `key` names a part of a painted bar, not a document node.
pub fn is_chrome_part_key(key: u64) -> bool {
    split_chrome_part_key(key).is_some()
}

/// The event a click on a bar's part sends to the bar's node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChromeInvoke {
    pub node_ptr: usize,
    pub event: &'static str,
    pub item_id: String,
}

/// What invoking the part with `key` does: a header button sends `headeritem`, a tab
/// `tabselect`, each with the item's id. `None` for a title, a disabled item, and a key that
/// names no part of these bars.
pub fn resolve_chrome_invoke(
    headers: &[HeaderPaint],
    tab_bars: &[TabBarPaint],
    key: u64,
) -> Option<ChromeInvoke> {
    let (bar_key, place) = split_chrome_part_key(key)?;
    if let Some(header) = headers.iter().find(|h| node_key_of(h.node_ptr) == bar_key) {
        let index = usize::from(place.checked_sub(HEADER_FIRST_ITEM_PLACE)?);
        let item = header
            .left_items
            .iter()
            .chain(&header.right_items)
            .nth(index)?;
        return (!item.disabled).then(|| ChromeInvoke {
            node_ptr: header.node_ptr,
            event: "headeritem",
            item_id: item.id.clone(),
        });
    }
    let bar = tab_bars
        .iter()
        .find(|b| node_key_of(b.node_ptr) == bar_key)?;
    let item = bar
        .items
        .get(usize::from(place.checked_sub(TAB_FIRST_PLACE)?))?;
    (!item.disabled).then(|| ChromeInvoke {
        node_ptr: bar.node_ptr,
        event: "tabselect",
        item_id: item.id.clone(),
    })
}

/// The name a bar item has: its title, else its id, as the web's `aria-label` and the mobile
/// hosts' label.
fn item_name(title: &str, id: &str) -> String {
    if title.trim().is_empty() {
        id.to_owned()
    } else {
        title.to_owned()
    }
}

fn item_actions(disabled: bool) -> Vec<&'static str> {
    if disabled {
        Vec::new()
    } else {
        vec!["invoke", "focus"]
    }
}

fn header_button(bar_key: u64, place: u16, item: &HeaderItemPaint) -> DesktopA11yNode {
    DesktopA11yNode {
        node_key: chrome_part_key(bar_key, place),
        role: "button",
        label: item_name(&item.title, &item.id),
        value: item.badge.clone().unwrap_or_default(),
        frame: item.hit_bounds,
        disabled: item.disabled,
        actions: item_actions(item.disabled),
        ..DesktopA11yNode::default()
    }
}

/// Where the title shows: the bar between its left and its right buttons.
fn title_frame(header: &HeaderPaint) -> Frame {
    let bar = header.bounds;
    let left = header
        .left_items
        .iter()
        .map(|i| i.hit_bounds.x + i.hit_bounds.w)
        .fold(bar.x, f32::max);
    let right = header
        .right_items
        .iter()
        .map(|i| i.hit_bounds.x)
        .fold(bar.x + bar.w, f32::min);
    Frame {
        x: left,
        y: bar.y,
        w: (right - left).max(0.0),
        h: bar.h,
    }
}

/// A header's parts in reading order: left buttons, the title (a level 1 heading, described by
/// the subtitle), right buttons.
pub fn header_parts(header: &HeaderPaint) -> Vec<DesktopA11yNode> {
    let bar_key = node_key_of(header.node_ptr);
    let button = |(index, item): (usize, &HeaderItemPaint)| {
        header_button(bar_key, HEADER_FIRST_ITEM_PLACE + index as u16, item)
    };
    let mut parts: Vec<DesktopA11yNode> =
        header.left_items.iter().enumerate().map(button).collect();
    if !header.title.trim().is_empty() {
        parts.push(DesktopA11yNode {
            node_key: chrome_part_key(bar_key, HEADER_TITLE_PLACE),
            role: "heading",
            label: header.title.clone(),
            hint: header.subtitle.clone().unwrap_or_default(),
            frame: title_frame(header),
            heading_level: 1,
            ..DesktopA11yNode::default()
        });
    }
    let left_count = header.left_items.len();
    parts.extend(
        header
            .right_items
            .iter()
            .enumerate()
            .map(|(index, item)| button((left_count + index, item))),
    );
    parts
}

fn tab(bar_key: u64, place: u16, item: &TabBarItemPaint) -> DesktopA11yNode {
    DesktopA11yNode {
        node_key: chrome_part_key(bar_key, place),
        role: "tab",
        label: item_name(&item.title, &item.id),
        value: item.badge.clone().unwrap_or_default(),
        frame: item.hit_bounds,
        disabled: item.disabled,
        selected: item.selected,
        actions: item_actions(item.disabled),
        ..DesktopA11yNode::default()
    }
}

/// A tab bar's tabs, in order.
pub fn tab_bar_parts(bar: &TabBarPaint) -> Vec<DesktopA11yNode> {
    let bar_key = node_key_of(bar.node_ptr);
    bar.items
        .iter()
        .enumerate()
        .map(|(index, item)| tab(bar_key, TAB_FIRST_PLACE + index as u16, item))
        .collect()
}

/// Give every painted bar's node in `tree` its parts: a header becomes a `banner` holding
/// [`header_parts`], a tab bar a `tablist` holding [`tab_bar_parts`]. The bar's frame becomes
/// where the bar is painted, which is pinned to the window and not where layout left its node.
pub fn attach_chrome(
    tree: &mut DesktopA11yNode,
    headers: &[HeaderPaint],
    tab_bars: &[TabBarPaint],
) {
    if headers.is_empty() && tab_bars.is_empty() {
        return;
    }
    if let Some(header) = headers
        .iter()
        .find(|h| node_key_of(h.node_ptr) == tree.node_key)
    {
        tree.role = "banner";
        tree.frame = header.bounds;
        tree.children = header_parts(header);
        return;
    }
    if let Some(bar) = tab_bars
        .iter()
        .find(|b| node_key_of(b.node_ptr) == tree.node_key)
    {
        tree.role = "tablist";
        if let Some(frame) = bar.items.iter().map(|i| i.hit_bounds).reduce(union) {
            tree.frame = frame;
        }
        tree.children = tab_bar_parts(bar);
        return;
    }
    for child in &mut tree.children {
        attach_chrome(child, headers, tab_bars);
    }
}

fn union(a: Frame, b: Frame) -> Frame {
    let x = a.x.min(b.x);
    let y = a.y.min(b.y);
    Frame {
        x,
        y,
        w: (a.x + a.w).max(b.x + b.w) - x,
        h: (a.y + a.h).max(b.y + b.h) - y,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::{parse_header_paint, parse_tabbar_paint};

    const HEADER_NODE: usize = 0x7ff6_1234_5678;
    const TAB_NODE: usize = 0x7ff6_1234_9abc;

    fn header(payload: &str) -> HeaderPaint {
        let bounds = Frame {
            x: 0.0,
            y: 0.0,
            w: 400.0,
            h: 44.0,
        };
        parse_header_paint(HEADER_NODE, payload, bounds, 0.0, false).expect("a header")
    }

    fn contacts_header() -> HeaderPaint {
        header(
            r#"{"title":"Contacts","subtitle":"3 people",
                "leftItems":[{"id":"back","title":"Back"}],
                "rightItems":[{"id":"star","systemImage":"star.fill","badge":2},
                              {"id":"add","systemImage":"plus","disabled":true}]}"#,
        )
    }

    fn tab_bar() -> TabBarPaint {
        let payload = r#"{"selected":"inbox","items":[
            {"id":"today","title":"Today"},
            {"id":"inbox","title":"Inbox","badge":"4"},
            {"id":"profile","disabled":true}]}"#;
        let bounds = Frame {
            x: 0.0,
            y: 800.0,
            w: 300.0,
            h: 50.0,
        };
        parse_tabbar_paint(TAB_NODE, payload, bounds, false).expect("a tab bar")
    }

    #[test]
    fn a_part_key_names_its_bar_and_place_and_a_node_key_names_no_part() {
        let bar_key = node_key_of(HEADER_NODE);
        assert_eq!(split_chrome_part_key(bar_key), None);
        assert!(!is_chrome_part_key(bar_key));
        assert!(is_chrome_part_key(chrome_part_key(bar_key, 1)));
        for place in [1u16, 2, 7, u16::MAX] {
            let key = chrome_part_key(bar_key, place);
            assert_ne!(key, bar_key);
            assert_eq!(split_chrome_part_key(key), Some((bar_key, place)));
        }
        // A pointer's high bits are not part of a node's key.
        assert_eq!(node_key_of(0xffff_0000_0000_1000), 0x1000);
    }

    #[test]
    fn a_header_lists_left_buttons_then_its_title_then_right_buttons() {
        let parts = header_parts(&contacts_header());
        let summary: Vec<(&str, &str)> = parts.iter().map(|p| (p.role, p.label.as_str())).collect();
        assert_eq!(
            summary,
            [
                ("button", "Back"),
                ("heading", "Contacts"),
                ("button", "star"),
                ("button", "add")
            ]
        );

        let title = &parts[1];
        assert_eq!(title.heading_level, 1);
        assert_eq!(title.hint, "3 people");
        assert!(title.actions.is_empty());
        // The title's frame is the bar between the buttons on either side.
        assert!(title.frame.x >= parts[0].frame.x + parts[0].frame.w);
        assert!(title.frame.x + title.frame.w <= parts[2].frame.x);

        // An icon button is named by its id when it has no title, and carries its badge.
        let star = &parts[2];
        assert_eq!(star.value, "2");
        assert_eq!(star.actions, ["invoke", "focus"]);
        assert!(!star.disabled);
        let add = &parts[3];
        assert!(add.disabled);
        assert!(add.actions.is_empty());

        let mut keys: Vec<u64> = parts.iter().map(|p| p.node_key).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), parts.len(), "every part has its own key");
    }

    #[test]
    fn a_header_without_a_title_has_no_heading() {
        let parts = header_parts(&header(r#"{"rightItems":[{"id":"done","title":"Done"}]}"#));
        assert_eq!(parts.len(), 1);
        assert_eq!((parts[0].role, parts[0].label.as_str()), ("button", "Done"));
    }

    #[test]
    fn invoking_a_header_button_sends_headeritem_with_its_id() {
        let headers = [contacts_header()];
        let parts = header_parts(&headers[0]);
        let invoke = |key| resolve_chrome_invoke(&headers, &[], key);

        let back = invoke(parts[0].node_key).expect("back");
        assert_eq!(
            (back.node_ptr, back.event, back.item_id.as_str()),
            (HEADER_NODE, "headeritem", "back")
        );
        assert_eq!(invoke(parts[2].node_key).expect("star").item_id, "star");
        // The title is no button, a disabled button takes no press, and other keys name nothing.
        assert_eq!(invoke(parts[1].node_key), None);
        assert_eq!(invoke(parts[3].node_key), None);
        assert_eq!(invoke(node_key_of(HEADER_NODE)), None);
        assert_eq!(invoke(chrome_part_key(node_key_of(HEADER_NODE), 40)), None);
        assert_eq!(
            invoke(chrome_part_key(0x1000, HEADER_FIRST_ITEM_PLACE)),
            None
        );
    }

    #[test]
    fn a_tab_bar_lists_its_tabs_and_invoking_one_sends_tabselect() {
        let bars = [tab_bar()];
        let tabs = tab_bar_parts(&bars[0]);
        let summary: Vec<(&str, &str, bool)> = tabs
            .iter()
            .map(|t| (t.role, t.label.as_str(), t.selected))
            .collect();
        assert_eq!(
            summary,
            [
                ("tab", "Today", false),
                ("tab", "Inbox", true),
                ("tab", "profile", false)
            ]
        );
        assert_eq!(tabs[1].value, "4");
        assert_eq!(
            tabs[0].frame,
            Frame {
                x: 0.0,
                y: 800.0,
                w: 100.0,
                h: 50.0
            }
        );

        let today = resolve_chrome_invoke(&[], &bars, tabs[0].node_key).expect("today");
        assert_eq!(
            (today.node_ptr, today.event, today.item_id.as_str()),
            (TAB_NODE, "tabselect", "today")
        );
        assert_eq!(
            resolve_chrome_invoke(&[], &bars, tabs[2].node_key),
            None,
            "a disabled tab"
        );
    }

    #[test]
    fn attach_chrome_fills_the_bar_nodes_wherever_they_are_in_the_tree() {
        let node = |key: usize, role: &'static str| DesktopA11yNode {
            node_key: node_key_of(key),
            role,
            ..DesktopA11yNode::default()
        };
        let mut page = node(0x10, "generic");
        let mut wrapper = node(0x20, "generic");
        wrapper.children = vec![node(HEADER_NODE, "generic"), node(0x30, "button")];
        page.children = vec![wrapper, node(TAB_NODE, "tablist")];

        attach_chrome(&mut page, &[contacts_header()], &[tab_bar()]);

        let bar = &page.children[0].children[0];
        assert_eq!(bar.role, "banner");
        assert_eq!(
            bar.frame,
            Frame {
                x: 0.0,
                y: 0.0,
                w: 400.0,
                h: 44.0
            }
        );
        assert_eq!(bar.children.len(), 4);
        assert_eq!(page.find_by_role("heading", Some("Contacts")).len(), 1);
        assert_eq!(page.find_by_role("button", Some("star")).len(), 1);
        assert!(
            page.children[0].children[1].children.is_empty(),
            "other nodes are left alone"
        );

        let tabs = &page.children[1];
        assert_eq!(
            tabs.frame,
            Frame {
                x: 0.0,
                y: 800.0,
                w: 300.0,
                h: 50.0
            }
        );
        assert_eq!(tabs.children.len(), 3);
        assert_eq!(page.find_by_role("tab", Some("Inbox"))[0].selected, true);
    }
}
