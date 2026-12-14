//! CSS `outline` (`solid`, `dashed`, `dotted`, rounded, `outline-offset`) and Chromium UA focus ring.

use bake_css::CssOutlineStyle;
use bake_svg::{BoxCanvas, RoundedRect, SvgRgba};

use super::geometry::argb_to_svg_rgba;

/// Blink (`StrokeData::SetupPaintDashPathEffect`) switches dashed stroke ratios by zoomed
/// device-pixel thickness: `>= 3` device px uses `2:1` (`dash=2w, gap=1w, step=3w`);
/// `< 3` device px uses `3:2` (`dash=3w, gap=2w, step=5w`).
fn dash_ratios_for_thickness(width: f32, scale: f32) -> (f32, f32) {
    let device_thickness = width * scale.max(1.0);
    if device_thickness >= 3.0 {
        (2.0, 3.0)
    } else {
        (3.0, 5.0)
    }
}

/// Draw a CSS `outline` (`solid`, `dashed`, or `dotted`, with optional `outline-offset` and
/// rounded corners) into `canvas` in box-local CSS coordinates.
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_outline(
    canvas: &mut BoxCanvas,
    w: f32,
    h: f32,
    clamped_r: [f32; 4],
    style: CssOutlineStyle,
    width: f32,
    offset: f32,
    color: SvgRgba,
    scale: f32,
) {
    if style == CssOutlineStyle::None || width <= 0.0 || color.a <= 0.0 {
        return;
    }
    let inner_out = offset;
    let outer_out = offset + width;
    let out_radii = clamped_r.map(|r| {
        if r > 0.0 {
            let v = (r + outer_out).max(0.0);
            (v, v)
        } else {
            (0.0, 0.0)
        }
    });
    let in_radii = clamped_r.map(|r| {
        if r > 0.0 {
            let v = (r + inner_out).max(0.0);
            (v, v)
        } else {
            (0.0, 0.0)
        }
    });
    let outer = RoundedRect::new(
        -outer_out,
        -outer_out,
        (w + 2.0 * outer_out).max(0.0),
        (h + 2.0 * outer_out).max(0.0),
        out_radii,
    );
    let inner = RoundedRect::new(
        -inner_out,
        -inner_out,
        (w + 2.0 * inner_out).max(0.0),
        (h + 2.0 * inner_out).max(0.0),
        in_radii,
    );

    match style {
        CssOutlineStyle::Solid => {
            canvas.fill_ring(&outer, &inner, color);
        }
        CssOutlineStyle::Dashed => {
            let (ox, oy, or_, ob_) = outer.rect;
            let ow = (or_ - ox).max(0.0);
            let oh = (ob_ - oy).max(0.0);
            let (dash_mult, step_mult) = dash_ratios_for_thickness(width, scale);
            let draw_h_dashes = |canvas: &mut BoxCanvas, y: f32| {
                let nominal_dash = dash_mult * width;
                let nominal_step = step_mult * width;
                if ow <= nominal_dash * 1.5 {
                    canvas.fill_rect(ox, y, ow, width, color);
                    return;
                }
                let n = ((ow - nominal_dash) / nominal_step).round().max(1.0) as usize;
                let step = (ow - nominal_dash) / (n as f32);
                let dash = nominal_dash.min((step - width).max(width));
                for i in 0..=n {
                    let sx = ox + (i as f32) * step;
                    let ex = if i == n {
                        ox + ow
                    } else {
                        (sx + dash).min(ox + ow)
                    };
                    canvas.fill_rect(sx, y, (ex - sx).max(0.0), width, color);
                }
            };
            let draw_v_dashes = |canvas: &mut BoxCanvas, x: f32| {
                let nominal_dash = dash_mult * width;
                let nominal_step = step_mult * width;
                if oh <= nominal_dash * 1.5 {
                    canvas.fill_rect(x, oy, width, oh, color);
                    return;
                }
                let n = ((oh - nominal_dash) / nominal_step).round().max(1.0) as usize;
                let step = (oh - nominal_dash) / (n as f32);
                let dash = nominal_dash.min((step - width).max(width));
                for i in 0..=n {
                    let sy = oy + (i as f32) * step;
                    let ey = if i == n {
                        oy + oh
                    } else {
                        (sy + dash).min(oy + oh)
                    };
                    canvas.fill_rect(x, sy, width, (ey - sy).max(0.0), color);
                }
            };
            draw_h_dashes(canvas, oy);
            draw_h_dashes(canvas, oy + oh - width);
            draw_v_dashes(canvas, ox);
            draw_v_dashes(canvas, ox + ow - width);
        }
        CssOutlineStyle::Dotted => {
            let r = width * 0.5;
            let (ox, oy, or_, ob_) = outer.rect;
            let x0 = ox + r;
            let x1 = or_ - r;
            let y0 = oy + r;
            let y1 = ob_ - r;
            let draw_dot = |canvas: &mut BoxCanvas, cx: f32, cy: f32| {
                let circle = RoundedRect::new(cx - r, cy - r, width, width, [(r, r); 4]);
                canvas.fill_rrect(&circle, color);
            };
            let h_len = (x1 - x0).max(0.0);
            let h_n = ((h_len / (2.0 * width)).round() as usize).max(1);
            let h_step = h_len / (h_n as f32);
            for i in 0..=h_n {
                let cx = x0 + (i as f32) * h_step;
                draw_dot(canvas, cx, y0);
                draw_dot(canvas, cx, y1);
            }
            let v_len = (y1 - y0).max(0.0);
            let v_n = ((v_len / (2.0 * width)).round() as usize).max(1);
            let v_step = v_len / (v_n as f32);
            for i in 0..=v_n {
                let cy = y0 + (i as f32) * v_step;
                draw_dot(canvas, x0, cy);
                draw_dot(canvas, x1, cy);
            }
        }
        _ => {}
    }
}

