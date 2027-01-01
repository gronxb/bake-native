//! Paint effects that never change layout: `box-shadow`, `text-shadow`, `outline-*`
//! and `filter` (Chrome is the reference).
//!
//! The parsers take resolvers, like [`crate::gradients`]: a length token to px (None: not a
//! length; percentages are not lengths here) and a color token to a color. The property
//! parsers validate with dummy resolvers; the cascade resolves with the element's context.

use std::ops::Deref;

use crate::colors::ColorSpec;
use crate::text;
use crate::types::{ColorScheme, Rgba};

/// One computed shadow layer (px).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CssShadow {
    pub x: f64,
    pub y: f64,
    /// The CSS blur radius (>= 0). Chrome blurs with a Gaussian of sigma = blur / 2.
    pub blur: f64,
    pub spread: f64,
    pub color: Rgba,
    pub inset: bool,
}

/// A computed `text-shadow`. It reads as its layers in the color of the element that the style belongs to. A layer
/// without a color of its own takes the color of each text that inherits it ([`Self::in_color`]).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CssTextShadows {
    layers: Vec<CssShadow>,
    /// For each layer the share of the text color's alpha that it has (`currentColor`: 1), or None for a color of its
    /// own. Empty when every layer has its own.
    pub(crate) current: std::sync::Arc<[Option<f64>]>,
}

impl CssTextShadows {
    /// The layers, each with the share of the text color's alpha that it has, or None for a color of its own.
    pub fn layers(&self) -> impl DoubleEndedIterator<Item = (CssShadow, Option<f64>)> + Clone + '_ {
        self.layers.iter().enumerate().map(|(i, layer)| (*layer, self.current.get(i).copied().flatten()))
    }

    /// The layers as a text with the color `current` is drawn with them.
    pub fn in_color(&self, current: Rgba) -> impl DoubleEndedIterator<Item = CssShadow> + Clone + '_ {
        self.layers().map(move |(layer, share)| match share {
            Some(share) => CssShadow { color: with_alpha_share(current, share), ..layer },
            None => layer,
        })
    }
}

impl From<Vec<CssShadow>> for CssTextShadows {
    /// Layers that all have their own color.
    fn from(layers: Vec<CssShadow>) -> Self {
        Self { layers, current: Default::default() }
    }
}

impl Deref for CssTextShadows {
    type Target = [CssShadow];

    fn deref(&self) -> &[CssShadow] {
        &self.layers
    }
}

fn with_alpha_share(current: Rgba, share: f64) -> Rgba {
    // No color depends on the scheme here.
    ColorSpec::CurrentColorAlpha(share).resolve(current, ColorScheme::Light)
}

/// The share of the text color's alpha that `spec` has, or None when it is no plain `currentColor`. A mix with another
/// color has no such share, so it keeps the color of the element that declares it.
fn current_share(spec: &ColorSpec, scheme: ColorScheme) -> Option<f64> {
    match spec {
        ColorSpec::CurrentColor => Some(1.0),
        ColorSpec::CurrentColorAlpha(share) => Some(*share),
        ColorSpec::LightDark(light, dark) => current_share(if scheme == ColorScheme::Dark { dark } else { light }, scheme),
        _ => None,
    }
}

/// One computed filter function.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum CssFilterOp {
    /// Standard deviation in px (`blur(4px)` is sigma 4, unlike shadows).
    Blur(f64),
    Brightness(f64),
    Contrast(f64),
    /// Clamped to [0, 1].
    Grayscale(f64),
    /// Clamped to [0, 1].
    Opacity(f64),
    Saturate(f64),
    DropShadow(CssShadow),
    /// `sepia()`, `invert()` or `hue-rotate()`: no host draws it, also not in `backdrop-filter`.
    Unsupported,
}

impl CssFilterOp {
    pub fn is_supported(&self) -> bool {
        !matches!(self, CssFilterOp::Unsupported)
    }
}

/// Resolvers: a length token to px, a color token to a color.
pub(crate) type LenFn<'a> = &'a dyn Fn(&str) -> Option<f64>;
pub(crate) type ColorFn<'a> = &'a dyn Fn(&str) -> Option<Rgba>;

/// One `<shadow>`: `<color>? && <length>{2,4} && inset?` (box) or `<color>? && <length>{2,3}`
/// (text, drop-shadow: `box` false). The color defaults to `current`.
fn shadow(raw: &str, box_shadow: bool, length: LenFn, color: ColorFn, current: Rgba) -> Option<CssShadow> {
    let (layer, own) = layer(raw, box_shadow, length, color)?;
    Some(CssShadow { color: own.unwrap_or(current), ..layer })
}

