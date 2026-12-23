//! Viewport-pinned native `<Header>` / `<TabBar>` chrome parsing and collection.

use crate::host::DesktopDoc as Doc;
use bake_core::layout::{HEADER_HEIGHT, LARGE_HEADER_HEIGHT};
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::{VIEW_KIND_HEADER, VIEW_KIND_TABBAR};
use bake_css::ColorScheme;
use serde_json::Value;

use crate::header_icons::lookup_header_icon_path;

use super::{HeaderItemPaint, HeaderPaint, TabBarItemPaint, TabBarPaint};

pub fn parse_css_color(raw: Option<&str>, dark_mode: bool) -> Option<u32> {
    let s = raw?.trim();
    if s.is_empty() || s == "null" {
        return None;
    }
    let scheme = if dark_mode {
        ColorScheme::Dark
    } else {
        ColorScheme::Light
    };
    bake_css::parse_color(s, scheme).map(crate::control_paint::argb)
}

fn value_as_opt_string(v: Option<&Value>) -> Option<String> {
    let v = v?;
    if v.is_null() {
        return None;
    }
    if let Some(s) = v.as_str() {
        if s.is_empty() {
            None
        } else {
            Some(s.to_owned())
        }
    } else if v.is_number() || v.is_boolean() {
        Some(v.to_string())
    } else {
        None
    }
}

fn nonempty(v: Option<&Value>) -> Option<String> {
    v?.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}

fn header_items(value: Option<&Value>, bounds: Frame, right: bool) -> Vec<HeaderItemPaint> {
    let Some(items) = value.and_then(Value::as_array) else { return Vec::new() };
    let y = bounds.y + ((bounds.h - 34.) * 0.5).max(2.);
    let mut x = if right { bounds.x + bounds.w - 12. } else { bounds.x + 12. };
    let mut out = Vec::with_capacity(items.len());
    for i in 0..items.len() {
        let item = &items[if right { items.len() - 1 - i } else { i }];
        let Some(obj) = item.as_object() else { continue };
        let title = obj.get("title").and_then(Value::as_str).unwrap_or("").to_owned();
        let system_image = nonempty(obj.get("systemImage"));
        let w = if system_image.as_deref().and_then(lookup_header_icon_path).is_some() {
            36.
        } else {
            (title.chars().count() as f32 * 8. + 16.).max(36.)
        };
        if right {
            x -= w;
        }
        out.push(HeaderItemPaint {
            id: nonempty(obj.get("id")).unwrap_or_else(|| title.clone()),
            title,
            system_image,
            badge: value_as_opt_string(obj.get("badge")),
            disabled: obj.get("disabled").and_then(Value::as_bool).unwrap_or(false),
            hit_bounds: Frame { x, y, w, h: 34. },
        });
        x += if right { -6. } else { w + 6. };
    }
    if right {
        out.reverse();
    }
    out
}

pub(super) fn header_bar_bounds(payload: &str, raw_h: f32, viewport_w: f32, root_sy: f32) -> Frame {
    let large = payload.contains("\"largeTitle\":true");
    let transparent = payload.contains("\"transparent\":true");
    let vis_h = if transparent {
        if large && root_sy < 24.0 { LARGE_HEADER_HEIGHT } else { HEADER_HEIGHT }
    } else if raw_h > 0.0 {
        if large && root_sy >= 24.0 { HEADER_HEIGHT } else { raw_h }
    } else {
        HEADER_HEIGHT
    };
    Frame {
        x: 0.0,
        y: 0.0,
        w: viewport_w,
        h: vis_h,
    }
}

pub(super) fn tabbar_bounds(raw_h: f32, viewport_w: f32, viewport_h: f32) -> Frame {
    let bar_h = if raw_h > 0.0 { raw_h } else { 50.0 };
    Frame {
        x: 0.0,
        y: (viewport_h - bar_h).max(0.0),
        w: viewport_w,
        h: bar_h,
    }
}

