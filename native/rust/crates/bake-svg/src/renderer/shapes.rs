//! SVG shape-to-path construction, `viewBox` / `preserveAspectRatio` transforms, and rect bounds.

use crate::{
    Path, Point, Rect, Size, SvgElement, Transform,
    number::{Scanner, number_list},
    path::parse_path_chromium,
};

use super::LAYOUT_SIZE_ATTRIBUTE;
use super::style::length;

/// The root's [`LAYOUT_SIZE_ATTRIBUTE`] (None: absent or not two positive numbers).
pub(super) fn layout_size(svg: &SvgElement) -> Option<Size> {
    match number_list(svg.attributes.get(LAYOUT_SIZE_ATTRIBUTE)?)?.as_slice() {
        &[w, h] if w > 0.0 && h > 0.0 && w.is_finite() && h.is_finite() => Some(Size::new(w, h)),
        _ => None,
    }
}

pub(super) fn view_box(el: &SvgElement) -> Option<Rect> {
    parse_view_box(el.attribute("viewBox")?)
}

pub(super) fn parse_view_box(raw: &str) -> Option<Rect> {
    match number_list(raw)?.as_slice() {
        &[x, y, w, h] => Some(Rect::new(x, y, w, h)),
        _ => None,
    }
}

pub(super) fn transform_rect(r: Rect, t: Transform) -> Rect {
    let pts = [
        t.apply(Point::new(r.min_x(), r.min_y())),
        t.apply(Point::new(r.max_x(), r.min_y())),
        t.apply(Point::new(r.min_x(), r.max_y())),
        t.apply(Point::new(r.max_x(), r.max_y())),
    ];
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in pts {
        x0 = x0.min(p.x);
        y0 = y0.min(p.y);
        x1 = x1.max(p.x);
        y1 = y1.max(p.y);
    }
    Rect::new(x0, y0, x1 - x0, y1 - y0)
}

pub(super) fn view_box_transform(vb: Rect, viewport: Rect, preserve_aspect_ratio: Option<&str>) -> Transform {
    let mut tokens = preserve_aspect_ratio
        .unwrap_or("")
        .split([' ', ',', '\t'])
        .filter(|s| !s.is_empty());
    let mut align = tokens.next().unwrap_or("xMidYMid");
    if align == "defer" {
        align = tokens.next().unwrap_or("xMidYMid");
    }
    let slice = tokens.next() == Some("slice");
    let vw = viewport.standardized_size().width;
    let vh = viewport.standardized_size().height;
    let bw = vb.standardized_size().width;
    let bh = vb.standardized_size().height;
    let sx = vw / bw;
    let sy = vh / bh;
    if align == "none" {
        return Transform::new(
            sx,
            0.0,
            0.0,
            sy,
            viewport.min_x() - vb.min_x() * sx,
            viewport.min_y() - vb.min_y() * sy,
        );
    }
    let s = if slice { sx.max(sy) } else { sx.min(sy) };
    let fx = if align.starts_with("xMin") {
        0.0
    } else if align.starts_with("xMax") {
        1.0
    } else {
        0.5
    };
    let fy = if align.ends_with("YMin") {
        0.0
    } else if align.ends_with("YMax") {
        1.0
    } else {
        0.5
    };
    let tx = viewport.min_x() - vb.min_x() * s + (vw - bw * s) * fx;
    let ty = viewport.min_y() - vb.min_y() * s + (vh - bh * s) * fy;
    Transform::new(s, 0.0, 0.0, s, tx, ty)
}

/// A `<rect>` with no rounded corners, as a rectangle.
pub(super) fn plain_rect(el: &SvgElement, vp: Size) -> Option<Rect> {
    let len = |name, reference| el.exact(name).and_then(|v| length(v, reference));
    let rx = len("rx", vp.width).filter(|&r| r > 0.0);
    let ry = len("ry", vp.height).filter(|&r| r > 0.0);
    if rx.is_some() || ry.is_some() {
        return None;
    }
    let r = Rect::new(
        len("x", vp.width).unwrap_or(0.0),
        len("y", vp.height).unwrap_or(0.0),
        len("width", vp.width)?,
        len("height", vp.height)?,
    );
    r.size().is_positive().then_some(r)
}

