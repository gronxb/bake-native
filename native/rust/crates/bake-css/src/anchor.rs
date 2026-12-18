//! CSS Anchor Positioning, the subset the engine implements (Chromium ships all of it):
//!
//! - `anchor-name: none | <dashed-ident>#` names a box as an anchor;
//! - `position-anchor: auto | <dashed-ident>` is the default anchor of a positioned box;
//! - `anchor( [<dashed-ident>]? && <side>, <length-percentage>? )` in `top` / `right` /
//!   `bottom` / `left` (also as `calc(anchor(...) ± <length>)`), with the sides `top`, `right`,
//!   `bottom`, `left`, `center`, `start`, `end`, `self-start`, `self-end`, `inside`, `outside`
//!   and `<percentage>`;
//! - `anchor-size( [<dashed-ident>]? && <size>?, <length-percentage>? )` in `width`, `height`
//!   and their `min-` / `max-` forms (`width`, `height`, `block`, `inline`, `self-block`,
//!   `self-inline`);
//! - `position-try-fallbacks: none | [flip-block || flip-inline]#`.
//!
//! Values are computed here and resolved by the core after layout against the anchor's box
//! (`bake_core::doc::Doc::resolve_anchor_insets`). Everything else of the spec (`position-area`, `@position-try`,
//! `position-try-order`, `anchor-scope`, `position-visibility`, `anchor-center`) is a build
//! error (`css-property` / `css-at-rule`).

use std::sync::Arc;

use crate::lengths::{self, LenCtx, LenSpec};
use crate::types::Length;

/// The side of the anchor box an `anchor()` refers to.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AnchorSide {
    Top,
    Right,
    Bottom,
    Left,
    Center,
    Start,
    End,
    SelfStart,
    SelfEnd,
    Inside,
    Outside,
    /// `<percentage>` along the axis, from the start edge.
    Percent(f64),
}

impl AnchorSide {
    fn parse(t: &str) -> Option<AnchorSide> {
        Some(match t {
            "top" => Self::Top,
            "right" => Self::Right,
            "bottom" => Self::Bottom,
            "left" => Self::Left,
            "center" => Self::Center,
            "start" => Self::Start,
            "end" => Self::End,
            "self-start" => Self::SelfStart,
            "self-end" => Self::SelfEnd,
            "inside" => Self::Inside,
            "outside" => Self::Outside,
            _ => {
                let p = t.strip_suffix('%')?.parse::<f64>().ok()?;
                Self::Percent(p)
            }
        })
    }

    fn as_string(self) -> String {
        match self {
            Self::Top => "top".into(),
            Self::Right => "right".into(),
            Self::Bottom => "bottom".into(),
            Self::Left => "left".into(),
            Self::Center => "center".into(),
            Self::Start => "start".into(),
            Self::End => "end".into(),
            Self::SelfStart => "self-start".into(),
            Self::SelfEnd => "self-end".into(),
            Self::Inside => "inside".into(),
            Self::Outside => "outside".into(),
            Self::Percent(p) => format!("{p}%"),
        }
    }

    /// The fraction (0: start edge, 1: end edge) of the anchor along the axis of inset
    /// `prop` (0 top, 1 right, 2 bottom, 3 left), horizontal-tb ltr. None: a side of the other
    /// axis (invalid: the fallback applies).
    pub fn fraction(self, prop: usize) -> Option<f64> {
        let vertical = prop == 0 || prop == 2;
        let near_start = prop == 0 || prop == 3;
        Some(match self {
            Self::Top | Self::Bottom if !vertical => return None,
            Self::Left | Self::Right if vertical => return None,
            Self::Top | Self::Left | Self::Start | Self::SelfStart => 0.0,
            Self::Bottom | Self::Right | Self::End | Self::SelfEnd => 1.0,
            Self::Center => 0.5,
            Self::Inside => {
                if near_start {
                    0.0
                } else {
                    1.0
                }
            }
            Self::Outside => {
                if near_start {
                    1.0
                } else {
                    0.0
                }
            }
            Self::Percent(p) => p / 100.0,
        })
    }

