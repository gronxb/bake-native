//! Pixel and DIP arithmetic, apart from Win32 so every OS tests it.

/// Physical pixels per DIP of a window whose DPI is `dpi` (96 is 100 %).
pub fn scale_of_dpi(dpi: u32) -> f64 {
    if dpi == 0 { 1.0 } else { f64::from(dpi) / 96.0 }
}

/// A DIP coordinate in physical pixels.
pub fn to_px(dip: f64, scale: f64) -> i32 {
    (dip * scale).round() as i32
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A screen rectangle (`left, top, right, bottom` in physical pixels) in DIPs from `origin`, the
/// screen position of the window's client area.
pub fn to_dips(edges: (i32, i32, i32, i32), origin: (i32, i32), scale: f64) -> Rect {
    let (left, top, right, bottom) = edges;
    Rect {
        x: f64::from(left - origin.0) / scale,
        y: f64::from(top - origin.1) / scale,
        width: f64::from(right - left) / scale,
        height: f64::from(bottom - top) / scale,
    }
}

/// A DIP rectangle (x, y, width, height) in physical pixels. Each edge is rounded on its own, so
/// two rectangles that share an edge in DIPs share it in pixels.
pub fn rect_px(rect: (f64, f64, f64, f64), scale: f64) -> (i32, i32, i32, i32) {
    let (x, y, width, height) = rect;
    let (left, top) = (to_px(x, scale), to_px(y, scale));
    (left, top, to_px(x + width, scale) - left, to_px(y + height, scale) - top)
}

/// The part of a `source` (width, height) image that the `wanted` rectangle (x, y, width, height)
/// covers, as (x, y, width, height); `None` when they do not overlap.
pub fn crop_within(source: (u32, u32), wanted: (i32, i32, i32, i32)) -> Option<(u32, u32, u32, u32)> {
    let (x, y, width, height) = wanted;
    let left = x.max(0);
    let top = y.max(0);
    let right = x.saturating_add(width).min(source.0 as i32);
    let bottom = y.saturating_add(height).min(source.1 as i32);
    (right > left && bottom > top).then(|| (left as u32, top as u32, (right - left) as u32, (bottom - top) as u32))
}

/// Where on the screen a frame of `size` (width, height) that shows a window starts: the corner
/// of the first of the window's `bounds` (left, top, right, bottom) that has that size. Windows
/// composes a window as it is drawn, or with the invisible borders it is resized by, by version.
pub fn frame_origin(size: (u32, u32), bounds: &[(i32, i32, i32, i32)]) -> Option<(i32, i32)> {
    let fits = |b: &&(i32, i32, i32, i32)| {
        i64::from(b.2) - i64::from(b.0) == i64::from(size.0) && i64::from(b.3) - i64::from(b.1) == i64::from(size.1)
    };
    bounds.iter().find(fits).map(|b| (b.0, b.1))
}

/// The `crop` (x, y, width, height) of 4-byte pixels that are `source_width` wide. The crop must
/// lie inside the image (`crop_within`).
pub fn crop_pixels(pixels: &[u8], source_width: u32, crop: (u32, u32, u32, u32)) -> Vec<u8> {
    let (x, y, width, height) = crop;
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    for row in y..y + height {
        let start = ((row * source_width + x) * 4) as usize;
        out.extend_from_slice(&pixels[start..start + (width * 4) as usize]);
    }
    out
}

/// The share of 4-byte pixels brighter than near-black: 0 for a capture that got nothing.
pub fn lit_share(pixels: &[u8]) -> f64 {
    let total = pixels.len() / 4;
    if total == 0 {
        return 0.0;
    }
    let lit = pixels.chunks_exact(4).filter(|p| u32::from(p[0]) + u32::from(p[1]) + u32::from(p[2]) > 24).count();
    lit as f64 / total as f64
}

/// The points a pointer visits along `path`: every corner, and points at most `step` apart
/// between two corners, so a drag is a movement and not a jump.
pub fn path_points(path: &[(f64, f64)], step: f64) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = path.first().copied().into_iter().collect();
    for pair in path.windows(2) {
        let ((x0, y0), (x1, y1)) = (pair[0], pair[1]);
        let distance = (x1 - x0).hypot(y1 - y0);
        let parts = if step > 0.0 { (distance / step).ceil().max(1.0) as usize } else { 1 };
        for part in 1..=parts {
            let t = part as f64 / parts as f64;
            out.push((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t));
        }
    }
    out
}

/// The left, top, right and bottom edges of a rectangle on the screen, in physical pixels.
pub type Edges = (i32, i32, i32, i32);

