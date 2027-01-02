//! Single source of truth for numeric StyleKeys in BakeNative.
//! The JS table is generated from this file by tools/signal-schema.ts.

use std::ffi::CStr;
use std::os::raw::c_char;

pub const STYLE_SCHEMA_VERSION: u16 = 3;

/// `text-align: start`, `left`, `end` and `right` in [`StyleKey::TextAlign`]. A core from before these numbers cuts a
/// number to an integer and reads 0 and 2, as before. Only JavaScript from before them sends 0, for `left` and for
/// `start`, and 2, for `right` and for `end`.
pub const TEXT_ALIGN_START: f64 = 0.25;
pub const TEXT_ALIGN_LEFT: f64 = 0.5;
pub const TEXT_ALIGN_END: f64 = 2.25;
pub const TEXT_ALIGN_RIGHT: f64 = 2.5;

pub const UNIT_POINT: u8 = 0;
pub const UNIT_PERCENT: u8 = 1;
pub const UNIT_AUTO: u8 = 2;
pub const UNIT_UNSET: u8 = 3;
pub const UNIT_FR: u8 = 4;
pub const UNIT_VW: u8 = 5;
pub const UNIT_VH: u8 = 6;
pub const UNIT_EM: u8 = 7;
pub const UNIT_REM: u8 = 8;
pub const UNIT_DEG: u8 = 9;
pub const UNIT_RAD: u8 = 10;
pub const UNIT_MAX: u8 = UNIT_RAD;

/// Event handler bitmask.
pub const HANDLER_PRESS: u32 = 1 << 0;
pub const HANDLER_SCROLL: u32 = 1 << 1;
pub const HANDLER_INPUT: u32 = 1 << 2;
pub const HANDLER_CHANGE: u32 = 1 << 3;
pub const HANDLER_FOCUS: u32 = 1 << 4;
pub const HANDLER_BLUR: u32 = 1 << 5;
pub const HANDLER_KEY: u32 = 1 << 6;
pub const HANDLER_POINTER: u32 = 1 << 7;
pub const HANDLER_SUBMIT: u32 = 1 << 8;
pub const HANDLER_LAYOUT: u32 = 1 << 9;
pub const HANDLER_LOAD: u32 = 1 << 10;
pub const HANDLER_ANIMATION: u32 = 1 << 11;
pub const HANDLER_TRANSITION: u32 = 1 << 12;
pub const HANDLER_DISMISS: u32 = 1 << 13;
pub const HANDLER_TOUCH_ACTION_NONE: u32 = 1 << 14;
pub const HANDLER_TOUCH_ACTION_PAN_X: u32 = 1 << 15;
pub const HANDLER_TOUCH_ACTION_PAN_Y: u32 = 1 << 16;
/// `wheel` listeners: a host sends a wheel at the nearest node with them before it scrolls.
pub const HANDLER_WHEEL: u32 = 1 << 17;
/// Live lists with only a bind listener can omit unbind callbacks.
pub const HANDLER_LIST_BIND_ONLY: u32 = 1 << 18;
/// The scroll box itself is transparent to touches (pointer-events: none or box-none).
pub const HANDLER_SCROLL_BOX_NONE: u32 = 1 << 19;
/// `pressin` and `pressout` listeners: the press began or ended to show.
pub const HANDLER_PRESS_STATE: u32 = 1 << 20;
/// `KeyboardAwareScrollView`: it brings the focused field into view, so the host must not do it too.
pub const HANDLER_KEYBOARD_SCROLL: u32 = 1 << 21;
/// `parentlayout` listeners: the place inside the parent and the size. `HANDLER_LAYOUT` is for the place in the page.
pub const HANDLER_PARENT_LAYOUT: u32 = 1 << 22;
/// Listeners that only ask for a report of a changed box. They hear no input, so a node with nothing else is drawn
/// and hit as one without a listener.
pub const SILENT_HANDLERS: u32 = HANDLER_LAYOUT | HANDLER_PARENT_LAYOUT;
/// The view stands for a `<button>`, whatever its role: a press or Tab gives it focus. Core only;
/// hosts never see it.
pub const HANDLER_BUTTON: u32 = 1 << 23;
/// Core to hosts only, above the bits of a `.baked` row: a scroll view that no finger moves (`Node::holds_scroll`).
pub const HOST_SCROLL_HELD: u32 = 1 << 24;

