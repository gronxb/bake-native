//! Signal Engine `bake-core` -> flat paint scene builder (zero GPUI Taffy duplication).
//! Walks `bake-core`'s laid-out `Node` tree once per frame in z-index & top-layer order,
//! resolving transforms, scroll offsets, sticky/fixed constraints, virtual list slot positions,
//! overflow clip rects, linear gradients, CSS background-image, inline SVGs (`bake-svg`),
//! images (`object-fit` / `object-position` / content insets), text (`AppliedTextMeta` / insets /
//! `text-transform` / decoration), CustomViews, controls, and `<Header>`/`<TabBar>` chrome.

#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::HashMap;

use bake_css::ColorScheme;
use bake_core::controls::ControlKind;
use bake_core::doc::{apply_text_transform, Doc};
use bake_core::node::Node;
use bake_core::events::paint_children;
use bake_core::style::{AppliedBgImageSpec, Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::{
    Tag, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_INPUT,
    VIEW_KIND_LIST, VIEW_KIND_SCROLL, VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_TEXT,
    VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};
use serde_json::Value;

use crate::header_icons::lookup_header_icon_path;
use crate::text_edit::TextEditState;
use crate::virtual_list::GpuiVirtualListState;

#[derive(Debug, Clone)]
pub struct BgImagePaint {
    pub url: String,
    pub spec: AppliedBgImageSpec,
}

#[derive(Debug, Clone)]
pub struct HeaderItemPaint {
    pub id: String,
    pub title: String,
    pub system_image: Option<String>,
    pub badge: Option<String>,
    pub disabled: bool,
    pub hit_bounds: Frame,
}

#[derive(Debug, Clone)]
pub struct HeaderPaint {
    pub node_ptr: usize,
    pub bounds: Frame,
    pub title: String,
    pub subtitle: Option<String>,
    pub large_title: bool,
    pub collapsed: bool,
    pub transparent: bool,
    pub shadow_visible: bool,
    pub bg_argb: u32,
    pub tint_argb: u32,
    pub title_argb: u32,
    pub divider_argb: u32,
    pub left_items: Vec<HeaderItemPaint>,
    pub right_items: Vec<HeaderItemPaint>,
}

#[derive(Debug, Clone)]
pub struct TabBarItemPaint {
    pub id: String,
    pub title: String,
    pub badge: Option<String>,
    pub disabled: bool,
    pub selected: bool,
    pub icon_path: Option<String>,
    pub selected_icon_path: Option<String>,
    pub hit_bounds: Frame,
}

#[derive(Debug, Clone)]
pub struct TabBarPaint {
    pub node_ptr: usize,
    pub items: Vec<TabBarItemPaint>,
    pub labeled: bool,
    pub bg_argb: u32,
    pub tint_argb: u32,
    pub inactive_tint_argb: u32,
    pub divider_argb: u32,
}

#[derive(Debug, Clone)]
pub enum PaintContent {
    Box,
    Text {
        text: String,
        color_argb: u32,
        font_size: f32,
        font_family: std::sync::Arc<Vec<String>>,
        font_weight: u16,
        font_synthesis_weight: bool,
        font_synthesis_style: bool,
        smoothing: bake_css::CssFontSmoothing,
        italic: bool,
        line_height: f32,
        text_align: u8,
        max_lines: u8,
        /// Lines past `max_lines` end in `…` (`text-overflow: ellipsis` or a line clamp).
        ellipsis: bool,
        /// True under `white-space: pre | pre-wrap`, preserving trailing spaces before an ellipsis.
        preserve_spaces: bool,
        /// True under `white-space: nowrap` (single unwrapped line; ellipsis truncates by glyph).
        nowrap: bool,
        /// CSS `word-break` mode (0 = normal, 1 = break-all, 2 = keep-all).
        word_break: u8,
        /// True when resolved CSS `direction` is `rtl`.
        rtl: bool,
        /// Effective composited ancestor background behind this text (ARGB), used to compensate
        /// GPUI's linear-sRGB monochrome glyph blend on light-on-dark text.
        bg_argb: u32,
        text_decoration: u8,
        letter_spacing: f32,
        insets: [f32; 4], // top, right, bottom, left
    },
    Chart {
        points: Vec<f32>,
        line_color_argb: u32,
    },
    Svg {
        xml: String,
        color_argb: u32,
    },
    Image {
        src: String,
        object_fit: u8,
        pos_x_pct: f32,
        pos_x_px: f32,
        pos_y_pct: f32,
        pos_y_px: f32,
        insets: [f32; 4], // top, right, bottom, left
    },
    Control {
        kind: ControlKind,
        fraction: f32,
        select_arrow: bool,
        accent: Option<u32>,
        value: String,
        placeholder: String,
        checked: bool,
        disabled: bool,
        secure: bool,
        focused: bool,
        focus_visible: bool,
        cursor_utf8: usize,
        selection_utf8: (usize, usize),
        marked_utf8: Option<(usize, usize)>,
        color_argb: u32,
        font_size: f32,
        font_weight: u16,
        text_align: u8,
        letter_spacing: f32,
        insets: [f32; 4],
        dark_mode: bool,
    },
    Header(HeaderPaint),
    TabBar(TabBarPaint),
    Canvas(std::sync::Arc<bake_core::custom_view::CanvasFrame>),
    Custom {
        layout_id: u64,
        type_id: u32,
        payload: String,
        floats: Vec<f32>,
    },
}

/// CSS `opacity < 1` stacking-context compositing state when the group sits over a known solid
/// opaque backdrop `D`.
///
/// Painting foreground content (text, borders, child boxes) directly over an already-faded group
/// background `p*B + (1-p)*D` with alpha `p` double-blends the background. Pre-blending foreground
/// RGB as `p*F + (1-p)*D` and painting at `inner_opacity * a_f` yields
/// `p * [c*F + (1-c)*a_b*B] + (1 - p*(c + (1-c)*a_b)) * D`, which is algebraically identical to an
/// offscreen compositing group for every alpha `a_b`, `a_f` and glyph AA coverage `c`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OpacityGroup {
    pub backdrop_argb: u32,
    pub group_opacity: f32,
    pub inner_opacity: f32,
}

#[derive(Debug, Clone)]
pub struct PaintRecord {
    pub node_ptr: usize,
    pub tag: Tag,
    pub bounds: Frame,
    /// Full 2D affine transform.
    /// - When pure translation: `Transform2D::IDENTITY`, `bounds` is in viewport coords.
    /// - When axis-aligned positive scale: `a=sx, d=sy, b=c=tx=ty=0`, `bounds` is already scaled in viewport coords.
    /// - When rotated/skewed/flipped (`has_general_transform()`): `bounds` is local `(0, 0, w, h)` and
    ///   `transform` maps local `(x, y)` into viewport coordinates.
    pub transform: Transform2D,
    pub clip_rect: Option<Frame>,
    /// `overflow` other than `visible`: the element's padding box (in `clip_rect`'s space,
    /// within `clip_rect`), which clips its own content (text, image, SVG) but not its
    /// background, border, shadow or focus ring.
    pub content_clip: Option<Frame>,
    pub bg_argb: u32,
    pub bg_image: Option<BgImagePaint>,
    pub gradient: GradientSpec,
    pub(crate) css_background: bake_css::Rare<bake_css::BackgroundStyle>,
    pub(crate) css_effects: bake_css::Rare<bake_css::EffectsStyle>,
    pub(crate) text_color_argb: u32,
    pub(crate) effect_children: Vec<crate::effects::EffectChildBox>,
    pub radius: [f32; 4], // tl, tr, br, bl
    pub border_widths: [f32; 4], // t, r, b, l
    pub border_colors: [u32; 4], // t, r, b, l (ARGB)
    pub border_style: u8,
    /// True when the border was extracted from a spread-only `box-shadow` (Tailwind `ring-*`),
    /// which paints outside `bounds` with spread corner radius instead of inside the border box.
    pub border_is_ring: bool,
    /// Outer spread-only ring width / color when the element ALSO has an explicit CSS `border`
    /// (e.g. Tailwind `border focus-visible:ring-3 focus-visible:ring-ring/50`).
    pub ring_width: f32,
    pub ring_color_argb: u32,
    /// `background-clip`: 0 border-box, 1 padding-box ([`PaintRecord::padding_box`]).
    pub background_clip: u8,
    pub opacity: f32,
    pub opacity_group: Option<OpacityGroup>,
    pub opacity_group_has_ancestor_bg: bool,
    pub shadow: ShadowSpec,
    pub handlers: u32,
    pub focus_visible: bool,
    pub dark_mode: bool,
    /// True when this node or an ancestor applies a fractional CSS `transform: translate(...)`
    /// (such as `-translate-y-1/2` on an odd-height modal) that Chromium composites at subpixel
    /// coordinates instead of pixel-snapping.
    pub subpixel_transform: bool,
    pub content: PaintContent,
}

