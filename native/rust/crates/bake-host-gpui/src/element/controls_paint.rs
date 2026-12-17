//! Native form control painting (Slider, Progress, Meter, Color, Toggle, Checkbox, Radio,
//! Select, TextInput, TextArea) for `BakeGpuiRootElement`.

use bake_core::controls::ControlKind;
use gpui::{
    App, BorderStyle, Bounds, BoxShadow, ContentMask, Corners, Edges, FontWeight, Hsla,
    PathBuilder, Pixels, SharedString, TextRun, Window, point, px, quad, rgba, size,
};

use crate::scene::PaintRecord;

use super::geometry::{argb_to_hsla, font_weight_for_gpui_family, inset_bounds};

pub(super) struct ControlPaintParams<'a> {
    pub rec: &'a PaintRecord,
    pub bounds: Bounds<Pixels>,
    pub clamped_r: [f32; 4],
    pub corners: Corners<Pixels>,
    pub has_bg: bool,
    pub has_border: bool,
    pub default_font: Option<&'a str>,
    pub single_face_font: bool,
    pub kind: ControlKind,
    pub fraction: f32,
    pub select_arrow: bool,
    pub accent: Option<u32>,
    pub value: &'a str,
    pub placeholder: &'a str,
    pub checked: bool,
    pub disabled: bool,
    pub secure: bool,
    pub focused: bool,
    pub cursor_utf8: usize,
    pub selection_utf8: (usize, usize),
    pub marked_utf8: Option<(usize, usize)>,
    pub color_argb: u32,
    pub placeholder_color_argb: Option<u32>,
    pub font_variant_numeric: u8,
    pub font_size: f32,
    pub font_weight: u16,
    pub text_align: u8,
    pub letter_spacing: f32,
    pub insets: [f32; 4],
    pub dark_mode: bool,
}

/// Resolve placeholder text HSLA color: uses explicit `::placeholder` ARGB (with `ctrl_opacity`
/// applied) when styled, otherwise falls back to `resolved_color` at half `ctrl_opacity`.
pub(super) fn resolve_placeholder_hsla(
    placeholder_color_argb: Option<u32>,
    resolved_color: u32,
    ctrl_opacity: f32,
) -> Hsla {
    match placeholder_color_argb {
        Some(argb) => argb_to_hsla(argb, ctrl_opacity),
        None => argb_to_hsla(resolved_color, ctrl_opacity * 0.5),
    }
}

/// Map a UTF-8 byte offset in `raw_value` into the corresponding UTF-8 byte offset in the
/// displayed text (converting to `•` bullet byte offsets when `secure` is true).
pub(super) fn map_display_utf8_offset(raw_value: &str, display_full: &str, raw_off: usize, secure: bool) -> usize {
    if !secure {
        crate::text_edit::clamp_char_boundary(display_full, raw_off)
    } else {
        let clamped = crate::text_edit::clamp_char_boundary(raw_value, raw_off);
        let n_chars = raw_value[..clamped].chars().count();
        n_chars * "•".len()
    }
}

