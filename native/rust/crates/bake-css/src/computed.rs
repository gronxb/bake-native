//! `ComputedStyle` (port of `Model/ComputedStyle.swift`).

use std::collections::HashMap;
use std::sync::Arc;

use crate::border::MEDIUM_LINE_WIDTH;
use crate::effects::{CssFilterOp, CssShadow};
use crate::gradients::{ConicGradient, LinearGradient, RadialGradient};
use crate::motion::{self, AnimationSpec, IndividualTransforms, TransformOp, TransitionSpec};
use crate::rare::{Rare, RareGroup};
use crate::types::*;

/// `ComputedStyle::declared`: the resolved string of every property cascaded onto an element,
/// shared between the styles a transform-only update derives from one another (an animation loop
/// moving a view keeps the map and replaces only `transform`, without copying the rest). Compares
/// and reads as the one map it stands for.
#[derive(Clone, Debug, Default)]
pub struct Declared {
    map: Arc<HashMap<String, String>>,
    /// `transform`, replaced in place of the map's (`set_transform`).
    transform: Option<String>,
}

impl Declared {
    pub fn get(&self, prop: &str) -> Option<&String> {
        match &self.transform {
            Some(t) if prop == "transform" => Some(t),
            _ => self.map.get(prop),
        }
    }
    pub fn contains_key(&self, prop: &str) -> bool {
        self.get(prop).is_some()
    }
    pub fn len(&self) -> usize {
        self.map.len() + usize::from(self.transform.is_some() && !self.map.contains_key("transform"))
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    /// Every property and its value (the replaced `transform` in place of the map's).
    pub fn iter(&self) -> impl Iterator<Item = (&String, &String)> {
        let t = self.transform.as_ref().map(|t| (&*TRANSFORM_KEY, t));
        self.map.iter().filter(move |(k, _)| t.is_none() || k.as_str() != "transform").chain(t)
    }
    /// The map it stands for.
    pub fn to_map(&self) -> std::borrow::Cow<'_, HashMap<String, String>> {
        match &self.transform {
            None => std::borrow::Cow::Borrowed(&*self.map),
            Some(t) => {
                let mut m = (*self.map).clone();
                m.insert("transform".to_owned(), t.clone());
                std::borrow::Cow::Owned(m)
            }
        }
    }
    /// `transform` becomes `text`; the rest stays shared.
    pub fn set_transform(&mut self, text: &str) {
        self.transform = Some(text.to_owned());
    }
    pub fn insert(&mut self, prop: String, value: String) -> Option<String> {
        if prop == "transform" {
            self.transform = None;
        }
        Arc::make_mut(&mut self.map).insert(prop, value)
    }
    pub fn remove(&mut self, prop: &str) -> Option<String> {
        let t = if prop == "transform" { self.transform.take() } else { None };
        Arc::make_mut(&mut self.map).remove(prop).or(t)
    }
    pub fn clear(&mut self) {
        *self = Declared::default();
    }
}

static TRANSFORM_KEY: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| "transform".to_owned());

impl From<HashMap<String, String>> for Declared {
    fn from(map: HashMap<String, String>) -> Self {
        Declared { map: Arc::new(map), transform: None }
    }
}

impl PartialEq for Declared {
    fn eq(&self, other: &Self) -> bool {
        if Arc::ptr_eq(&self.map, &other.map) && self.transform == other.transform {
            return true;
        }
        self.len() == other.len() && self.iter().all(|(k, v)| other.get(k) == Some(v))
    }
}

/// Resolved, typed computed values for one element.
///
/// Lengths are absolutized (em/rem/vw/vh/calc -> px) except where they depend on the containing
/// block (percentages), which stay `Percent` / `Calc`.
#[derive(Clone, Debug, PartialEq)]
pub struct ComputedStyle {
    // Box / positioning
    pub display: CssDisplay,
    pub position: CssPosition,
    pub top: Length,
    pub right: Length,
    pub bottom: Length,
    pub left: Length,
    /// None == auto.
    pub z_index: Option<i64>,
    pub box_sizing: CssBoxSizing,
    pub width: Length,
    pub height: Length,
    pub min_width: Length,
    pub min_height: Length,
    pub max_width: Length,
    pub max_height: Length,
    pub margin: Edges<Length>,
    pub padding: Edges<Length>,
    /// px; already 0 for sides whose border-style is none/hidden.
    pub border_width: Edges<f64>,
    /// px; the width as specified, whatever the side's border-style. For a later layer of styles that
    /// sets the style alone.
    pub border_width_specified: Edges<f64>,
    pub border_color: Edges<Rgba>,
    /// CSS keywords: none, hidden, solid, dashed, dotted, double, groove, ridge, inset, outset.
    pub border_style: Edges<String>,
    /// Horizontal radii (the only radii unless `/` was used).
    pub border_radius: Corners<Length>,
    /// Vertical radii (equal to `border_radius` unless `/` syntax was used).
    pub border_radius_vertical: Corners<Length>,
    pub overflow_x: CssOverflow,
    pub overflow_y: CssOverflow,

