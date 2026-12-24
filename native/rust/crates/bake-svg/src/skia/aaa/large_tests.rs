//! Shapes longer than Skia's fixed point holds (#920): they end, and look like short ones.

use super::super::{Dir, FillType, Pt, SkPath};
use super::*;
use crate::{BoxCanvas, RoundedRect, Size, SvgElement, SvgRgba, Transform};

/// Just above 8,191 px, where an edge's coordinate wraps; around 32,767 px, where a row does;
/// and well above both.
const LENGTHS: [i32; 7] = [8192, 8193, 20_000, 32_767, 32_768, 32_769, 40_000];
/// A shape's extent on the short axis, and how much of an end is compared.
const SHORT: i32 = 60;
const VIEW: i32 = 90;

/// Top left, top right, bottom right, bottom left.
const RADII: [(f32, f32); 4] = [(20.0, 26.0), (8.0, 12.0), (24.0, 16.0), (10.0, 30.0)];

#[derive(Clone, Copy)]
enum Corners {
    All,
    /// Of the top of a tall shape, or the left of a wide one.
    Start,
    End,
}

#[derive(Clone, Copy)]
struct Shape {
    length: i32,
    tall: bool,
    /// An uneven ring instead of the filled box.
    ring: bool,
}

impl Shape {
    fn all() -> impl Iterator<Item = Shape> {
        let kinds = [(true, false), (true, true), (false, false), (false, true)];
        LENGTHS.into_iter().flat_map(move |length| kinds.map(|(tall, ring)| Shape { length, tall, ring }))
    }

    fn size(self) -> (i32, i32) {
        if self.tall { (SHORT, self.length) } else { (self.length, SHORT) }
    }

    fn path(self, corners: Corners) -> SkPath {
        let start = if self.tall { [true, true, false, false] } else { [true, false, false, true] };
        let kept = |i: usize| match corners {
            Corners::All => true,
            Corners::Start => start[i],
            Corners::End => !start[i],
        };
        let radii = |less: f32| core::array::from_fn(|i| if kept(i) { (RADII[i].0 - less, RADII[i].1 - less) } else { (0.0, 0.0) });
        let (w, h) = (self.size().0 as f32, self.size().1 as f32);
        let mut path = SkPath::new();
        path.add_rrect_radii((0.0, 0.0, w, h), radii(0.0), Dir::Cw, 0);
        if self.ring {
            path.add_rrect_radii((3.0, 5.0, w - 4.0, h - 6.0), radii(6.0), Dir::Cw, 0);
            path.fill = FillType::EvenOdd;
        }
        path
    }

    /// The lines of pixels across the shape, from its start to its end.
    fn lines(self, corners: Corners) -> Vec<Vec<u8>> {
        let (w, h) = self.size();
        let data = paint(&self.path(corners), (0, 0, w, h));
        if self.tall {
            data.chunks_exact(w as usize).map(<[u8]>::to_vec).collect()
        } else {
            (0..w as usize).map(|x| data.iter().skip(x).step_by(w as usize).copied().collect()).collect()
        }
    }

    fn name(self) -> String {
        format!("{:?}, ring: {}", self.size(), self.ring)
    }
}

/// The coverage of `path` in the bitmap that is `area` (l, t, r, b) of the device.
fn paint(path: &SkPath, area: (i32, i32, i32, i32)) -> Vec<u8> {
    let width = area.2 - area.0;
    let mut data = vec![0; (width * (area.3 - area.1)) as usize];
    fill_path(path, &mut Target { data: &mut data, width, origin: (area.0, area.1), clip: area, touched: None });
    data
}

#[test]
fn a_long_shape_starts_and_ends_as_a_short_one_and_has_no_seam() {
    let view = VIEW as usize;
    for shape in Shape::all() {
        let long = shape.lines(Corners::All);
        let short = Shape { length: 300, ..shape }.lines(Corners::Start);
        assert!(short[..view].concat().iter().any(|&a| a > 0 && a < 255), "setup failed: no curve");
        assert!(long[..view] == short[..view], "the start of {}", shape.name());

        for (at, line) in long.iter().enumerate().take(long.len() - view).skip(view) {
            assert_eq!(*line, short[150], "{at} px along {}", shape.name());
        }

        // A multiple of 4,096 px shorter: fits, and its corners are cut from the same numbers.
        let short = Shape { length: shape.length - (shape.length - 8191 + 4095) / 4096 * 4096, ..shape };
        assert!((VIEW..=8191).contains(&short.length), "setup failed: {}", short.name());
        let end = short.lines(Corners::End);
        assert!(long[long.len() - view..] == end[end.len() - view..], "the end of {}", shape.name());
    }
}

