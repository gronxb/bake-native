//! The media features that the engine answers, their values, and what they are in a [`MediaEnvironment`].

use super::length;
use super::syntax::Truth;
use crate::text::{self, parse_int, smax};
use crate::types::{ColorScheme, MediaEnvironment, Pointing};

/// A feature with a number: it compares, with `min-` / `max-` or in a range.
#[derive(Clone, Copy, PartialEq)]
enum Number {
    Width,
    Height,
    Ratio,
    Resolution,
    /// Bits per color component.
    Color,
    /// Two features that take one value and no range.
    Grid,
    PixelRatio,
}

impl Number {
    fn by_name(name: &str) -> Option<Number> {
        Some(match name {
            "width" | "device-width" => Number::Width,
            "height" | "device-height" => Number::Height,
            "aspect-ratio" | "device-aspect-ratio" => Number::Ratio,
            "resolution" => Number::Resolution,
            "color" => Number::Color,
            "grid" => Number::Grid,
            "-webkit-device-pixel-ratio" => Number::PixelRatio,
            _ => return None,
        })
    }

    /// The feature by its name if it takes a range.
    fn ranged(name: &str) -> Option<Number> {
        Number::by_name(name).filter(|n| !matches!(n, Number::Grid | Number::PixelRatio))
    }

    fn of(self, env: &MediaEnvironment) -> f64 {
        match self {
            Number::Width => env.viewport_width,
            Number::Height => env.viewport_height,
            Number::Ratio => env.viewport_width / smax(1.0, env.viewport_height),
            Number::Resolution | Number::PixelRatio => env.device_pixel_ratio,
            Number::Color => 8.0,
            Number::Grid => 0.0,
        }
    }

    /// A value of the feature, or `None` when it has no such value.
    fn parse(self, value: &str, env: &MediaEnvironment) -> Option<f64> {
        match self {
            Number::Width | Number::Height => length(value, env),
            Number::Ratio => ratio(value),
            Number::Resolution => resolution(value),
            Number::PixelRatio => text::number(value),
            Number::Color => parse_int(value).filter(|n| *n >= 0).map(|n| n as f64),
            Number::Grid => parse_int(value).filter(|n| matches!(n, 0 | 1)).map(|n| n as f64),
        }
    }

    fn compare(self, a: f64, op: &str, b: f64) -> bool {
        // Sizes in dp come from device pixels, so an exact one may be a little off.
        let near = if matches!(self, Number::Width | Number::Height) { 0.01 } else { 0.0001 };
        match op {
            "<" => a < b,
            "<=" => a <= b,
            ">" => a > b,
            ">=" => a >= b,
            _ => (a - b).abs() < near,
        }
    }
}

/// `min-width` and its like: the feature and the comparison they stand for.
fn bounded(name: &str) -> Option<(Number, &'static str)> {
    match name {
        "-webkit-min-device-pixel-ratio" | "min--moz-device-pixel-ratio" => return Some((Number::PixelRatio, ">=")),
        "-webkit-max-device-pixel-ratio" => return Some((Number::PixelRatio, "<=")),
        _ => {}
    }
    if let Some(of) = name.strip_prefix("min-") {
        return Number::ranged(of).map(|n| (n, ">="));
    }
    if let Some(of) = name.strip_prefix("max-") {
        return Number::ranged(of).map(|n| (n, "<="));
    }
    None
}

/// The values of a feature with keywords, and those that hold.
fn keywords(name: &str, env: &MediaEnvironment) -> Option<(&'static [&'static str], &'static [&'static str])> {
    fn pick(on: bool, yes: &'static [&'static str], no: &'static [&'static str]) -> &'static [&'static str] {
        if on { yes } else { no }
    }
    let hover = |of: Pointing| pick(of.hover, &["hover"], &["none"]);
    // Of all devices together, more than one value can hold.
    let pointer = |of: Pointing| match (of.coarse, of.fine) {
        (true, true) => &["coarse", "fine"][..],
        (true, false) => &["coarse"],
        (false, true) => &["fine"],
        (false, false) => &["none"],
    };
    Some(match name {
        "prefers-color-scheme" => (&["light", "dark"], pick(env.color_scheme == ColorScheme::Dark, &["dark"], &["light"])),
        "orientation" => {
            (&["portrait", "landscape"], pick(env.viewport_height >= env.viewport_width, &["portrait"], &["landscape"]))
        }
        "prefers-reduced-motion" => {
            (&["no-preference", "reduce"], pick(env.device.reduced_motion, &["reduce"], &["no-preference"]))
        }
        "prefers-contrast" => (&["no-preference", "more", "less", "custom"], &["no-preference"]),
        "prefers-reduced-transparency" | "prefers-reduced-data" => (&["no-preference", "reduce"], &["no-preference"]),
        "forced-colors" => (&["none", "active"], &["none"]),
        "inverted-colors" => (&["none", "inverted"], &["none"]),
        "hover" => (&["none", "hover"], hover(env.device.primary)),
        "any-hover" => (&["none", "hover"], hover(env.device.any)),
        "pointer" => (&["none", "coarse", "fine"], pointer(env.device.primary)),
        "any-pointer" => (&["none", "coarse", "fine"], pointer(env.device.any)),
        "display-mode" => (
            &["fullscreen", "standalone", "minimal-ui", "browser", "picture-in-picture", "window-controls-overlay"],
            &["browser"],
        ),
        "scripting" => (&["none", "initial-only", "enabled"], &["enabled"]),
        "update" => (&["none", "slow", "fast"], &["fast"]),
        "color-gamut" => (&["srgb", "p3", "rec2020"], &["srgb", "p3"]),
        "dynamic-range" | "video-dynamic-range" => (&["standard", "high"], &["standard"]),
        _ => return None,
    })
}