    // Paint
    /// None == transparent.
    pub background_color: Option<Rgba>,
    pub color: Rgba,
    pub opacity: f64,
    pub visibility: CssVisibility,
    pub color_scheme: ColorScheme,

    // Text
    pub font_family: Arc<Vec<String>>,
    pub font_size: f64,
    pub font_weight: i64,
    pub italic: bool,
    /// `font-synthesis-weight: auto` (a synthetic bold may be drawn when the family has no bold face).
    pub font_synthesis_weight: bool,
    /// `font-synthesis-style: auto` (a synthetic oblique may be drawn when the family has no italic).
    pub font_synthesis_style: bool,
    /// `-webkit-font-smoothing` (inherited).
    pub font_smoothing: CssFontSmoothing,
    pub line_height: CssLineHeight,
    pub letter_spacing: f64,
    pub text_align: CssTextAlign,
    /// `direction` (inherited): the inline base direction. `rtl` mirrors the inline axis of
    /// flex, grid, block and inline layout and is the base direction of the element's paragraphs.
    pub direction: CssDirection,
    /// `unicode-bidi` (not inherited).
    pub unicode_bidi: CssUnicodeBidi,
    pub text_decoration_underline: bool,
    pub text_decoration_line_through: bool,
    pub text_decoration_overline: bool,
    /// Underline in effect for this element's text, including decorations propagated from
    /// ancestors (propagation stops at inline-blocks and out-of-flow boxes).
    pub underline_in_effect: bool,
    pub line_through_in_effect: bool,
    pub text_transform: CssTextTransform,
    pub white_space: CssWhiteSpace,
    /// `vertical-align` (not inherited); a length or percentage is in `vertical_align_length`.
    pub vertical_align: CssVerticalAlign,
    /// `Px` or `Percent` (of `line-height`) when `vertical_align` is `Length`, else `Px(0)`.
    pub vertical_align_length: Length,
    pub list_style_type: String,
    pub cursor: String,
    pub appearance: CssAppearance,
    /// Form controls only: true while the platform draws the control (its own size, chrome and
    /// states). An author `appearance: none`, or an author background, border or radius, makes
    /// the box the author's (WebKit's rule); an author `appearance: auto` keeps it native.
    pub native_appearance: bool,

    // Motion (native: Core Animation). Not inherited.
    /// The functions the hosts draw, origin at the box center: `translate`, `rotate` and `scale`
    /// (three slots, when any of them is not `none`) then `transform` ([`motion::compose`]).
    /// Change it through [`Self::set_own_transform`] / [`Self::set_individual_transforms`].
    pub transform: Vec<TransformOp>,
    /// Declared motion longhands of this element during its cascade (consumed by the resolver).
    pub(crate) motion_raw: Vec<(usize, String)>,

    // Flex / grid
    pub flex_direction: CssFlexDirection,
    pub flex_wrap: CssFlexWrap,
    pub justify_content: CssAlign,
    pub align_items: CssAlign,
    pub align_self: CssAlign,
    pub align_content: CssAlign,
    pub justify_items: CssAlign,
    pub justify_self: CssAlign,
    pub flex_grow: f64,
    pub flex_shrink: f64,
    pub flex_basis: CssFlexBasis,
    pub order: i64,
    /// `normal` computes to `Px(0)`.
    pub row_gap: Length,
    pub column_gap: Length,

    // SVG

    // Form controls

    /// Custom properties (inherited), values with `var()` already substituted.
    pub custom_properties: Arc<HashMap<String, String>>,
    /// Final resolved string for every property that was cascaded onto this element (debugging).
    pub declared: Declared,

    /// Fraction of `medium` when the font size derives from a keyword (for WebKit's
    /// monospace 13px quirk). None when the size is absolute.
    pub font_size_keyword_factor: Option<f64>,
    /// `font_size` has the element's [`crate::InlineFontSize`] in it. False when no value of this style needed the
    /// size: then elements with other inline sizes share the style, and `font_size` is the one of the style sheets.
    pub has_inline_font_size: bool,