    /// The side `position-try-fallbacks: flip-block` / `flip-inline` turns this into.
    pub fn flipped(self, block: bool, inline: bool) -> AnchorSide {
        match self {
            Self::Top if block => Self::Bottom,
            Self::Bottom if block => Self::Top,
            Self::Left if inline => Self::Right,
            Self::Right if inline => Self::Left,
            Self::Start | Self::SelfStart if block || inline => Self::End,
            Self::End | Self::SelfEnd if block || inline => Self::Start,
            Self::Percent(p) if block || inline => Self::Percent(100.0 - p),
            other => other,
        }
    }
}

/// Which dimension of the anchor an `anchor-size()` takes (`Same`: the property's own axis).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnchorDim {
    Same,
    Width,
    Height,
}

/// A computed `anchor()` / `anchor-size()`: the anchor name (None: `position-anchor`), what it
/// takes, a px offset (`calc(anchor(...) + 4px)`) and the fallback.
#[derive(Clone, Debug, PartialEq)]
pub struct AnchorFn<K> {
    pub name: Option<String>,
    pub what: K,
    pub offset: f64,
    pub fallback: Option<Length>,
}

/// The same, as specified (the fallback not yet computed).
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct AnchorSpec<K> {
    pub name: Option<String>,
    pub what: K,
    pub offset: f64,
    pub fallback: Option<LenSpec>,
}

impl<K: Copy> AnchorSpec<K> {
    pub fn compute(&self, c: &LenCtx) -> AnchorFn<K> {
        AnchorFn { name: self.name.clone(), what: self.what, offset: self.offset, fallback: self.fallback.as_ref().map(|l| c.length(l)) }
    }
}

/// The anchor functions of one element: insets (top, right, bottom, left) and sizes (width,
/// height, min-width, min-height, max-width, max-height).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnchorRefs {
    pub insets: [Option<AnchorFn<AnchorSide>>; 4],
    pub sizes: [Option<AnchorFn<AnchorDim>>; 6],
}

impl AnchorRefs {
    pub fn is_empty(&self) -> bool {
        self.insets.iter().all(Option::is_none) && self.sizes.iter().all(Option::is_none)
    }

    /// A line per function, for the binary style format.
    pub(crate) fn encode(&self) -> String {
        let mut out = String::new();
        let len = |l: &Option<Length>| match l {
            None => "-".to_owned(),
            Some(Length::Px(v)) => format!("px{v}"),
            Some(Length::Percent(v)) => format!("pc{v}"),
            Some(Length::Calc { px, percent }) => format!("ca{px}/{percent}"),
            Some(Length::Math(id)) => format!("ma{}", id.format_css().replace(' ', "_")),
            Some(Length::Auto) => "au".to_owned(),
            Some(Length::None) => "no".to_owned(),
        };
        for (i, f) in self.insets.iter().enumerate() {
            if let Some(f) = f {
                out.push_str(&format!("i{i} {} {} {} {}\n", f.name.as_deref().unwrap_or("-"), f.what.as_string(), f.offset, len(&f.fallback)));
            }
        }
        for (i, f) in self.sizes.iter().enumerate() {
            if let Some(f) = f {
                let d = match f.what {
                    AnchorDim::Same => "same",
                    AnchorDim::Width => "width",
                    AnchorDim::Height => "height",
                };
                out.push_str(&format!("s{i} {} {d} {} {}\n", f.name.as_deref().unwrap_or("-"), f.offset, len(&f.fallback)));
            }
        }
        out
    }