/// One `<shadow>` and the color that it names. The layer itself has none yet.
fn layer<C>(raw: &str, box_shadow: bool, length: LenFn, color: impl Fn(&str) -> Option<C>) -> Option<(CssShadow, Option<C>)> {
    let tokens: Vec<String> = text::split_top_level(text::trim(raw), b' ').into_iter().filter(|t| !t.is_empty()).collect();
    let mut lens: Vec<f64> = Vec::new();
    let mut col: Option<C> = None;
    let mut inset = false;
    // Lengths must be contiguous.
    let mut lens_done = false;
    for t in &tokens {
        let lt = text::lower(t);
        if box_shadow && lt == "inset" {
            if inset {
                return None;
            }
            inset = true;
            if !lens.is_empty() {
                lens_done = true;
            }
            continue;
        }
        if let Some(v) = length(t) {
            if lens_done {
                return None;
            }
            lens.push(v);
            continue;
        }
        if !lens.is_empty() {
            lens_done = true;
        }
        if col.is_some() {
            return None;
        }
        col = Some(color(t)?);
    }
    let max = if box_shadow { 4 } else { 3 };
    if lens.len() < 2 || lens.len() > max {
        return None;
    }
    let blur = lens.get(2).copied().unwrap_or(0.0);
    if blur < 0.0 {
        return None;
    }
    let spread = lens.get(3).copied().unwrap_or(0.0);
    Some((CssShadow { x: lens[0], y: lens[1], blur, spread, color: Rgba::TRANSPARENT, inset }, col))
}

/// `box-shadow` / `text-shadow`: `none` (empty) or a comma-separated list.
pub(crate) fn shadows(raw: &str, box_shadow: bool, length: LenFn, color: ColorFn, current: Rgba) -> Option<Vec<CssShadow>> {
    let t = text::trim(raw);
    if text::lower(t) == "none" {
        return Some(Vec::new());
    }
    text::split_top_level(t, b',').iter().map(|p| shadow(p, box_shadow, length, color, current)).collect()
}

/// `text-shadow` of an element with the color `current`.
pub(crate) fn text_shadows(raw: &str, length: LenFn, current: Rgba, scheme: ColorScheme) -> Option<CssTextShadows> {
    let t = text::trim(raw);
    if text::lower(t) == "none" {
        return Some(CssTextShadows::default());
    }
    let (mut layers, mut current_shares) = (Vec::new(), Vec::new());
    for part in text::split_top_level(t, b',') {
        let (layer, own) = layer(&part, false, length, crate::colors::parse)?;
        let own = own.unwrap_or(ColorSpec::CurrentColor);
        layers.push(CssShadow { color: own.resolve(current, scheme), ..layer });
        current_shares.push(current_share(&own, scheme));
    }
    let own_colors = current_shares.iter().all(Option::is_none);
    Some(CssTextShadows { layers, current: if own_colors { Default::default() } else { current_shares.into() } })
}

/// `<number> | <percentage>` (None: empty, i.e. the default).
fn amount(args: &str) -> Option<Option<f64>> {
    let a = text::trim(args);
    if a.is_empty() {
        return Some(None);
    }
    let v = match a.strip_suffix('%') {
        Some(p) => text::parse_double(p)? / 100.0,
        None => text::parse_double(a)?,
    };
    if v < 0.0 || !v.is_finite() {
        return None;
    }
    Some(Some(v))
}

/// `filter`: `none` (empty) or a space-separated list of functions.
pub(crate) fn filters(raw: &str, length: LenFn, color: ColorFn, current: Rgba) -> Option<Vec<CssFilterOp>> {
    let t = text::trim(raw);
    if text::lower(t) == "none" {
        return Some(Vec::new());
    }
    let mut out = Vec::new();
    for f in text::split_top_level(t, b' ').into_iter().filter(|f| !f.is_empty()) {
        let (name, args) = text::function(&f)?;
        let op = match text::lower(&name).as_str() {
            "blur" => {
                let a = text::trim(args);
                let v = if a.is_empty() { 0.0 } else { length(a)? };
                if v < 0.0 {
                    return None;
                }
                CssFilterOp::Blur(v)
            }
            "brightness" => CssFilterOp::Brightness(amount(args)?.unwrap_or(1.0)),
            "contrast" => CssFilterOp::Contrast(amount(args)?.unwrap_or(1.0)),
            "grayscale" => CssFilterOp::Grayscale(amount(args)?.unwrap_or(1.0).min(1.0)),
            "opacity" => CssFilterOp::Opacity(amount(args)?.unwrap_or(1.0).min(1.0)),
            "saturate" => CssFilterOp::Saturate(amount(args)?.unwrap_or(1.0)),
            "drop-shadow" => CssFilterOp::DropShadow(shadow(args, false, length, color, current)?),
            "sepia" | "invert" => {
                amount(args)?;
                CssFilterOp::Unsupported
            }
            "hue-rotate" => CssFilterOp::Unsupported,
            _ => return None,
        };
        out.push(op);
    }
    // `url()` comes back from `text::function` as name "url".
    Some(out)
}