    /// CSS c1 (aspect ratio, line clamp, wrapping, pointer events, anchors, `content`): rarely set.
    pub c1: Rare<C1Style>,
    /// SVG paint (fill, stroke and their opacity; inherited): rarely set.
    pub svg: Rare<SvgStyle>,
    /// Transitions, animations and the individual transform properties (translate / rotate / scale): rarely set.
    pub motion: Rare<MotionStyle>,
    /// Paint effects (shadows, filter, outline) and accent-color: rarely set.
    pub fx: Rare<EffectsStyle>,
    /// Background images and gradients, their size / position / repeat, and object-fit / object-position: rarely set.
    pub bg: Rare<BackgroundStyle>,
    /// CSS grid (templates, placement, auto tracks and flow): rarely set.
    pub grid: Rare<GridStyle>,

    // Paint effects (no layout).
    /// Device px per CSS px the document is laid out for (1 when the device is not known or pixel
    /// snapping is off). Not a CSS property: Chrome lays out in device px on a high-density
    /// screen (zoom-for-DSF), and text metrics round there (bake-text `TextStyle::scale`).
    pub device_scale: f64,
}

/// The CSS c1 family of a [`ComputedStyle`] ([`ComputedStyle::c1`]).
#[derive(Clone, Debug, PartialEq)]
pub struct C1Style {
    /// `aspect-ratio`; None == auto (or a degenerate ratio).
    pub aspect_ratio: Option<CssAspectRatio>,
    /// `text-overflow` (not inherited; applies to the block's own lines when it clips).
    pub text_overflow: CssTextOverflow,
    /// `-webkit-line-clamp`; None == none. Applies with `display: -webkit-box` and
    /// `-webkit-box-orient: vertical` (see [`ComputedStyle::line_clamp_active`]).
    pub line_clamp: Option<u32>,
    /// `-webkit-box-orient: vertical` (`block-axis`).
    pub box_orient_vertical: bool,
    /// `display` was `-webkit-box` / `-webkit-inline-box`: laid out as flex, or, clamped, as a
    /// block (Chromium computes `flow-root`).
    pub legacy_box: bool,
    /// `word-break` (inherited).
    pub word_break: CssWordBreak,
    /// `overflow-wrap` (inherited).
    pub overflow_wrap: CssOverflowWrap,
    /// `pointer-events` (inherited).
    pub pointer_events: CssPointerEvents,
    /// `border-collapse` (inherited).
    pub border_collapse: CssBorderCollapse,
    /// `caption-side` (inherited).
    pub caption_side: CssCaptionSide,
    /// `field-sizing` (not inherited): `content` sizes inputs/textareas to their text value.
    pub field_sizing: CssFieldSizing,
    /// `container-type` (not inherited): `inline-size` / `size` establishes a query container.
    pub container_type: CssContainerType,
    /// `container-name` (not inherited); empty == none.
    pub container_name: Arc<Vec<String>>,
    /// `scroll-margin-*` (not inherited); initial 0px.
    pub scroll_margin: Edges<Length>,
    /// `scroll-padding-*` (not inherited); initial auto.
    pub scroll_padding: Edges<Length>,
    /// `tab-size` (inherited); initial 8 spaces.
    pub tab_size: u8,
    /// `clip-path` empty clip rect (e.g. `inset(50%)`, not inherited); initial false.
    pub clip_path_empty: bool,
    /// `text-wrap` (inherited); initial `wrap`.
    pub text_wrap: CssTextWrap,
    /// `user-select` (not inherited; the core resolves `auto` against the parent's used value).
    pub user_select: CssUserSelect,
    /// `touch-action` (not inherited; the core intersects it with the ancestors').
    pub touch_action: CssTouchAction,
    /// `isolation` (not inherited): `isolate` makes the element a stacking context.
    pub isolation: CssIsolation,
    /// `anchor()` / `anchor-size()` in the insets and sizes (not inherited; the core resolves
    /// them after layout, `bake_core::doc::Doc::resolve_anchor_insets`). The length fields hold the fallbacks (or auto).
    pub anchors: Option<Arc<crate::anchor::AnchorRefs>>,
    /// `anchor-name` (not inherited); empty == none.
    pub anchor_name: Arc<Vec<String>>,
    /// `position-anchor` (not inherited); None == auto.
    pub position_anchor: Option<String>,
    /// `position-try-fallbacks` (not inherited): `crate::anchor::FLIP_BLOCK` /
    /// `FLIP_INLINE` bits per entry; empty == none.
    pub position_try: Vec<u8>,
    /// `content` (pseudo-elements only); None == normal / none.
    pub content: Option<Arc<Vec<ContentItem>>>,
    /// `text-underline-offset` (inherited); initial `auto`.
    pub text_underline_offset: Length,
    /// `font-variant-numeric` (inherited); initial `normal`.
    pub font_variant_numeric: crate::properties::FontVariantNumeric,
}

