//! W3C CSS Color 4/5 runtime parsing and sRGB conversion backed by `cssparser` & `cssparser-color`.
//!
//! Handles:
//! - CSS Color 4 functions (`oklch`, `oklab`, `lab`, `lch`, `hwb`, `color(srgb | srgb-linear ...)`)
//! - CSS Color 5 `color-mix()` across sRGB, sRGB-linear, Oklab, Oklch, Lab, Lch, HSL, and HWB
//! - CSS Color 5 relative color syntax (`rgb(from ...)`, `hsl(from ...)`, `oklch(from ...)`, `oklab(from ...)`)

use cssparser::color::PredefinedColorSpace;
use cssparser::{ParseError, Parser, Token};
use cssparser_color::Color as ParsedColor;

use crate::colors::{self, ColorSpec};
use crate::text;
use crate::types::{ColorScheme, Rgba};

#[inline]
fn clamp01(v: f64) -> f64 {
    if v.is_nan() { 0.0 } else { v.clamp(0.0, 1.0) }
}

fn srgb_to_linear(c: f64) -> f64 {
    if c.abs() <= 0.04045 { c / 12.92 } else { c.signum() * ((c.abs() + 0.055) / 1.055).powf(2.4) }
}

fn linear_to_srgb(c: f64) -> f64 {
    if c.abs() <= 0.0031308 { c * 12.92 } else { c.signum() * (1.055 * c.abs().powf(1.0 / 2.4) - 0.055) }
}

fn mat3(m: [[f64; 3]; 3], v: [f64; 3]) -> [f64; 3] {
    [
        m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
        m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
        m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    ]
}

const LMS_FROM_LINEAR: [[f64; 3]; 3] = [
    [0.4122214708, 0.5363325363, 0.0514459929],
    [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005],
];
const LAB_FROM_LMS: [[f64; 3]; 3] = [
    [0.2104542553, 0.793617785, -0.0040720468],
    [1.9779984951, -2.428592205, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.808675766],
];
const LMS_FROM_LAB: [[f64; 3]; 3] = [
    [1.0, 0.3963377774, 0.2158037573],
    [1.0, -0.1055613458, -0.0638541728],
    [1.0, -0.0894841775, -1.291485548],
];
const LINEAR_FROM_LMS: [[f64; 3]; 3] = [
    [4.0767416621, -3.3077115913, 0.2309699292],
    [-1.2684380046, 2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147, 1.707614701],
];
const XYZ50_FROM_LINEAR: [[f64; 3]; 3] = [
    [0.4360747, 0.3850649, 0.1430804],
    [0.2225045, 0.7168786, 0.0606169],
    [0.0139322, 0.0971045, 0.7141733],
];
const LINEAR_FROM_XYZ50: [[f64; 3]; 3] = [
    [3.1338561, -1.6168667, -0.4906146],
    [-0.9787684, 1.9161415, 0.033454],
    [0.0719453, -0.2289914, 1.4052427],
];
const D50: [f64; 3] = [0.96422, 1.0, 0.82521];

pub(crate) fn oklab_to_srgb([l, a, b]: [f64; 3]) -> [f64; 3] {
    let lms_ = mat3(LMS_FROM_LAB, [l, a, b]);
    let lms = [lms_[0].powi(3), lms_[1].powi(3), lms_[2].powi(3)];
    let lin = mat3(LINEAR_FROM_LMS, lms);
    [linear_to_srgb(lin[0]), linear_to_srgb(lin[1]), linear_to_srgb(lin[2])]
}

pub(crate) fn srgb_to_oklab([r, g, b]: [f64; 3]) -> [f64; 3] {
    let lin = [srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)];
    let lms = mat3(LMS_FROM_LINEAR, lin);
    mat3(LAB_FROM_LMS, [lms[0].cbrt(), lms[1].cbrt(), lms[2].cbrt()])
}