impl PaintRecord {
    /// True when the border is not `none` and at least one side has positive width and non-zero alpha.
    pub fn has_visible_border(&self) -> bool {
        self.border_style != 3
            && (0..4).any(|i| self.border_widths[i] > 0.0 && ((self.border_colors[i] >> 24) & 0xFF) > 0)
    }

    /// Returns `Some(color)` when every border side with positive width shares the same ARGB
    /// color (including `0` when no side has a border), or `None` when sides have mixed colors
    /// (for example `border-top: 1px solid #ccc; border-left: 3px solid transparent;`).
    pub fn uniform_border_color(&self) -> Option<u32> {
        let mut found: Option<u32> = None;
        for i in 0..4 {
            if self.border_widths[i] > 0.0 {
                let c = self.border_colors[i];
                match found {
                    None => found = Some(c),
                    Some(prev) if prev != c => return None,
                    _ => {}
                }
            }
        }
        Some(found.unwrap_or(0))
    }

    /// With `background-clip: padding-box` and a border: the background's insets from the border
    /// box (top, right, bottom, left: the border widths) and its corner radii (tl, tr, br, bl, each
    /// [horizontal, vertical]): the outer radius, clamped to the box, less the left / right border
    /// horizontally and less the top / bottom border vertically, at least 0 (CSS Backgrounds 3
    /// §4.2, as Chromium shapes it). None when the background fills the border box.
    pub fn padding_box(&self, clamped_radii: [f32; 4]) -> Option<([f32; 4], [[f32; 2]; 4])> {
        let [t, r, b, l] = self.border_widths.map(|w| w.max(0.0));
        if self.border_is_ring || self.background_clip != 1 || t + r + b + l <= 0.0 {
            return None;
        }
        let inner = |radius: f32, x: f32, y: f32| [(radius - x).max(0.0), (radius - y).max(0.0)];
        Some((
            [t, r, b, l],
            [
                inner(clamped_radii[0], l, t),
                inner(clamped_radii[1], r, t),
                inner(clamped_radii[2], r, b),
                inner(clamped_radii[3], l, b),
            ],
        ))
    }

    /// True when the record carries rotation, skew, or reflection requiring transformed painting.
    pub fn has_general_transform(&self) -> bool {
        self.transform.b.abs() > 1e-4
            || self.transform.c.abs() > 1e-4
            || self.transform.a < 0.0
            || self.transform.d < 0.0
    }

    /// True when the record carries axis-aligned positive scaling.
    pub fn has_axis_scale(&self) -> bool {
        !self.has_general_transform()
            && ((self.transform.a - 1.0).abs() > 1e-4 || (self.transform.d - 1.0).abs() > 1e-4)
    }

    /// Four corners of this record in viewport logical coordinates: `[tl, tr, br, bl]`.
    pub fn world_corners(&self) -> [(f32, f32); 4] {
        if self.has_general_transform() {
            let t = self.transform;
            let map = |x: f32, y: f32| (t.a * x + t.c * y + t.tx, t.b * x + t.d * y + t.ty);
            [
                map(0.0, 0.0),
                map(self.bounds.w, 0.0),
                map(self.bounds.w, self.bounds.h),
                map(0.0, self.bounds.h),
            ]
        } else {
            let b = self.bounds;
            [
                (b.x, b.y),
                (b.x + b.w, b.y),
                (b.x + b.w, b.y + b.h),
                (b.x, b.y + b.h),
            ]
        }
    }