/// Chromium's auto focus ring straddles the border edge (`[-1..+1]` in `#005FCC`) with a
/// `1px` outer white halo (`[+1..+2]`) so it stays legible over dark surfaces.
pub(super) fn paint_ua_focus_ring(
    canvas: &mut BoxCanvas,
    w: f32,
    h: f32,
    clamped_r: [f32; 4],
    scale: f32,
) {
    paint_outline(
        canvas,
        w,
        h,
        clamped_r,
        CssOutlineStyle::Solid,
        1.0,
        1.0,
        argb_to_svg_rgba(0xFFFFFFFF),
        scale,
    );
    paint_outline(
        canvas,
        w,
        h,
        clamped_r,
        CssOutlineStyle::Solid,
        2.0,
        -1.0,
        argb_to_svg_rgba(0xFF005FCC),
        scale,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_svg::Transform;

    #[test]
    fn dash_ratios_switch_at_three_device_pixels() {
        assert_eq!(dash_ratios_for_thickness(2.0, 1.0), (3.0, 5.0));
        assert_eq!(dash_ratios_for_thickness(2.9, 1.0), (3.0, 5.0));
        assert_eq!(dash_ratios_for_thickness(3.0, 1.0), (2.0, 3.0));
        assert_eq!(dash_ratios_for_thickness(2.0, 2.0), (2.0, 3.0));
    }

    #[test]
    fn dotted_outline_draws_dots_and_leaves_interior_clear() {
        let mut canvas =
            BoxCanvas::new(40, 40, Transform::new(1.0, 0.0, 0.0, 1.0, 10.0, 10.0), (0, 0)).unwrap();
        paint_outline(
            &mut canvas,
            20.0,
            20.0,
            [0.0; 4],
            CssOutlineStyle::Dotted,
            4.0,
            0.0,
            SvgRgba::new(1.0, 0.0, 0.0, 1.0),
            1.0,
        );
        let data = canvas.finish().data;
        // Center of box (20, 20) in canvas coords is untouched.
        let center = (20 * 40 + 20) * 4;
        assert_eq!(data[center + 3], 0);
        // Top-left dot center at box (-2, -2) -> canvas (8, 8) is opaque red.
        let dot = (8 * 40 + 8) * 4;
        assert_eq!(&data[dot..dot + 4], &[255, 0, 0, 255]);
    }
}
