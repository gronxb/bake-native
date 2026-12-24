//! The painted sides of a rounded box against Chromium's own pixels, and by hand (#883).
use bake_svg::Transform;

use super::*;

const RED: u32 = 0xFFFF_0000;
const GREEN: u32 = 0xFF00_FF00;
const BLUE: u32 = 0xFF00_00FF;
const BLACK: u32 = 0xFF00_0000;

type Pixel = [u8; 4];

/// Premultiplied RGBA pixels at `scale` device pixels per CSS px.
fn paint(shape: &SidedBox, scale: f32) -> Vec<Pixel> {
    let [w, h] = [shape.w, shape.h].map(|length| (length * scale) as u32);
    let to_device = Transform::new(scale.into(), 0., 0., scale.into(), 0., 0.);
    let mut canvas = BoxCanvas::new(w, h, to_device, (0, 0)).expect("setup failed: no canvas");
    assert!(
        shape.paint(&mut canvas, 1. / scale),
        "setup failed: not a rounded border"
    );
    canvas
        .finish()
        .data
        .chunks_exact(4)
        .map(|p| [p[0], p[1], p[2], p[3]])
        .collect()
}

fn card(widths: [f32; 4], colors: [u32; 4], background: u32) -> SidedBox {
    SidedBox {
        w: 40.,
        h: 40.,
        corners: [[10.; 2]; 4],
        widths,
        colors,
        background,
        padding_clip: false,
    }
}

fn at(pixels: &[Pixel], x: usize, y: usize) -> Pixel {
    pixels[y * 40 + x]
}

struct Reference {
    name: &'static str,
    shape: SidedBox,
    pixels: Vec<Pixel>,
}

/// The format is described at the top of the file.
fn references() -> Vec<Reference> {
    let hex = |text: &str| u32::from_str_radix(text, 16).expect("setup failed: a color");
    let mut references = Vec::<Reference>::new();
    let file = include_str!("../../tests/fixtures/border-sides-chromium.txt");
    for line in file.lines().filter(|line| !line.starts_with("# ")) {
        if let Some(head) = line.strip_prefix("box ") {
            let fields: Vec<Vec<&'static str>> = head
                .split(" | ")
                .map(|field| field.split(' ').collect())
                .collect();
            let number = |field: usize, i: usize| {
                fields[field][i]
                    .parse::<f32>()
                    .expect("setup failed: a number")
            };
            references.push(Reference {
                name: fields[0][0],
                shape: SidedBox {
                    w: number(0, 1),
                    h: number(0, 2),
                    widths: std::array::from_fn(|i| number(1, i)),
                    colors: std::array::from_fn(|i| 0xFF00_0000 | hex(&fields[2][i][1..])),
                    corners: std::array::from_fn(|i| [number(3, i); 2]),
                    background: 0,
                    padding_clip: false,
                },
                pixels: Vec::new(),
            });
            continue;
        }
        let reference = references
            .last_mut()
            .expect("setup failed: a row before the first box");
        let count = |text: &str| {
            if text.is_empty() {
                1
            } else {
                text.parse().expect("setup failed: a count")
            }
        };
        let (repeat, runs) = line.split_once('*').unwrap_or(("", line));
        let mut row = Vec::new();
        for run in runs.split(' ') {
            let start = run
                .find(|c: char| !c.is_ascii_digit())
                .expect("setup failed: a pixel");
            let (length, pixel) = run.split_at(start);
            let [r, g, b, a] = match pixel {
                "." => [0; 4],
                "t" | "r" | "b" | "l" => {
                    let side = "trbl".find(pixel).unwrap();
                    reference.shape.colors[side].rotate_left(8).to_be_bytes()
                }
                color => hex(&color[1..]).to_be_bytes(),
            };
            let premultiplied = |v: u8| ((u32::from(v) * u32::from(a) + 127) / 255) as u8;
            let pixel = [premultiplied(r), premultiplied(g), premultiplied(b), a];
            row.extend(std::iter::repeat_n(pixel, count(length)));
        }
        for _ in 0..count(repeat) {
            reference.pixels.extend(&row);
        }
    }
    references
}

/// How far a pixel may be off before it counts, of 255: more than the smoothing of an edge.
const LIMIT: u8 = 64;

/// The pixels that differ from Chromium in how much is painted, and those where as much is
/// painted but by another side.
fn differences(actual: &[Pixel], expected: &[Pixel]) -> (usize, usize) {
    assert_eq!(actual.len(), expected.len(), "setup failed: two sizes");
    let mut differences = (0, 0);
    for (a, e) in actual.iter().zip(expected) {
        if a[3].abs_diff(e[3]) > LIMIT {
            differences.0 += 1;
        } else if (0..3).any(|i| a[i].abs_diff(e[i]) > LIMIT) {
            differences.1 += 1;
        }
    }
    differences
}

#[test]
fn rounded_sides_match_chromium() {
    let actual: Vec<_> = references()
        .iter()
        .map(|reference| {
            let (area, side) = differences(&paint(&reference.shape, 2.), &reference.pixels);
            println!(
                "{}: {area} painted differently, {side} by another side",
                reference.name
            );
            (reference.name, area, side)
        })
        .collect();
    // In the last four the curves are cut off by the padding box. Chromium draws that spot in two
    // forms, depending on the colors, so only which side owns a pixel may differ, and by this much.
    assert_eq!(
        actual,
        [
            ("widths-4-16-8-24", 0, 0),
            ("left-0", 0, 0),
            ("one-round-corner", 0, 148),
            ("lens", 0, 241),
            ("uneven-leaf", 0, 15),
            ("cut-leaf", 0, 23),
        ]
    );
}