pub(super) fn paint_control_content(p: &ControlPaintParams<'_>, window: &mut Window, cx: &mut App) {
    let ctrl_opacity = if p.disabled { p.rec.opacity * 0.45 } else { p.rec.opacity };
    let accent_color = p.accent.unwrap_or(if p.dark_mode { 0xFF99C8FF } else { 0xFF0075FF });
    match p.kind {
        ControlKind::Slider | ControlKind::Progress | ControlKind::Meter => {
            crate::control_paint::paint_track(
                window,
                p.bounds,
                p.kind,
                p.fraction,
                accent_color,
                p.dark_mode,
                ctrl_opacity,
            );
        }
        ControlKind::Color => {
            crate::control_paint::paint_swatch(window, p.bounds, p.value, p.insets, ctrl_opacity);
        }
        ControlKind::Toggle => {
            let w = p.rec.bounds.w.max(0.0);
            let h = p.rec.bounds.h.max(0.0);
            if w > 2.0 && h > 2.0 {
                let track_r = Corners::all(px(h * 0.5));
                if !p.has_bg {
                    let track_argb = if p.checked {
                        p.accent.unwrap_or(0xFF34C759)
                    } else if p.dark_mode {
                        0xFF3F3F46
                    } else {
                        0xFFD4D4D8
                    };
                    window.paint_quad(quad(
                        p.bounds,
                        track_r,
                        argb_to_hsla(track_argb, ctrl_opacity),
                        Edges::all(px(0.0)),
                        gpui::transparent_black(),
                        BorderStyle::Solid,
                    ));
                }
                let pad = (h * 0.1).clamp(2.0, 3.0);
                let knob_d = (h - pad * 2.0).max(6.0).min(w - pad * 2.0);
                let knob_x = if p.checked { (w - knob_d - pad).max(pad) } else { pad };
                let knob_y = (h - knob_d) * 0.5;
                let knob_bounds = Bounds {
                    origin: point(p.bounds.origin.x + px(knob_x), p.bounds.origin.y + px(knob_y)),
                    size: size(px(knob_d), px(knob_d)),
                };
                let knob_corners = Corners::all(px(knob_d * 0.5));
                let knob_shadow = BoxShadow {
                    color: argb_to_hsla(0xFF000000, ctrl_opacity * 0.18),
                    offset: point(px(0.0), px(1.0)),
                    blur_radius: px(2.0),
                    spread_radius: px(0.0),
                };
                window.paint_shadows(knob_bounds, knob_corners, &[knob_shadow]);
                window.paint_quad(quad(
                    knob_bounds,
                    knob_corners,
                    argb_to_hsla(0xFFFFFFFF, ctrl_opacity),
                    Edges::all(px(0.0)),
                    gpui::transparent_black(),
                    BorderStyle::Solid,
                ));
            }
        }
        ControlKind::Checkbox => {
            let w = p.rec.bounds.w.max(0.0);
            let h = p.rec.bounds.h.max(0.0);
            if w > 2.0 && h > 2.0 {
                let box_r = if p.clamped_r.iter().any(|&v| v > 0.0) {
                    p.corners
                } else {
                    Corners::all(px(2.0))
                };
                if p.checked {
                    let fill_argb = if p.has_bg { p.rec.bg_argb } else { accent_color };
                    window.paint_quad(quad(
                        p.bounds,
                        box_r,
                        argb_to_hsla(fill_argb, ctrl_opacity),
                        Edges::all(px(0.0)),
                        gpui::transparent_black(),
                        BorderStyle::Solid,
                    ));
                    let mut pb = PathBuilder::stroke(px((w.min(h) * 0.12).clamp(1.5, 2.5)));
                    pb.move_to(point(p.bounds.origin.x + px(w * 0.24), p.bounds.origin.y + px(h * 0.52)));
                    pb.line_to(point(p.bounds.origin.x + px(w * 0.44), p.bounds.origin.y + px(h * 0.72)));
                    pb.line_to(point(p.bounds.origin.x + px(w * 0.78), p.bounds.origin.y + px(h * 0.30)));
                    if let Ok(path) = pb.build() {
                        let tick = crate::control_paint::contrasting_ink(fill_argb);
                        window.paint_path(path, argb_to_hsla(tick, ctrl_opacity));
                    }
                } else if !p.has_border {
                    let border_argb = if p.dark_mode { 0xFF52525B } else { 0xFF767676 };
                    window.paint_quad(quad(
                        p.bounds,
                        box_r,
                        gpui::transparent_black(),
                        Edges::all(px(1.0)),
                        argb_to_hsla(border_argb, ctrl_opacity),
                        BorderStyle::Solid,
                    ));
                }
            }
        }
        ControlKind::Radio => {
            let w = p.rec.bounds.w.max(0.0);
            let h = p.rec.bounds.h.max(0.0);
            let d = w.min(h);
            if d > 2.0 {
                let ring_r = Corners::all(px(d * 0.5));
                let ring_color = if p.checked {
                    accent_color
                } else if p.dark_mode {
                    0xFF52525B
                } else {
                    0xFFA1A1AA
                };
                window.paint_quad(quad(
                    p.bounds,
                    ring_r,
                    gpui::transparent_black(),
                    Edges::all(px(1.5)),
                    argb_to_hsla(ring_color, ctrl_opacity),
                    BorderStyle::Solid,
                ));
                if p.checked {
                    let dot_d = (d * 0.48).max(4.0);
                    let dot_bounds = Bounds {
                        origin: point(
                            p.bounds.origin.x + px((w - dot_d) * 0.5),
                            p.bounds.origin.y + px((h - dot_d) * 0.5),
                        ),
                        size: size(px(dot_d), px(dot_d)),
                    };
                    window.paint_quad(quad(
                        dot_bounds,
                        Corners::all(px(dot_d * 0.5)),
                        argb_to_hsla(accent_color, ctrl_opacity),
                        Edges::all(px(0.0)),
                        gpui::transparent_black(),
                        BorderStyle::Solid,
                    ));
                }
            }
        }
        ControlKind::Spinner => paint_spinner(p, window),
        _ => paint_text_control(p, ctrl_opacity, window, cx),
    }

    if p.focused && p.rec.ring_width <= 0.0 && !p.rec.border_is_ring {
        let focus_r = if matches!(p.kind, ControlKind::Toggle | ControlKind::Radio) {
            Corners::all(px(p.rec.bounds.h.min(p.rec.bounds.w).max(0.0) * 0.5))
        } else {
            p.corners
        };
        window.paint_quad(quad(
            p.bounds,
            focus_r,
            gpui::transparent_black(),
            Edges::all(px(2.0)),
            argb_to_hsla(0xFF3B82F6, p.rec.opacity),
            BorderStyle::Solid,
        ));
    }
}

