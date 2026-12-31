//! Transforms, transitions and keyframe animations (port of `Values/Motion.swift`).

mod transform;

pub use transform::{IndividualTransforms, TransformOp, compose, own_part};
pub(crate) use transform::{rotate_property, scale_property, transform, translate_property};

use cssparser::{Parser, Token};

use crate::effects::{CssFilterOp, CssShadow};
use crate::properties::Prop;
use crate::text::{self, parse_double, parse_int};
use crate::types::{Length, Rgba};

/// CSS easing (`transition-timing-function`, `animation-timing-function`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TimingFunction {
    Linear,
    Cubic(f64, f64, f64, f64),
    Steps { count: i64, start: bool },
}

impl TimingFunction {
    pub const EASE: TimingFunction = TimingFunction::Cubic(0.25, 0.1, 0.25, 1.0);

    /// The eased progress at input progress `u` (0...1), as Chromium's `gfx::CubicBezier` and
    /// `StepsTimingFunction` evaluate it (Newton steps, bisection when they do not converge).
    pub fn at(self, u: f64) -> f64 {
        match self {
            TimingFunction::Linear => u,
            TimingFunction::Steps { count, start } => {
                let n = count.max(1) as f64;
                let mut k = (u * n).floor() + if start { 1.0 } else { 0.0 };
                if u >= 0.0 && k < 0.0 {
                    k = 0.0;
                }
                k.min(n) / n
            }
            TimingFunction::Cubic(x1, y1, x2, y2) => {
                if u <= 0.0 || u >= 1.0 {
                    return u.clamp(0.0, 1.0);
                }
                let bez = |s: f64, p1: f64, p2: f64| {
                    let i = 1.0 - s;
                    3.0 * i * i * s * p1 + 3.0 * i * s * s * p2 + s * s * s
                };
                let mut s = u;
                for _ in 0..8 {
                    let x = bez(s, x1, x2) - u;
                    let d = 3.0 * (1.0 - s) * (1.0 - s) * x1 + 6.0 * (1.0 - s) * s * (x2 - x1) + 3.0 * s * s * (1.0 - x2);
                    if x.abs() < 1e-7 || d.abs() < 1e-7 {
                        break;
                    }
                    s -= x / d;
                }
                if !(0.0..=1.0).contains(&s) || (bez(s, x1, x2) - u).abs() > 1e-6 {
                    let (mut lo, mut hi) = (0.0, 1.0);
                    s = u;
                    for _ in 0..40 {
                        if bez(s, x1, x2) < u {
                            lo = s;
                        } else {
                            hi = s;
                        }
                        s = (lo + hi) / 2.0;
                    }
                }
                bez(s, y1, y2)
            }
        }
    }

    pub(crate) fn parse(raw: &str) -> Option<TimingFunction> {
        let t = text::lower(text::trim(raw));
        match t.as_str() {
            "linear" => return Some(TimingFunction::Linear),
            "ease" => return Some(Self::EASE),
            "ease-in" => return Some(TimingFunction::Cubic(0.42, 0.0, 1.0, 1.0)),
            "ease-out" => return Some(TimingFunction::Cubic(0.0, 0.0, 0.58, 1.0)),
            "ease-in-out" => return Some(TimingFunction::Cubic(0.42, 0.0, 0.58, 1.0)),
            "step-start" => return Some(TimingFunction::Steps { count: 1, start: true }),
            "step-end" => return Some(TimingFunction::Steps { count: 1, start: false }),
            _ => {}
        }
        let (name, args) = text::function(&t)?;
        let parts: Vec<String> = text::split_top_level(args, b',').iter().map(|p| text::trim(p).to_owned()).collect();
        match name.as_str() {
            "cubic-bezier" => {
                let v: Vec<f64> = parts.iter().filter_map(|p| parse_double(p)).collect();
                if !(v.len() == 4 && (0.0..=1.0).contains(&v[0]) && (0.0..=1.0).contains(&v[2])) {
                    return None;
                }
                Some(TimingFunction::Cubic(v[0], v[1], v[2], v[3]))
            }
            "steps" => {
                let n = parts.first().and_then(|p| parse_int(p))?;
                if !(n > 0 && parts.len() <= 2) {
                    return None;
                }
                let pos = if parts.len() == 2 { parts[1].as_str() } else { "end" };
                if !["start", "end", "jump-start", "jump-end"].contains(&pos) {
                    return None;
                }
                Some(TimingFunction::Steps { count: n, start: pos.ends_with("start") })
            }
            _ => None,
        }
    }
}

