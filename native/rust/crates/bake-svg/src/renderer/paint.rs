//! Paint server resolution (`fill` / `stroke` colors and linear/radial gradients).

use crate::{
    Rect, Size, SvgElement, SvgPaint, SvgRgba, Transform,
    color::clamp,
    number::trim_spaces,
};

use super::style::{Doc, PaintSpec, Style, fraction, href, length};
use super::{Gradient, GradientKind, GradientStop, Paint, SpreadMethod};

pub(super) enum Resolved {
    Color(SvgRgba),
    Gradient(Gradient),
}

impl Resolved {
    pub(super) fn as_paint(&self) -> Paint<'_> {
        match self {
            Resolved::Color(c) => Paint::Color(*c),
            Resolved::Gradient(g) => Paint::Gradient(g),
        }
    }
}

/// The paint of `fill` or `stroke` (None: nothing to draw).
pub(super) fn resolve_paint(
    doc: &Doc<'_>,
    spec: &PaintSpec,
    opacity: f64,
    style: &Style,
    bbox: &dyn Fn() -> Option<Rect>,
    vp: Size,
) -> Option<Resolved> {
    let plain = |p: SvgPaint| -> Option<Resolved> {
        let mut color = match p {
            SvgPaint::None => return None,
            SvgPaint::CurrentColor => style.color,
            SvgPaint::Color(c) => c,
        };
        color.a *= opacity;
        (color.a > 0.0).then_some(Resolved::Color(color))
    };
    match spec {
        PaintSpec::Plain(p) => plain(*p),
        PaintSpec::Server(id, fallback) => {
            let Some(server) = doc.get(id) else {
                return fallback.and_then(plain);
            };
            match server.local_name().as_str() {
                "lineargradient" | "radialgradient" => resolve_gradient(doc, server, opacity, style, bbox, vp),
                _ => fallback.and_then(plain),
            }
        }
    }
}

fn resolve_gradient(
    doc: &Doc<'_>,
    el: &SvgElement,
    opacity: f64,
    style: &Style,
    bbox: &dyn Fn() -> Option<Rect>,
    vp: Size,
) -> Option<Resolved> {
    // The href chain: attributes and stops come from the first gradient that has them.
    let mut chain = vec![el];
    while let Some(next) = href(chain.last().unwrap()).and_then(|id| doc.get(id)) {
        if chain.iter().any(|&c| std::ptr::eq(c, next))
            || !matches!(next.local_name().as_str(), "lineargradient" | "radialgradient")
            || chain.len() > 16
        {
            break;
        }
        chain.push(next);
    }
    let attr = |name: &str| chain.iter().find_map(|c| c.exact(name));
    let stop_parent = chain.iter().find(|c| c.children.iter().any(|s| s.local_name() == "stop"))?;
    let mut stops: Vec<GradientStop> = Vec::new();
    let base = doc.context_style(stop_parent, style);
    for s in stop_parent.children.iter().filter(|s| s.local_name() == "stop") {
        let st = doc.style(s, &base, vp);
        let offset = s
            .exact("offset")
            .and_then(fraction)
            .map(clamp)
            .unwrap_or(0.0)
            .max(stops.last().map_or(0.0, |l| l.offset));
        let mut color = st.stop_color;
        color.a *= st.stop_opacity * opacity;
        stops.push(GradientStop { offset, color });
    }
    if stops.is_empty() {
        return None;
    }
    if stops.len() == 1 || stops.iter().all(|s| s.offset == stops[0].offset) {
        let c = stops.last().unwrap().color;
        return (c.a > 0.0).then_some(Resolved::Color(c));
    }
    let object = attr("gradientUnits").is_none_or(|u| trim_spaces(u) != "userSpaceOnUse");
    let gradient_transform = attr("gradientTransform").and_then(Transform::parse).unwrap_or(Transform::IDENTITY);
    let (to_user, w, h) = if object {
        let b = bbox().filter(|b| b.width > 0.0 && b.height > 0.0)?;
        (gradient_transform.then(Transform::new(b.width, 0.0, 0.0, b.height, b.x, b.y)), 1.0, 1.0)
    } else {
        (gradient_transform, vp.width, vp.height)
    };
    let d = Size::new(w, h).diagonal();
    let coord = |name: &str, reference: f64, default: f64| -> f64 {
        attr(name)
            .and_then(|v| if object { fraction(v) } else { length(v, reference) })
            .unwrap_or(default)
    };
    let spread = match attr("spreadMethod").map(trim_spaces) {
        Some("reflect") => SpreadMethod::Reflect,
        Some("repeat") => SpreadMethod::Repeat,
        _ => SpreadMethod::Pad,
    };
    let kind = if el.local_name() == "lineargradient" {
        let x1 = coord("x1", w, 0.0);
        let y1 = coord("y1", h, 0.0);
        let x2 = coord("x2", w, w);
        let y2 = coord("y2", h, 0.0);
        if x1 == x2 && y1 == y2 {
            let c = stops.last().unwrap().color;
            return (c.a > 0.0).then_some(Resolved::Color(c));
        }
        GradientKind::Linear { x1, y1, x2, y2 }
    } else {
        let cx = coord("cx", w, 0.5 * w);
        let cy = coord("cy", h, 0.5 * h);
        let r = coord("r", d, 0.5 * d);
        let fx = coord("fx", w, cx);
        let fy = coord("fy", h, cy);
        if r <= 0.0 {
            let c = stops.last().unwrap().color;
            return (c.a > 0.0).then_some(Resolved::Color(c));
        }
        GradientKind::Radial { cx, cy, r, fx, fy }
    };
    Some(Resolved::Gradient(Gradient { kind, stops, spread, transform: to_user }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linear_gradient_resolves_stops_and_degenerate_single_stop_falls_back_to_color() {
        let svg = SvgElement::parse(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
                <defs>
                    <linearGradient id="g1" spreadMethod="reflect">
                        <stop offset="0%" stop-color="#ff0000"/>
                        <stop offset="100%" stop-color="#0000ff" stop-opacity="0.5"/>
                    </linearGradient>
                    <linearGradient id="single">
                        <stop offset="50%" stop-color="#00ff00"/>
                    </linearGradient>
                </defs>
            </svg>"##,
        )
        .unwrap();
        let vp = Size::new(100.0, 100.0);
        let doc = Doc::new(&svg, vp);
        let style = Style::initial(SvgRgba::BLACK);
        let bbox = || Some(Rect::new(10.0, 20.0, 40.0, 50.0));

        let Some(Resolved::Gradient(g)) =
            resolve_paint(&doc, &PaintSpec::Server("g1".into(), None), 1.0, &style, &bbox, vp)
        else {
            panic!("expected gradient");
        };
        assert_eq!(g.spread, SpreadMethod::Reflect);
        assert_eq!(g.stops.len(), 2);
        assert_eq!(g.stops[1].color.a, 0.5);
        assert_eq!(g.transform, Transform::new(40.0, 0.0, 0.0, 50.0, 10.0, 20.0));

        let Some(Resolved::Color(c)) =
            resolve_paint(&doc, &PaintSpec::Server("single".into(), None), 1.0, &style, &bbox, vp)
        else {
            panic!("expected solid color fallback for single-stop gradient");
        };
        assert_eq!(c, SvgRgba::new(0.0, 1.0, 0.0, 1.0));
    }
}
