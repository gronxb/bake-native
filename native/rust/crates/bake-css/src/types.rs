//! Public model types (port of `Model/Types.swift`).

use std::borrow::Cow;
use std::fmt;

// MARK: - Element protocol

/// The siblings before or after a node.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Before,
    After,
}

impl Side {
    /// The items of a whole child list, from its end on this side inwards.
    pub fn from_outside<I: DoubleEndedIterator>(self, mut list: I) -> impl Iterator<Item = I::Item> {
        std::iter::from_fn(move || match self {
            Side::Before => list.next(),
            Side::After => list.next_back(),
        })
    }
}

/// A node of the host tree that selectors are matched against.
///
/// Implement it on a cheap, clonable handle (an index into an arena, an `Rc`, a reference).
/// The top-level node of the app returns `None` from [`CssElement::parent`]: the engine mounts it
/// under its synthetic `<html><body><div id="root">` chain (Swift: `cssParent == resolver.root`).
pub trait CssElement: Clone {
    /// Lowercase tag name, e.g. "div", "button", "svg".
    fn tag(&self) -> &str;
    /// Whether this element is in the HTML namespace (attribute names in selectors match ASCII
    /// case-insensitively per W3C Selectors Level 4 §6.3.1). Non-HTML elements such as `<svg>`
    /// and SVG descendants return `false` so attribute names match case-sensitively.
    fn is_html_element(&self) -> bool {
        self.tag() != "svg"
    }
    fn id(&self) -> Option<&str>;
    fn classes(&self) -> &[String];
    fn attribute(&self, name: &str) -> Option<Cow<'_, str>>;
    /// `None` for the app's top-level node (its parent is the document's `div#root`).
    fn parent(&self) -> Option<Self>;
    /// Previous *element* sibling.
    fn previous_sibling(&self) -> Option<Self>;
    /// Next *element* sibling.
    fn next_sibling(&self) -> Option<Self>;
    /// All *element* siblings on one side, the outermost first: they start at an end of the parent's list and stop at
    /// this node. So a look at the end is one read, and a whole pass never searches for a place in the list.
    ///
    /// The node must be in the list of its parent. For one that is not, the walk never meets it and gives the whole list.
    /// A node without a parent has no siblings.
    fn siblings(&self, side: Side) -> impl Iterator<Item = Self>;
    /// All *element* children (what `:has()` searches; required so a host cannot leave it
    /// unmatched by default).
    fn children(&self) -> impl Iterator<Item = Self>;
    /// Interaction state: what `:hover`, `:active`, `:focus`, `:focus-visible` and
    /// `:focus-within` match. Empty by default (a tree without input).
    fn state(&self) -> ElementState {
        ElementState::NONE
    }
    /// Nearest ancestor size query container matching `name` (or any size container when `None`):
    /// `(content_width_px, content_height_px, queries_both_axes)`.
    fn container_query_size(&self, _name: Option<&str>) -> Option<(f64, f64, bool)> {
        None
    }
}

/// Interaction state bits of an element ([`CssElement::state`]), as the core's input model sets
/// them (Chromium's rules: `:hover` / `:active` on the hit element and its ancestors,
/// `:focus-within` on the focused element and its ancestors).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct ElementState(pub u8);

impl ElementState {
    pub const NONE: ElementState = ElementState(0);
    pub const HOVER: ElementState = ElementState(1);
    pub const ACTIVE: ElementState = ElementState(2);
    pub const FOCUS: ElementState = ElementState(4);
    pub const FOCUS_VISIBLE: ElementState = ElementState(8);
    pub const FOCUS_WITHIN: ElementState = ElementState(16);
    /// Internal top-layer layout state for explicit overlays.
    pub const MODAL: ElementState = ElementState(64);

    pub const fn contains(self, other: ElementState) -> bool {
        self.0 & other.0 == other.0
    }
    pub const fn intersects(self, other: ElementState) -> bool {
        self.0 & other.0 != 0
    }
    pub const fn union(self, other: ElementState) -> ElementState {
        ElementState(self.0 | other.0)
    }
    pub const fn without(self, other: ElementState) -> ElementState {
        ElementState(self.0 & !other.0)
    }
    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }
}