/// Whether `point` is inside `edges`. The right and bottom edges are outside, as in Win32.
pub fn covers(edges: Edges, point: (i32, i32)) -> bool {
    let (left, top, right, bottom) = edges;
    (left..right).contains(&point.0) && (top..bottom).contains(&point.1)
}

/// The nearest top left for `window`, in its size, that leaves `pointer` at least `gap` pixels outside it. The
/// window stays inside `area`; one that is higher or wider than `area` keeps its place in that direction, and moves
/// in the other. None: there is no such place.
pub fn beside_pointer(window: Edges, pointer: (i32, i32), area: Edges, gap: i32) -> Option<(i32, i32)> {
    let (width, height) = (window.2 - window.0, window.3 - window.1);
    let (columns, rows) = (area.0..=area.2 - width, area.1..=area.3 - height);
    let x = if columns.is_empty() { window.0 } else { window.0.clamp(*columns.start(), *columns.end()) };
    let y = if rows.is_empty() { window.1 } else { window.1.clamp(*rows.start(), *rows.end()) };
    let sides = [pointer.0 - gap - width, pointer.0 + gap].into_iter().filter(|x| columns.contains(x)).map(|x| (x, y));
    let ends = [pointer.1 - gap - height, pointer.1 + gap].into_iter().filter(|y| rows.contains(y)).map(|y| (x, y));
    sides.chain(ends).min_by_key(|&(x, y)| (x - window.0).abs() + (y - window.1).abs())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_under_the_pointer_goes_to_the_nearest_free_place_on_its_monitor() {
        let area = (0, 0, 3440, 1392);
        let window = (1519, 232, 1921, 1140);
        // Left of the pointer is 240 px away, right of it 194 px.
        assert_eq!(beside_pointer(window, (1697, 744), area, 16), Some((1713, 232)));
        assert_eq!(beside_pointer(window, (1900, 744), area, 16), Some((1482, 232)));
        // A second monitor left of the first has negative coordinates.
        assert_eq!(beside_pointer((-1100, 100, -700, 900), (-900, 500), (-1920, 0, 0, 1040), 16), Some((-1316, 100)));
        // Below the pointer when both sides are too narrow.
        assert_eq!(beside_pointer((0, 100, 400, 500), (200, 120), (0, 0, 420, 1000), 16), Some((0, 136)));
    }

    #[test]
    fn every_free_place_keeps_the_size_the_monitor_and_the_gap() {
        for (x, y) in (0..1920).step_by(97).flat_map(|x| (0..1040).step_by(53).map(move |y| (x, y))) {
            let window = (x - 200, y - 400, x + 202, y + 508);
            let place = beside_pointer(window, (x, y), (0, 0, 1920, 1040), 16).expect("a 1920 px screen has room");
            let moved = (place.0, place.1, place.0 + 402, place.1 + 908);
            assert!(moved.0 >= 0 && moved.1 >= 0 && moved.2 <= 1920 && moved.3 <= 1040, "{moved:?}");
            assert!(!covers((moved.0 - 15, moved.1 - 15, moved.2 + 15, moved.3 + 15), (x, y)), "{moved:?} at {x},{y}");
        }
    }

    #[test]
    fn a_window_higher_than_its_monitor_moves_only_sideways() {
        // The 402 x 908 window in the middle of a 1024 x 768 screen with a taskbar.
        assert_eq!(beside_pointer((311, -70, 713, 838), (500, 384), (0, 0, 1024, 728), 16), Some((516, -70)));
    }

    #[test]
    fn a_monitor_without_a_free_place_has_none() {
        assert_eq!(beside_pointer((0, 0, 402, 700), (200, 350), (0, 0, 500, 760), 16), None);
        assert_eq!(beside_pointer((0, -70, 1100, 838), (512, 384), (0, 0, 1024, 728), 16), None);
    }

    #[test]
    fn the_right_and_bottom_edges_are_outside() {
        assert!(covers((10, 20, 30, 40), (10, 20)));
        assert!(!covers((10, 20, 30, 40), (30, 39)));
        assert!(!covers((10, 20, 30, 40), (29, 40)));
    }

    #[test]
    fn scale_and_pixels_follow_the_window_dpi() {
        assert_eq!(scale_of_dpi(96), 1.0);
        assert_eq!(scale_of_dpi(144), 1.5);
        assert_eq!(scale_of_dpi(0), 1.0);
        assert_eq!(to_px(100.0, 1.5), 150);
        assert_eq!(to_px(10.3, 1.25), 13);
        assert_eq!(to_px(-4.0, 2.0), -8);
    }

    #[test]
    fn screen_rectangles_become_dips_of_the_client_area() {
        let rect = to_dips((250, 400, 550, 460), (100, 100), 1.5);
        assert_eq!(rect, Rect { x: 100.0, y: 200.0, width: 200.0, height: 40.0 });
        // Above and left of the client area is negative, not clamped: the caller decides.
        assert_eq!(to_dips((90, 80, 110, 100), (100, 100), 1.0), Rect { x: -10.0, y: -20.0, width: 20.0, height: 20.0 });
    }

    #[test]
    fn a_dip_rectangle_becomes_pixels_edge_by_edge() {
        assert_eq!(rect_px((0.0, 34.0, 402.0, 874.0), 1.0), (0, 34, 402, 874));
        assert_eq!(rect_px((0.0, 34.0, 402.0, 874.0), 1.5), (0, 51, 603, 1311));
        // At 125 % a title bar of 34 DIPs ends at pixel 42.5: the bar and the area under it meet
        // at the same rounded pixel, with no gap and no overlap.
        let (bar, content) = (rect_px((0.0, 0.0, 402.0, 34.0), 1.25), rect_px((0.0, 34.0, 402.0, 874.0), 1.25));
        assert_eq!(bar.1 + bar.3, content.1);
        assert_eq!(content.1 + content.3, to_px(908.0, 1.25));
    }

    #[test]
    fn a_crop_is_clamped_to_the_image_or_absent() {
        assert_eq!(crop_within((100, 80), (10, 20, 30, 40)), Some((10, 20, 30, 40)));
        assert_eq!(crop_within((100, 80), (-5, -5, 20, 20)), Some((0, 0, 15, 15)));
        assert_eq!(crop_within((100, 80), (90, 70, 50, 50)), Some((90, 70, 10, 10)));
        assert_eq!(crop_within((100, 80), (100, 0, 10, 10)), None);
        assert_eq!(crop_within((100, 80), (0, 0, 0, 10)), None);
    }

    #[test]
    fn a_frame_starts_where_the_bounds_of_its_size_start() {
        // The window as drawn, then the window with its invisible resize borders.
        let (drawn, whole) = ((100, 50, 502, 958), (93, 50, 509, 965));
        assert_eq!(frame_origin((402, 908), &[drawn, whole]), Some((100, 50)));
        assert_eq!(frame_origin((416, 915), &[drawn, whole]), Some((93, 50)));
        // A window with no frame is drawn as its rectangle: the first that fits is taken.
        assert_eq!(frame_origin((390, 844), &[(40, 37, 430, 881), (40, 37, 430, 881)]), Some((40, 37)));
        assert_eq!(frame_origin((400, 900), &[drawn, whole]), None);
        assert_eq!(frame_origin((402, 908), &[]), None);
    }

    #[test]
    fn cropped_pixels_are_the_rows_and_columns_asked_for() {
        // A 3x2 image whose pixel (x, y) is [x, y, 0, 255].
        let image: Vec<u8> = (0..2u8).flat_map(|y| (0..3u8).flat_map(move |x| [x, y, 0, 255])).collect();
        assert_eq!(crop_pixels(&image, 3, (1, 0, 2, 2)), vec![1, 0, 0, 255, 2, 0, 0, 255, 1, 1, 0, 255, 2, 1, 0, 255]);
        assert_eq!(crop_pixels(&image, 3, (0, 1, 1, 1)), vec![0, 1, 0, 255]);
    }

    #[test]
    fn lit_share_counts_pixels_above_near_black() {
        let black = [0, 0, 0, 255];
        let dark_theme = [11, 9, 9, 255];
        let white = [255, 255, 255, 255];
        assert_eq!(lit_share(&[black, black].concat()), 0.0);
        assert_eq!(lit_share(&[black, dark_theme, white, [8, 8, 8, 0]].concat()), 0.5);
        assert_eq!(lit_share(&[]), 0.0);
    }

    #[test]
    fn a_path_keeps_its_corners_and_fills_the_gaps() {
        assert_eq!(path_points(&[(0.0, 0.0), (20.0, 0.0)], 10.0), vec![(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
        // The corner (10, 0) is visited even though the step does not land on it.
        assert_eq!(
            path_points(&[(0.0, 0.0), (10.0, 0.0), (10.0, 6.0)], 8.0),
            vec![(0.0, 0.0), (5.0, 0.0), (10.0, 0.0), (10.0, 6.0)]
        );
        assert_eq!(path_points(&[(3.0, 4.0)], 8.0), vec![(3.0, 4.0)]);
        assert_eq!(path_points(&[(0.0, 0.0), (0.0, 0.0)], 8.0), vec![(0.0, 0.0), (0.0, 0.0)]);
        assert_eq!(path_points(&[(0.0, 0.0), (30.0, 0.0)], 0.0), vec![(0.0, 0.0), (30.0, 0.0)]);
        assert!(path_points(&[], 8.0).is_empty());
    }
}