impl RareGroup for C1Style {
    fn initial() -> &'static Self {
        static INITIAL: std::sync::LazyLock<C1Style> = std::sync::LazyLock::new(|| C1Style {
            aspect_ratio: None,
            text_overflow: CssTextOverflow::Clip,
            line_clamp: None,
            box_orient_vertical: false,
            legacy_box: false,
            word_break: CssWordBreak::Normal,
            overflow_wrap: CssOverflowWrap::Normal,
            pointer_events: CssPointerEvents::Auto,
            border_collapse: CssBorderCollapse::Separate,
            caption_side: CssCaptionSide::Top,
            field_sizing: CssFieldSizing::Fixed,
            container_type: CssContainerType::Normal,
            container_name: Arc::new(Vec::new()),
            scroll_margin: Edges::all(Length::Px(0.0)),
            scroll_padding: Edges::all(Length::Auto),
            tab_size: 8,
            clip_path_empty: false,
            text_wrap: CssTextWrap::Auto,
            user_select: CssUserSelect::Auto,
            touch_action: CssTouchAction::Auto,
            isolation: CssIsolation::Auto,
            anchors: None,
            anchor_name: Arc::new(Vec::new()),
            position_anchor: None,
            position_try: Vec::new(),
            content: None,
            text_underline_offset: Length::Auto,
            font_variant_numeric: crate::properties::FontVariantNumeric::NORMAL,
        });
        &INITIAL
    }
}

/// CSS grid (templates, placement, auto tracks and flow): rarely set. ([`ComputedStyle::grid`]).
#[derive(Clone, Debug, PartialEq)]
pub struct GridStyle {
    pub grid_template_columns: Vec<GridTrack>,
    pub grid_template_rows: Vec<GridTrack>,
    pub grid_column: CssGridPlacement,
    pub grid_row: CssGridPlacement,
    /// `grid-template-areas`; None == none.
    pub grid_template_areas: Option<Arc<CssGridAreas>>,
    /// `grid-auto-rows` / `grid-auto-columns`; empty == auto.
    pub grid_auto_rows: Vec<GridTrack>,
    pub grid_auto_columns: Vec<GridTrack>,
    pub grid_auto_flow: CssGridAutoFlow,
}

impl RareGroup for GridStyle {
    fn initial() -> &'static Self {
        static INITIAL: std::sync::LazyLock<GridStyle> = std::sync::LazyLock::new(|| GridStyle {
            grid_template_columns: Vec::new(),
            grid_template_rows: Vec::new(),
            grid_column: CssGridPlacement::default(),
            grid_row: CssGridPlacement::default(),
            grid_template_areas: None,
            grid_auto_rows: Vec::new(),
            grid_auto_columns: Vec::new(),
            grid_auto_flow: CssGridAutoFlow::Row,
        });
        &INITIAL
    }
}

/// Background images and gradients, their size / position / repeat, and object-fit / object-position: rarely set. ([`ComputedStyle::bg`]).
#[derive(Clone, Debug, PartialEq)]
pub struct BackgroundStyle {
    /// Raw `background-image` value (gradients/urls are not interpreted); None == none.
    pub background_image: Option<String>,
    /// `background-image` as a computed `linear-gradient()` (lengths and colors resolved).
    pub background_gradient: Option<LinearGradient>,
    /// `background-image` as a computed `radial-gradient()` / `conic-gradient()` (at most one of
    /// these and `background_gradient` is set).
    pub background_radial: Option<RadialGradient>,
    pub background_conic: Option<ConicGradient>,
    /// The first background layer's size, position and repeat (`background-image: url()`).
    pub background_size: crate::images::CssBackgroundSize,
    pub background_position: crate::images::CssImagePosition,
    pub background_repeat: crate::images::CssBackgroundRepeat,
    /// `background-clip`: the box the background color and gradient are painted within.
    pub background_clip: crate::types::CssBackgroundClip,
    /// `object-fit` / `object-position` of a replaced element (`<img>`).
    pub object_fit: crate::images::CssObjectFit,
    pub object_position: crate::images::CssImagePosition,
    /// Single-layer CSS mask (`mask-image`, `mask-size`, `mask-position`, `mask-repeat`, `mask-mode`).
    pub mask: crate::mask::CssMaskStyle,
}