// MARK: - Environment

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub enum ColorScheme {
    #[default]
    Light,
    Dark,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MediaEnvironment {
    pub color_scheme: ColorScheme,
    pub viewport_width: f64,
    pub viewport_height: f64,
    /// Initial (browser default) font size, before author styles on html. `medium` == this.
    pub root_font_size: f64,
    /// Used for `resolution` / `-webkit-device-pixel-ratio` media features.
    pub device_pixel_ratio: f64,
    pub device: DeviceMedia,
    /// `env(safe-area-inset-*)` in CSS px. Zero on hosts without a safe area.
    pub safe_area: SafeAreaInsets,
    /// Device px per CSS px that border and outline widths snap to ([`snap_line_width`]); 0
    /// leaves them as specified (the build-time bake, which does not know the device).
    pub line_width_scale: f64,
}

/// What a pointing device can do (Media Queries 4, section 6).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Pointing {
    pub hover: bool,
    pub fine: bool,
    pub coarse: bool,
}

impl Pointing {
    pub const MOUSE: Pointing = Pointing { hover: true, fine: true, coarse: false };
    pub const TOUCH: Pointing = Pointing { hover: false, fine: false, coarse: true };
}

/// What the device and its user say beyond size and color scheme.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DeviceMedia {
    /// `prefers-reduced-motion: reduce`.
    pub reduced_motion: bool,
    /// `hover` and `pointer`: the device that is used most.
    pub primary: Pointing,
    /// `any-hover` and `any-pointer`: all devices together.
    pub any: Pointing,
}

impl Default for DeviceMedia {
    /// A mouse, until the host tells more.
    fn default() -> Self {
        DeviceMedia { reduced_motion: false, primary: Pointing::MOUSE, any: Pointing::MOUSE }
    }
}

impl DeviceMedia {
    /// The bits in which a host gives them: 1 reduced motion; 2 hover, 4 fine, 8 coarse for the primary pointer; 16, 32
    /// and 64 the same for any.
    pub fn from_bits(bits: u8) -> Self {
        let on = |bit: u8| bits & bit != 0;
        DeviceMedia {
            reduced_motion: on(1),
            primary: Pointing { hover: on(2), fine: on(4), coarse: on(8) },
            any: Pointing { hover: on(16), fine: on(32), coarse: on(64) },
        }
    }

    /// The media features whose answer differs, by a part of their names: `hover` stands for `any-hover` too.
    pub fn changed_features(&self, other: &Self) -> impl Iterator<Item = &'static str> {
        let pointers = |d: &Self| [d.primary, d.any];
        let (a, b) = (pointers(self), pointers(other));
        [
            (self.reduced_motion != other.reduced_motion, "prefers-reduced-motion"),
            (a.map(|p| p.hover) != b.map(|p| p.hover), "hover"),
            (a.map(|p| (p.fine, p.coarse)) != b.map(|p| (p.fine, p.coarse)), "pointer"),
        ]
        .into_iter()
        .filter_map(|(changed, name)| changed.then_some(name))
    }
}

/// The smallest system text-size multiplier the engine applies (`FontScale` from the host).
pub const FONT_SCALE_MIN: f64 = 0.5;
/// The largest one: above iOS's largest accessibility size (about 3.1x for body text), Android's
/// 2x and Windows' 2.25x "Text size".
pub const FONT_SCALE_MAX: f64 = 4.0;

/// The host's system text-size multiplier as the engine applies it: clamped to
/// [`FONT_SCALE_MIN`]..=[`FONT_SCALE_MAX`]; a value that is not a positive finite number is 1.
///
/// The multiplier scales the initial font size (`medium`, 16px), as a browser's default font
/// size setting does: `rem`, `em`, the font-size keywords and `em` in media queries follow it,
/// px lengths do not.
pub fn clamp_font_scale(scale: f64) -> f64 {
    if scale.is_finite() && scale > 0.0 { scale.clamp(FONT_SCALE_MIN, FONT_SCALE_MAX) } else { 1.0 }
}