    pub(crate) fn decode(s: &str) -> Option<AnchorRefs> {
        let mut r = AnchorRefs::default();
        let len = |t: &str| -> Option<Option<Length>> {
            Some(match t {
                "-" => None,
                "au" => Some(Length::Auto),
                "no" => Some(Length::None),
                _ if t.starts_with("px") => Some(Length::Px(t[2..].parse().ok()?)),
                _ if t.starts_with("pc") => Some(Length::Percent(t[2..].parse().ok()?)),
                _ if t.starts_with("ca") => {
                    let (a, b) = t[2..].split_once('/')?;
                    Some(Length::Calc { px: a.parse().ok()?, percent: b.parse().ok()? })
                }
                _ if t.starts_with("ma") => {
                    let raw = t[2..].replace('_', " ");
                    let expr = lengths::parse_math_len(&raw)?;
                    let c = LenCtx { em: 0.0, rem: 0.0, vw: 0.0, vh: 0.0 };
                    Some(c.length_expr(&expr))
                }
                _ => return None,
            })
        };
        for line in s.lines() {
            let w: Vec<&str> = line.split(' ').collect();
            if w.len() != 5 {
                return None;
            }
            let i: usize = w[0][1..].parse().ok()?;
            let name = (w[1] != "-").then(|| w[1].to_owned());
            let offset: f64 = w[3].parse().ok()?;
            let fallback = len(w[4])?;
            if w[0].starts_with('i') && i < 4 {
                r.insets[i] = Some(AnchorFn { name, what: AnchorSide::parse(w[2])?, offset, fallback });
            } else if w[0].starts_with('s') && i < 6 {
                let what = match w[2] {
                    "same" => AnchorDim::Same,
                    "width" => AnchorDim::Width,
                    "height" => AnchorDim::Height,
                    _ => return None,
                };
                r.sizes[i] = Some(AnchorFn { name, what, offset, fallback });
            } else {
                return None;
            }
        }
        Some(r)
    }
}

/// `position-try-fallbacks` entries: bit 0 `flip-block`, bit 1 `flip-inline`.
pub const FLIP_BLOCK: u8 = 1;
pub const FLIP_INLINE: u8 = 2;

/// Parses `position-try-fallbacks` (lowercased): `none` -> empty.
pub fn parse_try_fallbacks(t: &str) -> Option<Vec<u8>> {
    if t.trim() == "none" {
        return Some(Vec::new());
    }
    let mut out = Vec::new();
    for entry in t.split(',') {
        let mut bits = 0u8;
        let words: Vec<&str> = entry.split_whitespace().collect();
        if words.is_empty() {
            return None;
        }
        for w in words {
            let b = match w {
                "flip-block" => FLIP_BLOCK,
                "flip-inline" => FLIP_INLINE,
                _ => return None,
            };
            if bits & b != 0 {
                return None;
            }
            bits |= b;
        }
        out.push(bits);
    }
    Some(out)
}