impl RareGroup for BackgroundStyle {
    fn initial() -> &'static Self {
        static INITIAL: std::sync::LazyLock<BackgroundStyle> = std::sync::LazyLock::new(|| BackgroundStyle {
            background_image: None,
            background_gradient: None,
            background_radial: None,
            background_conic: None,
            background_size: crate::images::CssBackgroundSize::Explicit(Length::Auto, Length::Auto),
            background_position: crate::images::CssImagePosition::TOP_LEFT,
            background_repeat: crate::images::CssBackgroundRepeat { x: true, y: true },
            background_clip: crate::types::CssBackgroundClip::BorderBox,
            object_fit: crate::images::CssObjectFit::Fill,
            object_position: crate::images::CssImagePosition::CENTER,
            mask: crate::mask::CssMaskStyle::default(),
        });
        &INITIAL
    }
}

/// Paint effects (shadows, filter, outline) and accent-color: rarely set. ([`ComputedStyle::fx`]).
#[derive(Clone, Debug, PartialEq)]
pub struct EffectsStyle {
    /// `box-shadow`, first layer on top; empty == none.
    pub box_shadow: Vec<CssShadow>,
    /// `text-shadow` (inherited), first layer on top; empty == none.
    pub text_shadow: Vec<CssShadow>,
    /// `filter`; empty == none.
    pub filter: Vec<CssFilterOp>,
    /// `backdrop-filter`; empty == none.
    pub backdrop_filter: Vec<CssFilterOp>,
    /// `outline-style`; `none` makes the used width 0.
    pub outline_style: CssOutlineStyle,
    /// `outline-width` as specified, px (initially `medium`).
    pub outline_width: f64,
    /// `outline-color`; None == currentcolor.
    pub outline_color: Option<Rgba>,
    pub outline_offset: f64,
    /// `accent-color`: tint of native controls. None == auto.
    pub accent_color: Option<Rgba>,
}

impl RareGroup for EffectsStyle {
    fn initial() -> &'static Self {
        static INITIAL: std::sync::LazyLock<EffectsStyle> = std::sync::LazyLock::new(|| EffectsStyle {
            box_shadow: Vec::new(),
            text_shadow: Vec::new(),
            filter: Vec::new(),
            backdrop_filter: Vec::new(),
            outline_style: CssOutlineStyle::None,
            outline_width: MEDIUM_LINE_WIDTH,
            outline_color: None,
            outline_offset: 0.0,
            accent_color: None,
        });
        &INITIAL
    }
}

/// Transitions, animations and the individual transform properties (translate / rotate / scale): rarely set. ([`ComputedStyle::motion`]).
#[derive(Clone, Debug, PartialEq)]
pub struct MotionStyle {
    /// `translate`, `rotate`, `scale`.
    pub individual_transforms: IndividualTransforms,
    pub transitions: Vec<TransitionSpec>,
    /// Animations with their `@keyframes` resolved for this element.
    pub animations: Vec<AnimationSpec>,
}

impl RareGroup for MotionStyle {
    fn initial() -> &'static Self {
        static INITIAL: std::sync::LazyLock<MotionStyle> = std::sync::LazyLock::new(|| MotionStyle {
            individual_transforms: IndividualTransforms::default(),
            transitions: Vec::new(),
            animations: Vec::new(),
        });
        &INITIAL
    }
}

/// SVG paint (fill, stroke and their opacity; inherited): rarely set. ([`ComputedStyle::svg`]).
#[derive(Clone, Debug, PartialEq)]
pub struct SvgStyle {
    /// None == none. Initial black. `currentColor` is resolved to `color`.
    pub fill: Option<Rgba>,
    pub stroke: Option<Rgba>,
    pub stroke_width: f64,
    pub fill_opacity: f64,
    pub stroke_opacity: f64,
}

impl RareGroup for SvgStyle {
    fn initial() -> &'static Self {
        static INITIAL: std::sync::LazyLock<SvgStyle> = std::sync::LazyLock::new(|| SvgStyle {
            fill: Some(Rgba::BLACK),
            stroke: None,
            stroke_width: 1.0,
            fill_opacity: 1.0,
            stroke_opacity: 1.0,
        });
        &INITIAL
    }
}