    /// Axis-aligned bounding box in viewport logical coordinates.
    pub fn world_aabb(&self) -> Frame {
        if !self.has_general_transform() {
            return self.bounds;
        }
        let pts = self.world_corners();
        let mut min_x = f32::INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut max_y = f32::NEG_INFINITY;
        for (x, y) in pts {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        Frame {
            x: min_x,
            y: min_y,
            w: (max_x - min_x).max(0.0),
            h: (max_y - min_y).max(0.0),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct SceneFrame {
    pub width: f32,
    pub height: f32,
    pub records: Vec<PaintRecord>,
}

fn intersect(a: Frame, b: Frame) -> Frame {
    let x1 = a.x.max(b.x);
    let y1 = a.y.max(b.y);
    let x2 = (a.x + a.w).min(b.x + b.w);
    let y2 = (a.y + a.h).min(b.y + b.h);
    Frame {
        x: x1,
        y: y1,
        w: (x2 - x1).max(0.0),
        h: (y2 - y1).max(0.0),
    }
}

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
    let c = bake_css::parse_color(s, scheme)?;
    let a = (c.a * 255.0).round().clamp(0.0, 255.0) as u32;
    let r = (c.r * 255.0).round().clamp(0.0, 255.0) as u32;
    let g = (c.g * 255.0).round().clamp(0.0, 255.0) as u32;
    let b = (c.b * 255.0).round().clamp(0.0, 255.0) as u32;
    Some((a << 24) | (r << 16) | (g << 8) | b)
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

fn parse_header_items_raw(v: Option<&Value>) -> Vec<(String, String, Option<String>, Option<String>, bool)> {
    let Some(arr) = v.and_then(|x| x.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let title = obj
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_owned();
        let system_image = obj
            .get("systemImage")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let id = obj
            .get("id")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| title.clone());
        let badge = value_as_opt_string(obj.get("badge"));
        let disabled = obj.get("disabled").and_then(|x| x.as_bool()).unwrap_or(false);
        out.push((id, title, system_image, badge, disabled));
    }
    out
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

    let pad_x = 12.0f32;
    let btn_h = 34.0f32;
    let item_y = bounds.y + ((bounds.h - btn_h) * 0.5).max(2.0);
    let item_width = |title: &str, sys_img: Option<&str>| -> f32 {
        let has_icon = sys_img.is_some_and(|n| lookup_header_icon_path(n).is_some());
        if has_icon {
            36.0
        } else if !title.is_empty() {
            (title.chars().count() as f32 * 8.0 + 16.0).max(36.0)
        } else {
            36.0
        }
    };

    let mut left_items = Vec::new();
    let mut lx = bounds.x + pad_x;
    for (id, item_title, sys_img, badge, disabled) in parse_header_items_raw(obj.get("leftItems")) {
        let iw = item_width(&item_title, sys_img.as_deref());
        left_items.push(HeaderItemPaint {
            id,
            title: item_title,
            system_image: sys_img,
            badge,
            disabled,
            hit_bounds: Frame { x: lx, y: item_y, w: iw, h: btn_h },
        });
        lx += iw + 6.0;
    }

    let raw_right = parse_header_items_raw(obj.get("rightItems"));
    let mut right_items = Vec::with_capacity(raw_right.len());
    let mut rx = bounds.x + bounds.w - pad_x;
    for (id, item_title, sys_img, badge, disabled) in raw_right.into_iter().rev() {
        let iw = item_width(&item_title, sys_img.as_deref());
        rx -= iw;
        right_items.push(HeaderItemPaint {
            id,
            title: item_title,
            system_image: sys_img,
            badge,
            disabled,
            hit_bounds: Frame { x: rx, y: item_y, w: iw, h: btn_h },
        });
        rx -= 6.0;
    }
    right_items.reverse();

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
        left_items,
        right_items,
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
        let id = m
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| title.clone());
        let badge = value_as_opt_string(m.get("badge"));
        let disabled = m.get("disabled").and_then(|v| v.as_bool()).unwrap_or(false);
        let sys_img = m
            .get("systemImage")
            .or_else(|| m.get("icon"))
            .and_then(|v| v.as_str())
            .and_then(lookup_header_icon_path)
            .map(ToOwned::to_owned);
        let sel_sys_img = m
            .get("selectedSystemImage")
            .and_then(|v| v.as_str())
            .and_then(lookup_header_icon_path)
            .map(ToOwned::to_owned);
        let icon_path = m
            .get("iconPath")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or(sys_img);
        let selected_icon_path = m
            .get("selectedIconPath")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or(sel_sys_img);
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
        let vk = (*node).effective_view_kind();
        if vk == VIEW_KIND_HEADER {
            if let Some(payload) = (*node).custom.as_ref().and_then(|c| c.payload.as_deref()) {
                let raw_f = (*node).applied.frame.unwrap_or_default();
                let large = payload.contains("\"largeTitle\":true");
                let transparent = payload.contains("\"transparent\":true");
                let vis_h = if transparent {
                    if large && root_sy < 24.0 { 56.0 } else { 44.0 }
                } else if raw_f.h > 0.0 {
                    if large && root_sy >= 24.0 { 44.0 } else { raw_f.h }
                } else {
                    44.0
                };
                let bar_bounds = Frame {
                    x: 0.0,
                    y: 0.0,
                    w: doc.viewport_w,
                    h: vis_h,
                };
                if let Some(hp) = parse_header_paint(node as usize, payload, bar_bounds, root_sy, doc.dark_mode) {
                    headers.push(hp);
                }
            }
        } else if vk == VIEW_KIND_TABBAR {
            if let Some(payload) = (*node).custom.as_ref().and_then(|c| c.payload.as_deref()) {
                let raw_f = (*node).applied.frame.unwrap_or_default();
                let bar_h = if raw_f.h > 0.0 { raw_f.h } else { 50.0 };
                let bar_bounds = Frame {
                    x: 0.0,
                    y: (doc.viewport_h - bar_h).max(0.0),
                    w: doc.viewport_w,
                    h: bar_h,
                };
                if let Some(tp) = parse_tabbar_paint(node as usize, payload, bar_bounds, doc.dark_mode) {
                    tabbars.push(tp);
                }
            }
        }
        for &c in &(*node).children {
            walk(doc, c, root_sy, headers, tabbars);
        }
    }
    walk(doc, doc.root, root_sy, &mut headers, &mut tabbars);
    (headers, tabbars)
}

/// Find the topmost/last connected non-modal `<dialog open>` sheet node in `doc`.
pub unsafe fn find_open_sheet_node(doc: &Doc) -> Option<*mut Node> {
    if doc.root.is_null() {
        return None;
    }
    unsafe fn walk(doc: &Doc, n: *mut Node, out: &mut Option<*mut Node>) {
        if n.is_null() || (*n).removed || (*n).computed.is_hidden() {
            return;
        }
        let node = &*n;
        if node.kind == Tag::Dialog
            && node.get_attr("open").is_some()
            && !node.element_state.contains(bake_css::ElementState::MODAL)
            && !doc.overlays.is_open(n)
        {
            *out = Some(n);
        }
        for &c in &node.children {
            walk(doc, c, out);
        }
    }
    let mut found = None;
    walk(doc, doc.root, &mut found);
    found
}

/// Compute the centered viewport rect for a non-modal `<dialog open>` sheet.
pub unsafe fn compute_sheet_bounds(sheet: *const Node, vp: Frame) -> Frame {
    let f = (*sheet).applied.frame.unwrap_or_default();
    let w = f.w.max(0.0);
    let h = f.h.max(0.0);
    let x = ((vp.w - w) * 0.5).max(0.0);
    let y = ((vp.h - h) * 0.5).max(0.0);
    Frame { x, y, w, h }
}

fn make_backdrop_record(vp: Frame, bg_argb: u32) -> PaintRecord {
    PaintRecord {
        node_ptr: 0,
        tag: Tag::View,
        bounds: vp,
        transform: Transform2D::IDENTITY,
        clip_rect: Some(vp),
        content_clip: None,
        bg_argb,
        bg_image: None,
        gradient: GradientSpec::default(),
        css_background: bake_css::Rare::new(),
        css_effects: bake_css::Rare::new(),
        text_color_argb: 0,
        effect_children: Vec::new(),
        radius: [0.0; 4],
        border_widths: [0.0; 4],
        border_colors: [0; 4],
        border_style: 0,
        border_is_ring: false,
        ring_width: 0.0,
        ring_color_argb: 0,
        background_clip: 0,
        opacity: 1.0,
        opacity_group: None,
        opacity_group_has_ancestor_bg: false,
        shadow: ShadowSpec::default(),
        handlers: 0,
        focus_visible: false,
        dark_mode: false,
        subpixel_transform: false,
        content: PaintContent::Box,
    }
}

/// Inverse of `bake-core`'s `taffy_frame_relative_to_parent` for top-layer entries so nested
/// `<dialog>` / `[popover]` nodes always paint at their exact viewport/modal-viewport frame.
unsafe fn top_layer_parent_origin(node: *const Node) -> (f32, f32) {
    let mut ox = 0.0f32;
    let mut oy = 0.0f32;
    let mut cur = (*node).parent;
    while !cur.is_null() && !(*cur).is_root {
        let f = (*cur).applied.frame.unwrap_or_default();
        ox += f.x;
        oy += f.y;
        cur = (*cur).parent;
    }
    (ox, oy)
}

/// Build a flat GPU-ready paint list directly from `bake-core`'s laid-out `Doc`.
pub unsafe fn build_scene_frame(
    doc: &Doc,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
) -> SceneFrame {
    build_scene_frame_split(doc, virtual_lists, text_edits, true)
}

/// Build the page paint scene, optionally omitting modal top-layer overlays (and anything stacked
/// above a modal) when the desktop window renders them in a full-window overlay above the titlebar.
pub unsafe fn build_scene_frame_split(
    doc: &Doc,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
    include_modal_overlays: bool,
) -> SceneFrame {
    let mut scene = SceneFrame {
        width: doc.viewport_w,
        height: doc.viewport_h,
        records: Vec::new(),
    };
    if doc.root.is_null() {
        return scene;
    }

    let vp = Frame {
        x: 0.0,
        y: 0.0,
        w: doc.viewport_w,
        h: doc.viewport_h,
    };

    let open_sheet = find_open_sheet_node(doc);
    let skip_sheet = open_sheet.unwrap_or(std::ptr::null_mut());

    let root_sx = (*doc.root).scroll_x;
    let root_sy = (*doc.root).scroll_y;
    let root_transform = Transform2D {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: -root_sx,
        ty: -root_sy,
    };
    let mut chrome_records: Vec<PaintRecord> = Vec::new();

    // Walk normal tree (skipping open top-layer nodes and open non-modal <dialog open> sheet)
    let page_bg = composite_argb_over(
        (*doc.root).computed.background_color,
        if doc.dark_mode { 0xFF00_0000 } else { 0xFFFF_FFFF },
    );
    for child in paint_children(doc.root, &doc.overlays) {
        if !doc.overlays.is_open(child) && child != skip_sheet {
            let mut parent = root_transform;
            if (*child).parent != doc.root {
                // A lifted fixed box still has a DOM-parent-relative layout frame.
                let (x, y) = top_layer_parent_origin(child);
                parent.tx += x;
                parent.ty += y;
            }
            visit_node(
                doc,
                child,
                parent,
                (root_sx, root_sy),
                (root_sx, root_sy),
                (doc.viewport_w, doc.viewport_h),
                vp,
                Some(vp),
                None,
                1.0,
                page_bg,
                true,
                None,
                false,
                skip_sheet,
                virtual_lists,
                text_edits,
                &mut scene.records,
                &mut chrome_records,
            );
        }
    }

    // Paint viewport-pinned native <Header> / <TabBar> chrome above normal scrolled content
    scene.records.extend(chrome_records);

    // Paint non-modal `<dialog open>` as a content-sized sheet with a soft backdrop dim
    if let Some(sheet) = open_sheet {
        let sheet_bg = composite_argb_over(0x3300_0000, page_bg);
        scene.records.push(make_backdrop_record(vp, 0x3300_0000));
        let sb = compute_sheet_bounds(sheet, vp);
        let raw_f = (*sheet).applied.frame.unwrap_or_default();
        let sheet_mat = Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: sb.x - raw_f.x,
            ty: sb.y - raw_f.y,
        };
        let mut sheet_chrome: Vec<PaintRecord> = Vec::new();
        visit_node(
            doc,
            sheet,
            sheet_mat,
            (0.0, 0.0),
            (0.0, 0.0),
            (doc.viewport_w, doc.viewport_h),
            vp,
            Some(vp),
            None,
            1.0,
            sheet_bg,
            false,
            None,
            false,
            std::ptr::null_mut(),
            virtual_lists,
            text_edits,
            &mut scene.records,
            &mut sheet_chrome,
        );
        scene.records.extend(sheet_chrome);
    }

