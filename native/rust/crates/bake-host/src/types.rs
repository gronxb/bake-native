//! FFI-safe (`#[repr(C)]`, `#[repr(u8)]`, `#[repr(transparent)]`) value types for `NativeHostConfig`.

pub use crate::geometry::{Frame, Size, StickyConstraint, Transform2D};
pub use crate::payloads::{
    ControlKind, ControlPatch, CustomPayload, HttpReq, ListConfig, ModuleCall, ResolvedA11y,
    TextMeasureReq,
};

/// Safely decode a raw UTF-8 pointer+length pair; returns `""` if null, empty, or invalid UTF-8.
///
/// # Safety
/// If `len > 0` and `!ptr.is_null()`, `ptr` must be valid for reads of `len` bytes for lifetime `'a`.
#[inline]
pub(crate) unsafe fn utf8_from_raw<'a>(ptr: *const u8, len: usize) -> &'a str {
    if len == 0 || ptr.is_null() {
        return "";
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    std::str::from_utf8(bytes).unwrap_or("")
}

/// What [`crate::NativeHostConfig::set_focus`] tells a view. Every value but [`Self::Blur`] gives it the focus.
#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FocusChange {
    Blur = 0,
    /// A text field also opens the keyboard.
    Focus = 1,
    /// A layer that closes gives the focus back, and the keyboard was closed when it opened. It stays closed.
    FocusWithoutKeyboard = 2,
    /// The view has the focus already. The app calls `focus()` on it again while the keyboard is closed.
    ShowKeyboard = 3,
}

impl FocusChange {
    pub const fn has_focus(self) -> bool {
        !matches!(self, Self::Blur)
    }

    /// The value of the C interface. An unknown one gives the focus, as each host does.
    pub const fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Blur,
            2 => Self::FocusWithoutKeyboard,
            3 => Self::ShowKeyboard,
            _ => Self::Focus,
        }
    }
}

/// Core native host view primitives.
#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HostNodeKind {
    View = 0,
    Text = 1,
    Image = 2,
    ScrollView = 3,
    List = 4,
    TextInput = 5,
    Switch = 6,
    Slider = 7,
    ActivityIndicator = 8,
    Modal = 9,
    Svg = 10,
    WebView = 11,
    Custom = 12,
    Root = 13,
}

impl HostNodeKind {
    pub const COUNT: usize = 14;

    #[inline]
    pub const fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::View),
            1 => Some(Self::Text),
            2 => Some(Self::Image),
            3 => Some(Self::ScrollView),
            4 => Some(Self::List),
            5 => Some(Self::TextInput),
            6 => Some(Self::Switch),
            7 => Some(Self::Slider),
            8 => Some(Self::ActivityIndicator),
            9 => Some(Self::Modal),
            10 => Some(Self::Svg),
            11 => Some(Self::WebView),
            12 => Some(Self::Custom),
            13 => Some(Self::Root),
            _ => None,
        }
    }

    #[inline]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::View => "View",
            Self::Text => "Text",
            Self::Image => "Image",
            Self::ScrollView => "ScrollView",
            Self::List => "List",
            Self::TextInput => "TextInput",
            Self::Switch => "Switch",
            Self::Slider => "Slider",
            Self::ActivityIndicator => "ActivityIndicator",
            Self::Modal => "Modal",
            Self::Svg => "Svg",
            Self::WebView => "WebView",
            Self::Custom => "Custom",
            Self::Root => "Root",
        }
    }
}

/// Opaque engine node identifier passed to host event dispatchers: a slot and its generation, 64
/// bits on every target. The field is private and there is no conversion to a smaller integer,
/// because an ID without its generation finds no node.
#[repr(transparent)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct NodeId(u64);

const _: () = assert!(size_of::<NodeId>() == 8);

impl NodeId {
    pub const fn from_bits(bits: u64) -> Self {
        Self(bits)
    }

    pub const fn bits(self) -> u64 {
        self.0
    }
}

/// Drop-shadow / elevation specification matching `bake-core`.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct ShadowSpec {
    pub color_argb: u32,
    pub offset_x: f32,
    pub offset_y: f32,
    pub radius: f32,
    pub opacity: f32,
    pub elevation: f32,
}

impl ShadowSpec {
    #[inline]
    pub fn is_visible(&self) -> bool {
        (self.opacity > 0.0
            && (self.color_argb >> 24) != 0
            && (self.radius > 0.0 || self.offset_x != 0.0 || self.offset_y != 0.0))
            || self.elevation > 0.0
    }
}

