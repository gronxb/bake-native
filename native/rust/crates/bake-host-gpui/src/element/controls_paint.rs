//! Native form control painting (Progress, Meter, Toggle, Checkbox, Radio,
//! TextInput, TextArea) for `BakeGpuiRootElement`.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::controls::ControlKind;
use gpui::{
    App, BorderStyle, Bounds, BoxShadow, Corners, Edges, Hsla, PathBuilder, Pixels, Window, point,
    px, quad, size,
};

use crate::scene::PaintRecord;

use super::geometry::argb_to_hsla;
use super::text_field_paint::paint_text_control;

pub(super) struct ControlPaintParams<'a> {
    pub rec: &'a PaintRecord,
    pub bounds: Bounds<Pixels>,
    pub clamped_r: [f32; 4],
    pub corners: Corners<Pixels>,
    pub has_bg: bool,
    pub has_border: bool,
    pub default_font: Option<&'a str>,
    pub app_fonts: &'a Rc<RefCell<crate::fonts::AppFontRegistry>>,
    pub kind: ControlKind,
    pub fraction: f32,
    pub accent: Option<u32>,
    pub value: &'a str,
    pub lines: Option<&'a [crate::text_field::FieldLine]>,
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
    pub font_family: &'a [String],
    pub font_size: f32,
    pub font_weight: u16,
    pub italic: bool,
    pub text_align: u8,
    pub letter_spacing: f32,
    pub insets: [f32; 4],
    pub scroll: crate::text_field::Scroll,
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

/// Returns the lines of text drawn, 0 for a control that shows none.
pub(super) fn paint_control_content(p: &ControlPaintParams<'_>, window: &mut Window, cx: &mut App) -> u32 {
    let mut lines = 0;
    let ctrl_opacity = if p.disabled { p.rec.opacity * 0.45 } else { p.rec.opacity };
    let accent_color = p.accent.unwrap_or(if p.dark_mode { 0xFF99C8FF } else { 0xFF0075FF });
    match p.kind {
        ControlKind::Progress | ControlKind::Meter => {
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
        ControlKind::None | ControlKind::Slider => {}
        _ => lines = paint_text_control(p, ctrl_opacity, window, cx),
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
    lines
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
    fn resolve_placeholder_hsla_uses_styled_argb_or_half_opacity_fallback() {
        let styled = resolve_placeholder_hsla(Some(0x8020_4060), 0xFF11_1111, 1.0);
        assert_eq!(styled, argb_to_hsla(0x8020_4060, 1.0));

        let styled_disabled = resolve_placeholder_hsla(Some(0x8020_4060), 0xFF11_1111, 0.45);
        assert_eq!(styled_disabled, argb_to_hsla(0x8020_4060, 0.45));

        let fallback = resolve_placeholder_hsla(None, 0xFF11_1111, 1.0);
        assert_eq!(fallback, argb_to_hsla(0xFF11_1111, 0.5));
    }
}