// A `.baked` row stores 24 handler bits (`baked.rs`), and a release build would drop a higher one
// without an error. `tools/signal-schema.ts` checks the same limit for a flag missing from this list.
const _: () = assert!(
    (HANDLER_PRESS
        | HANDLER_SCROLL
        | HANDLER_INPUT
        | HANDLER_CHANGE
        | HANDLER_FOCUS
        | HANDLER_BLUR
        | HANDLER_KEY
        | HANDLER_POINTER
        | HANDLER_SUBMIT
        | HANDLER_LAYOUT
        | HANDLER_LOAD
        | HANDLER_ANIMATION
        | HANDLER_TRANSITION
        | HANDLER_DISMISS
        | HANDLER_TOUCH_ACTION_NONE
        | HANDLER_TOUCH_ACTION_PAN_X
        | HANDLER_TOUCH_ACTION_PAN_Y
        | HANDLER_WHEEL
        | HANDLER_LIST_BIND_ONLY
        | HANDLER_SCROLL_BOX_NONE
        | HANDLER_PRESS_STATE
        | HANDLER_KEYBOARD_SCROLL
        | HANDLER_PARENT_LAYOUT
        | HANDLER_BUTTON)
        >> 24
        == 0,
    "a HANDLER_* flag does not fit the 24 handler bits of a .baked row"
);

/// Bitflags for `StyleKey::ListFlags` on `<bake-list>` nodes.
pub const BAKE_LIST_FLAG_DYNAMIC_HEIGHT: u32 = 1 << 0;
pub const BAKE_LIST_FLAG_STICKY_BOTTOM: u32 = 1 << 1;
pub const BAKE_LIST_FLAG_ALIGN_END: u32 = 1 << 2;
pub const BAKE_LIST_FLAG_INVERTED: u32 = 1 << 3;
pub const BAKE_LIST_FLAG_MASONRY: u32 = 1 << 4;
pub const BAKE_LIST_COLUMNS_SHIFT: u32 = 5;
pub const BAKE_LIST_COLUMNS_MASK: u32 = 0x3f;
/// Report changes to the set of rows intersecting the viewport, excluding overscan.
pub const BAKE_LIST_FLAG_VISIBLE_ITEMS: u32 = 1 << 11;

#[inline]
pub const fn list_flags_is_masonry(flags: u32) -> bool {
    (flags & BAKE_LIST_FLAG_MASONRY) != 0
}

#[inline]
pub const fn list_flags_columns(flags: u32) -> usize {
    (((flags >> BAKE_LIST_COLUMNS_SHIFT) & BAKE_LIST_COLUMNS_MASK) + 1) as usize
}

/// A slot that no `<List>` has: `initialCount` is less. A host binds it to a `LIST_NEWS_*` in place of a row.
pub const LIST_ASKS_FOR_ITEMS: u32 = 0xffff;
/// An empty row has no slot. From now on JavaScript says in `data-bake-list-changed` which rows get another item.
pub const LIST_NEWS_ASK: u32 = 0;
/// The list has no empty row any more, and that ends.
pub const LIST_NEWS_STOP: u32 = 1;

/// In place of a row, for the hosts that get the goal of a scroll as a number ([`crate::list_goal`]). No goal.
pub const LIST_GOAL_NONE: i32 = -1;
/// The end of the list.
pub const LIST_GOAL_END: i32 = -2;
/// The list follows its end from now on (`stickyToBottom`).
pub const LIST_GOAL_PINNED: i32 = -3;
/// The app asked for an offset.
pub const LIST_GOAL_OFFSET: i32 = -4;