impl Default for ComputedStyle {
    fn default() -> Self {
        ComputedStyle {
            display: CssDisplay::Inline,
            position: CssPosition::Static,
            top: Length::Auto,
            right: Length::Auto,
            bottom: Length::Auto,
            left: Length::Auto,
            z_index: None,
            box_sizing: CssBoxSizing::ContentBox,
            width: Length::Auto,
            height: Length::Auto,
            min_width: Length::Auto,
            min_height: Length::Auto,
            max_width: Length::None,
            max_height: Length::None,
            margin: Edges::all(Length::Px(0.0)),
            padding: Edges::all(Length::Px(0.0)),
            border_width: Edges::all(0.0),
            border_width_specified: Edges::all(MEDIUM_LINE_WIDTH),
            border_color: Edges::all(Rgba::BLACK),
            border_style: Edges::all("none".to_owned()),
            border_radius: Corners::all(Length::Px(0.0)),
            border_radius_vertical: Corners::all(Length::Px(0.0)),
            overflow_x: CssOverflow::Visible,
            overflow_y: CssOverflow::Visible,
            background_color: None,
            color: Rgba::BLACK,
            opacity: 1.0,
            visibility: CssVisibility::Visible,
            color_scheme: ColorScheme::Light,
            font_family: Arc::new(vec!["Times".to_owned()]),
            font_size: 16.0,
            font_weight: 400,
            italic: false,
            font_synthesis_weight: true,
            font_synthesis_style: true,
            font_smoothing: CssFontSmoothing::Auto,
            line_height: CssLineHeight::Normal,
            letter_spacing: 0.0,
            text_align: CssTextAlign::Start,
            direction: CssDirection::Ltr,
            unicode_bidi: CssUnicodeBidi::Normal,
            text_decoration_underline: false,
            text_decoration_line_through: false,
            text_decoration_overline: false,
            underline_in_effect: false,
            line_through_in_effect: false,
            text_transform: CssTextTransform::None,
            white_space: CssWhiteSpace::Normal,
            vertical_align: CssVerticalAlign::Baseline,
            vertical_align_length: Length::Px(0.0),
            list_style_type: "disc".to_owned(),
            cursor: "auto".to_owned(),
            appearance: CssAppearance::Auto,
            native_appearance: true,
            transform: Vec::new(),
            motion_raw: Vec::new(),
            flex_direction: CssFlexDirection::Row,
            flex_wrap: CssFlexWrap::Nowrap,
            justify_content: CssAlign::Normal,
            align_items: CssAlign::Normal,
            align_self: CssAlign::Auto,
            align_content: CssAlign::Normal,
            justify_items: CssAlign::Normal,
            justify_self: CssAlign::Auto,
            flex_grow: 0.0,
            flex_shrink: 1.0,
            flex_basis: CssFlexBasis::Length(Length::Auto),
            order: 0,
            row_gap: Length::Px(0.0),
            column_gap: Length::Px(0.0),
            custom_properties: Arc::new(HashMap::new()),
            declared: Declared::default(),
            font_size_keyword_factor: Some(1.0),
            has_inline_font_size: false,
            c1: Rare::new(),
            svg: Rare::new(),
            motion: Rare::new(),
            fx: Rare::new(),
            bg: Rare::new(),
            grid: Rare::new(),
            device_scale: 1.0,
        }
    }
}

impl ComputedStyle {
    /// The `transform` property's own functions (without the individual properties' slots).
    pub fn own_transform(&self) -> &[TransformOp] {
        motion::own_part(&self.motion.individual_transforms, &self.transform)
    }

    /// Sets the `transform` property, keeping `translate` / `rotate` / `scale`.
    pub fn set_own_transform(&mut self, own: Vec<TransformOp>) {
        self.transform = if self.motion.individual_transforms.is_none() { own } else { motion::compose(&self.motion.individual_transforms, &own, false) };
    }

    /// Sets `translate` / `rotate` / `scale`, keeping the `transform` property.
    pub fn set_individual_transforms(&mut self, ind: IndividualTransforms) {
        let own = self.own_transform().to_vec();
        crate::rare_set!(self.motion, individual_transforms, ind);
        self.transform = motion::compose(&ind, &own, false);
    }

    pub fn new() -> Self {
        Self::default()
    }

