//! The image properties: `object-fit`, `object-position`, `background-size`,
//! `background-position`, `background-repeat` and `url()` in `background-image`.
//!
//! The cascade keeps each one as its raw value (`Spec::Raw`) and computes it here with the
//! element's length context, like `background-image`'s gradient. Only the first background
//! layer exists on native (several layers are a lint error, `css-background-layers`).

use crate::text;
use crate::types::Length;

/// `object-fit`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Hash)]
pub enum CssObjectFit {
    #[default]
    Fill,
    Contain,
    Cover,
    None,
    ScaleDown,
}

impl CssObjectFit {
    pub fn from_keyword(s: &str) -> Option<CssObjectFit> {
        Some(match s {
            "fill" => CssObjectFit::Fill,
            "contain" => CssObjectFit::Contain,
            "cover" => CssObjectFit::Cover,
            "none" => CssObjectFit::None,
            "scale-down" => CssObjectFit::ScaleDown,
            _ => return None,
        })
    }
    pub fn as_str(self) -> &'static str {
        match self {
            CssObjectFit::Fill => "fill",
            CssObjectFit::Contain => "contain",
            CssObjectFit::Cover => "cover",
            CssObjectFit::None => "none",
            CssObjectFit::ScaleDown => "scale-down",
        }
    }
}

/// A computed `<position>`: offsets of the image's point from the area's left / top edge, as
/// lengths whose percentages resolve against (area - image) (CSS Backgrounds 3 §3.6).
#[derive(Clone, Debug, PartialEq)]
pub struct CssImagePosition {
    pub x: Length,
    pub y: Length,
}

impl CssImagePosition {
    pub const CENTER: CssImagePosition = CssImagePosition { x: Length::Percent(50.0), y: Length::Percent(50.0) };
    pub const TOP_LEFT: CssImagePosition = CssImagePosition { x: Length::Percent(0.0), y: Length::Percent(0.0) };
}

/// A computed `background-size`.
#[derive(Clone, Debug, PartialEq)]
pub enum CssBackgroundSize {
    Cover,
    Contain,
    /// Width and height: a length, a percentage of the positioning area, or `auto`.
    Explicit(Length, Length),
}

impl Default for CssBackgroundSize {
    fn default() -> Self {
        CssBackgroundSize::Explicit(Length::Auto, Length::Auto)
    }
}

/// `background-repeat` per axis: `repeat` (true) or `no-repeat` (false). `space` / `round` are
/// a lint error (`css-background-repeat`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct CssBackgroundRepeat {
    pub x: bool,
    pub y: bool,
}

impl Default for CssBackgroundRepeat {
    fn default() -> Self {
        CssBackgroundRepeat { x: true, y: true }
    }
}

type LenFn<'a> = &'a dyn Fn(&str) -> Option<Length>;

/// `object-position` / `background-position`: 1, 2 or 4 values (`right 10px bottom 5px`).
pub fn parse_position(value: &str, len: LenFn<'_>) -> Option<CssImagePosition> {
    let lower = text::lower(text::trim(value));
    let parts = text::components_ex(&lower, false);
    let words: Vec<&str> = parts.iter().map(String::as_str).collect();
    let is_kw = |w: &str| matches!(w, "left" | "right" | "top" | "bottom" | "center");
    let kw_len = |w: &str| -> Option<(Option<bool>, Length)> {
        // (horizontal?, value): Some(true) x-only keyword, Some(false) y-only, None either.
        Some(match w {
            "left" => (Some(true), Length::Percent(0.0)),
            "right" => (Some(true), Length::Percent(100.0)),
            "top" => (Some(false), Length::Percent(0.0)),
            "bottom" => (Some(false), Length::Percent(100.0)),
            "center" => (None, Length::Percent(50.0)),
            _ => return None,
        })
    };
    match words.len() {
        1 => {
            let w = words[0];
            if let Some((axis, l)) = kw_len(w) {
                return Some(match axis {
                    Some(false) => CssImagePosition { x: Length::Percent(50.0), y: l },
                    _ => CssImagePosition { x: l, y: Length::Percent(50.0) },
                });
            }
            let l = len(w)?;
            Some(CssImagePosition { x: l, y: Length::Percent(50.0) })
        }
        2 => {
            let (a, b) = (words[0], words[1]);
            match (kw_len(a), kw_len(b)) {
                (Some((ax, al)), Some((bx, bl))) => {
                    // Two keywords: either order, never two of one axis.
                    match (ax, bx) {
                        (Some(true), Some(true)) | (Some(false), Some(false)) => None,
                        (Some(false), _) | (_, Some(true)) => Some(CssImagePosition { x: bl, y: al }),
                        _ => Some(CssImagePosition { x: al, y: bl }),
                    }
                }
                // A length pairs with a keyword only as `<x> <y>`: the keyword's axis must fit.
                (Some((ax, al)), None) => {
                    if ax == Some(false) {
                        return None;
                    }
                    Some(CssImagePosition { x: al, y: len(b)? })
                }
                (None, Some((bx, bl))) => {
                    if bx == Some(true) {
                        return None;
                    }
                    Some(CssImagePosition { x: len(a)?, y: bl })
                }
                (None, None) => Some(CssImagePosition { x: len(a)?, y: len(b)? }),
            }
        }
        4 => {
            // <edge> <offset> <edge> <offset>, one horizontal and one vertical edge.
            if !is_kw(words[0]) || !is_kw(words[2]) || is_kw(words[1]) || is_kw(words[3]) {
                return None;
            }
            let edge = |kw: &str, off: &str| -> Option<(bool, Length)> {
                let o = len(off)?;
                let from_far = |o: Length| match o {
                    Length::Px(p) => Length::Calc { px: -p, percent: 100.0 },
                    Length::Percent(p) => Length::Percent(100.0 - p),
                    Length::Calc { px, percent } => Length::Calc { px: -px, percent: 100.0 - percent },
                    Length::Math(id) => Length::Math(id.sub_from_percent(100.0)),
                    other => other,
                };
                Some(match kw {
                    "left" => (true, o),
                    "right" => (true, from_far(o)),
                    "top" => (false, o),
                    "bottom" => (false, from_far(o)),
                    _ => return None,
                })
            };
            let (h1, v1) = edge(words[0], words[1])?;
            let (h2, v2) = edge(words[2], words[3])?;
            match (h1, h2) {
                (true, false) => Some(CssImagePosition { x: v1, y: v2 }),
                (false, true) => Some(CssImagePosition { x: v2, y: v1 }),
                _ => None,
            }
        }
        _ => None,
    }
}

