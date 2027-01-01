//! Field-by-field binary encoding and decoding of `ComputedStyle`.

use std::sync::{Arc, OnceLock};

use crate::computed::ComputedStyle;
use crate::json::Json;
use crate::motion::TransformOp;
use crate::types::*;

use super::StyleBinaryError;
use super::codec::{StyleBinaryReader, StyleBinaryWriter};
use super::json_codec::{
    animation_from, animation_json, gradient_from, gradient_json, transform_from, transform_json, transition_from,
    transition_json,
};

fn initial() -> &'static ComputedStyle {
    static INITIAL: OnceLock<ComputedStyle> = OnceLock::new();
    INITIAL.get_or_init(ComputedStyle::default)
}

pub(super) fn encode_computed(style: &ComputedStyle, w: &mut StyleBinaryWriter) {
    let d = initial();
    macro_rules! put {
        ($id:expr, $($field:ident).+, |$w:ident, $v:ident| $body:expr) => {
            if style.$($field).+ != d.$($field).+ {
                w.u8($id);
                let $w = &mut *w;
                let $v = &style.$($field).+;
                $body;
            }
        };
    }
    put!(1, display, |w, v| w.string(v.as_str()));
    put!(2, position, |w, v| w.string(v.as_str()));
    put!(3, top, |w, v| w.length(v));
    put!(4, right, |w, v| w.length(v));
    put!(5, bottom, |w, v| w.length(v));
    put!(6, left, |w, v| w.length(v));
    put!(7, z_index, |w, v| w.optional(v, |w, x| w.int(*x)));
    put!(8, box_sizing, |w, v| w.string(v.as_str()));
    put!(9, width, |w, v| w.length(v));
    put!(10, height, |w, v| w.length(v));
    put!(11, min_width, |w, v| w.length(v));
    put!(12, min_height, |w, v| w.length(v));
    put!(13, max_width, |w, v| w.length(v));
    put!(14, max_height, |w, v| w.length(v));
    put!(15, margin, |w, v| w.edges(v, |w, x| w.length(x)));
    put!(16, padding, |w, v| w.edges(v, |w, x| w.length(x)));
    put!(17, border_width, |w, v| w.edges(v, |w, x| w.f64(*x)));
    put!(18, border_color, |w, v| w.edges(v, |w, x| w.rgba(x)));
    put!(19, border_style, |w, v| w.edges(v, |w, x| w.string(x)));
    put!(20, border_radius, |w, v| w.corners(v, |w, x| w.length(x)));
    put!(21, border_radius_vertical, |w, v| w.corners(v, |w, x| w.length(x)));
    put!(22, overflow_x, |w, v| w.string(v.as_str()));
    put!(23, overflow_y, |w, v| w.string(v.as_str()));
    put!(24, background_color, |w, v| w.optional(v, |w, x| w.rgba(x)));
    put!(25, bg.background_image, |w, v| w.optional(v, |w, x| w.string(x)));
    put!(26, color, |w, v| w.rgba(v));
    put!(27, opacity, |w, v| w.f64(*v));
    put!(28, visibility, |w, v| w.string(v.as_str()));
    put!(29, color_scheme, |w, v| w.u8(if *v == ColorScheme::Dark { 1 } else { 0 }));
    put!(30, font_family, |w, v| {
        w.u32(v.len() as u32);
        for s in v.iter() {
            w.string(s);
        }
    });
    put!(31, font_size, |w, v| w.f64(*v));
    put!(32, font_weight, |w, v| w.int(*v));
    put!(33, italic, |w, v| w.bool(*v));
    put!(34, line_height, |w, v| match *v {
        CssLineHeight::Normal => w.u8(0),
        CssLineHeight::Px(x) => {
            w.u8(1);
            w.f64(x);
        }
        CssLineHeight::Factor(x) => {
            w.u8(2);
            w.f64(x);
        }
    });
    put!(35, letter_spacing, |w, v| w.f64(*v));
    put!(36, text_align, |w, v| w.string(v.as_str()));
    put!(37, text_decoration_underline, |w, v| w.bool(*v));
    put!(38, text_decoration_line_through, |w, v| w.bool(*v));
    put!(39, text_decoration_overline, |w, v| w.bool(*v));
    put!(40, underline_in_effect, |w, v| w.bool(*v));
    put!(41, line_through_in_effect, |w, v| w.bool(*v));
    put!(42, text_transform, |w, v| w.string(v.as_str()));
    put!(43, white_space, |w, v| w.string(v.as_str()));
    put!(44, list_style_type, |w, v| w.string(v));
    put!(45, cursor, |w, v| w.string(v));
    put!(46, flex_direction, |w, v| w.string(v.as_str()));
    put!(47, flex_wrap, |w, v| w.string(v.as_str()));
    put!(48, justify_content, |w, v| w.string(v.as_str()));
    put!(49, align_items, |w, v| w.string(v.as_str()));
    put!(50, align_self, |w, v| w.string(v.as_str()));
    put!(51, align_content, |w, v| w.string(v.as_str()));
    put!(52, justify_items, |w, v| w.string(v.as_str()));
    put!(53, justify_self, |w, v| w.string(v.as_str()));
    put!(54, flex_grow, |w, v| w.f64(*v));
    put!(55, flex_shrink, |w, v| w.f64(*v));
    put!(56, flex_basis, |w, v| match v {
        CssFlexBasis::Content => w.u8(0),
        CssFlexBasis::Length(l) => {
            w.u8(1);
            w.length(l);
        }
    });
    put!(57, order, |w, v| w.int(*v));
    put!(58, row_gap, |w, v| w.length(v));
    put!(59, column_gap, |w, v| w.length(v));
    put!(60, grid.grid_template_columns, |w, v| w.tracks(v));
    put!(61, grid.grid_template_rows, |w, v| w.tracks(v));
    put!(62, grid.grid_column, |w, v| {
        w.grid_line(&v.start);
        w.grid_line(&v.end);
    });
    put!(63, grid.grid_row, |w, v| {
        w.grid_line(&v.start);
        w.grid_line(&v.end);
    });
    put!(64, svg.fill, |w, v| w.optional(v, |w, x| w.rgba(x)));
    put!(65, svg.stroke, |w, v| w.optional(v, |w, x| w.rgba(x)));
    put!(66, svg.stroke_width, |w, v| w.f64(*v));
    put!(67, svg.fill_opacity, |w, v| w.f64(*v));
    put!(68, svg.stroke_opacity, |w, v| w.f64(*v));
    put!(69, custom_properties, |w, v| w.dictionary(v));
    put!(70, declared, |w, v| w.dictionary(&v.to_map()));
    put!(71, font_size_keyword_factor, |w, v| w.optional(v, |w, x| w.f64(*x)));
    put!(72, appearance, |w, v| w.string(v.as_str()));
    put!(73, native_appearance, |w, v| w.bool(*v));
    // Sorted keys: equal gradients must encode to equal bytes (styles are compared and
    // deduplicated by their encoding).
    put!(74, bg.background_gradient, |w, v| w.optional(v, |w, g| w.json(&gradient_json(g))));
    put!(75, transform, |w, v| w.json(&Json::Arr(v.iter().map(transform_json).collect())));
    put!(76, motion.transitions, |w, v| w.json(&Json::Arr(v.iter().map(transition_json).collect())));
    put!(77, motion.animations, |w, v| w.json(&Json::Arr(v.iter().map(animation_json).collect())));
    put!(78, fx.accent_color, |w, v| w.optional(v, |w, x| w.rgba(x)));
    put!(79, font_synthesis_weight, |w, v| w.bool(*v));
    put!(80, font_synthesis_style, |w, v| w.bool(*v));
    put!(81, vertical_align, |w, v| w.string(v.as_str()));
    put!(82, vertical_align_length, |w, v| w.length(v));
    put!(83, grid.grid_template_areas, |w, v| w.optional(v, |w, x| w.areas(x)));
    put!(84, font_smoothing, |w, v| w.string(v.as_str()));
    put!(85, grid.grid_auto_rows, |w, v| w.tracks(v));
    put!(86, grid.grid_auto_columns, |w, v| w.tracks(v));
    put!(87, grid.grid_auto_flow, |w, v| w.string(v.as_str()));
    put!(88, c1.aspect_ratio, |w, v| w.optional(v, |w, x| {
        w.f64(x.ratio);
        w.bool(x.auto);
    }));
    put!(89, c1.text_overflow, |w, v| w.string(v.as_str()));
    put!(90, c1.line_clamp, |w, v| w.optional(v, |w, x| w.u32(*x)));
    put!(91, c1.box_orient_vertical, |w, v| w.bool(*v));
    put!(92, c1.legacy_box, |w, v| w.bool(*v));
    put!(93, c1.word_break, |w, v| w.string(v.as_str()));
    put!(94, c1.overflow_wrap, |w, v| w.string(v.as_str()));
    put!(95, c1.pointer_events, |w, v| w.string(v.as_str()));
    put!(96, c1.user_select, |w, v| w.string(v.as_str()));
    put!(97, c1.content, |w, v| w.optional(v, |w, items| {
        w.u32(items.len() as u32);
        for i in items.iter() {
            match i {
                ContentItem::Text(t) => {
                    w.u8(0);
                    w.string(t);
                }
                ContentItem::Attr(a) => {
                    w.u8(1);
                    w.string(a);
                }
            }
        }
    }));
    // Paint effects (98-106).
    put!(98, bg.background_radial, |w, v| w.optional(v, |w, g| w.radial(g)));
    put!(99, bg.background_conic, |w, v| w.optional(v, |w, g| {
        w.f64(g.from);
        w.length(&g.center.0);
        w.length(&g.center.1);
        w.stops(&g.stops);
    }));
    put!(100, fx.box_shadow, |w, v| w.shadows(v));
    put!(101, fx.text_shadow, |w, v| w.shadows(v));
    put!(102, fx.outline_style, |w, v| w.string(v.as_str()));
    put!(103, fx.outline_width, |w, v| w.f64(*v));
    put!(104, fx.outline_color, |w, v| w.optional(v, |w, x| w.rgba(x)));
    put!(105, fx.outline_offset, |w, v| w.f64(*v));
    put!(106, fx.filter, |w, v| w.filters(v));
    // Images (fields 107-111).
    put!(107, bg.object_fit, |w, v| w.string(v.as_str()));
    put!(108, bg.object_position, |w, v| {
        w.length(&v.x);
        w.length(&v.y);
    });
    put!(109, bg.background_size, |w, v| match v {
        crate::images::CssBackgroundSize::Cover => w.u8(0),
        crate::images::CssBackgroundSize::Contain => w.u8(1),
        crate::images::CssBackgroundSize::Explicit(a, b) => {
            w.u8(2);
            w.length(a);
            w.length(b);
        }
    });
    put!(110, bg.background_position, |w, v| {
        w.length(&v.x);
        w.length(&v.y);
    });
    put!(111, bg.background_repeat, |w, v| w.u8(u8::from(v.x) | (u8::from(v.y) << 1)));
    put!(112, c1.touch_action, |w, v| w.string(v.as_str()));
    put!(113, motion.individual_transforms, |w, v| {
        let slots = v.prefix();
        let set = [v.translate.is_some(), v.rotate.is_some(), v.scale.is_some()];
        w.json(&Json::Arr((0..3).map(|i| if set[i] { transform_json(&slots[i]) } else { Json::Null }).collect()))
    });
    put!(114, c1.isolation, |w, v| w.string(v.as_str()));
    put!(115, c1.anchors, |w, v| w.string(&v.as_ref().map(|a| a.encode()).unwrap_or_default()));
    put!(116, c1.anchor_name, |w, v| w.strings(v));
    put!(117, c1.position_anchor, |w, v| w.string(v.as_deref().unwrap_or("")));
    put!(118, c1.position_try, |w, v| w.string(&crate::anchor::try_fallbacks_string(v)));
    put!(119, direction, |w, v| w.string(v.as_str()));
    put!(120, unicode_bidi, |w, v| w.string(v.as_str()));
    put!(121, bg.background_clip, |w, v| w.string(v.as_str()));
    put!(122, c1.border_collapse, |w, v| w.string(v.as_str()));
    put!(123, c1.caption_side, |w, v| w.string(v.as_str()));
    put!(124, c1.field_sizing, |w, v| w.string(v.as_str()));
    put!(125, c1.container_type, |w, v| w.string(v.as_str()));
    put!(126, c1.container_name, |w, v| w.string(&v.join(" ")));
    put!(127, c1.scroll_margin, |w, v| w.edges(v, |w, x| w.length(x)));
    put!(128, c1.scroll_padding, |w, v| w.edges(v, |w, x| w.length(x)));
    put!(129, c1.tab_size, |w, v| w.u8(*v));
    put!(130, c1.clip_path_empty, |w, v| w.u8(u8::from(*v)));
    put!(131, c1.text_wrap, |w, v| w.string(v.as_str()));
    put!(132, fx.backdrop_filter, |w, v| w.filters(v));
    put!(133, c1.text_underline_offset, |w, v| w.length(v));
    put!(134, c1.font_variant_numeric, |w, v| w.u8(v.bits()));
    put!(135, bg.mask.image, |w, v| w.optional(v, |w, x| w.string(x)));
    put!(136, bg.mask.gradient, |w, v| w.optional(v, |w, g| w.json(&gradient_json(g))));
    put!(137, bg.mask.radial, |w, v| w.optional(v, |w, g| w.radial(g)));
    put!(138, bg.mask.conic, |w, v| w.optional(v, |w, g| {
        w.f64(g.from);
        w.length(&g.center.0);
        w.length(&g.center.1);
        w.stops(&g.stops);
    }));
    put!(139, bg.mask.size, |w, v| match v {
        crate::images::CssBackgroundSize::Cover => w.u8(0),
        crate::images::CssBackgroundSize::Contain => w.u8(1),
        crate::images::CssBackgroundSize::Explicit(a, b) => {
            w.u8(2);
            w.length(a);
            w.length(b);
        }
    });
    put!(140, bg.mask.position, |w, v| {
        w.length(&v.x);
        w.length(&v.y);
    });
    put!(141, bg.mask.repeat, |w, v| w.u8(u8::from(v.x) | (u8::from(v.y) << 1)));
    put!(142, bg.mask.mode, |w, v| w.string(v.as_str()));
    put!(143, border_width_specified, |w, v| w.edges(v, |w, x| w.f64(*x)));
    // Which layers of field 101 take the color of the text. Without it every layer has its own color.
    put!(144, fx.text_shadow.current, |w, v| {
        w.u32(v.len() as u32);
        for share in v.iter() {
            w.optional(share, |w, x| w.f64(*x));
        }
    });
    w.u8(0xFF);
}