    /// The UA canvas color for this element's color-scheme (the `Canvas` system color).
    pub fn canvas_color(&self) -> Rgba {
        crate::colors::system_color("canvas", self.color_scheme).unwrap_or(Rgba::WHITE)
    }

    /// Snaps the border and outline widths to whole device px at `scale` device px per CSS px
    /// ([`crate::snap_line_width`]) and lays text out for that scale ([`Self::device_scale`];
    /// `scale` 0, no snapping: 1).
    pub fn snap_line_widths(&mut self, scale: f64) {
        self.device_scale = if scale > 0.0 { scale } else { 1.0 };
        for b in [&mut self.border_width, &mut self.border_width_specified] {
            for w in [&mut b.top, &mut b.right, &mut b.bottom, &mut b.left] {
                *w = crate::snap_line_width(*w, scale);
            }
        }
        crate::rare_set!(self.fx, outline_width, crate::snap_line_width(self.fx.outline_width, scale));
    }

    /// Whether [`Self::snap_line_widths`] at `scale` changes anything.
    pub fn line_widths_snapped(&self, scale: f64) -> bool {
        if self.device_scale != if scale > 0.0 { scale } else { 1.0 } {
            return false;
        }
        // The used widths are the specified ones or 0, which is snapped.
        let b = &self.border_width_specified;
        [b.top, b.right, b.bottom, b.left, self.fx.outline_width].iter().all(|&w| crate::snap_line_width(w, scale) == w)
    }

    /// The used outline width (0 when `outline-style` is `none`).
    pub fn used_outline_width(&self) -> f64 {
        if self.fx.outline_style == CssOutlineStyle::None { 0.0 } else { self.fx.outline_width.max(0.0) }
    }

    /// Any paint effect (shadow, outline, filter) is set.
    pub fn has_effects(&self) -> bool {
        !self.fx.box_shadow.is_empty() || !self.fx.text_shadow.is_empty() || self.used_outline_width() > 0.0 || !self.fx.filter.is_empty()
    }

    /// Convenience: `overflow_x`/`overflow_y` combined (x, y).
    pub fn overflow(&self) -> (CssOverflow, CssOverflow) {
        (self.overflow_x, self.overflow_y)
    }

    pub fn is_display_none(&self) -> bool {
        self.display == CssDisplay::None
    }

    /// Used line height in px (`normal` approximated as `normal_factor` × font-size).
    pub fn used_line_height(&self, normal_factor: f64) -> f64 {
        self.line_height.resolve(self.font_size, normal_factor)
    }

    /// Copy every inherited property from `p`.
    /// Whether a child cascades the same against `self` as against `other`: equal in everything
    /// a child's `compute` reads from its parent (the inherited properties `inherit_from`
    /// copies, `display` for blockification, the decorations in effect). An explicit
    /// `inherit` of a non-inherited property reads more: [`crate::StyleResolver::resolve_reporting`]
    /// tells the caller. Keep in step with `inherit_from`.
    pub fn same_for_children(&self, o: &ComputedStyle) -> bool {
        self.color == o.color
            && self.color_scheme == o.color_scheme
            && self.font_family == o.font_family
            && self.font_size == o.font_size
            && self.font_size_keyword_factor == o.font_size_keyword_factor
            && self.font_weight == o.font_weight
            && self.italic == o.italic
            && self.font_synthesis_weight == o.font_synthesis_weight
            && self.font_synthesis_style == o.font_synthesis_style
            && self.font_smoothing == o.font_smoothing
            && self.line_height == o.line_height
            && self.letter_spacing == o.letter_spacing
            && self.text_align == o.text_align
            && self.direction == o.direction
            && self.text_transform == o.text_transform
            && self.white_space == o.white_space
            && self.visibility == o.visibility
            && self.list_style_type == o.list_style_type
            && self.cursor == o.cursor
            && self.svg.fill == o.svg.fill
            && self.svg.stroke == o.svg.stroke
            && self.svg.stroke_width == o.svg.stroke_width
            && self.svg.fill_opacity == o.svg.fill_opacity
            && self.svg.stroke_opacity == o.svg.stroke_opacity
            && self.fx.accent_color == o.fx.accent_color
            && (std::sync::Arc::ptr_eq(&self.custom_properties, &o.custom_properties)
                || self.custom_properties == o.custom_properties)
            && self.c1.word_break == o.c1.word_break
            && self.c1.overflow_wrap == o.c1.overflow_wrap
            && self.c1.pointer_events == o.c1.pointer_events
            && self.c1.border_collapse == o.c1.border_collapse
            && self.c1.tab_size == o.c1.tab_size
            && self.c1.text_wrap == o.c1.text_wrap
            && self.c1.caption_side == o.c1.caption_side
            && self.c1.text_underline_offset == o.c1.text_underline_offset
            && self.c1.font_variant_numeric == o.c1.font_variant_numeric
            && self.display == o.display
            && self.underline_in_effect == o.underline_in_effect
            && self.line_through_in_effect == o.line_through_in_effect
    }

