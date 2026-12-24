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
pub(crate) use content::field_face;
mod geometry;
pub mod retained;

use bake_core::controls::ControlKind;
use bake_core::paint_effects::sided_box::SidedBox;
use bake_core::style::{AppliedBgImageSpec, Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::Tag;

pub use builder::{
    build_modal_overlay_scene, build_scene_frame, build_scene_frame_split, compute_sheet_bounds,
    find_open_sheet_node,
};
pub use chrome::{collect_chrome_from_doc, parse_css_color, parse_header_paint, parse_tabbar_paint};
pub(crate) use geometry::{blend_rgb, resolve_physical_text_align};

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
pub struct StyledFragment {
    pub frame: Frame,
    pub baseline: f32,
    pub rtl: bool,
    pub is_ellipsis: bool,
    pub run: bake_host::OwnedTextRun,
    pub families: std::sync::Arc<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InlineBoxRecord {
    pub frame: Frame,
    pub bg_argb: u32,
    pub border_colors: [u32; 4],
    pub border_widths: [f32; 4],
    pub border_styles: [u8; 4],
    pub radii: [f32; 4],
    pub opacity: f32,
    pub background_clip: u8,
    pub border_is_ring: bool,
}

/// What decides the glyphs of a text field's text, besides its size, weight and spacing.
#[derive(Debug, Clone)]
pub struct FieldFace {
    pub families: std::sync::Arc<Vec<String>>,
    pub italic: bool,
    pub synthesis_weight: bool,
    pub synthesis_style: bool,
    pub smoothing: bake_css::CssFontSmoothing,
    /// What the text stands on, see `bg_argb` of [`PaintContent::Text`].
    pub bg_argb: u32,
}

#[derive(Debug, Clone)]
pub enum PaintContent {
    Box,
    Text {
        text: String,
        fragments: Vec<StyledFragment>,
        inline_boxes: Vec<InlineBoxRecord>,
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
        accent: Option<u32>,
        value: String,
        /// The lines of the text that a field with several shows, see [`crate::host::kept_lines`].
        lines: Option<std::sync::Arc<[crate::text_field::FieldLine]>>,
        placeholder: String,
        checked: bool,
        disabled: bool,
        secure: bool,
        focused: bool,
        focus_visible: bool,
        cursor_utf8: usize,
        /// See [`crate::text_field::Place::ends_line`].
        caret_ends_line: bool,
        selection_utf8: (usize, usize),
        marked_utf8: Option<(usize, usize)>,
        color_argb: u32,
        /// Resolved `::placeholder` text color (`0xAARRGGBB`, opacity already applied), if styled.
        placeholder_color_argb: Option<u32>,
        /// Inherited CSS `font-variant-numeric` bitmask (`0` == `normal`).
        font_variant_numeric: u8,
        face: FieldFace,
        font_size: f32,
        /// The CSS `line-height` of the text (`0` == `normal`).
        line_height: f32,
        font_weight: u16,
        text_align: u8,
        letter_spacing: f32,
        /// Whether a line that is wider than the field breaks, and how (CSS `word-break`).
        wraps: bool,
        word_break: u8,
        insets: [f32; 4],
        /// How far a text field has scrolled its text, at the scale of `bounds`.
        scroll: crate::text_field::Scroll,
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

pub use bake_core::paint_effects::replay::OpacityGroup;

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
    pub radius: [f32; 4],        // tl, tr, br, bl
    pub radius_y: Option<[f32; 4]>, // separate vertical radii for elliptical clips
    pub border: bake_core::paint_effects::replay::BorderPaint,
    pub border_widths: [f32; 4], // t, r, b, l
    pub border_colors: [u32; 4], // t, r, b, l (ARGB)
    pub border_styles: [u8; 4],
    /// True when the border was extracted from a spread-only `box-shadow` (Tailwind `ring-*`),
    /// which paints outside `bounds` with spread corner radius instead of inside the border box.
    pub border_is_ring: bool,
    /// Outer spread-only ring width / color when the element ALSO has an explicit CSS `border`
    /// (e.g. Tailwind `border focus-visible:ring-3 focus-visible:ring-ring/50`).
    pub ring_width: f32,
    pub ring_radii: [f32; 4],
    pub ring_color_argb: u32,
    /// `background-clip`: 0 border-box, 1 padding-box.
    pub background_clip: u8,
    pub opacity: f32,
    pub opacity_group: Option<OpacityGroup>,
    pub opacity_group_has_ancestor_bg: bool,
    pub shadow: ShadowSpec,
    pub shadow_spread: f32,
    pub shadow_inset: bool,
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
    pub(crate) fn elliptical_radii(&self) -> Option<[[f32; 2]; 4]> {
        let y = self.radius_y?;
        Some(std::array::from_fn(|i| [self.radius[i], y[i]]))
    }

    /// The box as one shape, when it is rounded and its solid border sides do not share a color.
    pub(crate) fn sided_box(&self, background: u32) -> Option<SidedBox> {
        let round = self.radius.iter().any(|&r| r > 0.0);
        let sided = self.border.visible && self.border.solid && self.border.uniform.is_none();
        if !(round && sided) || self.border_is_ring || self.has_general_transform() {
            return None;
        }
        Some(SidedBox {
            w: self.bounds.w,
            h: self.bounds.h,
            corners: self.elliptical_radii().unwrap_or(self.radius.map(|r| [r; 2])),
            widths: std::array::from_fn(|i| {
                if self.border_styles[i] == 3 { 0.0 } else { self.border_widths[i] }
            }),
            colors: self.border_colors,
            background,
            padding_clip: self.border.padding.is_some(),
        })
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

    /// Axis-aligned bounding box in viewport logical coordinates.
    pub fn world_aabb(&self) -> Frame {
        if !self.has_general_transform() {
            return self.bounds;
        }
        geometry::transform_aabb(self.bounds.w, self.bounds.h, self.transform)
    }
}

#[derive(Debug, Clone, Default)]
pub struct SceneFrame {
    pub width: f32,
    pub height: f32,
    pub records: Vec<PaintRecord>,
    /// The nodes that got no record, and why (parity layout dump only).
    pub(crate) left_out: crate::drawn_text::DrawnText,
}