/// A `transition` entry: one property. The hosts run opacity, transform and background-color
/// (Core Animation, the compositor); the core interpolates the paint properties of
/// [`CORE_TRANSITIONABLE`] and sends the values frame by frame.
#[derive(Clone, Debug, PartialEq)]
pub struct TransitionSpec {
    /// A property name (lowercase) or "all".
    pub property: String,
    /// Milliseconds.
    pub duration: f64,
    pub delay: f64,
    pub timing: TimingFunction,
}

impl TransitionSpec {
    /// Shorthands select their longhands, including when a later zero duration cancels one.
    pub fn matches(&self, property: &str) -> bool {
        self.property == "all" || self.property == property
            || (self.property == "border-color" && matches!(property,
                "border-top-color" | "border-right-color" | "border-bottom-color" | "border-left-color"))
    }
}

/// One keyframe of a resolved `@keyframes` (values computed for the element).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct KeyframeValues {
    pub offset: f64,
    pub opacity: Option<f64>,
    pub transform: Option<Vec<TransformOp>>,
    pub background_color: Option<Rgba>,
    /// Paint properties the core samples (not sent to the hosts' `Motion` record).
    pub color: Option<Rgba>,
    /// top, right, bottom, left
    pub border_color: Option<[Option<Rgba>; 4]>,
    pub outline_color: Option<Rgba>,
    pub box_shadow: Option<Vec<CssShadow>>,
    pub filter: Option<Vec<CssFilterOp>>,
    /// `height` (a layout property: the core samples it before layout, `LayoutMotion`).
    pub height: Option<Length>,
    /// `animation-timing-function` inside the keyframe: easing to the next one.
    pub timing: Option<TimingFunction>,
}

/// An `animation` entry with its keyframes resolved for the element.
#[derive(Clone, Debug, PartialEq)]
pub struct AnimationSpec {
    pub name: String,
    pub duration: f64,
    pub delay: f64,
    pub timing: TimingFunction,
    /// Iteration count; -1 for `infinite`.
    pub iterations: f64,
    /// "normal", "reverse", "alternate", "alternate-reverse".
    pub direction: String,
    /// "none", "forwards", "backwards", "both".
    pub fill: String,
    pub frames: Vec<KeyframeValues>,
}

/// Properties the native hosts animate (Core Animation layer properties, the compositor).
/// `translate`, `rotate` and `scale` run as part of the composed `transform` list.
pub const HOST_ANIMATABLE: [&str; 6] = ["opacity", "transform", "background-color", "translate", "rotate", "scale"];

/// Layout properties the core samples before it lays out (a frame relays out the animated
/// element's ancestors and the siblings it moves).
pub const CORE_LAYOUT_ANIMATABLE: [&str; 1] = ["height"];

/// Paint properties the core interpolates and sends frame by frame (no layout).
pub const CORE_TRANSITIONABLE: [&str; 9] = [
    "color",
    "border-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "outline-color",
    "box-shadow",
    "filter",
];

/// `transition-property` names native accepts without animating them, because Chromium does not
/// animate them either or native never draws them:
/// - `display`, `content-visibility`, `overlay`, `pointer-events`: discrete, and Chromium only
///   transitions discrete properties with `transition-behavior: allow-discrete`;
/// - `text-decoration-color`: native draws decorations in `currentColor`, which animates with
///   `color`;
/// - `backdrop-filter` and its prefix: native does not accept the property itself.
///
/// Custom properties (`--*`) are accepted too: an unregistered custom property does not
/// interpolate in Chromium.
const NO_OP_TRANSITION: [&str; 7] = [
    "display",
    "content-visibility",
    "overlay",
    "pointer-events",
    "text-decoration-color",
    "backdrop-filter",
    "-webkit-backdrop-filter",
];

/// The first unsupported name in a parsed, lowercase transition-property list.
/// Tailwind includes SVG paints alongside properties that do animate. Keep those
/// lists intact, but report a request for SVG motion alone.
pub(crate) fn unsupported_transition(properties: &str) -> Option<&str> {
    let mut svg = None;
    let mut animates = false;
    for p in properties.split(',').map(text::trim) {
        if p == "none" || p.starts_with("--") {
            continue;
        }
        if crate::support::property_rule(p).is_some() {
            return Some(p);
        }
        if p == "all"
            || HOST_ANIMATABLE.contains(&p)
            || CORE_TRANSITIONABLE.contains(&p)
            || CORE_LAYOUT_ANIMATABLE.contains(&p)
        {
            animates = true;
        } else if matches!(p, "fill" | "stroke" | "stroke-dasharray" | "stroke-dashoffset") {
            svg.get_or_insert(p);
        } else if !NO_OP_TRANSITION.contains(&p) {
            return Some(p);
        }
    }
    if animates { None } else { svg }
}