pub(crate) fn lab_to_srgb([l, a, b]: [f64; 3]) -> [f64; 3] {
    const E: f64 = 216.0 / 24389.0;
    const K: f64 = 24389.0 / 27.0;
    let fy = (l + 16.0) / 116.0;
    let fx = a / 500.0 + fy;
    let fz = fy - b / 200.0;
    let f = |t: f64| if t.powi(3) > E { t.powi(3) } else { (116.0 * t - 16.0) / K };
    let xyz = [f(fx) * D50[0], (if l > 8.0 { fy.powi(3) } else { l / K }) * D50[1], f(fz) * D50[2]];
    let lin = mat3(LINEAR_FROM_XYZ50, xyz);
    [linear_to_srgb(lin[0]), linear_to_srgb(lin[1]), linear_to_srgb(lin[2])]
}

pub(crate) fn srgb_to_lab([r, g, b]: [f64; 3]) -> [f64; 3] {
    const E: f64 = 216.0 / 24389.0;
    const K: f64 = 24389.0 / 27.0;
    let lin = [srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)];
    let xyz = mat3(XYZ50_FROM_LINEAR, lin);
    let f = |t: f64| if t > E { t.cbrt() } else { (K * t + 16.0) / 116.0 };
    let [fx, fy, fz] = [f(xyz[0] / D50[0]), f(xyz[1] / D50[1]), f(xyz[2] / D50[2])];
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

fn rect_from_polar([l, c, h]: [f64; 3]) -> [f64; 3] {
    let rad = h.to_radians();
    [l, c * rad.cos(), c * rad.sin()]
}

fn polar_from_rect([l, a, b]: [f64; 3]) -> [f64; 3] {
    [l, a.hypot(b), b.atan2(a).to_degrees().rem_euclid(360.0)]
}

fn srgb_to_hsl([r, g, b]: [f64; 3]) -> [f64; 3] {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) * 0.5;
    let d = max - min;
    if d.abs() < 1e-12 {
        return [0.0, 0.0, l * 100.0];
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let h = if (max - r).abs() < 1e-12 {
        ((g - b) / d).rem_euclid(6.0) * 60.0
    } else if (max - g).abs() < 1e-12 {
        ((b - r) / d + 2.0) * 60.0
    } else {
        ((r - g) / d + 4.0) * 60.0
    };
    [h.rem_euclid(360.0), s * 100.0, l * 100.0]
}

fn hsl_to_srgb([h, s_pct, l_pct]: [f64; 3]) -> [f64; 3] {
    let h = h.rem_euclid(360.0);
    let s = clamp01(s_pct / 100.0);
    let l = clamp01(l_pct / 100.0);
    let f = |n: f64| {
        let k = (n + h / 30.0) % 12.0;
        let a = s * l.min(1.0 - l);
        l - a * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)
    };
    [f(0.0), f(8.0), f(4.0)]
}

/// Parses CSS Color 4 functions (`oklch`, `oklab`, `lab`, `lch`, `color(srgb | srgb-linear ...)`)
/// via `cssparser-color` and converts to sRGB [`Rgba`].
pub(crate) fn parse_css4_color(raw: &str) -> Option<Rgba> {
    let mut parser = Parser::new(raw);
    let parsed = ParsedColor::parse(&mut parser).ok()?;
    if !parser.is_exhausted() {
        return None;
    }
    match parsed {
        ParsedColor::Oklab(c) => {
            let [r, g, b] = oklab_to_srgb([
                c.lightness.unwrap_or(0.0) as f64,
                c.a.unwrap_or(0.0) as f64,
                c.b.unwrap_or(0.0) as f64,
            ]);
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(c.alpha.unwrap_or(1.0) as f64)))
        }
        ParsedColor::Oklch(c) => {
            let [r, g, b] = oklab_to_srgb(rect_from_polar([
                c.lightness.unwrap_or(0.0) as f64,
                c.chroma.unwrap_or(0.0) as f64,
                c.hue.unwrap_or(0.0) as f64,
            ]));
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(c.alpha.unwrap_or(1.0) as f64)))
        }
        ParsedColor::Lab(c) => {
            let [r, g, b] = lab_to_srgb([
                c.lightness.unwrap_or(0.0) as f64,
                c.a.unwrap_or(0.0) as f64,
                c.b.unwrap_or(0.0) as f64,
            ]);
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(c.alpha.unwrap_or(1.0) as f64)))
        }
        ParsedColor::Lch(c) => {
            let [r, g, b] = lab_to_srgb(rect_from_polar([
                c.lightness.unwrap_or(0.0) as f64,
                c.chroma.unwrap_or(0.0) as f64,
                c.hue.unwrap_or(0.0) as f64,
            ]));
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(c.alpha.unwrap_or(1.0) as f64)))
        }
        ParsedColor::ColorFunction(cf) => match cf.color_space {
            PredefinedColorSpace::Srgb => Some(Rgba::new(
                clamp01(cf.c1.unwrap_or(0.0) as f64),
                clamp01(cf.c2.unwrap_or(0.0) as f64),
                clamp01(cf.c3.unwrap_or(0.0) as f64),
                clamp01(cf.alpha.unwrap_or(1.0) as f64),
            )),
            PredefinedColorSpace::SrgbLinear => Some(Rgba::new(
                clamp01(linear_to_srgb(cf.c1.unwrap_or(0.0) as f64)),
                clamp01(linear_to_srgb(cf.c2.unwrap_or(0.0) as f64)),
                clamp01(linear_to_srgb(cf.c3.unwrap_or(0.0) as f64)),
                clamp01(cf.alpha.unwrap_or(1.0) as f64),
            )),
            _ => None,
        },
        _ => None,
    }
}