#[repr(u16)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum StyleKey {
    // --- Layout & Box Model (0..47) ---
    Display = 0,
    BoxSizing = 1,
    Direction = 2,
    Width = 3,
    Height = 4,
    MinWidth = 5,
    MaxWidth = 6,
    MinHeight = 7,
    MaxHeight = 8,
    AspectRatio = 9,
    Flex = 10,
    FlexGrow = 11,
    FlexShrink = 12,
    FlexBasis = 13,
    FlexDirection = 14,
    FlexWrap = 15,
    AlignItems = 16,
    AlignSelf = 17,
    AlignContent = 18,
    JustifyContent = 19,
    JustifyItems = 20,
    JustifySelf = 21,
    Gap = 22,
    RowGap = 23,
    ColumnGap = 24,
    Order = 25,
    PaddingTop = 26,
    PaddingRight = 27,
    PaddingBottom = 28,
    PaddingLeft = 29,
    MarginTop = 30,
    MarginRight = 31,
    MarginBottom = 32,
    MarginLeft = 33,
    Position = 34,
    Top = 35,
    Right = 36,
    Bottom = 37,
    Left = 38,
    ZIndex = 39,
    Overflow = 40,
    OverflowX = 41,
    OverflowY = 42,
    GridColumns = 43,
    GridRows = 44,
    GridColumnStart = 45,
    GridColumnEnd = 46,
    GridRowStart = 47,
    GridRowEnd = 48,
    GridAutoFlow = 49,

    // --- Visual, Borders, Shadows, Elevation, Effects (50..81) ---
    BackgroundColor = 50,
    Opacity = 51,
    Visibility = 52,
    BorderRadius = 53,
    BorderTopLeftRadius = 54,
    BorderTopRightRadius = 55,
    BorderBottomRightRadius = 56,
    BorderBottomLeftRadius = 57,
    BorderCurve = 58, // 0=circular, 1=continuous
    BorderWidth = 59,
    BorderTopWidth = 60,
    BorderRightWidth = 61,
    BorderBottomWidth = 62,
    BorderLeftWidth = 63,
    BorderColor = 64,
    BorderTopColor = 65,
    BorderRightColor = 66,
    BorderBottomColor = 67,
    BorderLeftColor = 68,
    BorderStyle = 69, // 0=solid, 1=dashed, 2=dotted, 3=none
    OutlineWidth = 70,
    OutlineColor = 71,
    OutlineOffset = 72,
    OutlineStyle = 73,
    ShadowColor = 74,
    ShadowOffsetX = 75,
    ShadowOffsetY = 76,
    ShadowRadius = 77,
    ShadowOpacity = 78,
    Elevation = 79,
    FilterBlur = 80,
    BackdropBlur = 81,

    // --- Interaction & Media (82..85) ---
    PointerEvents = 82, // 0=auto, 1=none, 2=box-none, 3=box-only
    Cursor = 83,
    UserSelect = 84,
    ObjectFit = 85, // 0=cover, 1=contain, 2=fill, 3=none, 4=scale-down

    // --- Transforms (86..94) ---
    TranslateX = 86,
    TranslateY = 87,
    ScaleX = 88,
    ScaleY = 89,
    Rotate = 90, // degrees
    SkewX = 91,
    SkewY = 92,
    TransformOriginX = 93, // percent default 50
    TransformOriginY = 94, // percent default 50

    // --- Typography (95..108) ---
    Color = 95,
    FontSize = 96,
    FontWeight = 97,
    FontStyle = 98, // 0=normal, 1=italic
    LineHeight = 99,
    LetterSpacing = 100,
    TextAlign = 101, // 0.25=start, 0.5=left, 1=center, 2.25=end, 2.5=right, 3=justify; older JavaScript: 0=left or start, 2=right or end
    TextDecoration = 102, // bitmask: 1=underline, 2=line-through, 4=overline
    TextTransform = 103, // 0=none, 1=uppercase, 2=lowercase, 3=capitalize
    WhiteSpace = 104, // 0=normal, 1=nowrap, 2=pre, 3=pre-wrap, 4=pre-line
    WordBreak = 105, // 0=normal, 1=break-all, 2=keep-all
    OverflowWrap = 106, // 0=normal, 1=break-word, 2=anywhere
    TextOverflow = 107, // 0=clip, 1=ellipsis
    NumberOfLines = 108,

    // --- List / Chart / Custom hints (109..113) ---
    LineColor = 109,
    ListItemCount = 110,
    ListItemHeight = 111,
    ListHorizontal = 112,
    ListFlags = 113,
}