pub(super) fn decode_computed(r: &mut StyleBinaryReader<'_>) -> Result<ComputedStyle, StyleBinaryError> {
    let mut s = ComputedStyle::default();
    loop {
        let id = r.u8()?;
        match id {
            0xFF => return Ok(s),
            1 => s.display = r.raw(CssDisplay::from_keyword)?,
            2 => s.position = r.raw(CssPosition::from_keyword)?,
            3 => s.top = r.length()?,
            4 => s.right = r.length()?,
            5 => s.bottom = r.length()?,
            6 => s.left = r.length()?,
            7 => s.z_index = r.optional(|r| r.int())?,
            8 => s.box_sizing = r.raw(CssBoxSizing::from_keyword)?,
            9 => s.width = r.length()?,
            10 => s.height = r.length()?,
            11 => s.min_width = r.length()?,
            12 => s.min_height = r.length()?,
            13 => s.max_width = r.length()?,
            14 => s.max_height = r.length()?,
            15 => s.margin = r.edges(|r| r.length())?,
            16 => s.padding = r.edges(|r| r.length())?,
            17 => s.border_width = r.edges(|r| r.f64())?,
            18 => s.border_color = r.edges(|r| r.rgba())?,
            19 => s.border_style = r.edges(|r| r.string())?,
            20 => s.border_radius = r.corners(|r| r.length())?,
            21 => s.border_radius_vertical = r.corners(|r| r.length())?,
            22 => s.overflow_x = r.raw(CssOverflow::from_keyword)?,
            23 => s.overflow_y = r.raw(CssOverflow::from_keyword)?,
            24 => s.background_color = r.optional(|r| r.rgba())?,
            25 => crate::rare_set!(s.bg, background_image, r.optional(|r| r.string())?),
            26 => s.color = r.rgba()?,
            27 => s.opacity = r.f64()?,
            28 => s.visibility = r.raw(CssVisibility::from_keyword)?,
            29 => s.color_scheme = if r.u8()? == 1 { ColorScheme::Dark } else { ColorScheme::Light },
            30 => {
                let n = r.u32()? as usize;
                if n > r.remaining() {
                    return Err(StyleBinaryError::Truncated);
                }
                let mut v = Vec::with_capacity(n);
                for _ in 0..n {
                    v.push(r.string()?);
                }
                s.font_family = Arc::new(v);
            }
            31 => s.font_size = r.f64()?,
            32 => s.font_weight = r.int()?,
            33 => s.italic = r.bool()?,
            34 => {
                s.line_height = match r.u8()? {
                    0 => CssLineHeight::Normal,
                    1 => CssLineHeight::Px(r.f64()?),
                    2 => CssLineHeight::Factor(r.f64()?),
                    _ => return Err(StyleBinaryError::BadValue(id)),
                }
            }
            35 => s.letter_spacing = r.f64()?,
            36 => s.text_align = r.raw(CssTextAlign::from_keyword)?,
            37 => s.text_decoration_underline = r.bool()?,
            38 => s.text_decoration_line_through = r.bool()?,
            39 => s.text_decoration_overline = r.bool()?,
            40 => s.underline_in_effect = r.bool()?,
            41 => s.line_through_in_effect = r.bool()?,
            42 => s.text_transform = r.raw(CssTextTransform::from_keyword)?,
            43 => s.white_space = r.raw(CssWhiteSpace::from_keyword)?,
            44 => s.list_style_type = r.string()?,
            45 => s.cursor = r.string()?,
            46 => s.flex_direction = r.raw(CssFlexDirection::from_keyword)?,
            47 => s.flex_wrap = r.raw(CssFlexWrap::from_keyword)?,
            48 => s.justify_content = r.raw(CssAlign::from_keyword)?,
            49 => s.align_items = r.raw(CssAlign::from_keyword)?,
            50 => s.align_self = r.raw(CssAlign::from_keyword)?,
            51 => s.align_content = r.raw(CssAlign::from_keyword)?,
            52 => s.justify_items = r.raw(CssAlign::from_keyword)?,
            53 => s.justify_self = r.raw(CssAlign::from_keyword)?,
            54 => s.flex_grow = r.f64()?,
            55 => s.flex_shrink = r.f64()?,
            56 => s.flex_basis = if r.u8()? == 0 { CssFlexBasis::Content } else { CssFlexBasis::Length(r.length()?) },
            57 => s.order = r.int()?,
            58 => s.row_gap = r.length()?,
            59 => s.column_gap = r.length()?,
            60 => crate::rare_set!(s.grid, grid_template_columns, r.tracks()?),
            61 => crate::rare_set!(s.grid, grid_template_rows, r.tracks()?),
            62 => {
                let start = r.grid_line()?;
                crate::rare_set!(s.grid, grid_column, CssGridPlacement { start, end: r.grid_line()? });
            }
            63 => {
                let start = r.grid_line()?;
                crate::rare_set!(s.grid, grid_row, CssGridPlacement { start, end: r.grid_line()? });
            }
            64 => crate::rare_set!(s.svg, fill, r.optional(|r| r.rgba())?),
            65 => crate::rare_set!(s.svg, stroke, r.optional(|r| r.rgba())?),
            66 => crate::rare_set!(s.svg, stroke_width, r.f64()?),
            67 => crate::rare_set!(s.svg, fill_opacity, r.f64()?),
            68 => crate::rare_set!(s.svg, stroke_opacity, r.f64()?),
            69 => s.custom_properties = Arc::new(r.dictionary()?),
            70 => s.declared = r.dictionary()?.into(),
            71 => s.font_size_keyword_factor = r.optional(|r| r.f64())?,
            72 => s.appearance = r.raw(CssAppearance::from_keyword)?,
            73 => s.native_appearance = r.bool()?,
            74 => crate::rare_set!(s.bg, background_gradient, r.optional(|r| r.json(id, gradient_from))?),
            75 => s.transform = r.json(id, |j| j.as_array()?.iter().map(transform_from).collect())?,
            76 => crate::rare_set!(s.motion, transitions, r.json(id, |j| j.as_array()?.iter().map(transition_from).collect())?),
            77 => crate::rare_set!(s.motion, animations, r.json(id, |j| j.as_array()?.iter().map(animation_from).collect())?),
            78 => crate::rare_set!(s.fx, accent_color, r.optional(|r| r.rgba())?),
            79 => s.font_synthesis_weight = r.bool()?,
            80 => s.font_synthesis_style = r.bool()?,
            81 => s.vertical_align = r.raw(CssVerticalAlign::from_keyword)?,
            82 => s.vertical_align_length = r.length()?,
            83 => crate::rare_set!(s.grid, grid_template_areas, r.optional(|r| r.areas())?.map(Arc::new)),
            84 => s.font_smoothing = r.raw(CssFontSmoothing::from_keyword)?,
            85 => crate::rare_set!(s.grid, grid_auto_rows, r.tracks()?),
            86 => crate::rare_set!(s.grid, grid_auto_columns, r.tracks()?),
            87 => crate::rare_set!(s.grid, grid_auto_flow, r.raw(CssGridAutoFlow::from_keyword)?),
            88 => crate::rare_set!(s.c1, aspect_ratio, r.optional(|r| Ok(CssAspectRatio { ratio: r.f64()?, auto: r.bool()? }))?),
            89 => crate::rare_set!(s.c1, text_overflow, r.raw(CssTextOverflow::from_keyword)?),
            90 => crate::rare_set!(s.c1, line_clamp, r.optional(|r| r.u32())?),
            91 => crate::rare_set!(s.c1, box_orient_vertical, r.bool()?),
            92 => crate::rare_set!(s.c1, legacy_box, r.bool()?),
            93 => crate::rare_set!(s.c1, word_break, r.raw(CssWordBreak::from_keyword)?),
            94 => crate::rare_set!(s.c1, overflow_wrap, r.raw(CssOverflowWrap::from_keyword)?),
            95 => crate::rare_set!(s.c1, pointer_events, r.raw(CssPointerEvents::from_keyword)?),
            96 => crate::rare_set!(s.c1, user_select, r.raw(CssUserSelect::from_keyword)?),
            97 => {
                s.c1.write().content = r.optional(|r| {
                    let n = r.u32()? as usize;
                    let mut items = Vec::with_capacity(n.min(64));
                    for _ in 0..n {
                        let tag = r.u8()?;
                        let v = r.string()?;
                        items.push(match tag {
                            0 => ContentItem::Text(v),
                            1 => ContentItem::Attr(v),
                            _ => return Err(StyleBinaryError::BadValue(97)),
                        });
                    }
                    Ok(Arc::new(items))
                })?
            }
            98 => crate::rare_set!(s.bg, background_radial, r.optional(|r| r.radial())?),
            99 => {
                s.bg.write().background_conic = r.optional(|r| {
                    let from = r.f64()?;
                    let center = (r.length()?, r.length()?);
                    Ok(ConicGradient { from, center, stops: r.stops()? })
                })?
            }
            100 => crate::rare_set!(s.fx, box_shadow, r.shadows()?),
            101 => crate::rare_set!(s.fx, text_shadow, r.shadows()?.into()),
            102 => crate::rare_set!(s.fx, outline_style, r.raw(CssOutlineStyle::from_keyword)?),
            103 => crate::rare_set!(s.fx, outline_width, r.f64()?),
            104 => crate::rare_set!(s.fx, outline_color, r.optional(|r| r.rgba())?),
            105 => crate::rare_set!(s.fx, outline_offset, r.f64()?),
            106 => crate::rare_set!(s.fx, filter, r.filters(106)?),
            107 => crate::rare_set!(s.bg, object_fit, r.raw(crate::images::CssObjectFit::from_keyword)?),
            108 => crate::rare_set!(s.bg, object_position, crate::images::CssImagePosition { x: r.length()?, y: r.length()? }),
            109 => {
                s.bg.write().background_size = match r.u8()? {
                    0 => crate::images::CssBackgroundSize::Cover,
                    1 => crate::images::CssBackgroundSize::Contain,
                    2 => crate::images::CssBackgroundSize::Explicit(r.length()?, r.length()?),
                    _ => return Err(StyleBinaryError::BadValue(109)),
                }
            }
            110 => crate::rare_set!(s.bg, background_position, crate::images::CssImagePosition { x: r.length()?, y: r.length()? }),
            111 => {
                let b = r.u8()?;
                crate::rare_set!(s.bg, background_repeat, crate::images::CssBackgroundRepeat { x: b & 1 != 0, y: b & 2 != 0 });
            }
            112 => crate::rare_set!(s.c1, touch_action, r.raw(CssTouchAction::from_keyword)?),
            113 => {
                // After `transform` (75): the composed list already holds the slots.
                let slots = r.json(id, |j| {
                    let a = j.as_array()?;
                    (a.len() == 3).then_some(())?;
                    a.iter().map(|e| if matches!(e, Json::Null) { Some(None) } else { transform_from(e).map(Some) }).collect::<Option<Vec<_>>>()
                })?;
                let mut ind = crate::motion::IndividualTransforms::default();
                for slot in slots.into_iter().flatten() {
                    match slot {
                        TransformOp::Translate(x, y) => ind.translate = Some((x, y)),
                        TransformOp::Rotate(d) => ind.rotate = Some(d),
                        TransformOp::Scale(x, y) => ind.scale = Some((x, y)),
                    }
                }
                crate::rare_set!(s.motion, individual_transforms, ind);
            }
            114 => crate::rare_set!(s.c1, isolation, r.raw(CssIsolation::from_keyword)?),
            115 => {
                s.c1.write().anchors = r.raw(|t| {
                    if t.is_empty() {
                        Some(None)
                    } else {
                        crate::anchor::AnchorRefs::decode(t).map(|a| Some(Arc::new(a)))
                    }
                })?
            }
            116 => crate::rare_set!(s.c1, anchor_name, Arc::new(r.strings()?)),
            117 => crate::rare_set!(s.c1, position_anchor, Some(r.string()?).filter(|t| !t.is_empty())),
            118 => crate::rare_set!(s.c1, position_try, r.raw(crate::anchor::parse_try_fallbacks)?),
            119 => s.direction = r.raw(CssDirection::from_keyword)?,
            120 => s.unicode_bidi = r.raw(CssUnicodeBidi::from_keyword)?,
            121 => crate::rare_set!(s.bg, background_clip, r.raw(CssBackgroundClip::from_keyword)?),
            122 => crate::rare_set!(s.c1, border_collapse, r.raw(CssBorderCollapse::from_keyword)?),
            123 => crate::rare_set!(s.c1, caption_side, r.raw(CssCaptionSide::from_keyword)?),
            124 => crate::rare_set!(s.c1, field_sizing, r.raw(CssFieldSizing::from_keyword)?),
            125 => crate::rare_set!(s.c1, container_type, r.raw(CssContainerType::from_keyword)?),
            126 => {
                let raw = r.string()?;
                let names: Vec<String> = raw.split_whitespace().map(str::to_owned).collect();
                crate::rare_set!(s.c1, container_name, Arc::new(names));
            }
            127 => crate::rare_set!(s.c1, scroll_margin, r.edges(|r| r.length())?),
            128 => crate::rare_set!(s.c1, scroll_padding, r.edges(|r| r.length())?),
            129 => crate::rare_set!(s.c1, tab_size, r.u8()?),
            130 => crate::rare_set!(s.c1, clip_path_empty, r.u8()? != 0),
            131 => crate::rare_set!(s.c1, text_wrap, r.raw(CssTextWrap::from_keyword)?),
            132 => crate::rare_set!(s.fx, backdrop_filter, r.filters(132)?),
            133 => crate::rare_set!(s.c1, text_underline_offset, r.length()?),
            134 => crate::rare_set!(s.c1, font_variant_numeric, crate::FontVariantNumeric::from_bits(r.u8()?)),
            135 => crate::rare_set!(s.bg, mask.image, r.optional(|r| r.string())?),
            136 => crate::rare_set!(s.bg, mask.gradient, r.optional(|r| r.json(id, gradient_from))?),
            137 => crate::rare_set!(s.bg, mask.radial, r.optional(|r| r.radial())?),
            138 => {
                s.bg.write().mask.conic = r.optional(|r| {
                    let from = r.f64()?;
                    let center = (r.length()?, r.length()?);
                    Ok(ConicGradient { from, center, stops: r.stops()? })
                })?
            }
            139 => {
                s.bg.write().mask.size = match r.u8()? {
                    0 => crate::images::CssBackgroundSize::Cover,
                    1 => crate::images::CssBackgroundSize::Contain,
                    2 => crate::images::CssBackgroundSize::Explicit(r.length()?, r.length()?),
                    _ => return Err(StyleBinaryError::BadValue(139)),
                }
            }
            140 => crate::rare_set!(s.bg, mask.position, crate::images::CssImagePosition { x: r.length()?, y: r.length()? }),
            141 => {
                let b = r.u8()?;
                crate::rare_set!(s.bg, mask.repeat, crate::images::CssBackgroundRepeat { x: b & 1 != 0, y: b & 2 != 0 });
            }
            142 => crate::rare_set!(s.bg, mask.mode, r.raw(crate::mask::CssMaskMode::from_keyword)?),
            143 => s.border_width_specified = r.edges(|r| r.f64())?,
            144 => {
                let layers = s.fx.text_shadow.len();
                if layers == 0 || r.u32()? as usize != layers {
                    return Err(StyleBinaryError::BadValue(144));
                }
                let current = (0..layers).map(|_| r.optional(|r| r.f64())).collect::<Result<_, _>>()?;
                s.fx.write().text_shadow.current = current;
            }
            _ => return Err(StyleBinaryError::UnknownField(id)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::effects::CssFilterOp;

    #[test]
    fn default_style_encodes_as_single_terminator_and_round_trips() {
        let def = ComputedStyle::default();
        let bytes = def.to_binary();
        assert_eq!(bytes, vec![0xFF]);
        assert_eq!(ComputedStyle::from_binary(&bytes), Ok(def));
    }

    #[test]
    fn decode_reports_unknown_field_bad_keyword_and_bad_json() {
        assert_eq!(ComputedStyle::from_binary(&[250, 0xFF]), Err(StyleBinaryError::UnknownField(250)));

        let mut bad_kw = StyleBinaryWriter::new();
        bad_kw.u8(1); // display
        bad_kw.string("definitely-not-a-display");
        assert_eq!(
            ComputedStyle::from_binary(&bad_kw.bytes),
            Err(StyleBinaryError::BadKeyword("definitely-not-a-display".into()))
        );

        let mut bad_json = StyleBinaryWriter::new();
        bad_json.u8(75); // transform
        bad_json.string("{not valid json");
        assert_eq!(ComputedStyle::from_binary(&bad_json.bytes), Err(StyleBinaryError::BadJson(75)));
    }

    #[test]
    fn recent_fields_round_trip_through_binary() {
        let mut s = ComputedStyle::default();
        s.direction = CssDirection::Rtl;
        s.border_width_specified = Edges { top: 1.0, right: 2.0, bottom: 3.0, left: 4.0 };
        s.unicode_bidi = CssUnicodeBidi::Isolate;
        crate::rare_set!(s.c1, container_type, CssContainerType::InlineSize);
        crate::rare_set!(s.c1, container_name, Arc::new(vec!["card".into(), "shell".into()]));
        crate::rare_set!(s.c1, tab_size, 4);
        crate::rare_set!(s.c1, clip_path_empty, true);
        crate::rare_set!(s.c1, text_wrap, CssTextWrap::Balance);
        crate::rare_set!(s.c1, text_underline_offset, Length::Px(4.0));
        crate::rare_set!(
            s.c1,
            font_variant_numeric,
            crate::FontVariantNumeric::from_bits(
                crate::FontVariantNumeric::TABULAR_NUMS.bits() | crate::FontVariantNumeric::SLASHED_ZERO.bits()
            )
        );
        crate::rare_set!(s.fx, backdrop_filter, vec![CssFilterOp::Blur(8.0), CssFilterOp::Saturate(1.2)]);
        crate::rare_set!(s.bg, mask.image, Some(r#"url("data:image/svg+xml,<svg/>")"#.into()));
        crate::rare_set!(s.bg, mask.size, crate::images::CssBackgroundSize::Contain);
        crate::rare_set!(s.bg, mask.position, crate::images::CssImagePosition::CENTER);
        crate::rare_set!(s.bg, mask.repeat, crate::images::CssBackgroundRepeat { x: false, y: false });
        crate::rare_set!(s.bg, mask.mode, crate::mask::CssMaskMode::Alpha);

        let bytes = s.to_binary();
        let decoded = ComputedStyle::from_binary(&bytes).unwrap();
        assert_eq!(decoded, s);
    }
}