/// Whether `filter` functions leave every pixel as they find it. Native hosts draw no `filter`: the
/// build refuses any other value, and one that comes at run time computes to `none`.
pub(crate) fn is_identity(raw: &str, length: LenFn) -> bool {
    text::split_top_level(text::trim(raw), b' ').iter().filter(|f| !f.is_empty()).all(|function| {
        if let Some((name, args)) = text::function(function)
            && matches!(name.as_str(), "sepia" | "invert" | "hue-rotate")
        {
            let args = text::trim(args);
            return (args.is_empty() && name == "hue-rotate") || text::dimension(args).is_some_and(|(amount, _)| amount == 0.0);
        }
        // No color matters: a `drop-shadow()` always draws.
        filters(function, length, &|_| None, Rgba::BLACK).is_some_and(|ops| {
            ops.iter().all(|op| match *op {
                CssFilterOp::Blur(amount) | CssFilterOp::Grayscale(amount) => amount == 0.0,
                CssFilterOp::Brightness(amount)
                | CssFilterOp::Contrast(amount)
                | CssFilterOp::Opacity(amount)
                | CssFilterOp::Saturate(amount) => amount == 1.0,
                CssFilterOp::DropShadow(_) | CssFilterOp::Unsupported => false,
            })
        })
    })
}

/// `outline-style` keywords (`auto` and the 3D styles parse; the lint rejects them).
pub(crate) const OUTLINE_STYLES: [&str; 10] = ["none", "auto", "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset"];

/// The Gaussian extent Skia / Chrome use for a blur of standard deviation `sigma`: 3 sigma,
/// rounded up.
pub fn blur_extent(sigma: f64) -> f64 {
    (3.0 * sigma).ceil()
}

/// How far a set of effects paints outside the border box: (top, right, bottom, left), px.
pub fn ink_outsets(box_shadows: &[CssShadow], outline: f64) -> [f64; 4] {
    let mut o = [0.0f64; 4];
    let grow = |o: &mut [f64; 4], x: f64, y: f64, r: f64| {
        o[0] = o[0].max(r - y);
        o[1] = o[1].max(r + x);
        o[2] = o[2].max(r + y);
        o[3] = o[3].max(r - x);
    };
    for s in box_shadows.iter().filter(|s| !s.inset) {
        grow(&mut o, s.x, s.y, s.spread + blur_extent(s.blur / 2.0));
    }
    for v in o.iter_mut() {
        *v = v.max(outline);
    }
    o.map(|v| v.max(0.0).ceil())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn px(t: &str) -> Option<f64> {
        if t == "0" {
            return Some(0.0);
        }
        t.strip_suffix("px").and_then(text::parse_double)
    }
    fn col(t: &str) -> Option<Rgba> {
        match t {
            "red" => Some(Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }),
            "blue" => Some(Rgba { r: 0.0, g: 0.0, b: 1.0, a: 1.0 }),
            _ => None,
        }
    }
    const CUR: Rgba = Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 };

    #[test]
    fn shadow_lists() {
        let s = shadows("2px 3px 4px 1px red, inset 0 0 6px blue", true, &px, &col, CUR).unwrap();
        assert_eq!(s.len(), 2);
        assert_eq!((s[0].x, s[0].y, s[0].blur, s[0].spread, s[0].inset), (2.0, 3.0, 4.0, 1.0, false));
        assert!(s[1].inset && s[1].blur == 6.0 && s[1].color.b == 1.0);
        assert_eq!(shadows("red 1px 2px", true, &px, &col, CUR).unwrap()[0].color.r, 1.0);
        assert_eq!(shadows("1px 2px", false, &px, &col, CUR).unwrap()[0].color, CUR);
        assert!(shadows("1px", true, &px, &col, CUR).is_none());
        assert!(shadows("1px 2px 3px 4px", false, &px, &col, CUR).is_none(), "text-shadow has no spread");
        assert!(shadows("inset 1px 2px", false, &px, &col, CUR).is_none(), "text-shadow has no inset");
        assert!(shadows("1px 2px -3px", true, &px, &col, CUR).is_none(), "negative blur");
        assert!(shadows("1px red 2px", true, &px, &col, CUR).is_none(), "split lengths");
        assert_eq!(shadows("none", true, &px, &col, CUR).unwrap(), vec![]);
    }

    #[test]
    fn filter_lists() {
        let f = filters("blur(2px) brightness(150%) grayscale(2) drop-shadow(1px 2px 3px red) opacity()", &px, &col, CUR).unwrap();
        assert_eq!(f[0], CssFilterOp::Blur(2.0));
        assert_eq!(f[1], CssFilterOp::Brightness(1.5));
        assert_eq!(f[2], CssFilterOp::Grayscale(1.0));
        assert!(matches!(f[3], CssFilterOp::DropShadow(s) if s.blur == 3.0 && s.color.r == 1.0));
        assert_eq!(f[4], CssFilterOp::Opacity(1.0));
        assert_eq!(filters("sepia(1)", &px, &col, CUR).unwrap(), vec![CssFilterOp::Unsupported]);
        assert!(filters("blur(-1px)", &px, &col, CUR).is_none());
        assert!(filters("frobnicate(1)", &px, &col, CUR).is_none());
    }

    #[test]
    fn ink() {
        let s = shadows("4px 6px 10px 2px red", true, &px, &col, CUR).unwrap();
        // sigma 5, extent 15, spread 2: right 21, bottom 23, left 13, top 11.
        assert_eq!(ink_outsets(&s, 0.0), [11.0, 21.0, 23.0, 13.0]);
        assert_eq!(ink_outsets(&[], 5.0), [5.0; 4]);
    }
}