pub fn parse_header_paint(
    node_ptr: usize,
    payload: &str,
    bounds: Frame,
    root_scroll_y: f32,
    dark_mode: bool,
) -> Option<HeaderPaint> {
    if payload.trim().is_empty() {
        return None;
    }
    let val: Value = serde_json::from_str(payload).ok()?;
    let obj = val.as_object()?;
    if obj.get("hidden").and_then(|v| v.as_bool()).unwrap_or(false) {
        return None;
    }

    let large_title = obj.get("largeTitle").and_then(|v| v.as_bool()).unwrap_or(false);
    let collapsed = large_title && root_scroll_y >= 24.0;
    let transparent = obj.get("transparent").and_then(|v| v.as_bool()).unwrap_or(false);
    let shadow_visible = obj.get("shadowVisible").and_then(|v| v.as_bool()).unwrap_or(true) && !transparent;
    let title = obj.get("title").and_then(|v| v.as_str()).unwrap_or("").to_owned();
    let subtitle = value_as_opt_string(obj.get("subtitle"));

    let bg_argb = if transparent {
        0x00000000
    } else {
        parse_css_color(obj.get("backgroundColor").and_then(|v| v.as_str()), dark_mode)
            .unwrap_or(if dark_mode { 0xE623272F } else { 0xECF9F9F9 })
    };
    let tint_argb = parse_css_color(obj.get("tintColor").and_then(|v| v.as_str()), dark_mode)
        .unwrap_or(if transparent {
            0xFFFFFFFF
        } else if dark_mode {
            0xFF5EEAD4
        } else {
            0xFF007AFF
        });
    let title_argb = parse_css_color(obj.get("titleColor").and_then(|v| v.as_str()), dark_mode)
        .unwrap_or(if transparent {
            0xFFFFFFFF
        } else if dark_mode {
            0xFFF4F4F5
        } else {
            0xFF18181B
        });
    let divider_argb = if dark_mode { 0x1FFFFFFF } else { 0x1F000000 };

    Some(HeaderPaint {
        node_ptr,
        bounds,
        title,
        subtitle,
        large_title,
        collapsed,
        transparent,
        shadow_visible,
        bg_argb,
        tint_argb,
        title_argb,
        divider_argb,
        left_items: header_items(obj.get("leftItems"), bounds, false),
        right_items: header_items(obj.get("rightItems"), bounds, true),
    })
}

