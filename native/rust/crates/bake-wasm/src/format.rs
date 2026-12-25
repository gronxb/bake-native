//! Pure formatting, enum naming, handler decoding, and geometry helpers for Studio snapshots.

use bake_core::controls::ControlKind;
use bake_core::style::{Dim, Frame, Transform2D};
use bake_core::style_keys::{
    StyleKey, UNIT_AUTO, UNIT_DEG, UNIT_EM, UNIT_FR, UNIT_PERCENT, UNIT_POINT, UNIT_RAD, UNIT_REM,
    UNIT_UNSET, UNIT_VH, UNIT_VW,
};
use bake_core::tags::{Tag, TAG_NAMES_C};

pub(crate) fn clean_f32(v: f32) -> f32 {
    if v.is_finite() { v } else { 0.0 }
}

pub(crate) fn tag_name(tag: Tag) -> &'static str {
    TAG_NAMES_C
        .get(tag as usize)
        .and_then(|s| s.to_str().ok())
        .unwrap_or("View")
}

pub(crate) fn view_kind_name(vk: u32) -> &'static str {
    match vk {
        0 => "View",
        1 => "Text",
        2 => "Scroll",
        3 => "List",
        4 => "Image",
        5 => "Svg",
        6 => "Input",
        7 => "Textarea",
        8 => "Control",
        9 => "Custom",
        10 => "Header",
        11 => "TabBar",
        12 => "Modal",
        13 => "Video",
        _ => "View",
    }
}

pub(crate) fn display_name(code: u8) -> &'static str {
    match code {
        0 => "flex",
        1 => "block",
        2 => "grid",
        3 => "none",
        4 => "inline",
        5 => "inline-block",
        6 => "inline-flex",
        7 => "contents",
        _ => "flex",
    }
}

pub(crate) fn position_name(code: u8) -> &'static str {
    match code {
        0 => "static",
        1 => "relative",
        2 => "absolute",
        3 => "fixed",
        4 => "sticky",
        _ => "static",
    }
}

pub(crate) fn flex_dir_name(code: u8) -> &'static str {
    match code {
        0 => "row",
        1 => "column",
        2 => "row-reverse",
        3 => "column-reverse",
        _ => "row",
    }
}

pub(crate) fn overflow_name(code: u8) -> &'static str {
    match code {
        0 => "visible",
        1 => "hidden",
        2 => "scroll",
        3 => "clip",
        _ => "visible",
    }
}

pub(crate) fn control_kind_name(kind: ControlKind) -> &'static str {
    match kind {
        ControlKind::TextInput => "text-input",
        ControlKind::TextArea => "textarea",
        ControlKind::Checkbox => "checkbox",
        ControlKind::Radio => "radio",
        ControlKind::Toggle => "toggle",
        ControlKind::Slider => "slider",
        ControlKind::Select => "select",
        ControlKind::Progress => "progress",
        ControlKind::Meter => "meter",
        ControlKind::Spinner => "spinner",
        ControlKind::Date => "date",
        ControlKind::Time => "time",
        ControlKind::DateTime => "datetime",
        ControlKind::Color => "color",
        ControlKind::None => "none",
    }
}

pub(crate) fn unit_name(unit: u8) -> &'static str {
    match unit {
        UNIT_POINT => "px",
        UNIT_PERCENT => "%",
        UNIT_AUTO => "auto",
        UNIT_UNSET => "unset",
        UNIT_FR => "fr",
        UNIT_VW => "vw",
        UNIT_VH => "vh",
        UNIT_EM => "em",
        UNIT_REM => "rem",
        UNIT_DEG => "deg",
        UNIT_RAD => "rad",
        _ => "?",
    }
}

pub(crate) fn is_color_key(key: u16) -> bool {
    matches!(key, 50 | 64 | 65 | 66 | 67 | 68 | 71 | 74 | 95 | 109)
}

pub(crate) fn format_argb_hex(argb: u32) -> String {
    let a = (argb >> 24) & 0xFF;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    if a == 255 {
        format!("#{r:02x}{g:02x}{b:02x}")
    } else {
        format!("#{r:02x}{g:02x}{b:02x}{a:02x}")
    }
}

pub(crate) fn format_style_value(key: u16, unit: u8, value: f64) -> String {
    if unit == UNIT_AUTO {
        return if is_color_key(key) {
            "currentColor"
        } else if key == StyleKey::LineHeight as u16 {
            "normal"
        } else {
            "auto"
        }
        .to_owned();
    }
    if is_color_key(key) {
        return format_argb_hex(value as u32);
    }
    if key == StyleKey::LineHeight as u16 && unit == UNIT_FR {
        return if (value - value.round()).abs() < 1e-4 {
            format!("{}", value.round() as i64)
        } else {
            format!("{value:.2}")
        };
    }
    let suffix = unit_name(unit);
    if (value - value.round()).abs() < 1e-4 {
        format!(
            "{}{}",
            value.round() as i64,
            if suffix == "px" { "px" } else { suffix }
        )
    } else {
        format!("{value:.2}{suffix}")
    }
}