/// `background-size`: `cover`, `contain` or one / two of `<length-percentage> | auto`.
/// `transform-origin`: `<x> <y>? <z>?` with the position keywords (1 or 2 values, as
/// `object-position` without its 4-value edge offsets) and an optional z length. The z offset moves
/// the origin along the z axis, which a 2D transform does not see: it is validated, not kept.
pub fn parse_transform_origin(value: &str, len: LenFn<'_>) -> Option<CssImagePosition> {
    let lower = text::lower(text::trim(value));
    let parts = text::components_ex(&lower, false);
    let words: Vec<&str> = parts.iter().map(String::as_str).collect();
    match words.len() {
        1 | 2 => parse_position(&lower, len),
        3 => {
            let z = len(words[2])?;
            if !matches!(z, Length::Px(_)) {
                return None; // the z offset is a <length>, never a percentage
            }
            parse_position(&format!("{} {}", words[0], words[1]), len)
        }
        _ => None,
    }
}

/// A `transform-origin` value as `((percent_x, px_x), (percent_y, px_y))`: the origin is
/// `percent% + px` of the border box on each axis (the core resolves it once the box is laid out).
/// `em` / `rem` resolve with the element's and the root's font size; viewport units are not
/// accepted (the value fails to parse, and the lint rejects it).
pub fn resolve_transform_origin(value: &str, font_size: f64, root_font_size: f64) -> Option<((f64, f64), (f64, f64))> {
    let len = |t: &str| {
        let l = crate::lengths::lin(t)?;
        if l.vw != 0.0 || l.vh != 0.0 || l.vmin != 0.0 || l.vmax != 0.0 {
            return None;
        }
        let px = l.px + l.em * font_size + l.rem * root_font_size;
        Some(if !l.has_pct { Length::Px(px) } else { Length::Calc { px, percent: l.pct } })
    };
    let pos = parse_transform_origin(value, &len)?;
    let parts = |l: &Length| match *l {
        Length::Percent(p) => (p, 0.0),
        Length::Px(px) => (0.0, px),
        Length::Calc { px, percent } => (percent, px),
        _ => (50.0, 0.0),
    };
    Some((parts(&pos.x), parts(&pos.y)))
}

pub fn parse_background_size(value: &str, len: LenFn<'_>) -> Option<CssBackgroundSize> {
    let lower = text::lower(text::trim(value));
    let parts = text::components_ex(&lower, false);
    let words: Vec<&str> = parts.iter().map(String::as_str).collect();
    let one = |w: &str| -> Option<Length> {
        if w == "auto" {
            return Some(Length::Auto);
        }
        let l = len(w)?;
        let negative = match l {
            Length::Px(p) => p < 0.0,
            Length::Percent(p) => p < 0.0,
            _ => false,
        };
        if negative { None } else { Some(l) }
    };
    match words.as_slice() {
        ["cover"] => Some(CssBackgroundSize::Cover),
        ["contain"] => Some(CssBackgroundSize::Contain),
        [w] => Some(CssBackgroundSize::Explicit(one(w)?, Length::Auto)),
        [w, h] => Some(CssBackgroundSize::Explicit(one(w)?, one(h)?)),
        _ => None,
    }
}