/// Linear gradient specification matching `bake-core`.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct GradientSpec {
    pub angle_deg: f32,
    pub stop_count: u8,
    pub colors: [u32; 4],
    pub stops: [f32; 4],
}

impl GradientSpec {
    #[inline]
    pub fn is_active(&self) -> bool {
        self.stop_count >= 2
    }
}

/// Fully resolved visual/paint properties for a native view.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedVisual {
    pub bg_argb: u32,
    pub radius: [f32; 4],
    pub border_curve: u8,
    pub border_width: f32,
    pub border_widths: [f32; 4],
    pub border_argb: u32,
    pub border_colors: [u32; 4],
    pub border_style: u8,
    pub opacity: f32,
    pub shadow: ShadowSpec,
    pub gradient: GradientSpec,
    pub overflow_clip: bool,
    pub z_index: i32,
    pub filter_blur: f32,
    pub backdrop_blur: f32,
    pub background_clip: u8,
}

impl Default for ResolvedVisual {
    fn default() -> Self {
        Self {
            bg_argb: 0,
            radius: [0.0; 4],
            border_curve: 0,
            border_width: 0.0,
            border_widths: [0.0; 4],
            border_argb: 0,
            border_colors: [0; 4],
            border_style: 0,
            opacity: 1.0,
            shadow: ShadowSpec::default(),
            gradient: GradientSpec::default(),
            overflow_clip: false,
            z_index: 0,
            filter_blur: 0.0,
            backdrop_blur: 0.0,
            background_clip: 0,
        }
    }
}

/// The initial value of CSS `font-synthesis`: a synthetic bold and a synthetic slant are allowed.
pub const FONT_SYNTHESIS_ALL: u8 = 3;

/// Single styled text run passed by pointer/length across the host boundary.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedTextRun {
    pub text_ptr: *const u8,
    pub text_len: usize,
    pub font_family_ptr: *const u8,
    pub font_family_len: usize,
    pub argb: u32,
    pub font_size: f32,
    pub weight: u16,
    pub italic: u8,
    pub text_decoration: u8,
    pub letter_spacing: f32,
    pub line_height: f32,
    /// CSS `font-synthesis`: bit 0 allows a synthetic bold, bit 1 a synthetic slant.
    pub synthesis: u8,
    /// Its letters join those of the run before, as inside an Arabic word, and both have one font. A host that draws
    /// the runs shapes the two as one text, as the core measured them. Every other run it shapes apart.
    pub joins_previous: bool,
}

impl Default for ResolvedTextRun {
    fn default() -> Self {
        Self {
            text_ptr: std::ptr::null(),
            text_len: 0,
            font_family_ptr: std::ptr::null(),
            font_family_len: 0,
            argb: 0xff00_0000,
            font_size: 16.0,
            weight: 400,
            italic: 0,
            text_decoration: 0,
            letter_spacing: 0.0,
            line_height: 0.0,
            synthesis: FONT_SYNTHESIS_ALL,
            joins_previous: false,
        }
    }
}

impl ResolvedTextRun {
    /// Construct a run referencing `text` and `font_family`. Callers must keep the
    /// backing strings alive while this `ResolvedTextRun` is read.
    #[allow(clippy::too_many_arguments)]
    #[inline]
    pub fn from_str(
        text: &str,
        font_family: &str,
        argb: u32,
        font_size: f32,
        weight: u16,
        italic: u8,
        text_decoration: u8,
        letter_spacing: f32,
        line_height: f32,
    ) -> Self {
        Self {
            text_ptr: text.as_ptr(),
            text_len: text.len(),
            font_family_ptr: font_family.as_ptr(),
            font_family_len: font_family.len(),
            argb,
            font_size,
            weight,
            italic,
            text_decoration,
            letter_spacing,
            line_height,
            synthesis: FONT_SYNTHESIS_ALL,
            joins_previous: false,
        }
    }

    /// The run with another [`synthesis`](Self::synthesis) than the initial value.
    #[inline]
    pub fn with_synthesis(self, synthesis: u8) -> Self {
        Self { synthesis, ..self }
    }

    /// The run with [`joins_previous`](Self::joins_previous).
    #[inline]
    pub fn with_joins_previous(self, joins_previous: bool) -> Self {
        Self { joins_previous, ..self }
    }

