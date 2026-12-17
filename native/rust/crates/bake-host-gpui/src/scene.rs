//! Signal Engine `bake-core` -> flat paint scene builder (zero GPUI Taffy duplication).
//! Walks `bake-core`'s laid-out `Node` tree once per frame in z-index & top-layer order,
//! resolving transforms, scroll offsets, sticky/fixed constraints, virtual list slot positions,
//! overflow clip rects, linear gradients, CSS background-image, inline SVGs (`bake-svg`),
//! images (`object-fit` / `object-position` / content insets), text (`AppliedTextMeta` / insets /
//! `text-transform` / decoration), CustomViews, controls, and `<Header>`/`<TabBar>` chrome.

#![allow(unsafe_op_in_unsafe_fn)]

mod builder;
mod chrome;
mod content;
mod geometry;

use bake_core::controls::ControlKind;
use bake_core::style::{AppliedBgImageSpec, Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::Tag;

pub use builder::{
    build_modal_overlay_scene, build_scene_frame, build_scene_frame_split, compute_sheet_bounds,
    find_open_sheet_node,
};
pub use chrome::{collect_chrome_from_doc, parse_css_color, parse_header_paint, parse_tabbar_paint};
pub(crate) use geometry::resolve_physical_text_align;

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
        /// Inherited CSS `font-variant-numeric` bitmask (`0` == `normal`).
        font_variant_numeric: u8,
        /// Resolved inherited CSS `text-underline-offset` in CSS px (`None` == `auto`).
        underline_offset: Option<f32>,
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
        /// Resolved `::placeholder` text color (`0xAARRGGBB`, opacity already applied), if styled.
        placeholder_color_argb: Option<u32>,
        /// Inherited CSS `font-variant-numeric` bitmask (`0` == `normal`).
        font_variant_numeric: u8,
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
    pub radius: [f32; 4],        // tl, tr, br, bl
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