pub fn parse_tabbar_paint(
    node_ptr: usize,
    payload: &str,
    bounds: Frame,
    dark_mode: bool,
) -> Option<TabBarPaint> {
    if payload.trim().is_empty() {
        return None;
    }
    let val: Value = serde_json::from_str(payload).ok()?;
    let obj = val.as_object()?;
    if obj.get("hidden").and_then(|v| v.as_bool()).unwrap_or(false) {
        return None;
    }
    let raw_items = obj
        .get("items")
        .or_else(|| obj.get("tabs"))
        .and_then(|v| v.as_array())?;
    let selected_id = obj.get("selected").and_then(|v| v.as_str()).unwrap_or("");
    let labeled = obj.get("labeled").and_then(|v| v.as_bool()).unwrap_or(true);
    let bg_argb = parse_css_color(obj.get("backgroundColor").and_then(|v| v.as_str()), dark_mode)
        .unwrap_or(if dark_mode { 0xF01C1E24 } else { 0xF2FAFAFA });
    let tint_argb = parse_css_color(obj.get("tintColor").and_then(|v| v.as_str()), dark_mode)
        .unwrap_or(if dark_mode { 0xFF5EEAD4 } else { 0xFF007AFF });
    let inactive_tint_argb = parse_css_color(obj.get("inactiveTintColor").and_then(|v| v.as_str()), dark_mode)
        .unwrap_or(if dark_mode { 0xFF9CA3AF } else { 0xFF8E8E93 });
    let divider_argb = if dark_mode { 0x26FFFFFF } else { 0x1F000000 };

    let count = raw_items.len().max(1) as f32;
    let slot_w = (bounds.w / count).max(1.0);
    let mut items = Vec::with_capacity(raw_items.len());
    for (idx, item) in raw_items.iter().enumerate() {
        let Some(m) = item.as_object() else {
            continue;
        };
        let title = m
            .get("title")
            .or_else(|| m.get("label"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_owned();
        let id = nonempty(m.get("id")).unwrap_or_else(|| title.clone());
        let badge = value_as_opt_string(m.get("badge"));
        let disabled = m.get("disabled").and_then(|v| v.as_bool()).unwrap_or(false);
        let icon = |name: Option<&Value>| {
            name?.as_str().and_then(lookup_header_icon_path).map(str::to_owned)
        };
        let icon_path = nonempty(m.get("iconPath")).or_else(|| icon(m.get("systemImage").or_else(|| m.get("icon"))));
        let selected_icon_path = nonempty(m.get("selectedIconPath")).or_else(|| icon(m.get("selectedSystemImage")));
        items.push(TabBarItemPaint {
            selected: id == selected_id,
            id,
            title,
            badge,
            disabled,
            icon_path,
            selected_icon_path,
            hit_bounds: Frame {
                x: bounds.x + (idx as f32) * slot_w,
                y: bounds.y,
                w: slot_w,
                h: bounds.h,
            },
        });
    }

    Some(TabBarPaint {
        node_ptr,
        items,
        labeled,
        bg_argb,
        tint_argb,
        inactive_tint_argb,
        divider_argb,
    })
}

pub(super) fn header(doc: &Doc, node: &Node, root_sy: f32) -> Option<HeaderPaint> {
    let payload = node.custom.as_ref()?.payload.as_deref()?;
    let height = node.applied.frame.unwrap_or_default().h;
    let bounds = header_bar_bounds(payload, height, doc.viewport_w, root_sy);
    parse_header_paint(node as *const Node as usize, payload, bounds, root_sy, doc.dark_mode)
}

pub(super) fn tabbar(doc: &Doc, node: &Node) -> Option<(Frame, TabBarPaint)> {
    let payload = node.custom.as_ref()?.payload.as_deref()?;
    let height = node.applied.frame.unwrap_or_default().h;
    let bounds = tabbar_bounds(height, doc.viewport_w, doc.viewport_h);
    let bar = parse_tabbar_paint(node as *const Node as usize, payload, bounds, doc.dark_mode)?;
    Some((bounds, bar))
}

/// Collect active `<Header>` and `<TabBar>` interactive rects directly from `Doc` for hit-testing.
pub unsafe fn collect_chrome_from_doc(doc: &Doc) -> (Vec<HeaderPaint>, Vec<TabBarPaint>) {
    let mut headers = Vec::new();
    let mut tabbars = Vec::new();
    if doc.root.is_null() {
        return (headers, tabbars);
    }
    let root_sy = (*doc.root).scroll_y;
    unsafe fn walk(
        doc: &Doc,
        node: *mut Node,
        root_sy: f32,
        headers: &mut Vec<HeaderPaint>,
        tabbars: &mut Vec<TabBarPaint>,
    ) {
        if node.is_null() || (*node).removed || (*node).computed.is_hidden() {
            return;
        }
        match (*node).effective_view_kind() {
            VIEW_KIND_HEADER => headers.extend(header(doc, &*node, root_sy)),
            VIEW_KIND_TABBAR => tabbars.extend(tabbar(doc, &*node).map(|(_, bar)| bar)),
            _ => {}
        }
        for &c in &(*node).children {
            walk(doc, c, root_sy, headers, tabbars);
        }
    }
    walk(doc, doc.root, root_sy, &mut headers, &mut tabbars);
    (headers, tabbars)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_css_color_handles_hex_empty_and_null() {
        assert_eq!(parse_css_color(None, false), None);
        assert_eq!(parse_css_color(Some("   "), false), None);
        assert_eq!(parse_css_color(Some("null"), false), None);
        assert_eq!(parse_css_color(Some("#ff00aa"), false), Some(0xFFFF_00AA));
    }

    #[test]
    fn parse_header_paint_handles_large_title_collapse_and_item_layout() {
        let payload = r##"{
            "title": "Settings",
            "subtitle": "Account",
            "largeTitle": true,
            "leftItems": [{"id": "back", "title": "Back"}],
            "rightItems": [{"title": "Save"}, {"id": "more", "title": "More", "badge": 3}]
        }"##;
        let bounds = Frame { x: 0.0, y: 0.0, w: 400.0, h: 44.0 };
        let expanded = parse_header_paint(7, payload, bounds, 0.0, false).expect("header");
        assert!(!expanded.collapsed);
        assert_eq!(expanded.title, "Settings");
        assert_eq!(expanded.subtitle.as_deref(), Some("Account"));
        assert_eq!(expanded.left_items.len(), 1);
        assert_eq!(expanded.right_items.len(), 2);
        assert_eq!(expanded.right_items[0].id, "Save");
        assert_eq!(expanded.right_items[1].badge.as_deref(), Some("3"));
        assert_eq!(expanded.left_items[0].hit_bounds.x, 12.);
        assert_eq!(expanded.right_items[1].hit_bounds.x, 340.);
        assert_eq!(expanded.right_items[0].hit_bounds.x, 286.);

        let collapsed = parse_header_paint(7, payload, bounds, 30.0, true).expect("collapsed");
        assert!(collapsed.collapsed);
    }

    #[test]
    fn parse_header_paint_returns_none_when_hidden_or_transparent_zeroes_bg() {
        let bounds = Frame { x: 0.0, y: 0.0, w: 320.0, h: 44.0 };
        assert!(parse_header_paint(1, r#"{"hidden":true,"title":"X"}"#, bounds, 0.0, false).is_none());
        let tr = parse_header_paint(1, r#"{"transparent":true,"title":"Hero"}"#, bounds, 0.0, false).unwrap();
        assert_eq!(tr.bg_argb, 0);
        assert!(!tr.shadow_visible);
    }

    #[test]
    fn parse_tabbar_paint_computes_slots_and_selected_state() {
        let payload = r#"{
            "selected": "search",
            "tabs": [
                {"id": "home", "label": "Home"},
                {"id": "search", "title": "Search", "badge": 5, "disabled": true}
            ]
        }"#;
        let bounds = Frame { x: 0.0, y: 750.0, w: 300.0, h: 50.0 };
        let tb = parse_tabbar_paint(9, payload, bounds, false).expect("tabbar");
        assert_eq!(tb.items.len(), 2);
        assert!(!tb.items[0].selected);
        assert!(tb.items[1].selected);
        assert_eq!(tb.items[1].badge.as_deref(), Some("5"));
        assert!(tb.items[1].disabled);
        assert_eq!(tb.items[0].hit_bounds.x, 0.0);
        assert_eq!(tb.items[0].hit_bounds.w, 150.0);
        assert_eq!(tb.items[1].hit_bounds.x, 150.0);
    }

    #[test]
    fn header_and_tabbar_bounds_respect_scroll_and_defaults() {
        let b1 = header_bar_bounds(r#"{"largeTitle":true,"transparent":true}"#, 0.0, 390.0, 0.0);
        assert_eq!(b1.h, 56.0);
        let b2 = header_bar_bounds(r#"{"largeTitle":true,"transparent":true}"#, 0.0, 390.0, 32.0);
        assert_eq!(b2.h, 44.0);
        let tb = tabbar_bounds(0.0, 390.0, 844.0);
        assert_eq!((tb.y, tb.w, tb.h), (794.0, 390.0, 50.0));
    }
}