    // Walk top-layer overlays/modals in stack order (or only non-modal overlays below the first modal)
    let first_modal_idx = doc.overlays.entries.iter().position(|e| e.is_modal);
    let end_idx = if include_modal_overlays {
        doc.overlays.entries.len()
    } else {
        first_modal_idx.unwrap_or(doc.overlays.entries.len())
    };
    let mut overlay_chrome: Vec<PaintRecord> = Vec::new();
    for entry in &doc.overlays.entries[..end_idx] {
        if !entry.node.is_null() && !(*entry.node).removed {
            let entry_vp = if entry.is_modal {
                doc.modal_viewport()
                    .map(|(mw, mh)| Frame { x: 0.0, y: 0.0, w: mw, h: mh })
                    .unwrap_or(vp)
            } else {
                vp
            };
            let backdrop_argb = doc.backdrop_argb(entry.node, entry.is_modal);
            let entry_bg = if ((backdrop_argb >> 24) & 0xFF) > 0 {
                scene.records.push(make_backdrop_record(entry_vp, backdrop_argb));
                composite_argb_over(backdrop_argb, page_bg)
            } else {
                page_bg
            };
            let (ox, oy) = top_layer_parent_origin(entry.node);
            let top_mat = Transform2D {
                a: 1.0,
                b: 0.0,
                c: 0.0,
                d: 1.0,
                tx: ox,
                ty: oy,
            };
            visit_node(
                doc,
                entry.node,
                top_mat,
                (0.0, 0.0),
                (0.0, 0.0),
                (entry_vp.w, entry_vp.h),
                entry_vp,
                Some(entry_vp),
                None,
                1.0,
                entry_bg,
                false,
                None,
                false,
                std::ptr::null_mut(),
                virtual_lists,
                text_edits,
                &mut scene.records,
                &mut overlay_chrome,
            );
        }
    }
    scene.records.extend(overlay_chrome);

    scene
}

/// Build the full-window top-layer modal overlay scene (including `::backdrop` quads and any
/// overlays stacked above the first modal) spanning `(0, 0, window_w, window_h)` above GPUI chrome.
pub unsafe fn build_modal_overlay_scene(
    doc: &Doc,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
    window_w: f32,
    window_h: f32,
) -> SceneFrame {
    let mut scene = SceneFrame {
        width: window_w,
        height: window_h,
        records: Vec::new(),
    };
    let Some(first_modal_idx) = doc.overlays.entries.iter().position(|e| e.is_modal) else {
        return scene;
    };
    let vp = Frame {
        x: 0.0,
        y: 0.0,
        w: window_w,
        h: window_h,
    };
    let mut overlay_chrome: Vec<PaintRecord> = Vec::new();
    let page_bg = composite_argb_over(
        (*doc.root).computed.background_color,
        if doc.dark_mode { 0xFF00_0000 } else { 0xFFFF_FFFF },
    );
    for entry in &doc.overlays.entries[first_modal_idx..] {
        if !entry.node.is_null() && !(*entry.node).removed {
            let backdrop_argb = doc.backdrop_argb(entry.node, entry.is_modal);
            let entry_bg = if ((backdrop_argb >> 24) & 0xFF) > 0 {
                scene.records.push(make_backdrop_record(vp, backdrop_argb));
                composite_argb_over(backdrop_argb, page_bg)
            } else {
                page_bg
            };
            let (ox, oy) = top_layer_parent_origin(entry.node);
            let top_mat = Transform2D {
                a: 1.0,
                b: 0.0,
                c: 0.0,
                d: 1.0,
                tx: ox,
                ty: oy,
            };
            visit_node(
                doc,
                entry.node,
                top_mat,
                (0.0, 0.0),
                (0.0, 0.0),
                (vp.w, vp.h),
                vp,
                Some(vp),
                None,
                1.0,
                entry_bg,
                false,
                None,
                false,
                std::ptr::null_mut(),
                virtual_lists,
                text_edits,
                &mut scene.records,
                &mut overlay_chrome,
            );
        }
    }
    scene.records.extend(overlay_chrome);
    scene
}

fn transform_aabb(w: f32, h: f32, m: Transform2D) -> Frame {
    let map = |x: f32, y: f32| (m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty);
    let pts = [map(0.0, 0.0), map(w, 0.0), map(w, h), map(0.0, h)];
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for (x, y) in pts {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    Frame {
        x: min_x,
        y: min_y,
        w: (max_x - min_x).max(0.0),
        h: (max_y - min_y).max(0.0),
    }
}

fn clamp_radii_local(r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [0.0; 4];
    }
    let cap = w.max(h);
    let out = r.map(|v| if v.is_finite() { v.clamp(0.0, cap) } else { cap });
    let fit = |len: f32, sum: f32| if sum > len { len / sum } else { 1.0 };
    let scale = fit(w, out[0] + out[1])
        .min(fit(w, out[2] + out[3]))
        .min(fit(h, out[0] + out[3]))
        .min(fit(h, out[1] + out[2]));
    out.map(|v| v * scale)
}

fn composite_argb_over(src: u32, dst: u32) -> u32 {
    let sa = ((src >> 24) & 0xFF) as f32 / 255.0;
    if sa <= 0.0 {
        return dst;
    }
    if sa >= 1.0 {
        return src;
    }
    let sr = ((src >> 16) & 0xFF) as f32;
    let sg = ((src >> 8) & 0xFF) as f32;
    let sb = (src & 0xFF) as f32;
    let dr = ((dst >> 16) & 0xFF) as f32;
    let dg = ((dst >> 8) & 0xFF) as f32;
    let db = (dst & 0xFF) as f32;
    let r = (sr * sa + dr * (1.0 - sa)).round().clamp(0.0, 255.0) as u32;
    let g = (sg * sa + dg * (1.0 - sa)).round().clamp(0.0, 255.0) as u32;
    let b = (sb * sa + db * (1.0 - sa)).round().clamp(0.0, 255.0) as u32;
    0xFF00_0000 | (r << 16) | (g << 8) | b
}