/// Whether native animates `p` (lowercase) in `@keyframes`.
pub fn keyframes_accepted(p: &str) -> bool {
    HOST_ANIMATABLE.contains(&p)
        || CORE_TRANSITIONABLE.contains(&p)
        || CORE_LAYOUT_ANIMATABLE.contains(&p)
        || matches!(p, "-webkit-transform" | "animation-timing-function")
}

pub(crate) fn list(raw: &str) -> Vec<String> {
    text::split_top_level(raw, b',').into_iter().map(|p| text::trim(&p).to_owned()).filter(|p| !p.is_empty()).collect()
}

fn strict_list(raw: &str) -> Option<Vec<String>> {
    let parts: Vec<String> = text::split_top_level(raw, b',').into_iter().map(|p| text::trim(&p).to_owned()).collect();
    if parts.is_empty() || parts.iter().any(|p| p.is_empty()) {
        return None;
    }
    Some(parts)
}

fn is_css_wide_or_default(lower: &str) -> bool {
    matches!(lower, "initial" | "inherit" | "unset" | "revert" | "revert-layer" | "revert-rule" | "default")
}

/// Validates a CSS `<custom-ident>` (single `Token::Ident`, not a CSS-wide keyword or `default`).
fn is_custom_ident(raw: &str) -> bool {
    let mut parser = Parser::new(raw);
    let Ok(Token::Ident(id)) = parser.next() else {
        return false;
    };
    let lower = id.as_ref().to_ascii_lowercase();
    parser.is_exhausted() && !is_css_wide_or_default(&lower)
}

/// Validates `<keyframes-name> | none` for `animation-name` (CSS Animations 1 §3.2).
fn is_valid_animation_name(raw: &str) -> bool {
    let mut parser = Parser::new(raw);
    let ok = match parser.next() {
        Ok(Token::QuotedString(s)) => !s.is_empty(),
        Ok(Token::Ident(id)) => !is_css_wide_or_default(&id.as_ref().to_ascii_lowercase()),
        _ => false,
    };
    ok && parser.is_exhausted()
}

/// `1.5s` / `200ms` → milliseconds. Per CSS Values 4 §6.2, `<time>` requires a unit (unitless `0` is invalid).
pub(crate) fn time(raw: &str) -> Option<f64> {
    let t = text::lower(text::trim(raw));
    if let Some(n) = t.strip_suffix("ms") {
        return parse_double(n).filter(|v| v.is_finite());
    }
    if let Some(n) = t.strip_suffix('s') {
        return parse_double(n).filter(|v| v.is_finite()).map(|v| v * 1000.0);
    }
    None
}

pub(crate) fn number(s: &str) -> Option<f64> {
    let t = text::trim(s);
    if let Some(n) = t.strip_suffix('%') {
        return parse_double(n).map(|v| v / 100.0);
    }
    parse_double(t)
}

// MARK: shorthands

/// `transition: <property> <duration> <timing> <delay>, ...` → the four longhands (comma lists).
pub(crate) fn expand_transition(value: &str) -> Option<Vec<(Prop, String)>> {
    let items = strict_list(value)?;
    let (mut props, mut durs, mut tims, mut dels) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for item in items {
        let mut prop: Option<String> = None;
        let mut times: Vec<(String, f64)> = Vec::new();
        let mut timing: Option<String> = None;
        let toks = text::components(&item);
        if toks.is_empty() {
            return None;
        }
        for tok in toks {
            if let Some(ms) = time(&tok) {
                if times.is_empty() && ms < 0.0 {
                    return None;
                }
                times.push((tok, ms));
            } else if timing.is_none() && TimingFunction::parse(&tok).is_some() {
                timing = Some(tok);
            } else if prop.is_none() && is_custom_ident(&tok) {
                prop = Some(text::lower(&tok));
            } else {
                return None;
            }
        }
        if times.len() > 2 {
            return None;
        }
        props.push(prop.unwrap_or_else(|| "all".to_owned()));
        tims.push(timing.unwrap_or_else(|| "ease".to_owned()));
        durs.push(times.first().map(|(s, _)| s.clone()).unwrap_or_else(|| "0s".to_owned()));
        dels.push(if times.len() > 1 { times[1].0.clone() } else { "0s".to_owned() });
    }
    if props.len() > 1 && props.iter().any(|p| p == "none") {
        return None;
    }
    Some(vec![
        (Prop::TransitionProperty, props.join(", ")),
        (Prop::TransitionDuration, durs.join(", ")),
        (Prop::TransitionTimingFunction, tims.join(", ")),
        (Prop::TransitionDelay, dels.join(", ")),
    ])
}

