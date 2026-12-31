//! Frozen platform callback ABI and optional Rust host hooks.
use super::HostFontMetrics;
use crate::{
    a11y::BakeA11yProps,
    node::Node,
    sticky::StickyConstraint,
    style::{AppliedBgImageSpec, AppliedImageSpec, AppliedTextMeta, AppliedVisual, Transform2D},
};
use std::ffi::c_void;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct HostCallbacks {
    pub ctx: *mut c_void,
    pub create_view: Option<unsafe extern "C" fn(ctx: *mut c_void, view_kind: u32) -> *mut c_void>,
    pub create_custom_view: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view_kind: u32, custom_type_id: u32) -> *mut c_void,
    >,
    pub release_view: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void)>,
    pub insert_child: Option<
        unsafe extern "C" fn(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void, index: i32),
    >,
    pub remove_child:
        Option<unsafe extern "C" fn(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void)>,
    pub set_frame: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32, w: f32, h: f32),
    >,
    pub set_visual: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, visual: *const AppliedVisual),
    >,
    pub set_transform: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            transform: *const Transform2D,
            origin_x: f32,
            origin_y: f32,
        ),
    >,
    pub set_text: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            utf8: *const u8,
            len: usize,
            meta: *const AppliedTextMeta,
        ),
    >,
    pub set_image: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            src_utf8: *const u8,
            src_len: usize,
            spec: *const AppliedImageSpec,
        ),
    >,
    pub set_custom_floats: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            custom_type_id: u32,
            data: *const f32,
            n: usize,
            accent_argb: u32,
        ),
    >,
    pub set_custom_payload: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            custom_type_id: u32,
            utf8: *const u8,
            len: usize,
        ),
    >,
    pub set_control: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            control_kind: u8,
            value_utf8: *const u8,
            value_len: usize,
            checked: u8,
            disabled: u8,
            numeric_value: f64,
        ),
    >,
    pub set_list_config: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            item_count: u32,
            item_height: f32,
            horizontal: u8,
        ),
    >,
    pub set_sticky: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            constraint: *const StickyConstraint,
        ),
    >,
    pub set_scroll_to: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32, animated: u8),
    >,
    pub set_handlers: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, node: *mut Node, mask: u32),
    >,
    pub measure_text: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            utf8: *const u8,
            len: usize,
            font_size: f32,
            weight: u16,
            max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ),
    >,
    pub set_a11y: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, a11y: *const BakeA11yProps),
    >,
    pub set_focus: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, focused: u8)>,
    pub set_background_image: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            url: *const u8,
            url_len: usize,
            spec: *const AppliedBgImageSpec,
        ),
    >,
    pub on_motion_end: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            node: *mut Node,
            is_animation: u8,
            name: *const u8,
            name_len: usize,
            elapsed_ms: f64,
        ),
    >,
    /// Optional: the font `measure_text` lays text out in at `font_size` / `weight`: its ascent
    /// and descent (positive, below the baseline), rounded to device px as Blink rounds them, and
    /// its `line-height: normal`. Returns 1 when it wrote them. Used for text baselines.
    pub font_metrics: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            font_size: f32,
            weight: u16,
            out_ascent: *mut f32,
            out_descent: *mut f32,
            out_normal_line_height: *mut f32,
        ) -> u8,
    >,
}

pub type CanvasPresenter = unsafe extern "C" fn(*mut c_void, *mut c_void, u32, u32, *const u8);

/// Optional Rust-host text measurer receiving the node's CSS `font-family` list, `italic`,
/// `word_break`, and `font_variant_numeric` bitmask (kept outside `#[repr(C)] HostCallbacks` so the C ABI stays frozen).
pub type StyledMeasureFn =
    unsafe fn(*mut c_void, &[String], &str, f32, u16, bool, u8, f32, u8, u8) -> Option<(f32, f32)>;

/// The width of the sign that a cut line ends in ("…"): `font-family` list, the sign, size, weight,
/// `italic` and `font-variant-numeric`. A font can have another glyph for it than for a "…" in the text: Blink
/// shapes it on its own, without the forms of the script around it. A host that draws the font's
/// plain glyph measures that one here. It is a call of its own, so no text and no CSS value can be
/// taken for this "…". `None`: the first available font of the list has no glyph for the sign, at any
/// size. The core then asks for "...", and measures "…" as text when that has no answer either, as it
/// does for a host without this function.
pub type EllipsisWidthFn = unsafe fn(*mut c_void, &[String], &str, f32, u16, bool, u8) -> Option<f32>;

/// Optional Rust-host font metrics callback receiving CSS `font-family` and `italic`.
pub type StyledFontMetricsFn =
    unsafe fn(*mut c_void, &[String], f32, u16, bool) -> Option<HostFontMetrics>;

/// The advance of each UTF-16 unit of a text from left to right, in CSS px and in the order of the text: `font-family` list,
/// text, size, weight, `italic` and `font-variant-numeric`. The text is shaped as a whole, so an advance has the kerning with
/// the next letter. Letter spacing is not in it. The first unit of a glyph that stands for several has all of its advance, and
/// the others have 0. These are the numbers of `RunAdvancesFn` for such a text, for a host that measures everything else.
pub type WordAdvancesFn = unsafe fn(*mut c_void, &[String], &str, f32, u16, bool, u8) -> Option<Vec<f32>>;

/// The advances of `'x'` and `'0'` in CSS px, for a host whose text measuring rounds them: a text
/// field multiplies them by its `size`, and the rounding with them.
pub type CharAdvancesFn = unsafe fn(*mut c_void, &[String], f32, u16, bool) -> Option<(f32, f32)>;

/// Optional document services independent of native view and event dispatch.
/// The context is also shared by styled measurement and canvas presentation.
#[derive(Clone, Copy, Default)]
pub struct DocHooks {
    pub ctx: *mut c_void,
    pub set_background_image: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            url: *const u8,
            url_len: usize,
            spec: *const AppliedBgImageSpec,
        ),
    >,
    pub on_motion_end: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            node: *mut Node,
            is_animation: u8,
            name: *const u8,
            name_len: usize,
            elapsed_ms: f64,
        ),
    >,
    /// Optional: the font `measure_text` lays text out in at `font_size` / `weight`: its ascent
    /// and descent (positive, below the baseline), rounded to device px as Blink rounds them, and
    /// its `line-height: normal`. Returns 1 when it wrote them. Used for text baselines.
    pub font_metrics: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            font_size: f32,
            weight: u16,
            out_ascent: *mut f32,
            out_descent: *mut f32,
            out_normal_line_height: *mut f32,
        ) -> u8,
    >,
    pub measure_text: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            utf8: *const u8,
            len: usize,
            font_size: f32,
            weight: u16,
            max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ),
    >,
}