#[allow(clippy::too_many_arguments)]
unsafe fn visit_node(
    doc: &Doc,
    node: *mut Node,
    parent_transform: Transform2D,
    acc_scroll: (f32, f32),
    nearest_scroll: (f32, f32),
    nearest_scroll_vp: (f32, f32),
    _parent_frame: Frame,
    clip: Option<Frame>,
    rounded_clip: Option<(Frame, [f32; 4])>,
    parent_opacity: f32,
    parent_bg_argb: u32,
    parent_bg_solid: bool,
    parent_opacity_group: Option<OpacityGroup>,
    parent_group_has_bg: bool,
    skip_node: *mut Node,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
    out: &mut Vec<PaintRecord>,
    chrome_out: &mut Vec<PaintRecord>,
) {
    let n = &*node;
    if n.removed || n.computed.is_hidden() || node == skip_node {
        return;
    }

    let opacity = (parent_opacity * n.computed.opacity).clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }
    let effective_bg_argb = composite_argb_over(n.computed.background_color, parent_bg_argb);
    let vk = n.effective_view_kind();
    let own_bg_alpha = (n.computed.background_color >> 24) & 0xFF;
    let css_background = n.css_computed.as_ref().map(|c| c.bg.clone()).unwrap_or_default();
    let node_is_non_solid = n.computed.gradient.stop_count >= 2
        || crate::gradients::needs_image(&css_background)
        || n.applied.background_image.is_some()
        || matches!(
            vk,
            VIEW_KIND_IMAGE | VIEW_KIND_SVG | VIEW_KIND_VIDEO | VIEW_KIND_CUSTOM
        );
    let next_bg_solid = if !node_is_non_solid && own_bg_alpha == 0xFF && n.computed.opacity >= 0.999 {
        true
    } else {
        parent_bg_solid && !node_is_non_solid
    };
    let (opacity_group, opacity_group_has_ancestor_bg, next_group_has_bg) =
        if let Some(g) = parent_opacity_group {
            (
                Some(OpacityGroup {
                    backdrop_argb: g.backdrop_argb,
                    group_opacity: g.group_opacity,
                    inner_opacity: (g.inner_opacity * n.computed.opacity).clamp(0.0, 1.0),
                }),
                parent_group_has_bg,
                parent_group_has_bg || own_bg_alpha > 0,
            )
        } else if n.computed.opacity < 0.999 && parent_bg_solid && ((parent_bg_argb >> 24) & 0xFF) == 0xFF {
            (
                Some(OpacityGroup {
                    backdrop_argb: parent_bg_argb,
                    group_opacity: n.computed.opacity,
                    inner_opacity: 1.0,
                }),
                false,
                own_bg_alpha > 0,
            )
        } else {
            (None, false, false)
        };

    let vp = Frame {
        x: 0.0,
        y: 0.0,
        w: doc.viewport_w,
        h: doc.viewport_h,
    };
    let root_sy = if doc.root.is_null() { 0.0 } else { (*doc.root).scroll_y };

    // Viewport-pinned native chrome (<Header> / <TabBar>) paints on top of scrolled page content
    // unless the desktop shell hosts it externally (e.g. macOS window toolbar).
    if vk == VIEW_KIND_HEADER {
        if doc.external_header {
            return;
        }
        let payload = n
            .custom
            .as_ref()
            .and_then(|c| c.payload.as_deref())
            .unwrap_or("");
        let raw_f = n.applied.frame.unwrap_or_default();
        let large = payload.contains("\"largeTitle\":true");
        let transparent = payload.contains("\"transparent\":true");
        let vis_h = if transparent {
            if large && root_sy < 24.0 { 56.0 } else { 44.0 }
        } else if raw_f.h > 0.0 {
            if large && root_sy >= 24.0 { 44.0 } else { raw_f.h }
        } else {
            44.0
        };
        let bar_bounds = Frame {
            x: 0.0,
            y: 0.0,
            w: doc.viewport_w,
            h: vis_h,
        };
        if let Some(hp) = parse_header_paint(node as usize, payload, bar_bounds, root_sy, doc.dark_mode) {
            chrome_out.push(PaintRecord {
                node_ptr: node as usize,
                tag: n.kind,
                bounds: bar_bounds,
                transform: Transform2D::IDENTITY,
                clip_rect: Some(vp),
                content_clip: None,
                bg_argb: hp.bg_argb,
                bg_image: None,
                gradient: GradientSpec::default(),
                css_background: bake_css::Rare::new(),
                css_effects: bake_css::Rare::new(),
                text_color_argb: 0,
                effect_children: Vec::new(),
                radius: [0.0; 4],
                border_widths: [0.0; 4],
                border_colors: [0; 4],
                border_style: 0,
                border_is_ring: false,
                ring_width: 0.0,
                ring_color_argb: 0,
                background_clip: 0,
                opacity,
                opacity_group: None,
                opacity_group_has_ancestor_bg: false,
                shadow: ShadowSpec::default(),
                handlers: n.handlers,
                focus_visible: false,
                dark_mode: doc.dark_mode,
                subpixel_transform: false,
                content: PaintContent::Header(hp),
            });
        }
        return;
    }

    if vk == VIEW_KIND_TABBAR {
        if doc.external_tabbar {
            return;
        }
        let payload = n
            .custom
            .as_ref()
            .and_then(|c| c.payload.as_deref())
            .unwrap_or("");
        let raw_f = n.applied.frame.unwrap_or_default();
        let bar_h = if raw_f.h > 0.0 { raw_f.h } else { 50.0 };
        let bar_bounds = Frame {
            x: 0.0,
            y: (doc.viewport_h - bar_h).max(0.0),
            w: doc.viewport_w,
            h: bar_h,
        };
        if let Some(tp) = parse_tabbar_paint(node as usize, payload, bar_bounds, doc.dark_mode) {
            chrome_out.push(PaintRecord {
                node_ptr: node as usize,
                tag: n.kind,
                bounds: bar_bounds,
                transform: Transform2D::IDENTITY,
                clip_rect: Some(vp),
                content_clip: None,
                bg_argb: tp.bg_argb,
                bg_image: None,
                gradient: GradientSpec::default(),
                css_background: bake_css::Rare::new(),
                css_effects: bake_css::Rare::new(),
                text_color_argb: 0,
                effect_children: Vec::new(),
                radius: [0.0; 4],
                border_widths: [0.0; 4],
                border_colors: [0; 4],
                border_style: 0,
                border_is_ring: false,
                ring_width: 0.0,
                ring_color_argb: 0,
                background_clip: 0,
                opacity,
                opacity_group: None,
                opacity_group_has_ancestor_bg: false,
                shadow: ShadowSpec::default(),
                handlers: n.handlers,
                focus_visible: false,
                dark_mode: doc.dark_mode,
                subpixel_transform: false,
                content: PaintContent::TabBar(tp),
            });
        }
        return;
    }

    let raw_f = n.applied.frame.unwrap_or_default();
    let mut sticky_dx = 0.0f32;
    let mut sticky_dy = 0.0f32;
    let mut is_vp_fixed = false;

    // Apply sticky/fixed scroll offsets computed by bake-core (respecting transform/filter fixed CBs!)
    if let Some(sc) = n.applied.sticky {
        if (sc.edge_mask & 16) != 0 {
            is_vp_fixed = true;
            sticky_dx += acc_scroll.0;
            sticky_dy += acc_scroll.1;
        } else {
            let (sdx, sdy) = sc.offset_for_scroll(
                nearest_scroll.0,
                nearest_scroll.1,
                nearest_scroll_vp.0,
                nearest_scroll_vp.1,
            );
            sticky_dx += sdx;
            sticky_dy += sdy;
        }
    }

    // Compose CSS 2D transform around `transform-origin` into world coordinates
    let t = n.computed.transform;
    let (opx, opy) = n.computed.transform_origin_pct(raw_f.w, raw_f.h);
    let ox = raw_f.w * (opx * 0.01);
    let oy = raw_f.h * (opy * 0.01);
    let local_mat = Transform2D {
        a: t.a,
        b: t.b,
        c: t.c,
        d: t.d,
        tx: raw_f.x + sticky_dx + t.tx + ox - (t.a * ox + t.c * oy),
        ty: raw_f.y + sticky_dy + t.ty + oy - (t.b * ox + t.d * oy),
    };
    let world_mat = Transform2D::multiply(parent_transform, local_mat);
    let world_box = transform_aabb(raw_f.w, raw_f.h, world_mat);

    let is_pure_translate = (world_mat.a - 1.0).abs() <= 1e-4
        && world_mat.b.abs() <= 1e-4
        && world_mat.c.abs() <= 1e-4
        && (world_mat.d - 1.0).abs() <= 1e-4;
    let is_axis_pos_scale = !is_pure_translate
        && world_mat.b.abs() <= 1e-4
        && world_mat.c.abs() <= 1e-4
        && world_mat.a > 0.0
        && world_mat.d > 0.0;

    let (record_bounds, record_transform) = if is_pure_translate {
        (
            Frame {
                x: world_mat.tx,
                y: world_mat.ty,
                w: raw_f.w,
                h: raw_f.h,
            },
            Transform2D::IDENTITY,
        )
    } else if is_axis_pos_scale {
        (
            Frame {
                x: world_mat.tx,
                y: world_mat.ty,
                w: raw_f.w * world_mat.a,
                h: raw_f.h * world_mat.d,
            },
            Transform2D {
                a: world_mat.a,
                b: 0.0,
                c: 0.0,
                d: world_mat.d,
                tx: 0.0,
                ty: 0.0,
            },
        )
    } else {
        (
            Frame {
                x: 0.0,
                y: 0.0,
                w: raw_f.w,
                h: raw_f.h,
            },
            world_mat,
        )
    };

    let effective_clip = if is_vp_fixed { Some(vp) } else { clip };

    // Cull nodes completely outside the active clip rect
    if let Some(c) = effective_clip {
        let visible = intersect(world_box, c);
        if visible.w <= 0.0 || visible.h <= 0.0 {
            if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 {
                return;
            }
        }
    }

    let bg_image = n
        .applied
        .background_image
        .as_ref()
        .map(|(url, spec)| BgImagePaint {
            url: url.clone(),
            spec: *spec,
        });

    let scale_x = if is_axis_pos_scale { world_mat.a } else { 1.0 };
    let scale_y = if is_axis_pos_scale { world_mat.d } else { 1.0 };
    let font_scale = (scale_x * scale_y).sqrt();

    let content = match vk {
        VIEW_KIND_TEXT => {
            let meta = n.applied.text_meta;
            let transformed = if let Some(bal) = n.balanced_text.as_deref() {
                bal.to_owned()
            } else {
                let raw_text = n.text.as_deref().unwrap_or("");
                let tt_mode = meta.map_or(n.computed.inherited.text_transform, |m| m.text_transform);
                let tt = apply_text_transform(raw_text, tt_mode);
                bake_core::doc::flex_trimmed_text(n, tt.as_ref()).to_owned()
            };
            let font_size = meta.map_or(n.computed.inherited.font_size, |m| m.font_size) * font_scale;
            let line_height = meta.map_or(n.computed.inherited.line_height, |m| m.line_height) * scale_y;
            let max_lines = meta.map_or(
                if n.computed.inherited.white_space == 1 {
                    1
                } else {
                    n.computed.number_of_lines
                },
                |m| m.max_lines,
            );
            let raw_insets = meta.map_or_else(
                || doc.layout.content_insets(n.layout_id),
                |m| [m.inset_top, m.inset_right, m.inset_bottom, m.inset_left],
            );
            let insets = [
                raw_insets[0] * scale_y,
                raw_insets[1] * scale_x,
                raw_insets[2] * scale_y,
                raw_insets[3] * scale_x,
            ];
            let text_css = n.css_computed.as_ref().or_else(|| {
                if !n.parent.is_null() {
                    (*n.parent).css_computed.as_ref()
                } else {
                    None
                }
            });
            let font_family = text_css
                .map(|s| s.font_family.clone())
                .unwrap_or_else(|| std::sync::Arc::new(Vec::new()));
            PaintContent::Text {
                text: transformed,
                color_argb: meta.map_or(n.computed.inherited.color, |m| m.argb),
                font_size,
                font_family,
                smoothing: text_css.map_or(bake_css::CssFontSmoothing::Auto, |s| s.font_smoothing),
                font_weight: meta.map_or(n.computed.inherited.font_weight, |m| m.weight),
                font_synthesis_weight: text_css.map_or(true, |s| s.font_synthesis_weight),
                font_synthesis_style: text_css.map_or(true, |s| s.font_synthesis_style),
                italic: meta.map_or(n.computed.inherited.font_style != 0, |m| m.italic != 0),
                line_height,
                text_align: resolve_physical_text_align(
                    meta.map_or(n.computed.inherited.text_align, |m| m.text_align),
                    text_css.map(|s| s.text_align),
                    n.computed.inherited.direction == 1,
                ),
                max_lines,
                ellipsis: meta.map_or(
                    n.computed.text_overflow == 1 || n.computed.number_of_lines > 0,
                    |m| m.text_overflow == 1,
                ),
                preserve_spaces: matches!(n.computed.inherited.white_space, 2 | 3),
                nowrap: n.computed.inherited.white_space == 1,
                word_break: n.computed.inherited.word_break,
                rtl: n.computed.inherited.direction == 1,
                bg_argb: effective_bg_argb,
                text_decoration: meta.map_or(n.computed.text_decoration, |m| m.text_decoration),
                letter_spacing: meta.map_or(n.computed.inherited.letter_spacing, |m| m.letter_spacing)
                    * scale_x,
                insets,
            }
        }
        VIEW_KIND_SVG => PaintContent::Svg {
            xml: n
                .custom
                .as_ref()
                .and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref()))
                .unwrap_or("")
                .to_owned(),
            color_argb: n.computed.inherited.color,
        },
        VIEW_KIND_IMAGE => {
            if let Some((src, spec)) = &n.applied.image_spec {
                PaintContent::Image {
                    src: src.clone(),
                    object_fit: spec.object_fit,
                    pos_x_pct: spec.pos_x_pct,
                    pos_x_px: spec.pos_x_px * scale_x,
                    pos_y_pct: spec.pos_y_pct,
                    pos_y_px: spec.pos_y_px * scale_y,
                    insets: [
                        spec.inset_top * scale_y,
                        spec.inset_right * scale_x,
                        spec.inset_bottom * scale_y,
                        spec.inset_left * scale_x,
                    ],
                }
            } else {
                let raw_insets = doc.layout.content_insets(n.layout_id);
                PaintContent::Image {
                    src: n.image_src.as_deref().unwrap_or("").to_owned(),
                    object_fit: n.computed.object_fit,
                    pos_x_pct: n.computed.object_pos_x_pct,
                    pos_x_px: n.computed.object_pos_x_px * scale_x,
                    pos_y_pct: n.computed.object_pos_y_pct,
                    pos_y_px: n.computed.object_pos_y_px * scale_y,
                    insets: [
                        raw_insets[0] * scale_y,
                        raw_insets[1] * scale_x,
                        raw_insets[2] * scale_y,
                        raw_insets[3] * scale_x,
                    ],
                }
            }
        }
        VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA => {
            if let Some(ctrl) = &n.control {
                let focused = doc.input.focused == node;
                let edit = text_edits.get(&(node as usize));
                let (cursor_utf8, selection_utf8, marked_utf8) = if let Some(ed) = edit {
                    let sel = ed.selection_range(&ctrl.value);
                    let cur = crate::text_edit::clamp_char_boundary(&ctrl.value, ed.cursor);
                    let mk = ed.marked_range.as_ref().map(|r| {
                        (
                            crate::text_edit::clamp_char_boundary(&ctrl.value, r.start),
                            crate::text_edit::clamp_char_boundary(&ctrl.value, r.end),
                        )
                    });
                    (cur, (sel.start, sel.end), mk)
                } else {
                    let end = ctrl.value.len();
                    (end, (end, end), None)
                };
                let raw_insets = doc.layout.content_insets(n.layout_id);
                PaintContent::Control {
                    kind: ctrl.kind,
                    fraction: crate::control_paint::fraction(ctrl, n.get_attr("max")),
                    select_arrow: ctrl.kind == ControlKind::Select && !bake_core::doc::author_select(n),
                    accent: n.css_computed.as_ref().and_then(|s| s.fx.accent_color).map(crate::control_paint::argb),
                    // A select shows its selected option's label, not its value.
                    value: match (ctrl.kind, n.custom.as_ref().and_then(|c| c.payload.as_deref())) {
                        (ControlKind::Select, Some(p)) => bake_core::controls::SelectOptions::parse(p)
                            .map_or_else(|| ctrl.value.clone(), |o| o.selected_label(&ctrl.value).to_owned()),
                        _ => ctrl.value.clone(),
                    },
                    placeholder: ctrl.placeholder.clone(),
                    checked: ctrl.checked,
                    disabled: ctrl.disabled,
                    secure: ctrl.secure,
                    focused,
                    focus_visible: focused && doc.input.focus_visible,
                    cursor_utf8,
                    selection_utf8,
                    marked_utf8,
                    color_argb: n.computed.inherited.color,
                    font_size: n.computed.inherited.font_size * font_scale,
                    font_weight: n.computed.inherited.font_weight,
                    text_align: n.computed.inherited.text_align,
                    letter_spacing: n.computed.inherited.letter_spacing * scale_x,
                    insets: [
                        raw_insets[0] * scale_y,
                        raw_insets[1] * scale_x,
                        raw_insets[2] * scale_y,
                        raw_insets[3] * scale_x,
                    ],
                    dark_mode: doc.dark_mode,
                }
            } else {
                PaintContent::Box
            }
        }
        VIEW_KIND_CUSTOM | VIEW_KIND_VIDEO => {
            if let Some(frame) = n.custom.as_ref().and_then(|c| c.canvas.as_ref()) {
                PaintContent::Canvas(frame.clone())
            } else if n.kind == Tag::Chart {
                PaintContent::Chart {
                    points: n
                        .custom
                        .as_ref()
                        .and_then(|c| c.floats.as_deref())
                        .unwrap_or(&[])
                        .to_vec(),
                    line_color_argb: n.computed.line_color,
                }
            } else if let Some(c) = &n.custom {
                PaintContent::Custom {
                    layout_id: u64::from(n.layout_id),
                    type_id: c.type_id,
                    payload: c.payload.as_deref().unwrap_or("").to_owned(),
                    floats: c.floats.as_deref().unwrap_or(&[]).to_vec(),
                }
            } else {
                PaintContent::Box
            }
        }
        _ => PaintContent::Box,
    };

    let mut css_effects = n
        .css_computed
        .as_ref()
        .map(|s| s.fx.clone())
        .unwrap_or_default();
    // CSS `text-shadow` is inherited; anonymous text nodes (`data-bake-text`) have no
    // `css_computed` of their own, so inherit `text_shadow` from the nearest ancestor that sets it.
    if css_effects.text_shadow.is_empty() && matches!(content, PaintContent::Text { .. }) {
        let mut anc = n.parent;
        while !anc.is_null() {
            let an = &*anc;
            if let Some(cs) = &an.css_computed {
                if !cs.fx.text_shadow.is_empty() {
                    css_effects.write().text_shadow = cs.fx.text_shadow.clone();
                    break;
                }
            }
            anc = an.parent;
        }
    }
    let has_filter = css_effects.filter.iter().any(bake_css::CssFilterOp::is_supported);
    // Capture simple plain-box children of a filtered container (e.g. `.p-blur > .p-dot`,
    // `.p-drop > .p-dot`) into one offscreen layer so `filter: blur() | drop-shadow()` operates
    // on the combined parent + children bitmap.
    let mut effect_children: Vec<crate::effects::EffectChildBox> = Vec::new();
    let mut absorb_filtered_children = false;
    if has_filter && !n.children.is_empty() && vk == bake_core::tags::VIEW_KIND_VIEW {
        let all_simple = n.children.iter().all(|&c| {
            let cn = &*c;
            !cn.removed
                && !cn.computed.is_hidden()
                && cn.effective_view_kind() == bake_core::tags::VIEW_KIND_VIEW
                && cn.children.is_empty()
                && cn.text.is_none()
                && !cn.computed.has_transform
                && cn.handlers == 0
        });
        if all_simple {
            for &c in &n.children {
                let cn = &*c;
                let cf = cn.applied.frame.unwrap_or_default();
                effect_children.push(crate::effects::EffectChildBox {
                    x: cf.x * scale_x,
                    y: cf.y * scale_y,
                    w: cf.w * scale_x,
                    h: cf.h * scale_y,
                    radii: [
                        cn.computed.border_radius_tl * font_scale,
                        cn.computed.border_radius_tr * font_scale,
                        cn.computed.border_radius_br * font_scale,
                        cn.computed.border_radius_bl * font_scale,
                    ],
                    bg_argb: cn.computed.background_color,
                    border_widths: [
                        cn.computed.border_width_top * scale_y,
                        cn.computed.border_width_right * scale_x,
                        cn.computed.border_width_bottom * scale_y,
                        cn.computed.border_width_left * scale_x,
                    ],
                    border_color: cn.computed.active_border_color(),
                    css_background: cn
                        .css_computed
                        .as_ref()
                        .map(|s| s.bg.clone())
                        .unwrap_or_default(),
                    svg_rgba: None,
                });
            }
            absorb_filtered_children = true;
        }
    }

    let focus_visible = doc.input.focused == node && doc.input.focus_visible;
    let subpixel_transform = {
        let dpr = doc.dpr.max(1.0);
        let is_frac = |v: f32| {
            let f = (v * dpr).fract().abs();
            f > 1e-3 && (1.0 - f) > 1e-3
        };
        let mut found = false;
        let mut cur: *const Node = node;
        while !cur.is_null() {
            let ct = (*cur).computed.transform;
            if is_frac(ct.tx) || is_frac(ct.ty) {
                found = true;
                break;
            }
            cur = (*cur).parent;
        }
        found
    };
    let mut record = PaintRecord {
        node_ptr: node as usize,
        tag: n.kind,
        bounds: record_bounds,
        transform: record_transform,
        clip_rect: effective_clip,
        content_clip: None,
        bg_argb: n.computed.background_color,
        bg_image,
        gradient: n.computed.gradient,
        css_background,
        css_effects,
        text_color_argb: n.computed.inherited.color,
        effect_children,
        radius: [
            n.computed.border_radius_tl * font_scale,
            n.computed.border_radius_tr * font_scale,
            n.computed.border_radius_br * font_scale,
            n.computed.border_radius_bl * font_scale,
        ],
        border_widths: [
            n.computed.border_width_top * scale_y,
            n.computed.border_width_right * scale_x,
            n.computed.border_width_bottom * scale_y,
            n.computed.border_width_left * scale_x,
        ],
        border_colors: [
            n.computed.border_color_top,
            n.computed.border_color_right,
            n.computed.border_color_bottom,
            n.computed.border_color_left,
        ],
        border_style: n.computed.border_style,
        border_is_ring: n.computed.border_is_ring,
        ring_width: n.computed.ring_width * font_scale,
        ring_color_argb: n.computed.ring_color,
        background_clip: n.computed.background_clip,
        opacity,
        opacity_group,
        opacity_group_has_ancestor_bg,
        shadow: n.computed.shadow,
        handlers: n.applied.handlers.unwrap_or(n.handlers),
        focus_visible,
        dark_mode: n
            .css_computed
            .as_ref()
            .is_some_and(|c| c.color_scheme == bake_css::ColorScheme::Dark),
        subpixel_transform,
        content,
    };
    if let Some((cf, cr)) = rounded_clip {
        if !record.has_general_transform() {
            let f = record.bounds;
            if (f.x - cf.x).abs() <= 0.5 && (f.y - cf.y).abs() <= 0.5 && cr[0] > 0.0 && f.w >= cr[0] && f.h >= cr[0] {
                record.radius[0] = record.radius[0].max(cr[0]);
            }
            if ((f.x + f.w) - (cf.x + cf.w)).abs() <= 0.5 && (f.y - cf.y).abs() <= 0.5 && cr[1] > 0.0 && f.w >= cr[1] && f.h >= cr[1] {
                record.radius[1] = record.radius[1].max(cr[1]);
            }
            if ((f.x + f.w) - (cf.x + cf.w)).abs() <= 0.5 && ((f.y + f.h) - (cf.y + cf.h)).abs() <= 0.5 && cr[2] > 0.0 && f.w >= cr[2] && f.h >= cr[2] {
                record.radius[2] = record.radius[2].max(cr[2]);
            }
            if (f.x - cf.x).abs() <= 0.5 && ((f.y + f.h) - (cf.y + cf.h)).abs() <= 0.5 && cr[3] > 0.0 && f.w >= cr[3] && f.h >= cr[3] {
                record.radius[3] = record.radius[3].max(cr[3]);
            }
        }
    }
    let next_rounded_clip = if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 {
        // A rotated / skewed box clips to its axis-aligned world bounds (GPUI content masks are
        // axis-aligned); every other box to its padding box.
        let padding_box = if record.has_general_transform() {
            record.world_aabb()
        } else if record.border_is_ring {
            record.bounds
        } else {
            let [t, r, b, l] = record.border_widths;
            let f = record.bounds;
            Frame { x: f.x + l, y: f.y + t, w: (f.w - l - r).max(0.0), h: (f.h - t - b).max(0.0) }
        };
        record.content_clip = Some(effective_clip.map_or(padding_box, |c| intersect(c, padding_box)));
        if !record.has_general_transform() && record.radius.iter().any(|&r| r > 0.0) {
            let clamped = clamp_radii_local(record.radius, record.bounds.w.max(0.0), record.bounds.h.max(0.0));
            let inner = if record.border_is_ring {
                clamped
            } else {
                let [t, r, b, l] = record.border_widths.map(|w| w.max(0.0));
                [
                    (clamped[0] - l.max(t)).max(0.0),
                    (clamped[1] - r.max(t)).max(0.0),
                    (clamped[2] - r.max(b)).max(0.0),
                    (clamped[3] - l.max(b)).max(0.0),
                ]
            };
            if inner.iter().any(|&r| r > 0.0) {
                Some((padding_box, inner))
            } else {
                rounded_clip
            }
        } else {
            rounded_clip
        }
    } else {
        rounded_clip
    };
    // Descendants share the content's padding-box clip, including the inherited clip.
    let next_clip = if let Some(clip) = record.content_clip {
        Some(clip)
    } else if vk == VIEW_KIND_LIST {
        Some(effective_clip.map_or(world_box, |c| intersect(c, world_box)))
    } else {
        effective_clip
    };
    if !n.inline_fragments.is_empty() && matches!(record.content, PaintContent::Text { .. }) {
        let base_bounds = record.bounds;
        for frag in &n.inline_fragments {
            let mut frag_rec = record.clone();
            frag_rec.bounds = Frame {
                x: base_bounds.x + frag.x * scale_x,
                y: base_bounds.y + frag.y * scale_y,
                w: frag.w * scale_x,
                h: frag.h * scale_y,
            };
            if let PaintContent::Text {
                ref mut text,
                ref mut text_align,
                ref mut max_lines,
                ref mut ellipsis,
                ref mut nowrap,
                ref mut insets,
                ..
            } = frag_rec.content
            {
                *text = frag.text.clone();
                *text_align = 0;
                *max_lines = 0;
                *ellipsis = false;
                *nowrap = true;
                *insets = [
                    frag.insets[0] * scale_y,
                    frag.insets[1] * scale_x,
                    frag.insets[2] * scale_y,
                    frag.insets[3] * scale_x,
                ];
            }
            out.push(frag_rec);
        }
    } else {
        out.push(record);
    }
    if absorb_filtered_children {
        return;
    }

    // Virtualized List: position each bound slot by its `GpuiVirtualListState` offset
    if vk == VIEW_KIND_LIST {
        if let Some(vl) = virtual_lists.get(&(node as usize)) {
            let next_acc = (n.scroll_x, n.scroll_y);
            let next_nearest = (n.scroll_x, n.scroll_y);
            let next_nearest_vp = (raw_f.w, raw_f.h);
            for (slot_idx, &slot_child) in n.children.iter().enumerate() {
                let Some((sx, sy)) = vl.slot_visual_offset(slot_idx) else {
                    continue;
                };
                let slot_frame = (*slot_child).applied.frame.unwrap_or_default();
                let slot_parent_mat = Transform2D::multiply(
                    world_mat,
                    Transform2D {
                        a: 1.0,
                        b: 0.0,
                        c: 0.0,
                        d: 1.0,
                        tx: sx - slot_frame.x,
                        ty: sy - slot_frame.y,
                    },
                );
                visit_node(
                    doc,
                    slot_child,
                    slot_parent_mat,
                    next_acc,
                    next_nearest,
                    next_nearest_vp,
                    world_box,
                    next_clip,
                    next_rounded_clip,
                    opacity,
                    effective_bg_argb,
                    next_bg_solid,
                    opacity_group,
                    next_group_has_bg,
                    skip_node,
                    virtual_lists,
                    text_edits,
                    out,
                    chrome_out,
                );
            }
            return;
        }
    }

    // The parent transform already includes its sticky displacement.
    let next_acc = (acc_scroll.0 - sticky_dx + n.scroll_x, acc_scroll.1 - sticky_dy + n.scroll_y);
    let next_nearest = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (n.scroll_x, n.scroll_y)
    } else {
        (nearest_scroll.0 - sticky_dx, nearest_scroll.1 - sticky_dy)
    };
    let next_nearest_vp = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (raw_f.w, raw_f.h)
    } else {
        nearest_scroll_vp
    };

    let child_transform = Transform2D::multiply(
        world_mat,
        Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: -n.scroll_x,
            ty: -n.scroll_y,
        },
    );
    for child in paint_children(node, &doc.overlays) {
        if !doc.overlays.is_open(child) && child != skip_node {
            // A lifted box keeps its layout frame relative to the skipped DOM parents.
            let mut transform = child_transform;
            if (*child).parent != node {
                let mut parent = (*child).parent;
                while parent != node {
                    let frame = (*parent).applied.frame.unwrap_or_default();
                    transform.tx += frame.x;
                    transform.ty += frame.y;
                    parent = (*parent).parent;
                }
            }
            visit_node(
                doc,
                child,
                transform,
                next_acc,
                next_nearest,
                next_nearest_vp,
                world_box,
                next_clip,
                next_rounded_clip,
                opacity,
                effective_bg_argb,
                next_bg_solid,
                opacity_group,
                next_group_has_bg,
                skip_node,
                virtual_lists,
                text_edits,
                out,
                chrome_out,
            );
        }
    }
}