    /// # Safety
    /// `text_ptr` must be valid for `text_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn text_str(&self) -> &str {
        unsafe { utf8_from_raw(self.text_ptr, self.text_len) }
    }

    /// # Safety
    /// `font_family_ptr` must be valid for `font_family_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn font_family_str(&self) -> &str {
        unsafe { utf8_from_raw(self.font_family_ptr, self.font_family_len) }
    }
}

/// The bit of [`ResolvedTextRuns::text_overflow`] that says where a text that does not fit is cut. Set (`white-space:
/// nowrap`): the text is one line, cut behind the last letter that has room beside the sign, and that line starts at
/// the start edge whatever `text-align` says. Not set (a line clamp): the last line ends where it would have ended
/// without a clamp, and the sign follows. The first letter stays in both, also when the sign has no room then.
pub const CUT_AT_LETTER: u8 = 4;

/// Collection of styled text runs plus paragraph-level layout metadata.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedTextRuns {
    pub runs_ptr: *const ResolvedTextRun,
    pub runs_len: usize,
    pub max_lines: u8,
    pub text_align: u8,
    /// The sign a cut text ends in: 0 none, 1 "…", 2 "..." (the font has no "…"). A paragraph the core
    /// lays out has one only when it is cut. The host cuts any other text and draws this sign then. With a sign,
    /// [`CUT_AT_LETTER`] can be added.
    pub text_overflow: u8,
    pub direction: u8,
    pub text_transform: u8,
    /// The core made the box for unbroken lines: only the text's own line breaks end them. When `false`, a host with
    /// [`BREAKS_LINES`](crate::NativeHostConfig::BREAKS_LINES) decides by the width of the text.
    pub unbroken: bool,
    pub insets: [f32; 4],
}

impl Default for ResolvedTextRuns {
    fn default() -> Self {
        Self {
            runs_ptr: std::ptr::null(),
            runs_len: 0,
            max_lines: 0,
            text_align: 0,
            text_overflow: 0,
            direction: 0,
            text_transform: 0,
            unbroken: false,
            insets: [0.0; 4],
        }
    }
}

impl ResolvedTextRuns {
    /// Construct a slice descriptor referencing `runs`. Callers must keep `runs` alive while read.
    #[inline]
    pub fn from_slice(
        runs: &[ResolvedTextRun],
        max_lines: u8,
        text_align: u8,
        text_overflow: u8,
        direction: u8,
        text_transform: u8,
        insets: [f32; 4],
    ) -> Self {
        Self {
            runs_ptr: runs.as_ptr(),
            runs_len: runs.len(),
            max_lines,
            text_align,
            text_overflow,
            direction,
            text_transform,
            unbroken: false,
            insets,
        }
    }

    #[inline]
    pub fn with_unbroken(self, unbroken: bool) -> Self {
        Self { unbroken, ..self }
    }

    /// # Safety
    /// A nonempty array must be aligned and contain `runs_len` initialized runs
    /// in one allocation, readable and immutable for the borrow. Neither the
    /// slice nor its nested string buffers may escape the synchronous call.
    #[inline]
    pub unsafe fn runs(&self) -> &[ResolvedTextRun] {
        if self.runs_len == 0 || self.runs_ptr.is_null() {
            return &[];
        }
        unsafe { std::slice::from_raw_parts(self.runs_ptr, self.runs_len) }
    }
}

/// Resolved image source and object-fit/position parameters.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedImage {
    pub src_ptr: *const u8,
    pub src_len: usize,
    pub object_fit: u8,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
    pub insets: [f32; 4],
}

impl Default for ResolvedImage {
    fn default() -> Self {
        Self {
            src_ptr: std::ptr::null(),
            src_len: 0,
            object_fit: 0,
            pos_x_pct: 0.5,
            pos_x_px: 0.0,
            pos_y_pct: 0.5,
            pos_y_px: 0.0,
            insets: [0.0; 4],
        }
    }
}

impl ResolvedImage {
    #[inline]
    pub fn from_str(
        src: &str,
        object_fit: u8,
        pos_x_pct: f32,
        pos_x_px: f32,
        pos_y_pct: f32,
        pos_y_px: f32,
        insets: [f32; 4],
    ) -> Self {
        Self {
            src_ptr: src.as_ptr(),
            src_len: src.len(),
            object_fit,
            pos_x_pct,
            pos_x_px,
            pos_y_pct,
            pos_y_px,
            insets,
        }
    }

    /// # Safety
    /// `src_ptr` must be valid for `src_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn src_str(&self) -> &str {
        unsafe { utf8_from_raw(self.src_ptr, self.src_len) }
    }
}