pub(super) fn shape_path(el: &SvgElement, tag: &str, vp: Size) -> Option<Path> {
    let w = vp.width;
    let h = vp.height;
    let len = |name, reference| el.exact(name).and_then(|v| length(v, reference));
    let mut path = Path::default();
    match tag {
        "path" => {
            path = parse_path_chromium(el.exact("d")?);
            if path.is_empty() {
                return None;
            }
        }
        "rect" => {
            let x = len("x", w).unwrap_or(0.0);
            let y = len("y", h).unwrap_or(0.0);
            let size = Size::new(len("width", w)?, len("height", h)?);
            if !size.is_positive() {
                return None;
            }
            let rx = len("rx", w).filter(|&r| r >= 0.0);
            let ry = len("ry", h).filter(|&r| r >= 0.0);
            let (rx, ry) = (rx.or(ry).unwrap_or(0.0), ry.or(rx).unwrap_or(0.0));
            // Blink: float geometry, radii clamped to half the size, `addRRect` (start 0) or
            // `addRect`.
            let f = |v: f64| v as f32;
            path = Path::from_skia(&crate::skia::blink::rect(f(x), f(y), f(size.width), f(size.height), f(rx), f(ry)));
        }
        "circle" | "ellipse" => {
            let cx = len("cx", w).unwrap_or(0.0);
            let cy = len("cy", h).unwrap_or(0.0);
            let (rx, ry) = if tag == "circle" {
                let r = len("r", vp.diagonal())?;
                (r, r)
            } else {
                let rx = len("rx", w);
                let ry = len("ry", h);
                (rx.or(ry)?, ry.or(rx)?)
            };
            if !(rx > 0.0 && ry > 0.0) {
                return None;
            }
            // Blink draws the object bounding box with `drawOval` (`SkPath::Oval`, start 1).
            path = Path::from_skia(&crate::skia::blink::oval(cx as f32, cy as f32, rx as f32, ry as f32));
        }
        "line" => {
            path.move_to(Point::new(
                len("x1", w).unwrap_or(0.0),
                len("y1", h).unwrap_or(0.0),
            ));
            path.line_to(Point::new(
                len("x2", w).unwrap_or(0.0),
                len("y2", h).unwrap_or(0.0),
            ));
        }
        "polygon" | "polyline" => {
            let values = Scanner::new(el.exact("points")?).numbers();
            if values.len() < 4 {
                return None;
            }
            let mut points = values
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&[x, y]| Point::new(x, y));
            path.move_to(points.next()?);
            for point in points {
                path.line_to(point);
            }
            if tag == "polygon" {
                path.close();
            }
        }
        _ => return None,
    }
    Some(path)
}

#[allow(dead_code)]
fn rounded_rect(path: &mut Path, rect: Rect, rx: f64, ry: f64) {
    let (l, t, r, b) = (rect.min_x(), rect.min_y(), rect.max_x(), rect.max_y());
    let dx = rx * 0.552_284_749_8;
    let dy = ry * 0.552_284_749_8;
    let mid_y = t + rect.height / 2.0;
    let p = Point::new;
    path.move_to(p(r, mid_y));
    if mid_y < b - ry {
        path.line_to(p(r, b - ry));
    }
    path.cubic_to(p(r, b - ry + dy), p(r - rx + dx, b), p(r - rx, b));
    if l + rx < r - rx {
        path.line_to(p(l + rx, b));
    }
    path.cubic_to(p(l + rx - dx, b), p(l, b - ry + dy), p(l, b - ry));
    if t + ry < b - ry {
        path.line_to(p(l, t + ry));
    }
    path.cubic_to(p(l, t + ry - dy), p(l + rx - dx, t), p(l + rx, t));
    if l + rx < r - rx {
        path.line_to(p(r - rx, t));
    }
    path.cubic_to(p(r - rx + dx, t), p(r, t + ry - dy), p(r, t + ry));
    path.close();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn view_box_transform_meet_slice_and_none() {
        let vb = Rect::new(0.0, 0.0, 100.0, 50.0);
        let vp = Rect::new(0.0, 0.0, 200.0, 200.0);
        // meet (default): uniform scale 2.0, centered vertically (+50).
        assert_eq!(view_box_transform(vb, vp, None), Transform::new(2.0, 0.0, 0.0, 2.0, 0.0, 50.0));
        // slice: uniform scale 4.0, centered horizontally (-100).
        assert_eq!(view_box_transform(vb, vp, Some("xMidYMid slice")), Transform::new(4.0, 0.0, 0.0, 4.0, -100.0, 0.0));
        // none: independent stretch (2, 4).
        assert_eq!(view_box_transform(vb, vp, Some("none")), Transform::new(2.0, 0.0, 0.0, 4.0, 0.0, 0.0));
    }

    #[test]
    fn transform_rect_computes_rotated_aabb() {
        let r = Rect::new(0.0, 0.0, 10.0, 20.0);
        // 90-degree rotation: (x, y) -> (-y, x).
        let rot = Transform::new(0.0, 1.0, -1.0, 0.0, 0.0, 0.0);
        assert_eq!(transform_rect(r, rot), Rect::new(-20.0, 0.0, 20.0, 10.0));
    }
}