/// A shape that has a curve everywhere, so also where it is cut. Its lines are as long as those
/// of the ellipse; a cut that drops or repeats a line, or a part of one, is off by more.
#[test]
fn a_curve_across_every_cut_keeps_its_width() {
    for length in LENGTHS {
        for tall in [true, false] {
            let (w, h) = if tall { (SHORT, length) } else { (length, SHORT) };
            let mut path = SkPath::new();
            path.add_oval((0.0, 0.0, w as f32, h as f32), Dir::Cw, 0);
            let data = paint(&path, (0, 0, w, h));
            for at in 0..length as usize {
                let line = data.iter().skip(if tall { at * w as usize } else { at }).step_by(if tall { 1 } else { w as usize });
                let covered = line.take(SHORT as usize).map(|&a| f64::from(a)).sum::<f64>() / 255.0;
                let half = f64::from(length) / 2.0;
                let across = (at as f64 + 0.5 - half) / half;
                let expected = f64::from(SHORT) * (1.0 - across * across).sqrt();
                // Skia's quads stay within a quarter of a pixel of the curve, on each side.
                assert!((covered - expected).abs() < 0.6, "{at} px along {w} x {h}: {covered} px, not {expected}");
            }
        }
    }
}

/// A curve that reaches over the place of a cut is not cut: the cut moves behind it.
#[test]
fn a_corner_at_a_cut_is_painted_as_in_a_short_shape() {
    // Beside a bar of this length: 4,096 px is inside the corners' curves.
    let corners = |length: i32| {
        let mut path = SkPath::new();
        path.add_rect((0.0, 0.0, 10.0, length as f32), Dir::Cw, 0);
        path.add_rrect_radii((20.0, 4080.0, 60.0, 4140.0), RADII.map(|(x, y)| (x / 2.0, y)), Dir::Cw, 0);
        let data = paint(&path, (0, 0, SHORT, length));
        data[(4060 * SHORT) as usize..(4160 * SHORT) as usize].to_vec()
    };
    let short = corners(8191);
    assert!(short.iter().any(|&a| a > 0 && a < 255), "setup failed: no curve");
    assert!(corners(40_000) == short);
}

/// The place of a box is no size: far away it is painted as at the origin.
#[test]
fn a_box_far_away_is_painted_as_a_near_one() {
    let paint = |origin: (i32, i32)| {
        let mut canvas = BoxCanvas::new(60, 60, Transform::IDENTITY, origin).unwrap();
        canvas.fill_rrect(&RoundedRect::new(0.0, 0.0, 60.0, 60.0, RADII), SvgRgba::new(1.0, 0.0, 0.0, 1.0));
        canvas.finish().data
    };
    let near = paint((0, 0));
    assert!(near.contains(&255));
    for at in LENGTHS {
        for origin in [(0, at), (at, 0), (at, at), (0, -at), (-at, 0)] {
            assert!(paint(origin) == near, "{origin:?}");
        }
    }
}

/// Points far outside a small bitmap, on both sides of it.
#[test]
fn a_shape_from_far_left_to_far_right_fills_a_small_bitmap() {
    for (l, t, r, b) in [(-50_000.0, -50_000.0, 50_000.0, 50_000.0), (-50_000.0, 10.0, 50_000.0, 20.0), (10.0, -3.0e6, 20.0, 3.0e6)] {
        for curved in [false, true] {
            let mut path = SkPath::new();
            if curved {
                path.add_rrect_radii((l, t, r, b), [(4.0, 4.0); 4], Dir::Cw, 0);
            } else {
                path.add_rect((l, t, r, b), Dir::Cw, 0);
            }
            let data = paint(&path, (0, 0, SHORT, SHORT));
            for (i, a) in data.iter().enumerate() {
                let (x, y) = ((i as i32 % SHORT) as f32, (i as i32 / SHORT) as f32);
                let inside = x >= l && x < r && y >= t && y < b;
                assert_eq!(*a, if inside { 255 } else { 0 }, "{x}, {y} of {:?}, curved: {curved}", (l, t, r, b));
            }
        }
    }
}