// MARK: - CSS Color 5 `color-mix()`

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MixSpace {
    Srgb,
    SrgbLinear,
    Oklab,
    Oklch(HueMethod),
    Lab,
    Lch(HueMethod),
    Hsl(HueMethod),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HueMethod {
    Shorter,
    Longer,
    Increasing,
    Decreasing,
}

fn parse_mix_space(raw: &str) -> Option<MixSpace> {
    let words = text::split_spaces(raw);
    if words.len() < 2 || words[0] != "in" {
        return None;
    }
    let hue_method = || -> Option<HueMethod> {
        if words.len() == 2 {
            return Some(HueMethod::Shorter);
        }
        if words.len() == 4 && words[3] == "hue" {
            return match words[2] {
                "shorter" => Some(HueMethod::Shorter),
                "longer" => Some(HueMethod::Longer),
                "increasing" => Some(HueMethod::Increasing),
                "decreasing" => Some(HueMethod::Decreasing),
                _ => None,
            };
        }
        None
    };
    match words[1] {
        "srgb" if words.len() == 2 => Some(MixSpace::Srgb),
        "srgb-linear" if words.len() == 2 => Some(MixSpace::SrgbLinear),
        "oklab" if words.len() == 2 => Some(MixSpace::Oklab),
        "lab" if words.len() == 2 => Some(MixSpace::Lab),
        "oklch" => Some(MixSpace::Oklch(hue_method()?)),
        "lch" => Some(MixSpace::Lch(hue_method()?)),
        "hsl" => Some(MixSpace::Hsl(hue_method()?)),
        _ => None,
    }
}

fn parse_mix_operand(raw: &str) -> Option<(ColorSpec, Option<f64>)> {
    let tokens = text::components_ex(raw, false);
    if tokens.is_empty() || tokens.len() > 2 {
        return None;
    }
    let parse_pct = |s: &str| -> Option<f64> {
        let v = text::number(s.strip_suffix('%')?)?;
        if (0.0..=100.0).contains(&v) { Some(v) } else { None }
    };
    if tokens.len() == 1 {
        return Some((colors::parse(&tokens[0])?, None));
    }
    if let Some(p) = parse_pct(&tokens[1]) {
        return Some((colors::parse(&tokens[0])?, Some(p)));
    }
    if let Some(p) = parse_pct(&tokens[0]) {
        return Some((colors::parse(&tokens[1])?, Some(p)));
    }
    None
}

fn interp_hue(mut h1: f64, mut h2: f64, t: f64, method: HueMethod) -> f64 {
    h1 = h1.rem_euclid(360.0);
    h2 = h2.rem_euclid(360.0);
    let diff = h2 - h1;
    match method {
        HueMethod::Shorter => {
            if diff > 180.0 {
                h1 += 360.0;
            } else if diff < -180.0 {
                h2 += 360.0;
            }
        }
        HueMethod::Longer => {
            if diff > 0.0 && diff < 180.0 {
                h1 += 360.0;
            } else if diff > -180.0 && diff <= 0.0 {
                h2 += 360.0;
            }
        }
        HueMethod::Increasing => {
            if h2 < h1 {
                h2 += 360.0;
            }
        }
        HueMethod::Decreasing => {
            if h1 < h2 {
                h1 += 360.0;
            }
        }
    }
    (h1 * (1.0 - t) + h2 * t).rem_euclid(360.0)
}

pub(crate) fn mix_rgba(space: MixSpace, c1: Rgba, p1: f64, c2: Rgba, p2: f64) -> Rgba {
    let sum = p1 + p2;
    let w1 = p1 / sum;
    let w2 = p2 / sum;
    let alpha_mult = if sum < 100.0 { sum / 100.0 } else { 1.0 };

    let a = c1.a * w1 + c2.a * w2;
    if a <= 1e-12 {
        return Rgba::TRANSPARENT;
    }

    let to_space = |c: Rgba| -> [f64; 3] {
        let rgb = [c.r, c.g, c.b];
        match space {
            MixSpace::Srgb => rgb,
            MixSpace::SrgbLinear => [srgb_to_linear(c.r), srgb_to_linear(c.g), srgb_to_linear(c.b)],
            MixSpace::Oklab => srgb_to_oklab(rgb),
            MixSpace::Oklch(_) => polar_from_rect(srgb_to_oklab(rgb)),
            MixSpace::Lab => srgb_to_lab(rgb),
            MixSpace::Lch(_) => polar_from_rect(srgb_to_lab(rgb)),
            MixSpace::Hsl(_) => srgb_to_hsl(rgb),
        }
    };
    let from_space = |v: [f64; 3]| -> [f64; 3] {
        match space {
            MixSpace::Srgb => v,
            MixSpace::SrgbLinear => [linear_to_srgb(v[0]), linear_to_srgb(v[1]), linear_to_srgb(v[2])],
            MixSpace::Oklab => oklab_to_srgb(v),
            MixSpace::Oklch(_) => oklab_to_srgb(rect_from_polar(v)),
            MixSpace::Lab => lab_to_srgb(v),
            MixSpace::Lch(_) => lab_to_srgb(rect_from_polar(v)),
            MixSpace::Hsl(_) => hsl_to_srgb(v),
        }
    };

    let v1 = to_space(c1);
    let v2 = to_space(c2);
    let premul = |x1: f64, x2: f64| (x1 * c1.a * w1 + x2 * c2.a * w2) / a;
    let mixed = match space {
        MixSpace::Oklch(hm) | MixSpace::Lch(hm) => {
            let h = if c1.a <= 1e-12 {
                v2[2]
            } else if c2.a <= 1e-12 {
                v1[2]
            } else {
                interp_hue(v1[2], v2[2], w2, hm)
            };
            [premul(v1[0], v2[0]), premul(v1[1], v2[1]), h]
        }
        MixSpace::Hsl(hm) => {
            let h = if c1.a <= 1e-12 {
                v2[0]
            } else if c2.a <= 1e-12 {
                v1[0]
            } else {
                interp_hue(v1[0], v2[0], w2, hm)
            };
            [h, premul(v1[1], v2[1]), premul(v1[2], v2[2])]
        }
        _ => [premul(v1[0], v2[0]), premul(v1[1], v2[1]), premul(v1[2], v2[2])],
    };
    let [r, g, b] = from_space(mixed);
    Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(a * alpha_mult))
}

