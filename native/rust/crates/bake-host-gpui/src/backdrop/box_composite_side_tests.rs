//! Boxes whose border sides differ in color, or are missing at a line end (#883).
use bake_core::paint_effects::replay::BorderPaint;
use bake_core::style::Frame;

use super::tests::sample_record;
use super::*;

const RED: u32 = 0xFFFF_0000;
const GREEN: u32 = 0xFF00_FF00;
const BLUE: u32 = 0xFF00_00FF;
const HALF_RED: u32 = 0x80FF_0000;
const WHITE: [u8; 4] = [255; 4];

struct Border {
    widths: [f32; 4],
    colors: [u32; 4],
    styles: [u8; 4],
}

/// A border without the side `cut`, as an inline box has it at a line end.
fn cut(cut: usize, color: u32, style: u8) -> Border {
    let side = |i: usize| i != cut;
    Border {
        widths: std::array::from_fn(|i| if side(i) { 4. } else { 0. }),
        colors: std::array::from_fn(|i| if side(i) { color } else { 0 }),
        styles: std::array::from_fn(|i| if side(i) { style } else { 3 }),
    }
}

fn record(border: Border, radius: f32, background: u32) -> PaintRecord {
    let bounds = Frame {
        x: 0.,
        y: 0.,
        w: 40.,
        h: 40.,
    };
    let mut rec = sample_record(bounds, 1., PaintContent::Box);
    let Border {
        widths,
        colors,
        styles,
    } = border;
    rec.border = BorderPaint::resolve(widths, colors, styles, false, false, [[radius; 2]; 4], None);
    (rec.border_widths, rec.border_colors, rec.border_styles) = (widths, colors, styles);
    (rec.radius, rec.bg_argb) = ([radius; 4], background);
    rec
}

/// The box on a white page.
fn painted(rec: &PaintRecord) -> impl Fn(usize, usize) -> [u8; 4] + use<> {
    let mut canvas = BackdropCanvas::new(0, 0, 40, 40, 0xFFFF_FFFF);
    composite_record_box(&mut canvas, rec, 1., [0, 0, 40, 40]);
    let pixels = canvas.rgba;
    move |x, y| std::array::from_fn(|i| pixels[(y * 40 + x) * 4 + i])
}

fn near(actual: [u8; 4], expected: [u8; 4]) -> bool {
    actual.iter().zip(expected).all(|(a, e)| a.abs_diff(e) <= 2)
}

#[test]
fn a_rounded_box_with_a_background_keeps_a_border_of_four_colors() {
    let four = Border {
        widths: [4.; 4],
        colors: [RED, GREEN, BLUE, 0xFF00_0000],
        styles: [0; 4],
    };
    let at = painted(&record(four, 10., 0xFFFF_FF00));
    assert_eq!(at(20, 1), [255, 0, 0, 255], "top");
    assert_eq!(at(38, 20), [0, 255, 0, 255], "right");
    assert_eq!(at(20, 38), [0, 0, 255, 255], "bottom");
    assert_eq!(at(1, 20), [0, 0, 0, 255], "left");
    assert_eq!(at(20, 20), [255, 255, 0, 255], "background");
    assert_eq!(at(0, 0), WHITE, "outside the corner");
}

#[test]
fn a_border_of_four_colors_does_not_fill_the_round_corners() {
    let four = Border {
        widths: [4.; 4],
        colors: [RED, GREEN, BLUE, 0xFF00_0000],
        styles: [0; 4],
    };
    let at = painted(&record(four, 10., 0));
    for (x, y) in [(0, 0), (39, 0), (39, 39), (0, 39)] {
        assert_eq!(at(x, y), WHITE, "({x}, {y})");
    }
    assert_eq!(at(20, 1), [255, 0, 0, 255], "setup failed: no border");
}

#[test]
fn a_rounded_box_draws_the_sides_that_a_line_end_leaves() {
    for side in 0..4 {
        let at = painted(&record(cut(side, BLUE, 0), 10., 0xFFFF_FF00));
        let points = [(20, 1), (38, 20), (20, 38), (1, 20)];
        for (i, (x, y)) in points.into_iter().enumerate() {
            let expected = if i == side {
                [255, 255, 0, 255]
            } else {
                [0, 0, 255, 255]
            };
            assert_eq!(at(x, y), expected, "side {i} without side {side}");
        }
    }
}

#[test]
fn a_rounded_box_with_only_a_bottom_border_draws_it_inside_its_corners() {
    let bottom = Border {
        widths: [0., 0., 4., 0.],
        colors: [0, 0, BLUE, 0],
        styles: [3, 3, 0, 3],
    };
    let at = painted(&record(bottom, 10., 0xFFFF_FF00));
    assert_eq!(at(20, 38), [0, 0, 255, 255], "bottom");
    assert_eq!(at(0, 39), WHITE, "outside the corner");
    assert_eq!(at(20, 1), [255, 255, 0, 255], "top");
}

#[test]
fn a_translucent_border_with_a_cut_side_is_painted_once() {
    let once = [255, 127, 127, 255];
    for side in 0..4 {
        // Square corners: the pixel in the corner across from the cut side has two sides.
        let at = painted(&record(cut(side, HALF_RED, 0), 0., 0));
        let corner = [(1, 38), (1, 1), (38, 1), (38, 38)][side];
        assert!(
            near(at(corner.0, corner.1), once),
            "{:?} without side {side}",
            at(corner.0, corner.1)
        );
        // Round corners over a white background, on the diagonal of the same corner.
        let at = painted(&record(cut(side, HALF_RED, 0), 10., 0xFFFF_FFFF));
        let corner = [(4, 35), (4, 4), (35, 4), (35, 35)][side];
        assert!(
            near(at(corner.0, corner.1), once),
            "{:?} without side {side}",
            at(corner.0, corner.1)
        );
    }
}

#[test]
fn a_dashed_or_dotted_side_is_left_to_the_painter_it_had() {
    for style in [1, 2] {
        for side in 0..4 {
            let rec = record(cut(side, RED, style), 10., 0xFFFF_FF00);
            assert_eq!(
                rec.border.uniform, None,
                "style {style} without side {side}"
            );
            assert_eq!(rec.sided_box(0), None, "style {style} without side {side}");
        }
        let whole = Border {
            widths: [4.; 4],
            colors: [RED; 4],
            styles: [style; 4],
        };
        let rec = record(whole, 10., 0);
        assert_eq!(rec.border.uniform, Some(RED), "style {style}");
        assert!(
            !rec.border.solid && rec.sided_box(0).is_none(),
            "style {style}"
        );
        let mixed = Border {
            widths: [4.; 4],
            colors: [RED, BLUE, RED, RED],
            styles: [0, 0, style, 0],
        };
        assert_eq!(
            record(mixed, 10., 0).sided_box(0),
            None,
            "one side of style {style}"
        );
    }
    let solid = Border {
        widths: [4.; 4],
        colors: [RED, BLUE, RED, RED],
        styles: [0; 4],
    };
    assert!(
        record(solid, 10., 0).sided_box(0).is_some(),
        "setup failed: no box is drawn in one piece"
    );
}