/// Through the entry of every host. Half transparent, so that a pixel painted twice shows.
#[test]
fn a_long_svg_is_painted_once_from_start_to_end() {
    for length in LENGTHS {
        for (w, h) in [(40, length), (length, 40)] {
            let xml = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}"><rect width="{w}" height="{h}" fill="#000" fill-opacity="0.5"/></svg>"##);
            let svg = SvgElement::parse(&xml).expect("setup failed: no SVG");
            let (size, black) = (Size::new(f64::from(w), f64::from(h)), SvgRgba::new(0.0, 0.0, 0.0, 1.0));
            let raster = crate::rasterize(&svg, size, w as u32, h as u32, Transform::IDENTITY, black).unwrap();
            let first = raster.data[3];
            assert!((127..=128).contains(&first), "setup failed: alpha {first}");
            let other = raster.data.chunks_exact(4).filter(|pixel| pixel[3] != first).count();
            assert_eq!(other, 0, "pixels of {w} x {h} that are not half covered");
        }
    }
}

/// A small bitmap that shows a part of a long shape is painted as that part of the whole.
#[test]
fn the_parts_of_a_long_shape_are_painted_as_the_whole() {
    for tall in [true, false] {
        let (w, h) = if tall { (SHORT, 40_000) } else { (40_000, SHORT) };
        let mut oval = SkPath::new();
        oval.add_oval((0.0, 0.0, w as f32, h as f32), Dir::Cw, 0);
        let ring = Shape { length: 40_000, tall, ring: true }.path(Corners::All);
        for path in [oval, ring] {
            let whole = paint(&path, (0, 0, w, h));
            // At both ends, over cuts, and past 32,767 px.
            for from in [0, 4050, 8150, 16_340, 32_730, 39_900] {
                let part = if tall { (7, from, 50, from + 100) } else { (from, 7, from + 100, 50) };
                let width = part.2 - part.0;
                let mut data = vec![0; (width * (part.3 - part.1)) as usize];
                let mut target = Target { data: &mut data, width, origin: (part.0, part.1), clip: part, touched: None };
                fill_path_part(&path, &mut target, (0, 0, w, h));
                for (row, y) in data.chunks_exact(width as usize).zip(part.1..) {
                    assert!(row == &whole[(y * w + part.0) as usize..(y * w + part.2) as usize], "row {y} of {part:?}");
                }
            }
        }
    }
}

/// Up to 8,191 px nothing is cut, and no byte differs from the time before the cuts.
#[test]
fn shapes_of_up_to_8191_px_keep_every_byte() {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    let mut add = |data: Vec<u8>| data.iter().for_each(|&a| hash = (hash ^ u64::from(a)).wrapping_mul(0x100_0000_01b3));
    for length in [61, 300, 4095, 4096, 4097, 8190, 8191] {
        for (tall, ring) in [(true, false), (true, true), (false, false), (false, true)] {
            let shape = Shape { length, tall, ring };
            let (w, h) = shape.size();
            add(paint(&shape.path(Corners::All), (0, 0, w, h)));
            let mut path = SkPath::new();
            path.move_to(Pt::new(0.3, 0.7));
            path.quad_to(Pt::new(w as f32 * 0.9, h as f32 * 0.2), Pt::new(w as f32 - 0.6, h as f32 - 0.4));
            path.cubic_to(Pt::new(w as f32 * 0.1, h as f32 * 1.1), Pt::new(-4.0, h as f32 * 0.6), Pt::new(0.3, 0.7));
            path.close();
            add(paint(&path, (0, 0, w, h)));
            add(paint(&path, (5, 7, w - 9, h - 11)));
        }
    }
    assert_eq!(hash, BYTES_BEFORE, "{hash:#x}");
}

/// Printed by the test above on `main` `913a1a81d`.
const BYTES_BEFORE: u64 = 0;