    /// Drops the rare groups whose fields are all initial again (a declaration that set a
    /// field and a later one that reset it): the end of every cascade, so equal styles hold
    /// equal pointers and an initial group costs nothing.
    pub fn normalize_rare(&mut self) {
        self.c1.normalize();
        self.svg.normalize();
        self.motion.normalize();
        self.fx.normalize();
        self.bg.normalize();
        self.grid.normalize();
    }

    /// No rare group is held with every field initial ([`Self::normalize_rare`] has nothing to
    /// drop): what every style a cascade or a decode produced satisfies.
    pub fn rare_normalized(&self) -> bool {
        let mut n = self.clone();
        n.normalize_rare();
        n.c1.is_initial_ptr() == self.c1.is_initial_ptr()
            && n.svg.is_initial_ptr() == self.svg.is_initial_ptr()
            && n.motion.is_initial_ptr() == self.motion.is_initial_ptr()
            && n.fx.is_initial_ptr() == self.fx.is_initial_ptr()
            && n.bg.is_initial_ptr() == self.bg.is_initial_ptr()
            && n.grid.is_initial_ptr() == self.grid.is_initial_ptr()
    }

    pub(crate) fn inherit_from(&mut self, p: &ComputedStyle) {
        self.color = p.color;
        self.color_scheme = p.color_scheme;
        self.font_family = p.font_family.clone();
        self.font_size = p.font_size;
        self.font_size_keyword_factor = p.font_size_keyword_factor;
        self.font_weight = p.font_weight;
        self.italic = p.italic;
        self.font_synthesis_weight = p.font_synthesis_weight;
        self.font_synthesis_style = p.font_synthesis_style;
        self.font_smoothing = p.font_smoothing;
        self.line_height = p.line_height;
        self.letter_spacing = p.letter_spacing;
        self.text_align = p.text_align;
        self.direction = p.direction;
        self.text_transform = p.text_transform;
        self.white_space = p.white_space;
        self.visibility = p.visibility;
        self.list_style_type.clone_from(&p.list_style_type);
        self.cursor.clone_from(&p.cursor);
        // Every field of the SVG group is inherited: the child shares the parent's group.
        self.svg = p.svg.clone();
        crate::rare_set!(self.fx, accent_color, p.fx.accent_color);
        crate::rare_set!(self.c1, word_break, p.c1.word_break);
        crate::rare_set!(self.c1, overflow_wrap, p.c1.overflow_wrap);
        crate::rare_set!(self.c1, pointer_events, p.c1.pointer_events);
        crate::rare_set!(self.c1, border_collapse, p.c1.border_collapse);
        crate::rare_set!(self.c1, tab_size, p.c1.tab_size);
        crate::rare_set!(self.c1, text_wrap, p.c1.text_wrap);
        crate::rare_set!(self.c1, caption_side, p.c1.caption_side);
        crate::rare_set!(self.c1, text_underline_offset, p.c1.text_underline_offset);
        crate::rare_set!(self.c1, font_variant_numeric, p.c1.font_variant_numeric);
        self.custom_properties = p.custom_properties.clone();
    }

    /// `direction: rtl`.
    #[inline]
    pub fn rtl(&self) -> bool {
        self.direction == CssDirection::Rtl
    }

    /// `-webkit-line-clamp` in effect: a `-webkit-box` with vertical orientation and a
    /// clamp, laid out as a block (Chromium computes `flow-root`).
    pub fn line_clamp_active(&self) -> Option<u32> {
        if self.c1.legacy_box && self.c1.box_orient_vertical { self.c1.line_clamp } else { None }
    }

    /// The block truncates its own lines with an ellipsis: `text-overflow: ellipsis` on
    /// a box that clips, or an active line clamp (its last line ends with one when it cuts).
    pub fn ellipsis_active(&self) -> bool {
        self.line_clamp_active().is_some()
            || self.c1.text_overflow == CssTextOverflow::Ellipsis && self.overflow_x != CssOverflow::Visible
    }
}