/// A border or outline width as Blink computes it (`StyleBuilderConverter::ConvertBorderWidth`,
/// css-values-4 "snap as a border width"): in device px, a width between 0 and 1 becomes 1, a
/// wider one is floored. `scale`: device px per CSS px (0 or not finite: unsnapped).
///
/// Measured with Chromium 159 (`--force-device-scale-factor`, `getComputedStyle` and the
/// border box): at 1x 0.01 / 0.5 / 1.5 / 1.75 / 2.9999px are 1 / 1 / 1 / 1 / 2px and 2.5px is 2;
/// at 2x 1.5px stays 1.5 and 0.5px stays 0.5; at 3x 1.5px is 4/3 and 0.25px is 1/3. The box is
/// laid out with the snapped width; `outline-width` snaps the same way.
pub fn snap_line_width(width: f64, scale: f64) -> f64 {
    if !(scale > 0.0) || !scale.is_finite() || !(width > 0.0) || !width.is_finite() {
        return width;
    }
    let device = width * scale;
    // Float noise only (a width reached through `em` math): Blink floors 2.9999px to 2.
    let snapped = if device < 1.0 { 1.0 } else { (device + 1e-9).floor() };
    snapped / scale
}

impl MediaEnvironment {
    /// [`MediaEnvironment::new`] with the initial font size scaled by the system text size
    /// (see [`clamp_font_scale`]).
    pub fn with_font_scale(mut self, scale: f64) -> Self {
        self.root_font_size = 16.0 * clamp_font_scale(scale);
        self
    }

    pub fn new(color_scheme: ColorScheme, viewport_width: f64, viewport_height: f64) -> Self {
        MediaEnvironment {
            color_scheme,
            viewport_width,
            viewport_height,
            root_font_size: 16.0,
            device_pixel_ratio: 2.0,
            device: DeviceMedia::default(),
            safe_area: SafeAreaInsets::default(),
            line_width_scale: 0.0,
        }
    }
}

/// The safe-area insets of the viewport in CSS px: `env(safe-area-inset-top | right | bottom |
/// left)`. Hosts report them with the `Viewport` event (`safe`); zero where the whole
/// viewport is safe (a desktop window, like desktop Chrome).
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct SafeAreaInsets {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

impl SafeAreaInsets {
    /// The `env()` names the engine provides (v0.1), in `top, right, bottom, left` order.
    pub const NAMES: [&'static str; 4] = ["safe-area-inset-top", "safe-area-inset-right", "safe-area-inset-bottom", "safe-area-inset-left"];

    /// The value of the environment variable `name` (case-sensitive, as in Chromium), if the
    /// engine provides it.
    pub fn get(&self, name: &str) -> Option<f64> {
        match name {
            "safe-area-inset-top" => Some(self.top),
            "safe-area-inset-right" => Some(self.right),
            "safe-area-inset-bottom" => Some(self.bottom),
            "safe-area-inset-left" => Some(self.left),
            _ => None,
        }
    }
}

// MARK: - Value types

/// A computed length. Relative-to-container values stay relative.
/// `Percent(50.0)` means 50%. `Calc { px, percent }` is a mixed `calc()` meaning
/// `px + percent/100 * basis`. `Math(id)` is a non-linear percentage-dependent expression
/// (e.g. `min(200px, 100%)`, `clamp(100px, 50%, 180px)`, `calc(100% - min(40px, 20%))`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Length {
    Px(f64),
    Percent(f64),
    Auto,
    /// Only for max-width / max-height.
    None,
    Calc { px: f64, percent: f64 },
    Math(crate::math_expr::MathId),
}

impl Length {
    /// Absolute value against a percentage basis; None for `auto`/`none` (or a percentage with no basis).
    pub fn resolve(&self, basis: Option<f64>) -> Option<f64> {
        match *self {
            Length::Px(v) => Some(v),
            Length::Percent(p) => basis.map(|b| b * p / 100.0),
            Length::Calc { px, percent } => basis.map(|b| px + b * percent / 100.0),
            Length::Math(id) => basis.map(|b| id.eval(b)),
            Length::Auto | Length::None => None,
        }
    }

    pub fn is_auto(&self) -> bool {
        *self == Length::Auto
    }
}

/// sRGB color, components 0...1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

impl Rgba {
    pub const BLACK: Rgba = Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 };
    pub const WHITE: Rgba = Rgba { r: 1.0, g: 1.0, b: 1.0, a: 1.0 };
    pub const TRANSPARENT: Rgba = Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 };

    pub const fn new(r: f64, g: f64, b: f64, a: f64) -> Rgba {
        Rgba { r, g, b, a }
    }
    pub const fn rgb(r: f64, g: f64, b: f64) -> Rgba {
        Rgba { r, g, b, a: 1.0 }
    }
    /// 0...255 channel convenience.
    pub fn from_u8(r8: f64, g8: f64, b8: f64, a: f64) -> Rgba {
        Rgba { r: r8 / 255.0, g: g8 / 255.0, b: b8 / 255.0, a }
    }

    /// Approximate equality (default tolerance: half an 8-bit step).
    pub fn is_close(&self, o: &Rgba, tolerance: f64) -> bool {
        (self.r - o.r).abs() <= tolerance
            && (self.g - o.g).abs() <= tolerance
            && (self.b - o.b).abs() <= tolerance
            && (self.a - o.a).abs() <= crate::text::smax(tolerance, 0.002)
    }
}