pub const STYLE_KEY_NAMES_C: &[&CStr] = &[
    // 0..49
    c"display",
    c"boxSizing",
    c"direction",
    c"width",
    c"height",
    c"minWidth",
    c"maxWidth",
    c"minHeight",
    c"maxHeight",
    c"aspectRatio",
    c"flex",
    c"flexGrow",
    c"flexShrink",
    c"flexBasis",
    c"flexDirection",
    c"flexWrap",
    c"alignItems",
    c"alignSelf",
    c"alignContent",
    c"justifyContent",
    c"justifyItems",
    c"justifySelf",
    c"gap",
    c"rowGap",
    c"columnGap",
    c"order",
    c"paddingTop",
    c"paddingRight",
    c"paddingBottom",
    c"paddingLeft",
    c"marginTop",
    c"marginRight",
    c"marginBottom",
    c"marginLeft",
    c"position",
    c"top",
    c"right",
    c"bottom",
    c"left",
    c"zIndex",
    c"overflow",
    c"overflowX",
    c"overflowY",
    c"gridColumns",
    c"gridRows",
    c"gridColumnStart",
    c"gridColumnEnd",
    c"gridRowStart",
    c"gridRowEnd",
    c"gridAutoFlow",
    // 50..81
    c"backgroundColor",
    c"opacity",
    c"visibility",
    c"borderRadius",
    c"borderTopLeftRadius",
    c"borderTopRightRadius",
    c"borderBottomRightRadius",
    c"borderBottomLeftRadius",
    c"borderCurve",
    c"borderWidth",
    c"borderTopWidth",
    c"borderRightWidth",
    c"borderBottomWidth",
    c"borderLeftWidth",
    c"borderColor",
    c"borderTopColor",
    c"borderRightColor",
    c"borderBottomColor",
    c"borderLeftColor",
    c"borderStyle",
    c"outlineWidth",
    c"outlineColor",
    c"outlineOffset",
    c"outlineStyle",
    c"shadowColor",
    c"shadowOffsetX",
    c"shadowOffsetY",
    c"shadowRadius",
    c"shadowOpacity",
    c"elevation",
    c"filterBlur",
    c"backdropBlur",
    // 82..85
    c"pointerEvents",
    c"cursor",
    c"userSelect",
    c"objectFit",
    // 86..94
    c"translateX",
    c"translateY",
    c"scaleX",
    c"scaleY",
    c"rotate",
    c"skewX",
    c"skewY",
    c"transformOriginX",
    c"transformOriginY",
    // 95..108
    c"color",
    c"fontSize",
    c"fontWeight",
    c"fontStyle",
    c"lineHeight",
    c"letterSpacing",
    c"textAlign",
    c"textDecoration",
    c"textTransform",
    c"whiteSpace",
    c"wordBreak",
    c"overflowWrap",
    c"textOverflow",
    c"numberOfLines",
    // 109..113
    c"lineColor",
    c"listItemCount",
    c"listItemHeight",
    c"listHorizontal",
    c"listFlags",
];

pub const STYLE_KEY_COUNT: u16 = STYLE_KEY_NAMES_C.len() as u16;

impl StyleKey {
    pub fn from_u16(raw: u16) -> Option<Self> {
        if raw < STYLE_KEY_COUNT {
            // SAFETY: StyleKey is repr(u16) with contiguous discriminants 0..STYLE_KEY_COUNT.
            Some(unsafe { std::mem::transmute::<u16, StyleKey>(raw) })
        } else {
            None
        }
    }

    pub fn is_layout_relevant(self) -> bool {
        let k = self as u16;
        if k <= StyleKey::GridAutoFlow as u16 && self != StyleKey::ZIndex {
            return true;
        }
        matches!(
            self,
            StyleKey::BorderWidth
                | StyleKey::BorderTopWidth
                | StyleKey::BorderRightWidth
                | StyleKey::BorderBottomWidth
                | StyleKey::BorderLeftWidth
                | StyleKey::BorderStyle // `none` takes the width away
                | StyleKey::FontSize
                | StyleKey::FontWeight
                | StyleKey::FontStyle
                | StyleKey::LineHeight
                | StyleKey::LetterSpacing
                | StyleKey::WhiteSpace
                | StyleKey::WordBreak
                | StyleKey::OverflowWrap
                | StyleKey::NumberOfLines
        )
    }

    pub fn is_visual(self) -> bool {
        let k = self as u16;
        (k >= StyleKey::BackgroundColor as u16 && k <= StyleKey::ObjectFit as u16)
            || self == StyleKey::ZIndex
    }

    pub fn is_transform(self) -> bool {
        let k = self as u16;
        k >= StyleKey::TranslateX as u16 && k <= StyleKey::TransformOriginY as u16
    }

    pub fn is_text_prop(self) -> bool {
        let k = self as u16;
        // Two words of `text-align` can be one side, so the restyle compares before it sends a text.
        k >= StyleKey::Color as u16 && k <= StyleKey::NumberOfLines as u16 && self != StyleKey::TextAlign
    }
}

pub fn style_key_name_cstr(key: u16) -> *const c_char {
    STYLE_KEY_NAMES_C
        .get(key as usize)
        .map(|s| s.as_ptr())
        .unwrap_or(std::ptr::null())
}