#[test]
fn the_comparison_with_chromium_rejects_a_wrong_border() {
    for reference in references() {
        let shape = reference.shape;
        let mut swapped = shape;
        swapped.colors.rotate_left(2);
        let (area, side) = differences(&paint(&swapped, 2.), &reference.pixels);
        assert!(
            area == 0 && side > 500,
            "{}: {area} and {side} for other colors",
            reference.name
        );
        let square = SidedBox {
            corners: shape.corners.map(|r| r.map(|r| r * 0.8)),
            ..shape
        };
        let (area, _) = differences(&paint(&square, 2.), &reference.pixels);
        assert!(area > 100, "{}: {area} for smaller corners", reference.name);
    }
}

#[test]
fn a_side_keeps_to_the_round_corners() {
    let pixels = paint(&card([4.; 4], [RED, GREEN, BLUE, BLACK], 0), 1.);
    assert_eq!(at(&pixels, 0, 0), [0; 4], "outside the corner");
    assert_eq!(at(&pixels, 20, 2), [255, 0, 0, 255], "top");
    assert_eq!(at(&pixels, 37, 20), [0, 255, 0, 255], "right");
    assert_eq!(at(&pixels, 20, 37), [0, 0, 255, 255], "bottom");
    assert_eq!(at(&pixels, 2, 20), [0, 0, 0, 255], "left");
    assert_eq!(at(&pixels, 20, 20), [0; 4], "inside");
}

#[test]
fn a_translucent_side_is_painted_once_over_the_background() {
    let half_red = 0x80FF_0000;
    let pixels = paint(
        &card([4., 4., 4., 0.], [half_red, half_red, BLUE, 0], 0xFFFF_FFFF),
        1.,
    );
    let once = at(&pixels, 20, 2);
    assert!(
        once[1].abs_diff(127) <= 1 && once[0] == 255 && once[3] == 255,
        "{once:?}"
    );
    // On the join of the top and the right side, 2 px from the corner of the padding box.
    assert_eq!(at(&pixels, 35, 4), once, "where two sides meet");
    assert_eq!(
        at(&pixels, 0, 20),
        [255; 4],
        "the side without a border shows the background"
    );
}

#[test]
fn an_opaque_border_hides_the_edge_of_the_background() {
    let pixels = paint(&card([4.; 4], [BLACK, BLACK, BLACK, BLUE], 0xFFFF_FFFF), 1.);
    // Only the border reaches the smoothed edge: no white in it.
    let light = (0..10)
        .flat_map(|y| (0..10).map(move |x| (x, y)))
        .find(|&(x, y)| {
            let [r, g, _, a] = at(&pixels, x, y);
            let distance = (9.5 - x as f32).hypot(9.5 - y as f32);
            distance > 9. && a > 0 && (r > 3 || g > 3)
        });
    assert_eq!(light, None, "the background shines through");
    assert_eq!(at(&pixels, 20, 20), [255; 4]);
}

#[test]
fn a_background_clipped_to_the_padding_box_stays_inside_the_border() {
    let clipped = SidedBox {
        padding_clip: true,
        ..card([4.; 4], [RED, 0, RED, RED], 0xFFFF_FFFF)
    };
    let pixels = paint(&clipped, 1.);
    assert_eq!(at(&pixels, 37, 20), [0; 4], "under the transparent side");
    assert_eq!(at(&pixels, 35, 20), [255; 4]);
    let whole = paint(
        &SidedBox {
            padding_clip: false,
            ..clipped
        },
        1.,
    );
    assert_eq!(at(&whole, 37, 20), [255; 4], "border-box");
}

#[test]
fn a_masked_box_paints_its_sides_along_the_round_corners() {
    let spec = super::super::BoxEffectSpec {
        w: 40.,
        h: 40.,
        radii: [10.; 4],
        border_widths: [0.; 4],
        border_color: 0,
        bg_argb: 0,
        text_color_argb: BLACK,
        background_clip: 0,
        css_background: Default::default(),
        css_effects: Default::default(),
        children: Vec::new(),
        clip_children: false,
        ua_focus_ring: false,
    };
    let sides = Some(([4.; 4], [RED, GREEN, BLUE, BLACK]));
    let mask = [255; 40 * 40];
    let bitmap = super::super::raster_masked_box_effects_premul_rgba(
        &spec, 1., 0, 0, sides, None, 40, 40, &mask,
    )
    .expect("setup failed: no bitmap");
    assert_eq!(
        (bitmap.width, bitmap.height),
        (40, 40),
        "setup failed: another size"
    );
    let pixels: Vec<Pixel> = bitmap
        .premul_rgba
        .chunks_exact(4)
        .map(|p| [p[0], p[1], p[2], p[3]])
        .collect();
    assert_eq!(at(&pixels, 0, 0), [0; 4], "outside the corner");
    assert_eq!(
        pixels,
        paint(&card([4.; 4], [RED, GREEN, BLUE, BLACK], 0), 1.)
    );
}