/// Resolve CSS logical/physical `text-align` to GPUI's physical alignment (`0 = left`, `1 = center`,
/// `2 = right`, `3 = justify`), honoring `direction: rtl` so `start` aligns right and `end` left
/// while preserving inline `StyleKey::TextAlign` overrides (where `raw_align` overrides `css_align`).
pub(crate) fn resolve_physical_text_align(
    raw_align: u8,
    css_align: Option<bake_css::CssTextAlign>,
    rtl: bool,
) -> u8 {
    use bake_css::CssTextAlign;
    match raw_align {
        1 => 1,
        3 => 3,
        0 => match css_align {
            Some(CssTextAlign::Left) => 0,
            _ if rtl => 2,
            _ => 0,
        },
        2 => match css_align {
            Some(CssTextAlign::End) if rtl => 0,
            _ => 2,
        },
        _ => raw_align,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_record() -> PaintRecord {
        PaintRecord {
            node_ptr: 0,
            tag: Tag::Div,
            bounds: Frame::default(),
            transform: Transform2D::IDENTITY,
            clip_rect: None,
            content_clip: None,
            bg_argb: 0,
            bg_image: None,
            gradient: GradientSpec::default(),
            css_background: Default::default(),
            css_effects: Default::default(),
            text_color_argb: 0,
            effect_children: Vec::new(),
            radius: [0.0; 4],
            border_widths: [0.0; 4],
            border_colors: [0; 4],
            border_style: 0,
            border_is_ring: false,
            ring_width: 0.0,
            ring_color_argb: 0,
            background_clip: 0,
            opacity: 1.0,
            opacity_group: None,
            opacity_group_has_ancestor_bg: false,
            shadow: ShadowSpec::default(),
            handlers: 0,
            focus_visible: false,
            dark_mode: false,
            subpixel_transform: false,
            content: PaintContent::Box,
        }
    }

    #[test]
    fn uniform_border_color_distinguishes_mixed_and_transparent_sides() {
        let mut r = empty_record();
        assert!(!r.has_visible_border());
        assert_eq!(r.uniform_border_color(), Some(0));

        // Uniform 1px top + bottom border
        r.border_widths = [1.0, 0.0, 1.0, 0.0];
        r.border_colors = [0xFFE5_E5E5, 0, 0xFFE5_E5E5, 0];
        assert!(r.has_visible_border());
        assert_eq!(r.uniform_border_color(), Some(0xFFE5_E5E5));

        // Mixed: `border-top: 1px solid #e5e5e5; border-left: 3px solid transparent;`
        r.border_widths = [1.0, 0.0, 0.0, 3.0];
        r.border_colors = [0xFFE5_E5E5, 0, 0, 0x0000_0000];
        assert!(r.has_visible_border());
        assert_eq!(r.uniform_border_color(), None);

        // Mixed: `border-top: 1px solid #e5e5e5; border-left: 3px solid #2563eb;`
        r.border_colors = [0xFFE5_E5E5, 0, 0, 0xFF25_63EB];
        assert!(r.has_visible_border());
        assert_eq!(r.uniform_border_color(), None);

        // All transparent borders: invisible
        r.border_colors = [0; 4];
        assert!(!r.has_visible_border());
        assert_eq!(r.uniform_border_color(), Some(0));
    }

    #[test]
    fn resolve_physical_text_align_flips_start_and_end_under_rtl() {
        use bake_css::CssTextAlign;
        assert_eq!(resolve_physical_text_align(0, Some(CssTextAlign::Start), false), 0);
        assert_eq!(resolve_physical_text_align(0, Some(CssTextAlign::Start), true), 2);
        assert_eq!(resolve_physical_text_align(2, Some(CssTextAlign::End), false), 2);
        assert_eq!(resolve_physical_text_align(2, Some(CssTextAlign::End), true), 0);
        assert_eq!(resolve_physical_text_align(0, Some(CssTextAlign::Left), true), 0);
        assert_eq!(resolve_physical_text_align(2, Some(CssTextAlign::Right), true), 2);
        assert_eq!(resolve_physical_text_align(1, Some(CssTextAlign::Center), true), 1);
        // Inline style override (`raw_align == 1`) must win over inherited CSS `Start`.
        assert_eq!(resolve_physical_text_align(1, Some(CssTextAlign::Start), false), 1);
        assert_eq!(resolve_physical_text_align(1, Some(CssTextAlign::Start), true), 1);
    }

    #[test]
    fn anonymous_flex_text_child_trims_leading_and_trailing_collapsible_whitespace() {
        use bake_core::doc::Doc;
        use bake_core::tags::{Tag, DISPLAY_FLEX};
        let mut doc = Doc::new(bake_core::doc::HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let label = doc.create_baked_node(Tag::Label);
            (*label).computed.display = DISPLAY_FLEX;
            let text_node = doc.create_baked_node(Tag::Text);
            (*text_node).parent = label;
            (*text_node).text = Some(" Remember me ".into());
            // Explicit `<Text>` without `data-bake-text` is not an anonymous text run.
            assert_eq!(
                bake_core::doc::flex_trimmed_text(&*text_node, " Remember me "),
                " Remember me "
            );
            // Anonymous text run (`data-bake-text`) inside a flex container trims edge whitespace.
            doc.set_attr(text_node, "data-bake-text", Some("1"));
            assert_eq!(
                bake_core::doc::flex_trimmed_text(&*text_node, " Remember me "),
                "Remember me"
            );
        }
    }
}