fn paint_text_control(
    p: &ControlPaintParams<'_>,
    ctrl_opacity: f32,
    window: &mut Window,
    cx: &mut App,
) {
    let fs = if p.font_size > 0.0 { p.font_size } else { 14.0 };
    let resolved_color = if ((p.color_argb >> 24) & 0xFF) > 0 {
        p.color_argb
    } else if p.dark_mode {
        0xFFF4F4F5
    } else {
        0xFF111111
    };
    let eff_insets = if p.select_arrow {
        let cx_pt = p.bounds.origin.x + p.bounds.size.width - px(9.0);
        let cy_pt = p.bounds.origin.y + p.bounds.size.height * 0.5;
        let mut arrow = PathBuilder::stroke(px(2.0));
        arrow.move_to(point(cx_pt - px(4.0), cy_pt - px(2.0)));
        arrow.line_to(point(cx_pt, cy_pt + px(2.0)));
        arrow.line_to(point(cx_pt + px(4.0), cy_pt - px(2.0)));
        if let Ok(path) = arrow.build() {
            window.paint_path(path, argb_to_hsla(resolved_color, ctrl_opacity));
        }
        [p.insets[0], p.insets[1] + 16.0, p.insets[2], p.insets[3] + 4.0]
    } else if p.insets.iter().any(|&v| v > 0.0) {
        p.insets
    } else {
        [6.0, 8.0, 6.0, 8.0]
    };
    let inner = inset_bounds(p.bounds, eff_insets);
    let lh_val = (fs * 1.25).ceil();
    let lh = px(lh_val);
    let mut font = window.text_style().font();
    if let Some(fam) = p.default_font {
        font.family = SharedString::from(fam.to_owned());
    }
    font.weight = if p.single_face_font {
        FontWeight::NORMAL
    } else {
        font_weight_for_gpui_family(p.font_weight, font.family.as_ref())
    };
    font.features = crate::fonts::font_variant_numeric_to_gpui_features(p.font_variant_numeric);
    let align_x = |line_w: f32| -> Pixels {
        let inner_w: f32 = inner.size.width.into();
        let extra = (inner_w - line_w).max(0.0);
        match p.text_align {
            1 => inner.origin.x + px(extra * 0.5),
            2 => inner.origin.x + px(extra),
            _ => inner.origin.x,
        }
    };
    let is_multiline = matches!(p.kind, ControlKind::TextArea);
    let base_y = if is_multiline {
        inner.origin.y
    } else {
        inner.origin.y + (inner.size.height - lh) * 0.5
    };

    let ls = p.letter_spacing;
    let has_ls = ls.abs() > 0.01;
    let measure_prefix = |s: &str, font: &gpui::Font, window: &Window| -> f32 {
        if s.is_empty() {
            return 0.0;
        }
        if !has_ls {
            let run = TextRun {
                len: s.len(),
                font: font.clone(),
                color: gpui::black(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            return f32::from(
                window
                    .text_system()
                    .shape_line(SharedString::from(s.to_owned()), px(fs), &[run], None)
                    .width,
            );
        }
        let mut total = 0.0f32;
        let mut buf = [0u8; 4];
        for ch in s.chars() {
            let cs = ch.encode_utf8(&mut buf);
            let run = TextRun {
                len: cs.len(),
                font: font.clone(),
                color: gpui::black(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let w = f32::from(
                window
                    .text_system()
                    .shape_line(SharedString::from(cs.to_owned()), px(fs), &[run], None)
                    .width,
            );
            total += w + ls;
        }
        total.max(0.0)
    };
    let paint_tracked = |s: &str,
                         origin_x: Pixels,
                         y_pos: Pixels,
                         color: Hsla,
                         font: &gpui::Font,
                         window: &mut Window,
                         cx: &mut App| {
        if s.is_empty() {
            return;
        }
        if !has_ls {
            let run = TextRun {
                len: s.len(),
                font: font.clone(),
                color,
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let shaped = window.text_system().shape_line(
                SharedString::from(s.to_owned()),
                px(fs),
                &[run],
                None,
            );
            let _ = shaped.paint(point(origin_x, y_pos), lh, window, cx);
            return;
        }
        let mut cur_x: f32 = origin_x.into();
        let mut buf = [0u8; 4];
        for ch in s.chars() {
            let cs = ch.encode_utf8(&mut buf);
            let run = TextRun {
                len: cs.len(),
                font: font.clone(),
                color,
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let shaped = window.text_system().shape_line(
                SharedString::from(cs.to_owned()),
                px(fs),
                &[run],
                None,
            );
            let w: f32 = shaped.width.into();
            let _ = shaped.paint(point(px(cur_x), y_pos), lh, window, cx);
            cur_x += w + ls;
        }
    };

    window.with_content_mask(Some(ContentMask { bounds: inner }), |window| {
        if p.value.is_empty() {
            if !p.placeholder.is_empty() {
                let ph_w = measure_prefix(p.placeholder, &font, window);
                let ph_x = align_x(ph_w);
                paint_tracked(
                    p.placeholder,
                    ph_x,
                    base_y,
                    resolve_placeholder_hsla(p.placeholder_color_argb, resolved_color, ctrl_opacity),
                    &font,
                    window,
                    cx,
                );
            }
            if p.focused && !p.disabled {
                let caret_x = align_x(0.0);
                let caret_b = Bounds {
                    origin: point(caret_x, base_y + px(1.0)),
                    size: size(px(1.5), px((lh_val - 2.0).max(8.0))),
                };
                window.paint_quad(quad(
                    caret_b,
                    Corners::all(px(0.5)),
                    argb_to_hsla(resolved_color, ctrl_opacity),
                    Edges::all(px(0.0)),
                    gpui::transparent_black(),
                    BorderStyle::Solid,
                ));
            }
        } else {
            let display_full = if p.secure {
                "•".repeat(p.value.chars().count())
            } else {
                p.value.to_owned()
            };
            let sel_start = map_display_utf8_offset(p.value, &display_full, p.selection_utf8.0, p.secure);
            let sel_end = map_display_utf8_offset(p.value, &display_full, p.selection_utf8.1, p.secure);
            let cur_off = map_display_utf8_offset(p.value, &display_full, p.cursor_utf8, p.secure);
            let mk_range = p.marked_utf8.map(|(ms, me)| {
                (
                    map_display_utf8_offset(p.value, &display_full, ms, p.secure),
                    map_display_utf8_offset(p.value, &display_full, me, p.secure),
                )
            });

            let mut line_byte_start = 0usize;
            for (line_idx, line_str) in display_full.split('\n').enumerate() {
                let line_byte_end = line_byte_start + line_str.len();
                let ly = base_y + px((line_idx as f32) * lh_val);
                let line_w = measure_prefix(line_str, &font, window);
                let line_origin_x = align_x(line_w);

                if p.focused && sel_start < sel_end {
                    let hs = sel_start.max(line_byte_start);
                    let he = sel_end.min(line_byte_end);
                    if hs < he {
                        let x0 = measure_prefix(&line_str[..(hs - line_byte_start)], &font, window);
                        let x1 = measure_prefix(&line_str[..(he - line_byte_start)], &font, window);
                        let sel_b = Bounds {
                            origin: point(line_origin_x + px(x0), ly),
                            size: size(px((x1 - x0).max(2.0)), lh),
                        };
                        window.paint_quad(quad(
                            sel_b,
                            Corners::all(px(2.0)),
                            rgba(0x3B82F64D),
                            Edges::all(px(0.0)),
                            gpui::transparent_black(),
                            BorderStyle::Solid,
                        ));
                    }
                }

                if !line_str.is_empty() {
                    paint_tracked(
                        line_str,
                        line_origin_x,
                        ly,
                        argb_to_hsla(resolved_color, ctrl_opacity),
                        &font,
                        window,
                        cx,
                    );
                }

                if let Some((ms, me)) = mk_range {
                    let us = ms.max(line_byte_start);
                    let ue = me.min(line_byte_end);
                    if us < ue {
                        let x0 = measure_prefix(&line_str[..(us - line_byte_start)], &font, window);
                        let x1 = measure_prefix(&line_str[..(ue - line_byte_start)], &font, window);
                        let ul_b = Bounds {
                            origin: point(line_origin_x + px(x0), ly + lh - px(2.0)),
                            size: size(px((x1 - x0).max(2.0)), px(2.0)),
                        };
                        window.paint_quad(quad(
                            ul_b,
                            Corners::all(px(0.0)),
                            argb_to_hsla(0xFF3B82F6, ctrl_opacity),
                            Edges::all(px(0.0)),
                            gpui::transparent_black(),
                            BorderStyle::Solid,
                        ));
                    }
                }

                if p.focused && !p.disabled && cur_off >= line_byte_start && cur_off <= line_byte_end {
                    let cx_off = measure_prefix(&line_str[..(cur_off - line_byte_start)], &font, window);
                    let caret_b = Bounds {
                        origin: point(line_origin_x + px(cx_off), ly + px(1.0)),
                        size: size(px(1.5), px((lh_val - 2.0).max(8.0))),
                    };
                    window.paint_quad(quad(
                        caret_b,
                        Corners::all(px(0.5)),
                        argb_to_hsla(resolved_color, ctrl_opacity),
                        Edges::all(px(0.0)),
                        gpui::transparent_black(),
                        BorderStyle::Solid,
                    ));
                }

                line_byte_start = line_byte_end + 1;
                if !is_multiline {
                    break;
                }
            }
        }
    });
}

/// One turn of a spinner, in seconds.
const SPINNER_TURN_SECS: f64 = 0.8;

/// A spinner's arc at `t_secs`: three quarters of a circle in a `side`-point square, inset by half
/// its stroke, starting where one turn every SPINNER_TURN_SECS has brought it. Points are from
/// the square's top-left corner; the second value is the stroke width.
pub(super) fn spinner_arc(side: f32, t_secs: f64) -> (Vec<(f32, f32)>, f32) {
    const SEGMENTS: usize = 24;
    let stroke = (side / 10.0).max(1.5);
    let r = (side - stroke) / 2.0;
    let c = side / 2.0;
    let start = ((t_secs / SPINNER_TURN_SECS).fract() * std::f64::consts::TAU) as f32;
    let sweep = std::f32::consts::TAU * 0.75;
    let arc = (0..=SEGMENTS)
        .map(|i| {
            let a = start + sweep * i as f32 / SEGMENTS as f32;
            (c + r * a.cos(), c + r * a.sin())
        })
        .collect();
    (arc, stroke)
}

/// RN ActivityIndicator on macOS and Windows: an arc in the spinner's CSS `color`, turning.
fn paint_spinner(p: &ControlPaintParams<'_>, window: &mut Window) {
    let side = p.rec.bounds.w.min(p.rec.bounds.h);
    if side <= 2.0 || p.color_argb >> 24 == 0 {
        return;
    }
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64());
    let (arc, stroke) = spinner_arc(side, t);
    let ox = p.bounds.origin.x + px((p.rec.bounds.w - side) / 2.0);
    let oy = p.bounds.origin.y + px((p.rec.bounds.h - side) / 2.0);
    let mut pb = PathBuilder::stroke(px(stroke));
    for (i, &(x, y)) in arc.iter().enumerate() {
        let at = point(ox + px(x), oy + px(y));
        if i == 0 {
            pb.move_to(at);
        } else {
            pb.line_to(at);
        }
    }
    if let Ok(path) = pb.build() {
        window.paint_path(path, argb_to_hsla(p.color_argb, p.rec.opacity));
    }
    window.request_animation_frame();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_spinner_arc_is_three_quarters_of_a_circle_inside_its_box_and_turns() {
        let (arc, stroke) = spinner_arc(20.0, 0.0);
        assert_eq!(stroke, 2.0);
        let r = 9.0;
        for &(x, y) in &arc {
            let d = ((x - 10.0).powi(2) + (y - 10.0).powi(2)).sqrt();
            assert!((d - r).abs() < 1e-4, "on the circle: {d}");
        }
        assert!((arc[0].0 - 19.0).abs() < 1e-4 && (arc[0].1 - 10.0).abs() < 1e-4, "starts at 3 o'clock");
        let end = *arc.last().unwrap();
        assert!((end.0 - 10.0).abs() < 1e-4 && (end.1 - 1.0).abs() < 1e-4, "ends at 12 o'clock");
        // A quarter turn later it starts at 6 o'clock; a whole turn later it is back.
        let quarter = spinner_arc(20.0, SPINNER_TURN_SECS / 4.0).0[0];
        assert!((quarter.0 - 10.0).abs() < 1e-3 && (quarter.1 - 19.0).abs() < 1e-3);
        assert_eq!(spinner_arc(20.0, SPINNER_TURN_SECS).0[0], arc[0]);
        assert_eq!(spinner_arc(36.0, 0.0).1, 3.6);
    }

    #[test]
    fn map_display_utf8_offset_maps_plain_and_secure_bullets() {
        let plain = "héllo";
        assert_eq!(map_display_utf8_offset(plain, plain, 3, false), 3);
        // Mid-character byte offset clamps to char boundary
        assert_eq!(map_display_utf8_offset(plain, plain, 2, false), 1);

        let bullets = "•".repeat(plain.chars().count());
        // "hé" is 2 chars -> 2 * "•".len() = 6 bytes
        assert_eq!(map_display_utf8_offset(plain, &bullets, "hé".len(), true), 2 * "•".len());
        assert_eq!(map_display_utf8_offset(plain, &bullets, plain.len(), true), bullets.len());
    }

    #[test]
    fn resolve_placeholder_hsla_uses_styled_argb_or_half_opacity_fallback() {
        let styled = resolve_placeholder_hsla(Some(0x8020_4060), 0xFF11_1111, 1.0);
        assert_eq!(styled, argb_to_hsla(0x8020_4060, 1.0));

        let styled_disabled = resolve_placeholder_hsla(Some(0x8020_4060), 0xFF11_1111, 0.45);
        assert_eq!(styled_disabled, argb_to_hsla(0x8020_4060, 0.45));

        let fallback = resolve_placeholder_hsla(None, 0xFF11_1111, 1.0);
        assert_eq!(fallback, argb_to_hsla(0xFF11_1111, 0.5));
    }
}
