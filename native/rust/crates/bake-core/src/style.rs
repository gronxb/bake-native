//! Sparse specified styles, computed styles (after CSS cascade + inheritance + direct inline wins),
//! transforms, shadows, gradients, and applied host snapshots.

use crate::style_keys::{
    StyleKey, HANDLER_TOUCH_ACTION_NONE, HANDLER_TOUCH_ACTION_PAN_X,
    HANDLER_TOUCH_ACTION_PAN_Y, UNIT_AUTO, UNIT_DEG, UNIT_EM, UNIT_FR, UNIT_PERCENT, UNIT_POINT,
    UNIT_RAD, UNIT_REM, UNIT_UNSET, UNIT_VH, UNIT_VW,
};
use crate::tags::{DISPLAY_BLOCK, DISPLAY_INLINE_BLOCK, Tag};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StyleEntry {
    pub key: u16,
    pub unit: u8,
    pub value: f64,
}

#[derive(Debug, Clone, Default)]
pub struct StyleSpecified {
    /// Sorted by `key` ascending for O(log n) lookup and deterministic `.baked` encoding.
    pub entries: Vec<StyleEntry>,
}

impl StyleSpecified {
    pub fn get(&self, key: StyleKey) -> Option<StyleEntry> {
        let k = key as u16;
        self.entries
            .binary_search_by_key(&k, |e| e.key)
            .ok()
            .map(|idx| self.entries[idx])
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Returns `true` if the specified value actually changed.
    pub fn set(&mut self, key: StyleKey, value: f64, unit: u8) -> bool {
        let k = key as u16;
        match self.entries.binary_search_by_key(&k, |e| e.key) {
            Ok(idx) => {
                if unit == UNIT_UNSET {
                    self.entries.remove(idx);
                    true
                } else {
                    let cur = self.entries[idx];
                    if cur.unit == unit && cur.value.to_bits() == value.to_bits() {
                        false
                    } else {
                        self.entries[idx] = StyleEntry { key: k, unit, value };
                        true
                    }
                }
            }
            Err(idx) => {
                if unit == UNIT_UNSET {
                    false
                } else {
                    self.entries.insert(idx, StyleEntry { key: k, unit, value });
                    true
                }
            }
        }
    }

    /// Merge `overlay` on top of `self` (keys in `overlay` win).
    pub fn merged_with(&self, overlay: &StyleSpecified) -> StyleSpecified {
        if self.entries.is_empty() {
            return overlay.clone();
        }
        if overlay.entries.is_empty() {
            return self.clone();
        }
        let mut out = self.clone();
        for e in &overlay.entries {
            if let Some(k) = StyleKey::from_u16(e.key) {
                out.set(k, e.value, e.unit);
            }
        }
        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Dim {
    Auto,
    Point(f32),
    Percent(f32),
    Calc(f32, f32), // Mixed CSS `calc(px + percent%)`, where `percent` is in 0..100 units.
    Math(bake_css::MathId),
}

impl Dim {
    pub fn from_entry(entry: Option<StyleEntry>, default: Dim, ctx: ResolveCtx) -> Dim {
        match entry {
            None => default,
            Some(e) => match e.unit {
                UNIT_POINT => Dim::Point(e.value as f32),
                UNIT_PERCENT => Dim::Percent(e.value as f32),
                UNIT_AUTO => Dim::Auto,
                UNIT_VW => Dim::Point((e.value as f32) * ctx.viewport_w * 0.01),
                UNIT_VH => Dim::Point((e.value as f32) * ctx.viewport_h * 0.01),
                UNIT_EM => Dim::Point((e.value as f32) * ctx.font_size),
                UNIT_REM => Dim::Point((e.value as f32) * ctx.root_font_size),
                UNIT_FR => Dim::Point(e.value as f32),
                _ => default,
            },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolveCtx {
    pub viewport_w: f32,
    pub viewport_h: f32,
    pub root_font_size: f32,
    pub font_size: f32,
}

impl Default for ResolveCtx {
    fn default() -> Self {
        Self {
            viewport_w: 0.0,
            viewport_h: 0.0,
            root_font_size: 16.0,
            font_size: 16.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InheritedStyle {
    pub direction: u8, // 0=ltr, 1=rtl
    pub color: u32,
    pub font_size: f32,
    pub font_weight: u16,
    pub font_style: u8, // 0=normal, 1=italic
    pub line_height: f32, // 0.0 = normal
    pub letter_spacing: f32,
    pub text_align: u8,     // 0=left/start, 1=center, 2=right/end, 3=justify
    pub text_transform: u8, // 0=none, 1=upper, 2=lower, 3=capitalize
    pub white_space: u8,    // 0=normal, 1=nowrap, 2=pre, 3=pre-wrap, 4=pre-line
    pub word_break: u8,
    pub overflow_wrap: u8,
    pub visibility: u8,     // 0=visible, 1=hidden
    pub pointer_events: u8, // 0=auto, 1=none, 2=box-none, 3=box-only
    pub cursor: u8,
    pub user_select: u8,
    pub tab_size: u8,
    /// CSS Text 4 `text-wrap`: 0=wrap, 1=nowrap, 2=balance, 3=pretty.
    pub text_wrap: u8,
    /// CSS Fonts 4 `font-variant-numeric` bitmask (`0` == `normal`).
    pub font_variant_numeric: u8,
    /// Resolved CSS `text-underline-offset` in CSS px (`f32::NAN.to_bits()` == `auto`).
    pub underline_offset_bits: u32,
}

impl Default for InheritedStyle {
    fn default() -> Self {
        Self {
            direction: 0,
            color: 0xff000000,
            font_size: 16.0,
            font_weight: 400,
            font_style: 0,
            line_height: 0.0,
            letter_spacing: 0.0,
            text_align: 0,
            text_transform: 0,
            white_space: 0,
            word_break: 0,
            overflow_wrap: 0,
            visibility: 0,
            pointer_events: 0,
            cursor: 0,
            user_select: 0,
            tab_size: 8,
            text_wrap: 0,
            font_variant_numeric: 0,
            underline_offset_bits: f32::NAN.to_bits(),
        }
    }
}

/// 2D affine transform matrix `[a, b, c, d, tx, ty]` in logical pixels.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transform2D {
    pub a: f32,
    pub b: f32,
    pub c: f32,
    pub d: f32,
    pub tx: f32,
    pub ty: f32,
}

impl Default for Transform2D {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl Transform2D {
    pub const IDENTITY: Self = Self {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: 0.0,
        ty: 0.0,
    };

    pub fn is_identity(&self) -> bool {
        (self.a - 1.0).abs() <= f32::EPSILON
            && self.b.abs() <= f32::EPSILON
            && self.c.abs() <= f32::EPSILON
            && (self.d - 1.0).abs() <= f32::EPSILON
            && self.tx.abs() <= f32::EPSILON
            && self.ty.abs() <= f32::EPSILON
    }

    pub fn multiply(lhs: Self, rhs: Self) -> Self {
        Self {
            a: lhs.a * rhs.a + lhs.c * rhs.b,
            b: lhs.b * rhs.a + lhs.d * rhs.b,
            c: lhs.a * rhs.c + lhs.c * rhs.d,
            d: lhs.b * rhs.c + lhs.d * rhs.d,
            tx: lhs.a * rhs.tx + lhs.c * rhs.ty + lhs.tx,
            ty: lhs.b * rhs.tx + lhs.d * rhs.ty + lhs.ty,
        }
    }

    pub fn lerp(from: Self, to: Self, t: f32) -> Self {
        Self {
            a: from.a + (to.a - from.a) * t,
            b: from.b + (to.b - from.b) * t,
            c: from.c + (to.c - from.c) * t,
            d: from.d + (to.d - from.d) * t,
            tx: from.tx + (to.tx - from.tx) * t,
            ty: from.ty + (to.ty - from.ty) * t,
        }
    }

    /// Interpolate two 2D affine matrices by decomposing orthogonal scale + rotation + translation
    /// so rotating elements preserve scale magnitude and take the shortest angular path.
    /// Falls back to element-wise [`Self::lerp`] when skew or reflections/degeneracy are present.
    pub fn interpolate_decomposed(from: Self, to: Self, t: f32) -> Self {
        let dot_from = from.a * from.c + from.b * from.d;
        let dot_to = to.a * to.c + to.b * to.d;
        let det_from = from.a * from.d - from.b * from.c;
        let det_to = to.a * to.d - to.b * to.c;
        if dot_from.abs() <= 1e-4
            && dot_to.abs() <= 1e-4
            && det_from > 1e-6
            && det_to > 1e-6
        {
            let tx = from.tx + (to.tx - from.tx) * t;
            let ty = from.ty + (to.ty - from.ty) * t;
            let sx_from = from.a.hypot(from.b);
            let sy_from = from.c.hypot(from.d);
            let sx_to = to.a.hypot(to.b);
            let sy_to = to.c.hypot(to.d);
            let rot_from = from.b.atan2(from.a);
            let rot_to = to.b.atan2(to.a);
            let mut drot = rot_to - rot_from;
            if drot > std::f32::consts::PI {
                drot -= std::f32::consts::TAU;
            } else if drot <= -std::f32::consts::PI {
                drot += std::f32::consts::TAU;
            }
            let sx = sx_from + (sx_to - sx_from) * t;
            let sy = sy_from + (sy_to - sy_from) * t;
            let rot = rot_from + drot * t;
            let (sin, cos) = rot.sin_cos();
            Self {
                a: cos * sx,
                b: sin * sx,
                c: -sin * sy,
                d: cos * sy,
                tx,
                ty,
            }
        } else {
            Self::lerp(from, to, t)
        }
    }

    pub fn compose(
        tx: f32,
        ty: f32,
        sx: f32,
        sy: f32,
        rotate_rad: f32,
        skew_x_rad: f32,
        skew_y_rad: f32,
    ) -> Self {
        let cos = rotate_rad.cos();
        let sin = rotate_rad.sin();
        let tan_x = skew_x_rad.tan();
        let tan_y = skew_y_rad.tan();
        // R * Skew * Scale
        let m00 = (cos - sin * tan_y) * sx;
        let m10 = (sin + cos * tan_y) * sx;
        let m01 = (cos * tan_x - sin) * sy;
        let m11 = (sin * tan_x + cos) * sy;
        Self {
            a: m00,
            b: m10,
            c: m01,
            d: m11,
            tx,
            ty,
        }
    }
}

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
    pub fn is_visible(&self) -> bool {
        (self.opacity > 0.0 && (self.color_argb >> 24) != 0 && (self.radius > 0.0 || self.offset_x != 0.0 || self.offset_y != 0.0))
            || self.elevation > 0.0
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct GradientSpec {
    pub angle_deg: f32,
    pub stop_count: u8,
    pub colors: [u32; 4],
    pub stops: [f32; 4],
}

impl GradientSpec {
    pub fn is_active(&self) -> bool {
        self.stop_count >= 2
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StyleComputed {
    // Layout
    pub display: u8,
    pub box_sizing: u8,
    pub width: Dim,
    pub height: Dim,
    pub min_width: Dim,
    pub max_width: Dim,
    pub min_height: Dim,
    pub max_height: Dim,
    pub aspect_ratio: Option<f32>,
    pub flex: Option<f32>,
    pub flex_grow: Option<f32>,
    pub flex_shrink: Option<f32>,
    pub flex_basis: Dim,
    pub flex_direction: u8,
    pub flex_wrap: u8,
    pub align_items: u8,
    pub align_self: u8,
    pub align_content: u8,
    pub justify_content: u8,
    pub justify_items: u8,
    pub justify_self: u8,
    pub gap: Option<f32>,
    pub row_gap: Option<f32>,
    pub column_gap: Option<f32>,
    pub order: i32,
    pub padding_top: Dim,
    pub padding_right: Dim,
    pub padding_bottom: Dim,
    pub padding_left: Dim,
    pub margin_top: Dim,
    pub margin_right: Dim,
    pub margin_bottom: Dim,
    pub margin_left: Dim,
    pub position: u8,
    pub top: Dim,
    pub right: Dim,
    pub bottom: Dim,
    pub left: Dim,
    pub z_index: i32,
    pub overflow_x: u8,
    pub overflow_y: u8,
    pub grid_columns: u16,
    pub grid_rows: u16,
    pub grid_col_start: i16,
    pub grid_col_end: i16,
    pub grid_row_start: i16,
    pub grid_row_end: i16,
    pub grid_auto_flow: u8,

    // Visual
    pub background_color: u32,
    pub gradient: GradientSpec,
    /// `background-clip`: 0 border-box, 1 padding-box (the lint rejects the others).
    pub background_clip: u8,
    pub opacity: f32,
    pub border_radius_tl: f32,
    pub border_radius_tr: f32,
    pub border_radius_br: f32,
    pub border_radius_bl: f32,
    pub border_curve: u8, // 0=circular, 1=continuous
    pub border_width_top: f32,
    pub border_width_right: f32,
    pub border_width_bottom: f32,
    pub border_width_left: f32,
    pub border_color_top: u32,
    pub border_color_right: u32,
    pub border_color_bottom: u32,
    pub border_color_left: u32,
    pub border_style: u8,
    pub border_is_ring: bool,
    pub ring_width: f32,
    pub ring_color: u32,
    pub clip_path_empty: bool,
    pub outline_width: f32,
    pub outline_color: u32,
    pub outline_offset: f32,
    pub shadow: ShadowSpec,
    pub filter_blur: f32,
    pub backdrop_blur: f32,
    /// `appearance` computes to `auto` (the platform look of a form control).
    pub appearance_auto: bool,
    /// `field-sizing: content`: size `<textarea>` / `<input>` to their value or placeholder.
    pub field_sizing_content: bool,
    pub object_fit: u8,
    pub object_pos_x_pct: f32,
    pub object_pos_x_px: f32,
    pub object_pos_y_pct: f32,
    pub object_pos_y_px: f32,
    pub touch_action: u8,

    // Transforms
    pub transform: Transform2D,
    pub has_transform: bool,
    /// `transform-origin` as `percent% + px` of the border box on each axis (resolved with the
    /// laid-out frame: [`StyleComputed::transform_origin_pct`]).
    pub transform_origin_x: f32,
    pub transform_origin_y: f32,
    pub transform_origin_px_x: f32,
    pub transform_origin_px_y: f32,

    // Inherited & non-inherited text
    pub inherited: InheritedStyle,
    pub text_decoration: u8,
    pub text_overflow: u8,
    pub number_of_lines: u8,

    // Chart / List hints
    pub line_color: u32,
    pub list_item_count: u32,
    pub list_item_height: f32,
    pub list_horizontal: bool,
    pub list_flags: u32,
}

impl StyleComputed {
    pub fn resolve(
        tag: Tag,
        spec: &StyleSpecified,
        parent_inherited: InheritedStyle,
        viewport_w: f32,
        viewport_h: f32,
        root_font_size: f32,
    ) -> Self {
        let defs = tag.defaults();

        let num_px = |k: StyleKey, font_size: f32| -> Option<f32> {
            spec.get(k).and_then(|e| match e.unit {
                UNIT_POINT => Some(e.value as f32),
                UNIT_EM => Some((e.value as f32) * font_size),
                UNIT_REM => Some((e.value as f32) * root_font_size),
                UNIT_VW => Some((e.value as f32) * viewport_w * 0.01),
                UNIT_VH => Some((e.value as f32) * viewport_h * 0.01),
                _ => None,
            })
        };
        let angle_rad = |k: StyleKey| -> f32 {
            match spec.get(k) {
                Some(e) if e.unit == UNIT_RAD => e.value as f32,
                Some(e) if e.unit == UNIT_DEG || e.unit == UNIT_POINT => (e.value as f32).to_radians(),
                _ => 0.0,
            }
        };
        let u8_val = |k: StyleKey, def: u8| -> u8 {
            spec.get(k).map(|e| e.value as u8).unwrap_or(def)
        };
        let color_val = |k: StyleKey, current: u32, def: u32| -> u32 {
            spec.get(k).map(|e| if e.unit == UNIT_AUTO { current } else { e.value as u32 }).unwrap_or(def)
        };

        let root_scale = root_font_size / 16.0;
        let font_size = num_px(StyleKey::FontSize, parent_inherited.font_size)
            .or_else(|| {
                if tag == Tag::Small {
                    Some(parent_inherited.font_size * (13.333 / 16.0))
                } else {
                    defs.font_size.map(|sz| sz * root_scale)
                }
            })
            .unwrap_or(parent_inherited.font_size);

        let ctx = ResolveCtx {
            viewport_w,
            viewport_h,
            root_font_size,
            font_size,
        };

        let inherited = InheritedStyle {
            direction: u8_val(StyleKey::Direction, parent_inherited.direction),
            color: color_val(StyleKey::Color, parent_inherited.color, parent_inherited.color),
            font_size,
            font_weight: num_px(StyleKey::FontWeight, font_size)
                .map(|v| v as u16)
                .or(defs.font_weight)
                .unwrap_or(parent_inherited.font_weight),
            font_style: u8_val(
                StyleKey::FontStyle,
                if defs.font_style_italic { 1 } else { parent_inherited.font_style },
            ),
            line_height: num_px(StyleKey::LineHeight, font_size).unwrap_or(parent_inherited.line_height),
            letter_spacing: num_px(StyleKey::LetterSpacing, font_size)
                .unwrap_or(parent_inherited.letter_spacing),
            text_align: u8_val(StyleKey::TextAlign, parent_inherited.text_align),
            text_transform: u8_val(StyleKey::TextTransform, parent_inherited.text_transform),
            white_space: u8_val(StyleKey::WhiteSpace, parent_inherited.white_space),
            word_break: u8_val(StyleKey::WordBreak, parent_inherited.word_break),
            overflow_wrap: u8_val(StyleKey::OverflowWrap, parent_inherited.overflow_wrap),
            visibility: u8_val(StyleKey::Visibility, parent_inherited.visibility),
            pointer_events: u8_val(StyleKey::PointerEvents, parent_inherited.pointer_events),
            cursor: u8_val(StyleKey::Cursor, parent_inherited.cursor),
            user_select: u8_val(StyleKey::UserSelect, parent_inherited.user_select),
            tab_size: parent_inherited.tab_size,
            text_wrap: parent_inherited.text_wrap,
            font_variant_numeric: parent_inherited.font_variant_numeric,
            underline_offset_bits: parent_inherited.underline_offset_bits,
        };

        let radius_px = |k: StyleKey, font_size: f32| -> Option<f32> {
            spec.get(k).and_then(|e| match e.unit {
                UNIT_POINT => Some((e.value as f32).max(0.0)),
                UNIT_PERCENT => {
                    let p = e.value as f32;
                    if p >= 50.0 {
                        Some(9999.0)
                    } else {
                        Some(p.max(0.0))
                    }
                }
                UNIT_EM => Some(((e.value as f32) * font_size).max(0.0)),
                UNIT_REM => Some(((e.value as f32) * root_font_size).max(0.0)),
                UNIT_VW => Some(((e.value as f32) * viewport_w * 0.01).max(0.0)),
                UNIT_VH => Some(((e.value as f32) * viewport_h * 0.01).max(0.0)),
                _ => None,
            })
        };
        let base_r = radius_px(StyleKey::BorderRadius, font_size).unwrap_or(0.0);
        let base_bw = num_px(StyleKey::BorderWidth, font_size).unwrap_or(0.0);
        let base_bc = color_val(StyleKey::BorderColor, inherited.color, 0x00000000);

        let default_ov = if tag.is_scroll_or_list() { 2 } else { 0 };
        let base_ov = u8_val(StyleKey::Overflow, default_ov);
        let ov_x = u8_val(StyleKey::OverflowX, base_ov);
        let ov_y = u8_val(StyleKey::OverflowY, base_ov);

        let tx = num_px(StyleKey::TranslateX, font_size).unwrap_or(0.0);
        let ty = num_px(StyleKey::TranslateY, font_size).unwrap_or(0.0);
        let sx = num_px(StyleKey::ScaleX, font_size).unwrap_or(1.0);
        let sy = num_px(StyleKey::ScaleY, font_size).unwrap_or(1.0);
        let rot = angle_rad(StyleKey::Rotate);
        let skx = angle_rad(StyleKey::SkewX);
        let sky = angle_rad(StyleKey::SkewY);

        let has_inline_transform = spec.get(StyleKey::TranslateX).is_some()
            || spec.get(StyleKey::TranslateY).is_some()
            || spec.get(StyleKey::ScaleX).is_some()
            || spec.get(StyleKey::ScaleY).is_some()
            || spec.get(StyleKey::Rotate).is_some()
            || spec.get(StyleKey::SkewX).is_some()
            || spec.get(StyleKey::SkewY).is_some();
        let transform = if tx == 0.0 && ty == 0.0 && sx == 1.0 && sy == 1.0 && rot == 0.0 && skx == 0.0 && sky == 0.0 {
            Transform2D::IDENTITY
        } else {
            Transform2D::compose(tx, ty, sx, sy, rot, skx, sky)
        };

        let elevation = num_px(StyleKey::Elevation, font_size).unwrap_or(0.0);
        let shadow_color = color_val(StyleKey::ShadowColor, inherited.color, if elevation > 0.0 { 0xff000000 } else { 0x00000000 });
        let shadow = ShadowSpec {
            color_argb: shadow_color,
            offset_x: num_px(StyleKey::ShadowOffsetX, font_size).unwrap_or(0.0),
            offset_y: num_px(StyleKey::ShadowOffsetY, font_size)
                .unwrap_or(if elevation > 0.0 { elevation * 0.5 } else { 0.0 }),
            radius: num_px(StyleKey::ShadowRadius, font_size)
                .unwrap_or(if elevation > 0.0 { elevation } else { 0.0 }),
            opacity: num_px(StyleKey::ShadowOpacity, font_size)
                .unwrap_or(if elevation > 0.0 { 0.2 } else { 0.0 }),
            elevation,
        };

        let button_intrinsic_center = tag == Tag::Button
            && match spec.get(StyleKey::Display).map(|e| e.value as u8) {
                Some(d) => matches!(d, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK),
                None => true,
            };
        let default_align_items = if tag == Tag::Button && !button_intrinsic_center {
            0
        } else {
            defs.align_items
        };
        let default_justify_content = if tag == Tag::Button && !button_intrinsic_center {
            0
        } else {
            defs.justify_content
        };

        StyleComputed {
            display: u8_val(StyleKey::Display, defs.display),
            box_sizing: u8_val(StyleKey::BoxSizing, defs.box_sizing),
            width: Dim::from_entry(spec.get(StyleKey::Width), Dim::Auto, ctx),
            height: Dim::from_entry(spec.get(StyleKey::Height), Dim::Auto, ctx),
            min_width: Dim::from_entry(spec.get(StyleKey::MinWidth), Dim::Auto, ctx),
            max_width: Dim::from_entry(spec.get(StyleKey::MaxWidth), Dim::Auto, ctx),
            min_height: Dim::from_entry(spec.get(StyleKey::MinHeight), Dim::Auto, ctx),
            max_height: Dim::from_entry(spec.get(StyleKey::MaxHeight), Dim::Auto, ctx),
            aspect_ratio: num_px(StyleKey::AspectRatio, font_size),
            flex: num_px(StyleKey::Flex, font_size),
            flex_grow: num_px(StyleKey::FlexGrow, font_size),
            flex_shrink: num_px(StyleKey::FlexShrink, font_size),
            flex_basis: Dim::from_entry(spec.get(StyleKey::FlexBasis), Dim::Auto, ctx),
            flex_direction: u8_val(StyleKey::FlexDirection, defs.flex_direction),
            flex_wrap: u8_val(StyleKey::FlexWrap, 0),
            align_items: u8_val(StyleKey::AlignItems, default_align_items),
            align_self: u8_val(StyleKey::AlignSelf, 0),
            align_content: u8_val(StyleKey::AlignContent, 0),
            justify_content: u8_val(StyleKey::JustifyContent, default_justify_content),
            justify_items: u8_val(StyleKey::JustifyItems, 0),
            justify_self: u8_val(StyleKey::JustifySelf, 0),
            gap: num_px(StyleKey::Gap, font_size),
            row_gap: num_px(StyleKey::RowGap, font_size),
            column_gap: num_px(StyleKey::ColumnGap, font_size),
            order: num_px(StyleKey::Order, font_size).map(|v| v as i32).unwrap_or(0),
            padding_top: Dim::from_entry(spec.get(StyleKey::PaddingTop), Dim::Point(0.0), ctx),
            padding_right: Dim::from_entry(spec.get(StyleKey::PaddingRight), Dim::Point(0.0), ctx),
            padding_bottom: Dim::from_entry(spec.get(StyleKey::PaddingBottom), Dim::Point(0.0), ctx),
            padding_left: Dim::from_entry(
                spec.get(StyleKey::PaddingLeft),
                Dim::Point(defs.padding_left),
                ctx,
            ),
            margin_top: Dim::from_entry(
                spec.get(StyleKey::MarginTop),
                Dim::Point(defs.margin_top * root_scale),
                ctx,
            ),
            margin_right: Dim::from_entry(spec.get(StyleKey::MarginRight), Dim::Point(0.0), ctx),
            margin_bottom: Dim::from_entry(
                spec.get(StyleKey::MarginBottom),
                Dim::Point(defs.margin_bottom * root_scale),
                ctx,
            ),
            margin_left: Dim::from_entry(spec.get(StyleKey::MarginLeft), Dim::Point(0.0), ctx),
            position: u8_val(
                StyleKey::Position,
                if tag.is_rn_primitive() {
                    crate::sticky::POSITION_RELATIVE
                } else {
                    crate::sticky::POSITION_STATIC
                },
            ),
            top: Dim::from_entry(spec.get(StyleKey::Top), Dim::Auto, ctx),
            right: Dim::from_entry(spec.get(StyleKey::Right), Dim::Auto, ctx),
            bottom: Dim::from_entry(spec.get(StyleKey::Bottom), Dim::Auto, ctx),
            left: Dim::from_entry(spec.get(StyleKey::Left), Dim::Auto, ctx),
            z_index: num_px(StyleKey::ZIndex, font_size).map(|v| v as i32).unwrap_or(0),
            overflow_x: ov_x,
            overflow_y: ov_y,
            grid_columns: num_px(StyleKey::GridColumns, font_size).map(|v| v.max(0.0) as u16).unwrap_or(0),
            grid_rows: num_px(StyleKey::GridRows, font_size).map(|v| v.max(0.0) as u16).unwrap_or(0),
            grid_col_start: num_px(StyleKey::GridColumnStart, font_size).map(|v| v as i16).unwrap_or(0),
            grid_col_end: num_px(StyleKey::GridColumnEnd, font_size).map(|v| v as i16).unwrap_or(0),
            grid_row_start: num_px(StyleKey::GridRowStart, font_size).map(|v| v as i16).unwrap_or(0),
            grid_row_end: num_px(StyleKey::GridRowEnd, font_size).map(|v| v as i16).unwrap_or(0),
            grid_auto_flow: u8_val(StyleKey::GridAutoFlow, 0),
            background_color: color_val(StyleKey::BackgroundColor, inherited.color, 0x00000000),
            gradient: GradientSpec::default(),
            background_clip: 0,
            opacity: spec.get(StyleKey::Opacity).and_then(|e| match e.unit { UNIT_POINT => Some(e.value as f32), UNIT_PERCENT => Some(e.value as f32 * 0.01), _ => None }).filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0)).unwrap_or(1.0),
            border_radius_tl: radius_px(StyleKey::BorderTopLeftRadius, font_size).unwrap_or(base_r),
            border_radius_tr: radius_px(StyleKey::BorderTopRightRadius, font_size).unwrap_or(base_r),
            border_radius_br: radius_px(StyleKey::BorderBottomRightRadius, font_size).unwrap_or(base_r),
            border_radius_bl: radius_px(StyleKey::BorderBottomLeftRadius, font_size).unwrap_or(base_r),
            border_curve: u8_val(StyleKey::BorderCurve, 0),
            border_width_top: num_px(StyleKey::BorderTopWidth, font_size).unwrap_or(base_bw),
            border_width_right: num_px(StyleKey::BorderRightWidth, font_size).unwrap_or(base_bw),
            border_width_bottom: num_px(StyleKey::BorderBottomWidth, font_size).unwrap_or(base_bw),
            border_width_left: num_px(StyleKey::BorderLeftWidth, font_size).unwrap_or(base_bw),
            border_color_top: color_val(StyleKey::BorderTopColor, inherited.color, base_bc),
            border_color_right: color_val(StyleKey::BorderRightColor, inherited.color, base_bc),
            border_color_bottom: color_val(StyleKey::BorderBottomColor, inherited.color, base_bc),
            border_color_left: color_val(StyleKey::BorderLeftColor, inherited.color, base_bc),
            border_style: u8_val(StyleKey::BorderStyle, 0),
            border_is_ring: false,
            ring_width: 0.0,
            ring_color: 0,
            clip_path_empty: false,
            outline_width: num_px(StyleKey::OutlineWidth, font_size).unwrap_or(0.0),
            outline_color: color_val(StyleKey::OutlineColor, inherited.color, 0x00000000),
            outline_offset: num_px(StyleKey::OutlineOffset, font_size).unwrap_or(0.0),
            shadow,
            filter_blur: num_px(StyleKey::FilterBlur, font_size).unwrap_or(0.0),
            backdrop_blur: num_px(StyleKey::BackdropBlur, font_size).unwrap_or(0.0),
            appearance_auto: true,
            field_sizing_content: false,
            object_fit: u8_val(StyleKey::ObjectFit, if tag == Tag::Img { 2 } else { 0 }),
            object_pos_x_pct: 0.5,
            object_pos_x_px: 0.0,
            object_pos_y_pct: 0.5,
            object_pos_y_px: 0.0,
            touch_action: 0,
            transform,
            has_transform: has_inline_transform || !transform.is_identity(),
            transform_origin_x: num_px(StyleKey::TransformOriginX, font_size).unwrap_or(50.0),
            transform_origin_y: num_px(StyleKey::TransformOriginY, font_size).unwrap_or(50.0),
            transform_origin_px_x: 0.0,
            transform_origin_px_y: 0.0,
            inherited,
            text_decoration: u8_val(StyleKey::TextDecoration, defs.text_decoration),
            text_overflow: u8_val(StyleKey::TextOverflow, 0),
            number_of_lines: num_px(StyleKey::NumberOfLines, font_size)
                .map(|v| v.max(0.0) as u8)
                .unwrap_or(0),
            line_color: color_val(StyleKey::LineColor, inherited.color, 0xff16a34a),
            list_item_count: num_px(StyleKey::ListItemCount, font_size)
                .map(|v| v.max(0.0) as u32)
                .unwrap_or(0),
            list_item_height: num_px(StyleKey::ListItemHeight, font_size).unwrap_or(0.0),
            list_horizontal: u8_val(StyleKey::ListHorizontal, 0) != 0,
            list_flags: num_px(StyleKey::ListFlags, font_size)
                .map(|v| v.max(0.0) as u32)
                .unwrap_or(0),
        }
    }

    pub fn uniform_border_radius(&self) -> f32 {
        self.border_radius_tl
    }

    pub fn uniform_border_width(&self) -> f32 {
        self.border_width_top
            .max(self.border_width_right)
            .max(self.border_width_bottom)
            .max(self.border_width_left)
    }

    pub fn active_border_color(&self) -> u32 {
        if self.border_width_top > 0.0 && ((self.border_color_top >> 24) & 0xFF) != 0 {
            self.border_color_top
        } else if self.border_width_bottom > 0.0 && ((self.border_color_bottom >> 24) & 0xFF) != 0 {
            self.border_color_bottom
        } else if self.border_width_left > 0.0 && ((self.border_color_left >> 24) & 0xFF) != 0 {
            self.border_color_left
        } else if self.border_width_right > 0.0 && ((self.border_color_right >> 24) & 0xFF) != 0 {
            self.border_color_right
        } else {
            self.border_color_top
        }
    }

    /// 4-bit mask of active border edges: bit 0=top, 1=right, 2=bottom, 3=left.
    pub fn border_sides_mask(&self) -> u8 {
        let mut mask = 0u8;
        if self.border_width_top > 0.0 {
            mask |= 1;
        }
        if self.border_width_right > 0.0 {
            mask |= 2;
        }
        if self.border_width_bottom > 0.0 {
            mask |= 4;
        }
        if self.border_width_left > 0.0 {
            mask |= 8;
        }
        mask
    }

    /// Handler bits representing computed CSS `touch-action`.
    pub fn touch_action_handler_bits(&self) -> u32 {
        match self.touch_action {
            1 => HANDLER_TOUCH_ACTION_NONE,
            2 => HANDLER_TOUCH_ACTION_PAN_X,
            3 => HANDLER_TOUCH_ACTION_PAN_Y,
            4 | 5 => HANDLER_TOUCH_ACTION_PAN_X | HANDLER_TOUCH_ACTION_PAN_Y,
            _ => 0,
        }
    }

    pub fn is_hidden(&self) -> bool {
        self.display == crate::tags::DISPLAY_NONE || self.inherited.visibility == 1
    }

    /// True when CSS `transform` (even `translateX(0px)`), `filter: blur(...)`, or `backdrop-filter: blur(...)`
    /// causes this element to establish a containing block for `position: fixed` descendants.
    pub fn establishes_fixed_cb(&self) -> bool {
        self.has_transform
            || !self.transform.is_identity()
            || self.filter_blur > 0.0
            || self.backdrop_blur > 0.0
    }

    /// True when any layout-relevant field differs from `other` (excluding pure visual/paint props).
    pub fn layout_differs(&self, other: &Self) -> bool {
        self.display != other.display
            || self.box_sizing != other.box_sizing
            || self.width != other.width
            || self.height != other.height
            || self.min_width != other.min_width
            || self.max_width != other.max_width
            || self.min_height != other.min_height
            || self.max_height != other.max_height
            || self.aspect_ratio != other.aspect_ratio
            || self.flex != other.flex
            || self.flex_grow != other.flex_grow
            || self.flex_shrink != other.flex_shrink
            || self.flex_basis != other.flex_basis
            || self.flex_direction != other.flex_direction
            || self.flex_wrap != other.flex_wrap
            || self.align_items != other.align_items
            || self.align_self != other.align_self
            || self.align_content != other.align_content
            || self.justify_content != other.justify_content
            || self.justify_items != other.justify_items
            || self.justify_self != other.justify_self
            || self.gap != other.gap
            || self.row_gap != other.row_gap
            || self.column_gap != other.column_gap
            || self.order != other.order
            || self.padding_top != other.padding_top
            || self.padding_right != other.padding_right
            || self.padding_bottom != other.padding_bottom
            || self.padding_left != other.padding_left
            || self.margin_top != other.margin_top
            || self.margin_right != other.margin_right
            || self.margin_bottom != other.margin_bottom
            || self.margin_left != other.margin_left
            || self.border_width_top != other.border_width_top
            || self.border_width_right != other.border_width_right
            || self.border_width_bottom != other.border_width_bottom
            || self.border_width_left != other.border_width_left
            || self.border_is_ring != other.border_is_ring
            || self.position != other.position
            || self.top != other.top
            || self.right != other.right
            || self.bottom != other.bottom
            || self.left != other.left
            || self.overflow_x != other.overflow_x
            || self.overflow_y != other.overflow_y
            || self.grid_columns != other.grid_columns
            || self.grid_rows != other.grid_rows
            || self.grid_col_start != other.grid_col_start
            || self.grid_col_end != other.grid_col_end
            || self.grid_row_start != other.grid_row_start
            || self.grid_row_end != other.grid_row_end
            || self.grid_auto_flow != other.grid_auto_flow
            || self.inherited.direction != other.inherited.direction
            || self.number_of_lines != other.number_of_lines || self.text_overflow != other.text_overflow || self.establishes_fixed_cb() != other.establishes_fixed_cb()
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Frame {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AppliedVisual {
    pub bg_argb: u32,
    pub radius_tl: f32,
    pub radius_tr: f32,
    pub radius_br: f32,
    pub radius_bl: f32,
    pub border_curve: u8,
    pub border_width: f32,
    pub border_argb: u32,
    pub opacity: f32,
    pub shadow: ShadowSpec,
    pub overflow_clip: bool,
    pub z_index: i32,
    pub gradient: GradientSpec,
    pub border_style: u8,
    pub filter_blur: f32,
    /// `background-clip`: 0 border-box, 1 padding-box. With padding-box the background color and
    /// gradient are painted inside the border: inset by `border_widths`, each inner corner an
    /// ellipse whose horizontal radius is the outer radius less the left / right border and whose
    /// vertical radius is it less the top / bottom border (at least 0).
    pub background_clip: u8,
    /// The border width of each side (top, right, bottom, left); `border_width` is the widest.
    pub border_widths: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AppliedTextMeta {
    pub argb: u32,
    pub font_size: f32,
    pub weight: u16,
    pub italic: u8,
    pub max_lines: u8,
    pub text_align: u8,
    pub text_decoration: u8,
    pub text_overflow: u8,
    pub direction: u8,
    pub text_transform: u8,
    pub line_height: f32,
    pub letter_spacing: f32,
    pub inset_top: f32,
    pub inset_right: f32,
    pub inset_bottom: f32,
    pub inset_left: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AppliedImageSpec {
    pub object_fit: u8,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
    pub inset_top: f32,
    pub inset_right: f32,
    pub inset_bottom: f32,
    pub inset_left: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AppliedBgImageSpec {
    pub size_mode: u8,
    pub repeat_mode: u8,
    pub width_auto: u8,
    pub height_auto: u8,
    pub width_pct: f32,
    pub width_px: f32,
    pub height_pct: f32,
    pub height_px: f32,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
}

#[derive(Debug, Clone, Default)]
pub struct Applied {
    pub view_kind: Option<u32>,
    pub frame: Option<Frame>,
    pub snapped_frame: Option<Frame>,
    pub visual: Option<AppliedVisual>,
    pub transform: Option<Transform2D>,
    pub text_meta: Option<AppliedTextMeta>,
    pub text_applied: bool,
    pub image_spec: Option<(String, AppliedImageSpec)>,
    pub custom_floats_applied: bool,
    pub custom_payload_applied: bool,
    pub chart_color: Option<u32>,
    pub payload_arg: Option<u32>,
    pub list_config: Option<(u32, f32, bool, u32)>,
    pub handlers: Option<u32>,
    pub sticky: Option<crate::sticky::StickyConstraint>,
    pub has_lift_candidate: bool,
    pub snapped_origin: (f32, f32),
    pub lifted: Option<(*mut crate::node::Node, (f32, f32))>,
    pub a11y: Option<crate::a11y::AppliedA11y>,
    pub background_image: Option<(String, AppliedBgImageSpec)>,
}

impl StyleComputed {
    /// The transform origin as percentages of a `w` x `h` border box (what hosts apply): the
    /// percentage part plus the length part over the box size (a 0-sized box keeps the percentage).
    pub fn transform_origin_pct(&self, w: f32, h: f32) -> (f32, f32) {
        let axis = |pct: f32, px: f32, size: f32| if px != 0.0 && size > 0.0 { pct + px / size * 100.0 } else { pct };
        (axis(self.transform_origin_x, self.transform_origin_px_x, w), axis(self.transform_origin_y, self.transform_origin_px_y, h))
    }
}