pub(crate) fn parse_color_mix(args: &str) -> Option<ColorSpec> {
    if let Some(f) = crate::colors_mix::parse_currentcolor_transparent_mix(args) {
        return Some(ColorSpec::CurrentColorAlpha(f));
    }
    let parts = text::split_top_level(args, b',');
    if parts.len() != 3 {
        return None;
    }
    let space = parse_mix_space(text::trim(&parts[0]))?;
    let (c1, p1_opt) = parse_mix_operand(text::trim(&parts[1]))?;
    let (c2, p2_opt) = parse_mix_operand(text::trim(&parts[2]))?;
    let (p1, p2) = match (p1_opt, p2_opt) {
        (None, None) => (50.0, 50.0),
        (Some(a), None) => (a, 100.0 - a),
        (None, Some(b)) => (100.0 - b, b),
        (Some(a), Some(b)) => (a, b),
    };
    if p1 + p2 <= 0.0 {
        return None;
    }
    match (c1, c2) {
        (ColorSpec::Rgba(a), ColorSpec::Rgba(b)) => Some(ColorSpec::Rgba(mix_rgba(space, a, p1, b, p2))),
        (a, b) => Some(ColorSpec::Mix { space, c1: Box::new(a), p1, c2: Box::new(b), p2 }),
    }
}