/// Whether the engine answers the feature `name`.
pub(super) fn is_known(name: &str, env: &MediaEnvironment) -> bool {
    Number::by_name(name).is_some() || bounded(name).is_some() || keywords(name, env).is_some()
}

/// The inside of the parentheses of one feature (`<media-feature>`). `None`: unknown.
pub(super) fn feature(s: &str, env: &MediaEnvironment) -> Truth {
    match s.split_once(':') {
        Some((name, value)) => plain(text::trim(name), text::trim(value), env),
        None => range(s, env),
    }
}

/// `<mf-plain>`: `name: value`.
fn plain(name: &str, value: &str, env: &MediaEnvironment) -> Truth {
    if let Some((all, now)) = keywords(name, env) {
        return all.contains(&value).then(|| now.contains(&value));
    }
    let (number, op) = bounded(name).or_else(|| Number::by_name(name).map(|n| (n, "=")))?;
    Some(number.compare(number.of(env), op, number.parse(value, env)?))
}

/// `<mf-boolean>`: true unless the feature is 0, `none` or `no-preference`.
fn boolean(name: &str, env: &MediaEnvironment) -> Truth {
    if let Some((_, now)) = keywords(name, env) {
        return Some(!matches!(now, ["none"] | ["no-preference"]));
    }
    Number::by_name(name).map(|n| n.of(env) != 0.0)
}

/// `<mf-range>`: `width >= 600px`, `600px <= width`, `400px <= width <= 700px`. A name alone is a boolean.
fn range(s: &str, env: &MediaEnvironment) -> Truth {
    let (operands, ops) = operands(s);
    match (&operands[..], &ops[..]) {
        ([name], []) => boolean(name, env),
        ([a, b], [op]) => match (Number::ranged(a), Number::ranged(b)) {
            (Some(n), _) => Some(n.compare(n.of(env), op, n.parse(b, env)?)),
            (None, Some(n)) => Some(n.compare(n.parse(a, env)?, op, n.of(env))),
            (None, None) => None,
        },
        // Both comparisons point the same way, and neither is `=`.
        ([a, name, b], [first, second]) if first.as_bytes()[0] == second.as_bytes()[0] && *first != "=" => {
            let n = Number::ranged(name)?;
            let (a, b) = (n.parse(a, env)?, n.parse(b, env)?);
            Some(n.compare(a, first, n.of(env)) && n.compare(n.of(env), second, b))
        }
        _ => None,
    }
}

/// What stands between the comparison signs of a range, and the signs.
pub(super) fn operands(s: &str) -> (Vec<&str>, Vec<&str>) {
    let mut operands = Vec::new();
    let mut ops = Vec::new();
    let mut rest = s;
    while let Some(at) = rest.find(['<', '>', '=']) {
        let after = &rest[at + 1..];
        let len = if !rest[at..].starts_with('=') && after.starts_with('=') { 2 } else { 1 };
        operands.push(text::trim(&rest[..at]));
        ops.push(&rest[at..at + len]);
        rest = &rest[at + len..];
    }
    operands.push(text::trim(rest));
    (operands, ops)
}

/// `<ratio>`: `16/9`, or a number for one over 1. Anything over 0 is infinite, `0/0` too: it stands for `1/0`
/// (Values and Units 4, "degenerate ratio"; Media Queries 4, section 2.4.3).
pub(super) fn ratio(s: &str) -> Option<f64> {
    let (a, b) = s.split_once('/').unwrap_or((s, "1"));
    let part = |s: &str| text::number(text::trim(s)).filter(|n| *n >= 0.0);
    let (a, b) = (part(a)?, part(b)?);
    Some(if b == 0.0 { f64::INFINITY } else { a / b })
}

fn resolution(s: &str) -> Option<f64> {
    let (v, unit) = text::dimension(s)?;
    match unit.as_str() {
        "dppx" | "x" => Some(v),
        "dpi" => Some(v / 96.0),
        "dpcm" => Some(v * 2.54 / 96.0),
        _ => None,
    }
}