/// `position-try-fallbacks` as written back (canonical).
pub fn try_fallbacks_string(v: &[u8]) -> String {
    if v.is_empty() {
        return "none".into();
    }
    v.iter()
        .map(|&b| match b {
            FLIP_BLOCK => "flip-block",
            FLIP_INLINE => "flip-inline",
            _ => "flip-block flip-inline",
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Parses `anchor-name` (lowercased; names stay as written after the `--`): `none` -> empty.
pub fn parse_anchor_names(t: &str) -> Option<Vec<String>> {
    if t.trim() == "none" {
        return Some(Vec::new());
    }
    t.split(',').map(|n| dashed(n.trim())).collect()
}

/// `position-anchor`: `auto` -> None.
pub fn parse_position_anchor(t: &str) -> Option<Option<String>> {
    let t = t.trim();
    if t == "auto" {
        return Some(None);
    }
    dashed(t).map(Some)
}

fn dashed(t: &str) -> Option<String> {
    (t.len() > 2 && t.starts_with("--") && t[2..].chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_')).then(|| t.to_owned())
}

/// Splits `f( args ) ± <px>` written as `calc(f(args) + 4px)`, or `f(args)` alone: the
/// function's arguments and the px offset.
fn unwrap_calc<'a>(t: &'a str, f: &str) -> Option<(&'a str, f64)> {
    let t = t.trim();
    if let Some(inner) = t.strip_prefix("calc(").and_then(|r| r.strip_suffix(')')) {
        let inner = inner.trim();
        let open = format!("{f}(");
        let rest = inner.strip_prefix(&open)?;
        let close = matching_paren(rest)?;
        let args = &rest[..close];
        let tail = rest[close + 1..].trim();
        if tail.is_empty() {
            return Some((args, 0.0));
        }
        let (sign, num) = if let Some(n) = tail.strip_prefix('+') {
            (1.0, n)
        } else if let Some(n) = tail.strip_prefix('-') {
            (-1.0, n)
        } else {
            return None;
        };
        let l = lengths::lin(num.trim())?;
        if l.has_pct || l.em != 0.0 || l.rem != 0.0 || l.vw != 0.0 || l.vh != 0.0 || l.vmin != 0.0 || l.vmax != 0.0 {
            return None;
        }
        return Some((args, sign * l.px));
    }
    let open = format!("{f}(");
    let rest = t.strip_prefix(&open)?;
    let close = matching_paren(rest)?;
    rest[close + 1..].trim().is_empty().then_some((&rest[..close], 0.0))
}

fn matching_paren(s: &str) -> Option<usize> {
    let mut depth = 0i32;
    for (i, ch) in s.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' if depth == 0 => return Some(i),
            ')' => depth -= 1,
            _ => {}
        }
    }
    None
}

/// `name? && what, fallback?` of an anchor function: the name, the other words, the fallback.
fn split_args(args: &str) -> Option<(Option<String>, Vec<String>, Option<LenSpec>)> {
    let (main, fallback) = match args.find(',') {
        Some(i) => (&args[..i], Some(args[i + 1..].trim())),
        None => (args, None),
    };
    let mut name = None;
    let mut words = Vec::new();
    for w in main.split_whitespace() {
        if w.starts_with("--") {
            if name.is_some() {
                return None;
            }
            name = Some(dashed(w)?);
        } else {
            words.push(w.to_owned());
        }
    }
    let fallback = match fallback {
        None => None,
        Some(f) => Some(lengths::spec(f, lengths::LenOpts::default())?),
    };
    Some((name, words, fallback))
}

/// `anchor()` in an inset property (lowercased value).
pub(crate) fn parse_inset(t: &str) -> Option<Arc<AnchorSpec<AnchorSide>>> {
    let (args, offset) = unwrap_calc(t, "anchor")?;
    let (name, words, fallback) = split_args(args)?;
    let [side] = words.as_slice() else { return None };
    Some(Arc::new(AnchorSpec { name, what: AnchorSide::parse(side)?, offset, fallback }))
}

/// `anchor-size()` in a size property (lowercased value).
pub(crate) fn parse_size(t: &str) -> Option<Arc<AnchorSpec<AnchorDim>>> {
    let (args, offset) = unwrap_calc(t, "anchor-size")?;
    let (name, words, fallback) = split_args(args)?;
    let what = match words.as_slice() {
        [] => AnchorDim::Same,
        [w] => match w.as_str() {
            "width" => AnchorDim::Width,
            "height" => AnchorDim::Height,
            // Horizontal-tb: inline is the width, block the height.
            "inline" | "self-inline" => AnchorDim::Width,
            "block" | "self-block" => AnchorDim::Height,
            _ => return None,
        },
        _ => return None,
    };
    Some(Arc::new(AnchorSpec { name, what, offset, fallback }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_functions() {
        let a = parse_inset("anchor(--menu bottom)").unwrap();
        assert_eq!((a.name.as_deref(), a.what, a.offset), (Some("--menu"), AnchorSide::Bottom, 0.0));
        let a = parse_inset("calc(anchor(right) + 4px)").unwrap();
        assert_eq!((a.name.as_deref(), a.what, a.offset), (None, AnchorSide::Right, 4.0));
        let a = parse_inset("anchor(50% --a, 10px)").unwrap();
        assert_eq!((a.what, a.fallback.is_some()), (AnchorSide::Percent(50.0), true));
        assert!(parse_inset("anchor(--a)").is_none());
        assert!(parse_inset("anchor(top bottom)").is_none());
        assert!(parse_inset("calc(anchor(top) * 2)").is_none());
        let s = parse_size("anchor-size(width)").unwrap();
        assert_eq!(s.what, AnchorDim::Width);
        assert_eq!(parse_size("anchor-size(--a)").unwrap().what, AnchorDim::Same);
        assert_eq!(parse_try_fallbacks("flip-block, flip-block flip-inline").unwrap(), vec![1, 3]);
        assert!(parse_try_fallbacks("--custom").is_none());
        assert_eq!(parse_anchor_names("--a, --b").unwrap(), vec!["--a", "--b"]);
        assert!(parse_anchor_names("a").is_none());
    }

    #[test]
    fn sides_resolve_on_the_property_axis() {
        assert_eq!(AnchorSide::Bottom.fraction(0), Some(1.0));
        assert_eq!(AnchorSide::Bottom.fraction(3), None);
        assert_eq!(AnchorSide::Inside.fraction(2), Some(1.0));
        assert_eq!(AnchorSide::Outside.fraction(0), Some(1.0));
        assert_eq!(AnchorSide::Top.flipped(true, false), AnchorSide::Bottom);
    }

    #[test]
    fn encodes_round_trip() {
        let mut r = AnchorRefs::default();
        r.insets[0] = Some(AnchorFn { name: Some("--a".into()), what: AnchorSide::Bottom, offset: 4.0, fallback: Some(Length::Px(2.0)) });
        r.sizes[2] = Some(AnchorFn { name: None, what: AnchorDim::Width, offset: 0.0, fallback: None });
        assert_eq!(AnchorRefs::decode(&r.encode()), Some(r));
    }
}

/// The slot of property `prop` (`Prop::idx`) in [`AnchorRefs`]: (inset?, index).
fn slot(prop: usize) -> Option<(bool, usize)> {
    use crate::properties::Prop as P;
    let p = *P::ALL.get(prop)?;
    Some(match p {
        P::Top => (true, 0),
        P::Right => (true, 1),
        P::Bottom => (true, 2),
        P::Left => (true, 3),
        P::Width => (false, 0),
        P::Height => (false, 1),
        P::MinWidth => (false, 2),
        P::MinHeight => (false, 3),
        P::MaxWidth => (false, 4),
        P::MaxHeight => (false, 5),
        _ => return None,
    })
}

fn edit(s: &mut crate::ComputedStyle, f: impl FnOnce(&mut AnchorRefs)) {
    let mut refs = s.c1.anchors.as_deref().cloned().unwrap_or_default();
    f(&mut refs);
    crate::rare_set!(s.c1, anchors, (!refs.is_empty()).then(|| Arc::new(refs)));
}

pub(crate) fn set_inset(prop: usize, s: &mut crate::ComputedStyle, f: Option<AnchorFn<AnchorSide>>) {
    if let Some((true, i)) = slot(prop) {
        edit(s, |r| r.insets[i] = f);
    }
}

pub(crate) fn set_size(prop: usize, s: &mut crate::ComputedStyle, f: Option<AnchorFn<AnchorDim>>) {
    if let Some((false, i)) = slot(prop) {
        edit(s, |r| r.sizes[i] = f);
    }
}

/// A plain value won the cascade for `prop`: no anchor function there.
pub(crate) fn clear_slot(prop: usize, s: &mut crate::ComputedStyle) {
    match slot(prop) {
        Some((true, i)) if s.c1.anchors.as_ref().is_some_and(|a| a.insets[i].is_some()) => edit(s, |r| r.insets[i] = None),
        Some((false, i)) if s.c1.anchors.as_ref().is_some_and(|a| a.sizes[i].is_some()) => edit(s, |r| r.sizes[i] = None),
        _ => {}
    }
}

/// `inherit` / `initial` / `unset` copied `prop` from `src`: its anchor function too.
pub(crate) fn copy_slot(prop: usize, src: &crate::ComputedStyle, s: &mut crate::ComputedStyle) {
    if src.c1.anchors.is_none() && s.c1.anchors.is_none() {
        return;
    }
    match slot(prop) {
        Some((true, i)) => {
            let f = src.c1.anchors.as_ref().and_then(|a| a.insets[i].clone());
            edit(s, |r| r.insets[i] = f);
        }
        Some((false, i)) => {
            let f = src.c1.anchors.as_ref().and_then(|a| a.sizes[i].clone());
            edit(s, |r| r.sizes[i] = f);
        }
        None => {}
    }
}