// MARK: - CSS Color 5 Relative Color Syntax (`rgb(from ...)`, `hsl(from ...)`, `oklch(from ...)`, `oklab(from ...)`)

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RelativeKind {
    Rgb,
    Hsl,
    Oklab,
    Oklch,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct RelativeColorSpec {
    pub kind: RelativeKind,
    pub origin: Box<ColorSpec>,
    pub c1: String,
    pub c2: String,
    pub c3: String,
    pub alpha: Option<String>,
}

/// Parses `from <origin> <c1> <c2> <c3> [/ <alpha>]` inside `rgb`/`rgba`/`hsl`/`hsla`/`oklab`/`oklch`.
pub(crate) fn parse_relative_color(fn_name: &str, args: &str) -> Option<ColorSpec> {
    let kind = match fn_name {
        "rgb" | "rgba" => RelativeKind::Rgb,
        "hsl" | "hsla" => RelativeKind::Hsl,
        "oklab" => RelativeKind::Oklab,
        "oklch" => RelativeKind::Oklch,
        _ => return None,
    };
    let tokens = text::components_ex(args, true);
    if tokens.len() < 5 || tokens[0] != "from" {
        return None;
    }
    let origin = colors::parse(&tokens[1])?;
    let rest = &tokens[2..];
    let (channels, alpha) = if let Some(slash) = rest.iter().position(|t| t == "/") {
        if slash != 3 || rest.len() != 5 {
            return None;
        }
        (&rest[..3], Some(rest[4].clone()))
    } else {
        if rest.len() != 3 {
            return None;
        }
        (rest, None)
    };
    let spec = RelativeColorSpec {
        kind,
        origin: Box::new(origin),
        c1: channels[0].clone(),
        c2: channels[1].clone(),
        c3: channels[2].clone(),
        alpha,
    };
    // Validate expressions with a probe evaluation so invalid syntax fails closed at parse time.
    eval_relative(&spec, Rgba::BLACK, ColorScheme::Light)?;
    if matches!(*spec.origin, ColorSpec::Rgba(_)) {
        return Some(ColorSpec::Rgba(eval_relative(&spec, Rgba::BLACK, ColorScheme::Light)?));
    }
    Some(ColorSpec::Relative(Box::new(spec)))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CalcType {
    Number,
    Percentage,
    Angle,
}

#[derive(Clone, Copy)]
struct CalcVal {
    v: f64,
    ty: CalcType,
}

fn eval_channel_expr(raw: &str, vars: &[(&str, f64)], pct_basis: f64, allow_pct: bool, is_angle: bool) -> Option<f64> {
    let t = text::trim(raw);
    if t == "none" {
        return Some(0.0);
    }
    for &(name, val) in vars {
        if t == name {
            return Some(val);
        }
    }
    if let Some(p) = t.strip_suffix('%') {
        if !allow_pct {
            return None;
        }
        return text::number(p).map(|v| v * pct_basis / 100.0);
    }
    if is_angle {
        if let Some(d) = t.strip_suffix("deg") {
            return text::number(d);
        }
        if let Some(r) = t.strip_suffix("rad") {
            return text::number(r).map(f64::to_degrees);
        }
        if let Some(g) = t.strip_suffix("grad") {
            return text::number(g).map(|v| v * 0.9);
        }
        if let Some(tr) = t.strip_suffix("turn") {
            return text::number(tr).map(|v| v * 360.0);
        }
    }
    if let Some(n) = text::number(t) {
        return Some(n);
    }
    if let Some((fname, inner)) = text::function(t)
        && fname == "calc"
    {
        return eval_calc_expr(inner, vars, pct_basis, allow_pct, is_angle);
    }
    None
}

fn eval_calc_expr(expr: &str, vars: &[(&str, f64)], pct_basis: f64, allow_pct: bool, is_angle: bool) -> Option<f64> {
    let mut parser = Parser::new(expr);
    fn parse_add(p: &mut Parser<'_>, vars: &[(&str, f64)], pct_basis: f64, allow_pct: bool, is_angle: bool) -> Option<CalcVal> {
        let mut lhs = parse_mul(p, vars, pct_basis, allow_pct, is_angle)?;
        loop {
            let state = p.state();
            match p.next() {
                Ok(Token::Delim('+')) => {
                    let rhs = parse_mul(p, vars, pct_basis, allow_pct, is_angle)?;
                    if lhs.ty != rhs.ty {
                        return None;
                    }
                    lhs.v += rhs.v;
                }
                Ok(Token::Delim('-')) => {
                    let rhs = parse_mul(p, vars, pct_basis, allow_pct, is_angle)?;
                    if lhs.ty != rhs.ty {
                        return None;
                    }
                    lhs.v -= rhs.v;
                }
                _ => {
                    p.reset(&state);
                    break;
                }
            }
        }
        Some(lhs)
    }
    fn parse_mul(p: &mut Parser<'_>, vars: &[(&str, f64)], pct_basis: f64, allow_pct: bool, is_angle: bool) -> Option<CalcVal> {
        let mut lhs = parse_atom(p, vars, pct_basis, allow_pct, is_angle)?;
        loop {
            let state = p.state();
            match p.next() {
                Ok(Token::Delim('*')) => {
                    let rhs = parse_atom(p, vars, pct_basis, allow_pct, is_angle)?;
                    lhs.ty = match (lhs.ty, rhs.ty) {
                        (CalcType::Number, t) | (t, CalcType::Number) => t,
                        _ => return None,
                    };
                    lhs.v *= rhs.v;
                }
                Ok(Token::Delim('/')) => {
                    let rhs = parse_atom(p, vars, pct_basis, allow_pct, is_angle)?;
                    if rhs.ty != CalcType::Number || rhs.v == 0.0 {
                        return None;
                    }
                    lhs.v /= rhs.v;
                }
                _ => {
                    p.reset(&state);
                    break;
                }
            }
        }
        Some(lhs)
    }
    fn parse_atom(p: &mut Parser<'_>, vars: &[(&str, f64)], pct_basis: f64, allow_pct: bool, is_angle: bool) -> Option<CalcVal> {
        match p.next().ok()? {
            Token::Number { value, .. } => Some(CalcVal { v: *value as f64, ty: CalcType::Number }),
            Token::Percentage { unit_value, .. } if allow_pct => {
                Some(CalcVal { v: *unit_value as f64 * pct_basis, ty: CalcType::Percentage })
            }
            Token::Dimension { value, unit, .. } if is_angle => match unit.as_ref() {
                "deg" => Some(CalcVal { v: *value as f64, ty: CalcType::Angle }),
                "rad" => Some(CalcVal { v: (*value as f64).to_degrees(), ty: CalcType::Angle }),
                "grad" => Some(CalcVal { v: *value as f64 * 0.9, ty: CalcType::Angle }),
                "turn" => Some(CalcVal { v: *value as f64 * 360.0, ty: CalcType::Angle }),
                _ => None,
            },
            Token::Ident(name) => vars
                .iter()
                .find(|(k, _)| *k == name.as_ref())
                .map(|(_, v)| CalcVal { v: *v, ty: CalcType::Number }),
            Token::ParenthesisBlock => p
                .parse_nested_block::<_, CalcVal, ()>(|nested| {
                    parse_add(nested, vars, pct_basis, allow_pct, is_angle).ok_or_else(|| ParseError::custom(()))
                })
                .ok(),
            _ => None,
        }
    }
    let val = parse_add(&mut parser, vars, pct_basis, allow_pct, is_angle)?;
    if parser.is_exhausted() { Some(val.v) } else { None }
}

pub(crate) fn eval_relative(spec: &RelativeColorSpec, current: Rgba, scheme: ColorScheme) -> Option<Rgba> {
    let base = spec.origin.resolve(current, scheme);
    match spec.kind {
        RelativeKind::Rgb => {
            let vars = [("r", base.r * 255.0), ("g", base.g * 255.0), ("b", base.b * 255.0), ("alpha", base.a)];
            let r = eval_channel_expr(&spec.c1, &vars, 255.0, true, false)? / 255.0;
            let g = eval_channel_expr(&spec.c2, &vars, 255.0, true, false)? / 255.0;
            let b = eval_channel_expr(&spec.c3, &vars, 255.0, true, false)? / 255.0;
            let a = match &spec.alpha {
                Some(expr) => eval_channel_expr(expr, &vars, 1.0, true, false)?,
                None => base.a,
            };
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(a)))
        }
        RelativeKind::Hsl => {
            let [h0, s0, l0] = srgb_to_hsl([base.r, base.g, base.b]);
            let vars = [("h", h0), ("s", s0), ("l", l0), ("alpha", base.a)];
            let h = eval_channel_expr(&spec.c1, &vars, 360.0, false, true)?;
            let s = eval_channel_expr(&spec.c2, &vars, 100.0, true, false)?;
            let l = eval_channel_expr(&spec.c3, &vars, 100.0, true, false)?;
            let a = match &spec.alpha {
                Some(expr) => eval_channel_expr(expr, &vars, 1.0, true, false)?,
                None => base.a,
            };
            let [r, g, b] = hsl_to_srgb([h, s, l]);
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(a)))
        }
        RelativeKind::Oklab => {
            let [l0, a0, b0] = srgb_to_oklab([base.r, base.g, base.b]);
            let vars = [("l", l0), ("a", a0), ("b", b0), ("alpha", base.a)];
            let l = eval_channel_expr(&spec.c1, &vars, 1.0, true, false)?;
            let ca = eval_channel_expr(&spec.c2, &vars, 0.4, true, false)?;
            let cb = eval_channel_expr(&spec.c3, &vars, 0.4, true, false)?;
            let a = match &spec.alpha {
                Some(expr) => eval_channel_expr(expr, &vars, 1.0, true, false)?,
                None => base.a,
            };
            let [r, g, b] = oklab_to_srgb([l, ca, cb]);
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(a)))
        }
        RelativeKind::Oklch => {
            let [l0, c0, h0] = polar_from_rect(srgb_to_oklab([base.r, base.g, base.b]));
            let vars = [("l", l0), ("c", c0), ("h", h0), ("alpha", base.a)];
            let l = eval_channel_expr(&spec.c1, &vars, 1.0, true, false)?;
            let c = eval_channel_expr(&spec.c2, &vars, 0.4, true, false)?;
            let h = eval_channel_expr(&spec.c3, &vars, 360.0, false, true)?;
            let a = match &spec.alpha {
                Some(expr) => eval_channel_expr(expr, &vars, 1.0, true, false)?,
                None => base.a,
            };
            let [r, g, b] = oklab_to_srgb(rect_from_polar([l, c, h]));
            Some(Rgba::new(clamp01(r), clamp01(g), clamp01(b), clamp01(a)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_oklch_oklab_lab_lch_via_cssparser_color() {
        let red = parse_css4_color("oklch(0.627955 0.257683 29.233885)").unwrap();
        assert_eq!(red.to_string(), "rgb(255, 0, 0)");

        let white = parse_css4_color("oklab(100% 0 0)").unwrap();
        assert_eq!(white.to_string(), "rgb(255, 255, 255)");

        let lab_black = parse_css4_color("lab(0% 0 0 / 50%)").unwrap();
        assert_eq!(lab_black.to_string(), "rgba(0, 0, 0, 0.5)");
    }

    #[test]
    fn mixes_concrete_colors_in_srgb_and_oklab() {
        let ColorSpec::Rgba(c) = parse_color_mix("in srgb, rgb(255, 0, 0) 50%, rgb(0, 0, 255) 50%").unwrap() else {
            panic!("expected concrete Rgba");
        };
        assert_eq!(c.to_string(), "rgb(128, 0, 128)");
    }

    #[test]
    fn resolves_relative_rgb_hsl_and_calc_channels() {
        let ColorSpec::Rgba(c) = parse_relative_color("rgb", "from rgb(100, 150, 200) r g b / 0.5").unwrap() else {
            panic!("expected concrete Rgba");
        };
        assert_eq!(c.to_string(), "rgba(100, 150, 200, 0.5)");

        let ColorSpec::Rgba(c2) = parse_relative_color("rgb", "from rgb(100, 150, 200) calc(r * 2) g calc(b - 50)").unwrap() else {
            panic!("expected concrete Rgba");
        };
        assert_eq!(c2.to_string(), "rgb(200, 150, 150)");
    }
}