/// `background-repeat`: `repeat`, `no-repeat`, `repeat-x`, `repeat-y` or two of `repeat` /
/// `no-repeat`. `space` / `round` parse (the lint reports them) and repeat.
pub fn parse_background_repeat(value: &str) -> Option<CssBackgroundRepeat> {
    let lower = text::lower(text::trim(value));
    let words = text::split_spaces(&lower);
    let axis = |w: &str| match w {
        "repeat" | "space" | "round" => Some(true),
        "no-repeat" => Some(false),
        _ => None,
    };
    match words.as_slice() {
        ["repeat-x"] => Some(CssBackgroundRepeat { x: true, y: false }),
        ["repeat-y"] => Some(CssBackgroundRepeat { x: false, y: true }),
        [w] => {
            let r = axis(w)?;
            Some(CssBackgroundRepeat { x: r, y: r })
        }
        [a, b] => Some(CssBackgroundRepeat { x: axis(a)?, y: axis(b)? }),
        _ => None,
    }
}

/// The URL of a `url(...)` / `url("...")` token (the whole value), unescaped quotes removed.
pub fn url_of(value: &str) -> Option<String> {
    let t = text::trim(value);
    let lower = text::lower(t);
    if !lower.starts_with("url(") || !t.ends_with(')') {
        return None;
    }
    let inner = text::trim(&t[4..t.len() - 1]);
    let inner = if (inner.starts_with('"') && inner.ends_with('"') || inner.starts_with('\'') && inner.ends_with('\'')) && inner.len() >= 2 {
        &inner[1..inner.len() - 1]
    } else {
        inner
    };
    if inner.is_empty() {
        return None;
    }
    Some(inner.to_owned())
}

/// `background-image` is one `url()` (the native image layer). None for gradients, `none`,
/// several layers or `image-set()`.
pub fn background_url(value: &str) -> Option<String> {
    if text::split_top_level(value, b',').len() != 1 {
        return None;
    }
    url_of(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn len(t: &str) -> Option<Length> {
        if let Some(p) = t.strip_suffix('%') {
            return p.parse().ok().map(Length::Percent);
        }
        t.strip_suffix("px").and_then(|p| p.parse().ok()).map(Length::Px).or_else(|| (t == "0").then_some(Length::Px(0.0)))
    }

    #[test]
    fn positions() {
        let p = |v: &str| parse_position(v, &len);
        assert_eq!(p("center"), Some(CssImagePosition::CENTER));
        assert_eq!(p("top"), Some(CssImagePosition { x: Length::Percent(50.0), y: Length::Percent(0.0) }));
        assert_eq!(p("right"), Some(CssImagePosition { x: Length::Percent(100.0), y: Length::Percent(50.0) }));
        assert_eq!(p("bottom left"), Some(CssImagePosition { x: Length::Percent(0.0), y: Length::Percent(100.0) }));
        assert_eq!(p("10px 20%"), Some(CssImagePosition { x: Length::Px(10.0), y: Length::Percent(20.0) }));
        assert_eq!(p("left 5px"), Some(CssImagePosition { x: Length::Percent(0.0), y: Length::Px(5.0) }));
        assert_eq!(p("right 10px bottom 5px"), Some(CssImagePosition { x: Length::Calc { px: -10.0, percent: 100.0 }, y: Length::Calc { px: -5.0, percent: 100.0 } }));
        assert_eq!(p("top 10px left 20%"), Some(CssImagePosition { x: Length::Percent(20.0), y: Length::Px(10.0) }));
        assert_eq!(p("left right"), None);
        assert_eq!(p("5px top 3px"), None);
        assert_eq!(p("top 5px"), None);

        let math_len = |t: &str| {
            let ctx = crate::lengths::LenCtx { em: 16.0, rem: 16.0, vw: 800.0, vh: 600.0 };
            crate::lengths::parse_math_len(t).map(|e| ctx.length_expr(&e))
        };
        let pos = parse_position("right min(20px, 10%) bottom max(10px, 5%)", &math_len).unwrap();
        assert_eq!(pos.x.resolve(Some(100.0)), Some(90.0)); // 100 - min(20, 10)
        assert_eq!(pos.x.resolve(Some(300.0)), Some(280.0)); // 300 - min(20, 30)
        assert_eq!(pos.y.resolve(Some(100.0)), Some(90.0)); // 100 - max(10, 5)
        assert_eq!(pos.y.resolve(Some(400.0)), Some(380.0)); // 400 - max(10, 20)
    }

    #[test]
    fn sizes_and_repeat() {
        assert_eq!(parse_background_size("cover", &len), Some(CssBackgroundSize::Cover));
        assert_eq!(parse_background_size("50% auto", &len), Some(CssBackgroundSize::Explicit(Length::Percent(50.0), Length::Auto)));
        assert_eq!(parse_background_size("20px", &len), Some(CssBackgroundSize::Explicit(Length::Px(20.0), Length::Auto)));
        assert_eq!(parse_background_size("-2px", &len), None);
        assert_eq!(parse_background_repeat("repeat-x"), Some(CssBackgroundRepeat { x: true, y: false }));
        assert_eq!(parse_background_repeat("no-repeat repeat"), Some(CssBackgroundRepeat { x: false, y: true }));
        assert_eq!(parse_background_repeat("repeat-x repeat"), None);
        assert_eq!(url_of("url(\"a b.png\")").as_deref(), Some("a b.png"));
        assert_eq!(url_of("url(a.png)").as_deref(), Some("a.png"));
        assert_eq!(background_url("url(a.png), url(b.png)"), None);
    }
}