impl fmt::Display for Rgba {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fn c(v: f64) -> i64 {
            (v * 255.0).round() as i64
        }
        if self.a >= 1.0 {
            write!(f, "rgb({}, {}, {})", c(self.r), c(self.g), c(self.b))
        } else {
            let a = (self.a * 1000.0).round() / 1000.0;
            write!(
                f,
                "rgba({}, {}, {}, {})",
                c(self.r),
                c(self.g),
                c(self.b),
                crate::text::swift_double_description(a)
            )
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub struct Edges<T> {
    pub top: T,
    pub right: T,
    pub bottom: T,
    pub left: T,
}

impl<T: Clone> Edges<T> {
    pub fn all(v: T) -> Self {
        Edges { top: v.clone(), right: v.clone(), bottom: v.clone(), left: v }
    }
    pub fn new(top: T, right: T, bottom: T, left: T) -> Self {
        Edges { top, right, bottom, left }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub struct Corners<T> {
    pub top_left: T,
    pub top_right: T,
    pub bottom_right: T,
    pub bottom_left: T,
}

impl<T: Clone> Corners<T> {
    pub fn all(v: T) -> Self {
        Corners { top_left: v.clone(), top_right: v.clone(), bottom_right: v.clone(), bottom_left: v }
    }
    pub fn new(top_left: T, top_right: T, bottom_right: T, bottom_left: T) -> Self {
        Corners { top_left, top_right, bottom_right, bottom_left }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum GridTrack {
    Length(Length),
    Fr(f64),
    Auto,
    MinContent,
    MaxContent,
    Minmax(Box<GridTrack>, Box<GridTrack>),
    FitContent(Length),
    RepeatCount(i64, Vec<GridTrack>),
    RepeatAutoFill(Vec<GridTrack>),
    RepeatAutoFit(Vec<GridTrack>),
    /// `[name ...]`: the names of the line between the neighbouring tracks, also inside
    /// a `repeat()` list.
    LineNames(Vec<String>),
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Default)]
pub enum CssGridLine {
    #[default]
    Auto,
    Line(i64),
    Span(i64),
    /// `<custom-ident> <integer>?` (0: no integer): the nth line with that name, or (no
    /// integer) the start / end line of the area with that name.
    Named(String, i64),
    /// `span <custom-ident> <integer>?`.
    NamedSpan(String, i64),
}

/// `grid-template-areas`: the named rectangles of the template, with 1-based line
/// numbers (end exclusive), and the template's size in tracks.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Default)]
pub struct CssGridAreas {
    pub rows: u16,
    pub columns: u16,
    pub areas: Vec<CssGridArea>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct CssGridArea {
    pub name: String,
    pub row_start: u16,
    pub row_end: u16,
    pub column_start: u16,
    pub column_end: u16,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Default)]
pub struct CssGridPlacement {
    pub start: CssGridLine,
    pub end: CssGridLine,
}

impl CssGridPlacement {
    pub fn new(start: CssGridLine, end: CssGridLine) -> Self {
        CssGridPlacement { start, end }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum CssLineHeight {
    Normal,
    Px(f64),
    /// Unitless number; inherited as a factor and multiplied by each element's own font size.
    Factor(f64),
}

impl CssLineHeight {
    pub fn resolve(&self, font_size: f64, normal_factor: f64) -> f64 {
        match *self {
            CssLineHeight::Normal => font_size * normal_factor,
            CssLineHeight::Px(v) => v,
            CssLineHeight::Factor(f) => font_size * f,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum CssFlexBasis {
    /// `Length(Length::Auto)` == `auto`.
    Length(Length),
    Content,
}

// MARK: - Keyword enums (`as_str` gives the CSS keyword)

macro_rules! keyword_enum {
    ($(#[$m:meta])* $name:ident { $($variant:ident = $kw:literal),+ $(,)? }) => {
        $(#[$m])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        pub enum $name { $($variant),+ }
        impl $name {
            /// The CSS keyword.
            pub fn as_str(&self) -> &'static str {
                match self { $($name::$variant => $kw),+ }
            }
            /// From the CSS keyword (Swift `init(rawValue:)`).
            pub fn from_keyword(s: &str) -> Option<Self> {
                match s { $($kw => Some($name::$variant),)+ _ => None }
            }
        }
    };
}

keyword_enum!(CssDisplay {
    Block = "block", Inline = "inline", InlineBlock = "inline-block", Flex = "flex",
    InlineFlex = "inline-flex", Grid = "grid", InlineGrid = "inline-grid", ListItem = "list-item",
    None = "none", Contents = "contents",
});
keyword_enum!(CssPosition { Static = "static", Relative = "relative", Absolute = "absolute", Fixed = "fixed", Sticky = "sticky" });
keyword_enum!(CssBoxSizing { ContentBox = "content-box", BorderBox = "border-box" });
keyword_enum!(
    /// CSS `border-collapse` (inherited): whether a table's cells share their borders.
    CssBorderCollapse { Separate = "separate", Collapse = "collapse" }
);
keyword_enum!(
    /// CSS `caption-side` (inherited): the side of its table a `<caption>` is placed on.
    CssCaptionSide { Top = "top", Bottom = "bottom" }
);
keyword_enum!(
    /// CSS `field-sizing` (not inherited): whether form controls size to their content.
    CssFieldSizing { Fixed = "fixed", Content = "content" }
);
keyword_enum!(
    /// CSS Text 4 `text-wrap` (inherited): wrapping mode and line-balance strategy (`Auto` defers to `white-space`).
    CssTextWrap { Auto = "auto", Wrap = "wrap", Nowrap = "nowrap", Balance = "balance", Pretty = "pretty" }
);
keyword_enum!(
    /// CSS `container-type` (not inherited): size query containment.
    CssContainerType { Normal = "normal", InlineSize = "inline-size", Size = "size" }
);
keyword_enum!(
    /// CSS `background-clip` (one layer): the box the background is painted within.
    CssBackgroundClip { BorderBox = "border-box", PaddingBox = "padding-box", ContentBox = "content-box", Text = "text" }
);
keyword_enum!(CssTextAlign { Start = "start", Left = "left", Center = "center", Right = "right", End = "end", Justify = "justify" });
keyword_enum!(
    /// CSS `direction`: the inline base direction (horizontal-tb only).
    CssDirection { Ltr = "ltr", Rtl = "rtl" }
);
keyword_enum!(
    /// CSS `unicode-bidi`: `normal`, or `isolate` (the element's content is a bidi isolate).
    CssUnicodeBidi { Normal = "normal", Isolate = "isolate" }
);
keyword_enum!(CssTextTransform { None = "none", Uppercase = "uppercase", Lowercase = "lowercase", Capitalize = "capitalize" });
keyword_enum!(CssAppearance { Auto = "auto", None = "none" });
keyword_enum!(CssWhiteSpace {
    Normal = "normal", Nowrap = "nowrap", Pre = "pre", PreWrap = "pre-wrap", PreLine = "pre-line",
    BreakSpaces = "break-spaces",
});
keyword_enum!(CssFlexDirection { Row = "row", RowReverse = "row-reverse", Column = "column", ColumnReverse = "column-reverse" });
keyword_enum!(CssFlexWrap { Nowrap = "nowrap", Wrap = "wrap", WrapReverse = "wrap-reverse" });
keyword_enum!(
    /// `grid-auto-flow`, canonical keywords (`dense row` computes to `row dense`).
    CssGridAutoFlow { Row = "row", Column = "column", RowDense = "row dense", ColumnDense = "column dense" }
);
keyword_enum!(
    /// Shared by justify-content / align-items / align-self / align-content / justify-items / justify-self.
    CssAlign {
        Auto = "auto", Normal = "normal", Stretch = "stretch", Center = "center", Start = "start", End = "end",
        Left = "left", Right = "right", Baseline = "baseline", FlexStart = "flex-start", FlexEnd = "flex-end",
        SelfStart = "self-start", SelfEnd = "self-end", LastBaseline = "last-baseline",
        SpaceBetween = "space-between", SpaceAround = "space-around", SpaceEvenly = "space-evenly",
    }
);
keyword_enum!(CssOverflow { Visible = "visible", Hidden = "hidden", Clip = "clip", Scroll = "scroll", Auto = "auto" });
keyword_enum!(
    /// `vertical-align`. `Length` carries its value in `ComputedStyle::vertical_align_length`
    /// (px, or a percentage of the element's own `line-height`).
    CssVerticalAlign {
        Baseline = "baseline", Sub = "sub", Super = "super", TextTop = "text-top", TextBottom = "text-bottom",
        Middle = "middle", Top = "top", Bottom = "bottom", Length = "<length>",
    }
);
keyword_enum!(CssVisibility { Visible = "visible", Hidden = "hidden", Collapse = "collapse" });
keyword_enum!(
    /// `-webkit-font-smoothing`. Chromium on macOS rasterizes glyphs with CoreText's
    /// font smoothing (stem darkening, heavier for light text) for `auto` and `subpixel-antialiased`
    /// (no LCD AA on grayscale targets), plain grayscale coverage for `antialiased`, and no
    /// anti-aliasing for `none`. Other platforms draw every value the same.
    CssFontSmoothing { Auto = "auto", Antialiased = "antialiased", None = "none", SubpixelAntialiased = "subpixel-antialiased" }
);
keyword_enum!(
    /// `word-break` (inherited). `break-word` lays out as `normal` with
    /// `overflow-wrap: anywhere` (CSS Text 3; Chromium also counts its breaks for min-content).
    CssWordBreak { Normal = "normal", BreakAll = "break-all", KeepAll = "keep-all", BreakWord = "break-word" }
);
keyword_enum!(
    /// `overflow-wrap` / `word-wrap` (inherited).
    CssOverflowWrap { Normal = "normal", BreakWord = "break-word", Anywhere = "anywhere" }
);
keyword_enum!(
    /// `text-overflow` (not inherited): one value, for the end of the line.
    CssTextOverflow { Clip = "clip", Ellipsis = "ellipsis" }
);
keyword_enum!(
    /// `pointer-events` (inherited): HTML values only.
    CssPointerEvents { Auto = "auto", None = "none" }
);
keyword_enum!(
    /// `user-select` / `-webkit-user-select`. Not inherited: `auto` uses `none` under a
    /// `none` parent (see [`crate::ComputedStyle::used_user_select`] in the core).
    CssUserSelect { Auto = "auto", Text = "text", None = "none", All = "all" }
);
keyword_enum!(
    /// `touch-action` (not inherited): the panning the platform may do for a touch that starts
    /// on the element. The core intersects it with the ancestors' up to the nearest scroll
    /// container (`ops::input_flags`). `pan-x pan-y` is spelled in that order. Pinch zoom is
    /// not a native gesture here, so `manipulation` pans as `auto`.
    CssTouchAction { Auto = "auto", None = "none", PanX = "pan-x", PanY = "pan-y", PanXY = "pan-x pan-y", Manipulation = "manipulation" }
);

impl CssTouchAction {
    /// Whether the platform may pan horizontally / vertically for a touch on the element.
    pub fn pans(self) -> (bool, bool) {
        match self {
            Self::Auto | Self::PanXY | Self::Manipulation => (true, true),
            Self::None => (false, false),
            Self::PanX => (true, false),
            Self::PanY => (false, true),
        }
    }

    /// `pan-x` and `pan-y` in either order become `pan-x pan-y`; other values are one keyword.
    pub fn parse(t: &str) -> Option<Self> {
        let words: Vec<&str> = t.split_whitespace().collect();
        match words.as_slice() {
            ["pan-x", "pan-y"] | ["pan-y", "pan-x"] => Some(Self::PanXY),
            [one] => Self::from_keyword(one),
            _ => None,
        }
    }
}
keyword_enum!(
    /// `isolation` (not inherited): `isolate` creates a stacking context.
    CssIsolation { Auto = "auto", Isolate = "isolate" }
);
keyword_enum!(
    /// `outline-style`. Native draws none / solid / dashed / dotted; the lint rejects
    /// the rest (`css-outline-style`).
    CssOutlineStyle {
        None = "none", Auto = "auto", Dotted = "dotted", Dashed = "dashed", Solid = "solid", Double = "double",
        Groove = "groove", Ridge = "ridge", Inset = "inset", Outset = "outset",
    }
);

pub use crate::effects::{CssFilterOp, CssShadow};
pub use crate::gradients::{AnyGradient, ConicGradient, RadialGradient, RadialShape, RadialSize};

/// `aspect-ratio`: `ratio` is width / height; `auto` set when the value has `auto`
/// (`auto && <ratio>`: replaced elements with a natural ratio use theirs). A degenerate ratio
/// (`0 / 1`) computes as `auto` (no ratio).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CssAspectRatio {
    pub ratio: f64,
    pub auto: bool,
}

/// One item of a pseudo-element's `content`: a string, or `attr(name)` of the
/// originating element (empty when the attribute is missing).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum ContentItem {
    Text(String),
    Attr(String),
}

#[cfg(test)]
mod line_width_tests {
    use super::snap_line_width;

    /// Chromium 159 (`--force-device-scale-factor`, `getComputedStyle(...).borderTopWidth`).
    #[test]
    fn border_widths_snap_as_chromium() {
        for (scale, w, want) in [
            (1.0, 0.01, 1.0),
            (1.0, 0.5, 1.0),
            (1.0, 1.5, 1.0),
            (1.0, 1.75, 1.0),
            (1.0, 2.5, 2.0),
            (1.0, 2.9999, 2.0),
            (2.0, 0.5, 0.5),
            (2.0, 1.5, 1.5),
            (2.0, 2.9999, 2.5),
            (3.0, 0.25, 1.0 / 3.0),
            (3.0, 1.5, 4.0 / 3.0),
            (3.0, 0.75, 2.0 / 3.0),
            (1.0, 0.0, 0.0),
            (0.0, 1.5, 1.5),
        ] {
            assert!((snap_line_width(w, scale) - want).abs() < 1e-9, "{w}px at {scale}x: {}", snap_line_width(w, scale));
        }
    }
}