pub(crate) const DIRECTIONS: [&str; 4] = ["normal", "reverse", "alternate", "alternate-reverse"];
pub(crate) const FILLS: [&str; 4] = ["none", "forwards", "backwards", "both"];

/// `animation: <name> <duration> <timing> <delay> <count> <direction> <fill>, ...` → longhands.
pub(crate) fn expand_animation(value: &str) -> Option<Vec<(Prop, String)>> {
    let items = strict_list(value)?;
    let (mut names, mut durs, mut tims, mut dels) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let (mut counts, mut dirs, mut fills_out) = (Vec::new(), Vec::new(), Vec::new());
    for item in items {
        let mut name: Option<String> = None;
        let mut times: Vec<(String, f64)> = Vec::new();
        let mut timing: Option<String> = None;
        let mut count: Option<String> = None;
        let mut dir: Option<String> = None;
        let mut fill: Option<String> = None;
        let mut play_state = false;
        let toks = text::components(&item);
        if toks.is_empty() {
            return None;
        }
        for tok in toks {
            let l = text::lower(&tok);
            if let Some(ms) = time(&tok) {
                if times.is_empty() && ms < 0.0 {
                    return None;
                }
                times.push((tok, ms));
            } else if timing.is_none() && TimingFunction::parse(&tok).is_some() {
                timing = Some(tok);
            } else if count.is_none() && (l == "infinite" || parse_double(&l).is_some_and(|v| v >= 0.0 && v.is_finite())) {
                count = Some(l);
            } else if dir.is_none() && DIRECTIONS.contains(&l.as_str()) {
                dir = Some(l);
            } else if fill.is_none() && FILLS.contains(&l.as_str()) && (l != "none" || name.is_some()) {
                fill = Some(l);
            } else if !play_state && (l == "running" || l == "paused") {
                play_state = true;
            } else if name.is_none() && is_valid_animation_name(&tok) {
                name = Some(tok);
            } else {
                return None;
            }
        }
        if times.len() > 2 {
            return None;
        }
        names.push(name.unwrap_or_else(|| "none".to_owned()));
        tims.push(timing.unwrap_or_else(|| "ease".to_owned()));
        counts.push(count.unwrap_or_else(|| "1".to_owned()));
        dirs.push(dir.unwrap_or_else(|| "normal".to_owned()));
        fills_out.push(fill.unwrap_or_else(|| "none".to_owned()));
        durs.push(times.first().map(|(s, _)| s.clone()).unwrap_or_else(|| "0s".to_owned()));
        dels.push(if times.len() > 1 { times[1].0.clone() } else { "0s".to_owned() });
    }
    Some(vec![
        (Prop::AnimationName, names.join(", ")),
        (Prop::AnimationDuration, durs.join(", ")),
        (Prop::AnimationTimingFunction, tims.join(", ")),
        (Prop::AnimationDelay, dels.join(", ")),
        (Prop::AnimationIterationCount, counts.join(", ")),
        (Prop::AnimationDirection, dirs.join(", ")),
        (Prop::AnimationFillMode, fills_out.join(", ")),
    ])
}

/// Validates a longhand's comma list (all entries must parse).
pub(crate) fn valid_list(p: Prop, value: &str) -> bool {
    let Some(items) = strict_list(value) else {
        return false;
    };
    if p == Prop::TransitionProperty {
        if items.len() == 1 && text::lower(&items[0]) == "none" {
            return true;
        }
        return items.iter().all(|v| text::lower(v) != "none" && is_custom_ident(v));
    }
    items.iter().all(|v| {
        let l = text::lower(v);
        match p {
            Prop::TransitionDuration | Prop::AnimationDuration => time(v).is_some_and(|t| t >= 0.0),
            Prop::TransitionDelay | Prop::AnimationDelay => time(v).is_some(),
            Prop::TransitionTimingFunction | Prop::AnimationTimingFunction => TimingFunction::parse(v).is_some(),
            Prop::AnimationName => is_valid_animation_name(v),
            Prop::AnimationIterationCount => l == "infinite" || parse_double(&l).map(|x| x >= 0.0) == Some(true),
            Prop::AnimationDirection => DIRECTIONS.contains(&l.as_str()),
            Prop::AnimationFillMode => FILLS.contains(&l.as_str()),
            _ => false,
        }
    })
}

pub(crate) fn at<T>(xs: &[T], i: usize) -> Option<&T> {
    if xs.is_empty() { None } else { Some(&xs[i % xs.len()]) }
}

/// A parsed `@keyframes` rule: blocks of declarations at offsets (0...1).
#[derive(Clone, Debug)]
pub(crate) struct KeyframesRule {
    pub name: String,
    pub blocks: Vec<(Vec<f64>, Vec<(String, String)>)>,
}