pub(crate) fn decode_handlers(mask: u32) -> Vec<&'static str> {
    const FLAGS: &[(u32, &str)] = &[
        (1 << 0, "press"),
        (1 << 1, "scroll"),
        (1 << 2, "input"),
        (1 << 3, "change"),
        (1 << 4, "focus"),
        (1 << 5, "blur"),
        (1 << 6, "key"),
        (1 << 7, "pointer"),
        (1 << 8, "submit"),
        (1 << 9, "layout"),
        (1 << 10, "load"),
        (1 << 11, "animation"),
        (1 << 12, "transition"),
        (1 << 13, "dismiss"),
        (1 << 14, "touch-none"),
        (1 << 15, "touch-pan-x"),
        (1 << 16, "touch-pan-y"),
        (1 << 17, "wheel"),
        (1 << 20, "press-state"),
        (1 << 22, "parent-layout"),
        (1 << 23, "button"),
    ];
    FLAGS
        .iter()
        .filter_map(|&(bit, name)| ((mask & bit) != 0).then_some(name))
        .collect()
}

pub(crate) fn intersect(a: Frame, b: Frame) -> Frame {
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

pub(crate) fn transform_aabb(w: f32, h: f32, m: Transform2D) -> Frame {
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

pub(crate) fn resolve_dim_px(dim: Dim, ref_size: f32) -> f32 {
    match dim {
        Dim::Point(v) => v,
        Dim::Percent(p) => p * ref_size * 0.01,
        Dim::Calc(px, pct) => px + pct * ref_size * 0.01,
        Dim::Math(id) => id.eval(f64::from(ref_size)) as f32,
        Dim::Auto => 0.0,
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct RecordTransform {
    pub bounds: Frame,
    pub transform: Transform2D,
    pub scale_x: f32,
    pub scale_y: f32,
    pub font_scale: f32,
    pub is_axis_aligned: bool,
}

pub(crate) fn classify_record_transform(raw_f: Frame, world_mat: Transform2D) -> RecordTransform {
    let is_pure_translate = (world_mat.a - 1.0).abs() <= 1e-4
        && world_mat.b.abs() <= 1e-4
        && world_mat.c.abs() <= 1e-4
        && (world_mat.d - 1.0).abs() <= 1e-4;
    let is_axis_pos_scale = !is_pure_translate
        && world_mat.b.abs() <= 1e-4
        && world_mat.c.abs() <= 1e-4
        && world_mat.a > 0.0
        && world_mat.d > 0.0;

    let (bounds, transform) = if is_pure_translate {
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

    let scale_x = if is_axis_pos_scale { world_mat.a } else { 1.0 };
    let scale_y = if is_axis_pos_scale { world_mat.d } else { 1.0 };
    RecordTransform {
        bounds,
        transform,
        scale_x,
        scale_y,
        font_scale: (scale_x * scale_y).sqrt(),
        is_axis_aligned: is_pure_translate || is_axis_pos_scale,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_non_finite_floats() {
        assert_eq!(clean_f32(12.5), 12.5);
        assert_eq!(clean_f32(f32::NAN), 0.0);
        assert_eq!(clean_f32(f32::INFINITY), 0.0);
        assert_eq!(clean_f32(f32::NEG_INFINITY), 0.0);
    }

    #[test]
    fn formats_argb_hex_with_and_without_alpha() {
        assert_eq!(format_argb_hex(0xFF1E293B), "#1e293b");
        assert_eq!(format_argb_hex(0x80FF00AA), "#ff00aa80");
        assert_eq!(format_argb_hex(0x00000000), "#00000000");
    }

    #[test]
    fn formats_style_values_by_key_and_unit() {
        assert_eq!(format_style_value(1, UNIT_AUTO, 0.0), "auto");
        assert_eq!(format_style_value(50, UNIT_AUTO, 0.0), "currentColor");
        assert_eq!(format_style_value(64, UNIT_AUTO, 0.0), "currentColor");
        assert_eq!(format_style_value(50, UNIT_POINT, 0xFFFF0000u32 as f64), "#ff0000");
        assert_eq!(format_style_value(1, UNIT_POINT, 16.0), "16px");
        assert_eq!(format_style_value(1, UNIT_PERCENT, 33.333), "33.33%");
        assert_eq!(format_style_value(1, UNIT_REM, 1.5), "1.50rem");
        assert_eq!(format_style_value(StyleKey::LineHeight as u16, UNIT_AUTO, 0.0), "normal");
        assert_eq!(format_style_value(StyleKey::LineHeight as u16, UNIT_FR, 1.5), "1.50");
        assert_eq!(format_style_value(StyleKey::LineHeight as u16, UNIT_FR, 2.0), "2");
        assert_eq!(format_style_value(StyleKey::LineHeight as u16, UNIT_POINT, 24.0), "24px");
        assert_eq!(format_style_value(1, 255, 2.0), "2?");
    }

    #[test]
    fn decodes_handler_bitmasks_in_canonical_order() {
        assert!(decode_handlers(0).is_empty());
        assert_eq!(
            decode_handlers((1 << 0) | (1 << 2) | (1 << 17)),
            vec!["press", "input", "wheel"]
        );
    }

    #[test]
    fn intersects_frames_and_clamps_disjoint_regions() {
        let a = Frame { x: 10.0, y: 20.0, w: 100.0, h: 80.0 };
        let b = Frame { x: 50.0, y: 40.0, w: 100.0, h: 100.0 };
        let hit = intersect(a, b);
        assert_eq!((hit.x, hit.y, hit.w, hit.h), (50.0, 40.0, 60.0, 60.0));

        let disjoint = intersect(a, Frame { x: 200.0, y: 200.0, w: 10.0, h: 10.0 });
        assert_eq!((disjoint.w, disjoint.h), (0.0, 0.0));
    }

    #[test]
    fn computes_transformed_aabb_for_rotation() {
        // 90-degree rotation of 100x50 box around origin
        let rot90 = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 10.0, ty: 20.0 };
        let aabb = transform_aabb(100.0, 50.0, rot90);
        assert!((aabb.x - (-40.0)).abs() < 1e-4);
        assert!((aabb.y - 20.0).abs() < 1e-4);
        assert!((aabb.w - 50.0).abs() < 1e-4);
        assert!((aabb.h - 100.0).abs() < 1e-4);
    }

    #[test]
    fn resolves_all_dim_variants() {
        assert_eq!(resolve_dim_px(Dim::Point(12.0), 400.0), 12.0);
        assert_eq!(resolve_dim_px(Dim::Percent(25.0), 400.0), 100.0);
        assert_eq!(resolve_dim_px(Dim::Calc(8.0, 50.0), 200.0), 108.0);
        let math_id = bake_css::MathId::intern(bake_css::MathExpr::Min(vec![
            bake_css::MathExpr::linear(100.0, 0.0),
            bake_css::MathExpr::linear(0.0, 50.0),
        ]));
        assert_eq!(resolve_dim_px(Dim::Math(math_id), 400.0), 100.0);
        assert_eq!(resolve_dim_px(Dim::Math(math_id), 120.0), 60.0);
        assert_eq!(resolve_dim_px(Dim::Auto, 400.0), 0.0);
    }

    #[test]
    fn classifies_pure_translate_axis_scale_and_general_transforms() {
        let raw = Frame { x: 0.0, y: 0.0, w: 100.0, h: 50.0 };

        let pure = classify_record_transform(
            raw,
            Transform2D { a: 1.0, b: 0.0, c: 0.0, d: 1.0, tx: 12.0, ty: 34.0 },
        );
        assert!(pure.is_axis_aligned);
        assert!(pure.transform.is_identity());
        assert_eq!((pure.bounds.x, pure.bounds.y, pure.bounds.w, pure.bounds.h), (12.0, 34.0, 100.0, 50.0));
        assert_eq!((pure.scale_x, pure.scale_y, pure.font_scale), (1.0, 1.0, 1.0));

        let scaled = classify_record_transform(
            raw,
            Transform2D { a: 2.0, b: 0.0, c: 0.0, d: 0.5, tx: 5.0, ty: 10.0 },
        );
        assert!(scaled.is_axis_aligned);
        assert_eq!((scaled.bounds.x, scaled.bounds.y, scaled.bounds.w, scaled.bounds.h), (5.0, 10.0, 200.0, 25.0));
        assert_eq!((scaled.scale_x, scaled.scale_y, scaled.font_scale), (2.0, 0.5, 1.0));

        let rotated = classify_record_transform(
            raw,
            Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 10.0, ty: 20.0 },
        );
        assert!(!rotated.is_axis_aligned);
        assert_eq!((rotated.bounds.x, rotated.bounds.y, rotated.bounds.w, rotated.bounds.h), (0.0, 0.0, 100.0, 50.0));
        assert_eq!((rotated.transform.tx, rotated.transform.ty), (10.0, 20.0));
    }

    #[test]
    fn maps_enum_codes_and_fallbacks() {
        assert_eq!(view_kind_name(0), "View");
        assert_eq!(view_kind_name(13), "Video");
        assert_eq!(view_kind_name(99), "View");
        assert_eq!(display_name(3), "none");
        assert_eq!(position_name(4), "sticky");
        assert_eq!(flex_dir_name(1), "column");
        assert_eq!(overflow_name(2), "scroll");
        assert_eq!(control_kind_name(ControlKind::TextInput), "text-input");
        assert_eq!(tag_name(Tag::View), "View");
    }
}
