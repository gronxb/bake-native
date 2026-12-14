//! Conversions between `bake-svg` types and `tiny-skia` transforms, colors, paths, and shaders.

use tiny_skia::{Color, PathBuilder, Shader, SpreadMode};

use crate::{
    FillRule, Gradient, GradientKind, Paint, Path, PathCommand, SpreadMethod, SvgRgba, Transform,
};

pub(super) fn skia_transform(t: Transform) -> tiny_skia::Transform {
    tiny_skia::Transform::from_row(
        t.a as f32,
        t.b as f32,
        t.c as f32,
        t.d as f32,
        t.tx as f32,
        t.ty as f32,
    )
}

pub(super) fn skia_rule(rule: FillRule) -> tiny_skia::FillRule {
    match rule {
        FillRule::Winding => tiny_skia::FillRule::Winding,
        FillRule::EvenOdd => tiny_skia::FillRule::EvenOdd,
    }
}

pub(super) fn skia_color(c: SvgRgba) -> Color {
    let f = |v: f64| if v.is_nan() { 0.0 } else { v.clamp(0.0, 1.0) as f32 };
    Color::from_rgba(f(c.r), f(c.g), f(c.b), f(c.a)).unwrap_or(Color::TRANSPARENT)
}

/// The bounds of a path's points (a hull of its curves).
pub(super) fn hull(path: &Path) -> Option<(f64, f64, f64, f64)> {
    let mut b = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut add = |p: crate::Point| {
        b = (b.0.min(p.x), b.1.min(p.y), b.2.max(p.x), b.3.max(p.y));
    };
    for &c in path.commands() {
        match c {
            PathCommand::MoveTo(p) | PathCommand::LineTo(p) => add(p),
            PathCommand::QuadTo { control, end } | PathCommand::ConicTo { control, end, .. } => {
                add(control);
                add(end);
            }
            PathCommand::CubicTo { control1, control2, end } => {
                add(control1);
                add(control2);
                add(end);
            }
            PathCommand::Close => {}
        }
    }
    (b.0 <= b.2).then_some(b)
}

/// Whether [`skia_path_tol`] makes a path of `path` without its conic step: it starts with a
/// move, has a segment, and every point is finite as `f32` with finite bounds. tiny-skia makes
/// no path of moves alone or of points that are not. Conics answer no (the step makes points).
pub(super) fn tiny_skia_takes(path: &Path) -> bool {
    let ok = |p: &crate::Point| p.x.abs() < 1e30 && p.y.abs() < 1e30;
    let commands = path.commands();
    matches!(commands.first(), Some(PathCommand::MoveTo(_)))
        && commands.iter().any(|c| matches!(c, PathCommand::LineTo(_) | PathCommand::QuadTo { .. } | PathCommand::CubicTo { .. }))
        && commands.iter().all(|c| match c {
            PathCommand::MoveTo(p) | PathCommand::LineTo(p) => ok(p),
            PathCommand::QuadTo { control, end } => ok(control) && ok(end),
            PathCommand::CubicTo { control1, control2, end } => ok(control1) && ok(control2) && ok(end),
            PathCommand::ConicTo { .. } => false,
            PathCommand::Close => true,
        })
}

/// A tiny-skia path; conics become quadratics within `tolerance` (user units).
pub(super) fn skia_path_tol(path: &Path, tolerance: f64) -> Option<tiny_skia::Path> {
    let quads;
    let path = if path.commands().iter().any(|c| matches!(c, PathCommand::ConicTo { .. })) {
        quads = path.conics_to_quads(tolerance);
        &quads
    } else {
        path
    };
    let mut b = PathBuilder::new();
    for &command in path.commands() {
        match command {
            PathCommand::MoveTo(p) => b.move_to(p.x as f32, p.y as f32),
            PathCommand::LineTo(p) => b.line_to(p.x as f32, p.y as f32),
            PathCommand::QuadTo { control: c, end: p } => {
                b.quad_to(c.x as f32, c.y as f32, p.x as f32, p.y as f32)
            }
            PathCommand::CubicTo {
                control1: c1,
                control2: c2,
                end: p,
            } => b.cubic_to(
                c1.x as f32,
                c1.y as f32,
                c2.x as f32,
                c2.y as f32,
                p.x as f32,
                p.y as f32,
            ),
            PathCommand::ConicTo { .. } => unreachable!("converted above"),
            PathCommand::Close => b.close(),
        }
    }
    b.finish()
}

pub(super) fn shader(paint: &Paint<'_>) -> Option<Shader<'static>> {
    match paint {
        Paint::Color(c) => Some(Shader::SolidColor(skia_color(*c))),
        Paint::Gradient(g) => gradient_shader(g),
    }
}

fn gradient_shader(g: &Gradient) -> Option<Shader<'static>> {
    let stops: Vec<_> = g
        .stops
        .iter()
        .map(|s| tiny_skia::GradientStop::new(s.offset as f32, skia_color(s.color)))
        .collect();
    let mode = match g.spread {
        SpreadMethod::Pad => SpreadMode::Pad,
        SpreadMethod::Reflect => SpreadMode::Reflect,
        SpreadMethod::Repeat => SpreadMode::Repeat,
    };
    let t = skia_transform(g.transform);
    let pt = |x: f64, y: f64| tiny_skia::Point::from_xy(x as f32, y as f32);
    match g.kind {
        GradientKind::Linear { x1, y1, x2, y2 } => {
            tiny_skia::LinearGradient::new(pt(x1, y1), pt(x2, y2), stops, mode, t)
        }
        GradientKind::Radial { cx, cy, r, fx, fy } => {
            tiny_skia::RadialGradient::new(pt(fx, fy), pt(cx, cy), r as f32, stops, mode, t)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Point;

    #[test]
    fn hull_and_tiny_skia_takes_handle_empty_huge_and_conics() {
        assert_eq!(hull(&Path::default()), None);
        assert!(!tiny_skia_takes(&Path::default()));

        let mut move_only = Path::default();
        move_only.move_to(Point::new(1.0, 2.0));
        assert_eq!(hull(&move_only), Some((1.0, 2.0, 1.0, 2.0)));
        assert!(!tiny_skia_takes(&move_only));

        let mut line = Path::default();
        line.move_to(Point::new(0.0, 0.0));
        line.line_to(Point::new(10.0, 5.0));
        assert!(tiny_skia_takes(&line));
        assert_eq!(hull(&line), Some((0.0, 0.0, 10.0, 5.0)));

        let mut huge = Path::default();
        huge.move_to(Point::new(0.0, 0.0));
        huge.line_to(Point::new(1e35, 0.0));
        assert!(!tiny_skia_takes(&huge));

        let mut conic = Path::default();
        conic.move_to(Point::new(0.0, 0.0));
        conic.conic_to(Point::new(5.0, 10.0), Point::new(10.0, 0.0), 0.707);
        assert!(!tiny_skia_takes(&conic));
        assert!(skia_path_tol(&conic, 0.25).is_some());
    }

    #[test]
    fn skia_color_clamps_and_handles_nan() {
        let c = skia_color(SvgRgba::new(f64::NAN, 1.5, -0.5, 0.5));
        assert_eq!((c.red(), c.green(), c.blue(), c.alpha()), (0.0, 1.0, 0.0, 0.5));
    }
}
