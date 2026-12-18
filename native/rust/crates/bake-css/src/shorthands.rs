//! Declarations and shorthand expansion (port of `Values/Shorthands.swift`).

use crate::colors;
use crate::motion;
use crate::properties::{self, BORDER_STYLES, LIST_STYLE_TYPES, Prop, Spec};
use crate::text;
use crate::types::{CssFlexDirection, CssFlexWrap};

#[derive(Clone, Debug)]
pub(crate) enum DeclValue {
    /// Parsed at sheet-parse time (no var()).
    Spec(Spec, String),
    /// Longhand whose value contains var(); substituted and parsed per element.
    Unresolved(String),
    /// Longhand set by a shorthand whose value contains var(); expanded per element.
    Pending { shorthand: &'static str, raw: String },
}

#[derive(Clone, Debug)]
pub(crate) struct Declaration {
    /// None for custom properties.
    pub prop: Option<Prop>,
    /// "--name".
    pub custom: Option<String>,
    pub value: DeclValue,
    pub custom_value: String,
    pub important: bool,
    /// Declared through an inline-logical name (`margin-inline-start`, `padding-inline`, ...):
    /// `prop` is its ltr side, and the resolver sets [`Prop::flipped_inline`] instead in an
    /// element whose `direction` is rtl.
    pub inline_logical: bool,
}

/// Turns one `name: value` into longhand declarations. Invalid declarations produce [].
pub(crate) fn build(raw_name: &str, raw_value: &str, important: bool, out: &mut Vec<Declaration>) {
    let name = text::trim(raw_name);
    let value = text::trim(raw_value);
    if name.starts_with("--") {
        out.push(Declaration {
            prop: None,
            custom: Some(name.to_owned()),
            value: DeclValue::Unresolved(value.to_owned()),
            custom_value: value.to_owned(),
            important,
            inline_logical: false,
        });
        return;
    }
    let lname = text::lower(name);
    if value.is_empty() {
        return;
    }
    let inline_logical = properties::inline_logical(&lname);
    // env() substitutes at computed-value time like var() (css-env-1): the value depends on the
    // environment the resolver is built for.
    let lower = text::lower(value);
    let has_var = lower.contains("var(") || lower.contains("env(");
    if let Some(p) = Prop::by_name(&lname) {
        if has_var {
            out.push(Declaration {
                prop: Some(p),
                custom: None,
                value: DeclValue::Unresolved(value.to_owned()),
                custom_value: String::new(),
                important,
                inline_logical,
            });
            return;
        }
        let Some(s) = properties::parse(p, value) else { return };
        out.push(Declaration {
            prop: Some(p),
            custom: None,
            value: DeclValue::Spec(s, value.to_owned()),
            custom_value: String::new(),
            important,
            inline_logical,
        });
        return;
    }
    let Some((sh, longs)) = longhands_entry(&lname) else { return };
    if has_var {
        for &p in longs {
            out.push(Declaration {
                prop: Some(p),
                custom: None,
                value: DeclValue::Pending { shorthand: sh, raw: value.to_owned() },
                custom_value: String::new(),
                important,
                inline_logical,
            });
        }
        return;
    }
    let Some(expanded) = expand(&lname, value) else { return };
    let start = out.len();
    for (p, v) in expanded {
        let Some(s) = properties::parse(p, &v) else {
            out.truncate(start);
            return;
        };
        out.push(Declaration { prop: Some(p), custom: None, value: DeclValue::Spec(s, v), custom_value: String::new(), important, inline_logical });
    }
}

use Prop as P;

const MARGIN: &[Prop] = &[P::MarginTop, P::MarginRight, P::MarginBottom, P::MarginLeft];
const PADDING: &[Prop] = &[P::PaddingTop, P::PaddingRight, P::PaddingBottom, P::PaddingLeft];
const BORDER: &[Prop] = &[
    P::BorderTopWidth, P::BorderRightWidth, P::BorderBottomWidth, P::BorderLeftWidth,
    P::BorderTopStyle, P::BorderRightStyle, P::BorderBottomStyle, P::BorderLeftStyle,
    P::BorderTopColor, P::BorderRightColor, P::BorderBottomColor, P::BorderLeftColor,
];

pub(crate) const LONGHANDS: &[(&str, &[Prop])] = &[
    ("margin", MARGIN),
    ("padding", PADDING),
    ("inset", &[P::Top, P::Right, P::Bottom, P::Left]),
    ("margin-block", &[P::MarginTop, P::MarginBottom]),
    ("margin-inline", &[P::MarginLeft, P::MarginRight]),
    ("padding-block", &[P::PaddingTop, P::PaddingBottom]),
    ("padding-inline", &[P::PaddingLeft, P::PaddingRight]),
    ("inset-block", &[P::Top, P::Bottom]),
    ("inset-inline", &[P::Left, P::Right]),
    ("border-width", &[P::BorderTopWidth, P::BorderRightWidth, P::BorderBottomWidth, P::BorderLeftWidth]),
    ("border-style", &[P::BorderTopStyle, P::BorderRightStyle, P::BorderBottomStyle, P::BorderLeftStyle]),
    ("border-color", &[P::BorderTopColor, P::BorderRightColor, P::BorderBottomColor, P::BorderLeftColor]),
    ("border-block-width", &[P::BorderTopWidth, P::BorderBottomWidth]),
    ("border-block-style", &[P::BorderTopStyle, P::BorderBottomStyle]),
    ("border-block-color", &[P::BorderTopColor, P::BorderBottomColor]),
    ("border-inline-width", &[P::BorderLeftWidth, P::BorderRightWidth]),
    ("border-inline-style", &[P::BorderLeftStyle, P::BorderRightStyle]),
    ("border-inline-color", &[P::BorderLeftColor, P::BorderRightColor]),
    ("border", BORDER),
    ("border-top", &[P::BorderTopWidth, P::BorderTopStyle, P::BorderTopColor]),
    ("border-right", &[P::BorderRightWidth, P::BorderRightStyle, P::BorderRightColor]),
    ("border-bottom", &[P::BorderBottomWidth, P::BorderBottomStyle, P::BorderBottomColor]),
    ("border-left", &[P::BorderLeftWidth, P::BorderLeftStyle, P::BorderLeftColor]),
    ("border-block-start", &[P::BorderTopWidth, P::BorderTopStyle, P::BorderTopColor]),
    ("border-block-end", &[P::BorderBottomWidth, P::BorderBottomStyle, P::BorderBottomColor]),
    ("border-inline-start", &[P::BorderLeftWidth, P::BorderLeftStyle, P::BorderLeftColor]),
    ("border-inline-end", &[P::BorderRightWidth, P::BorderRightStyle, P::BorderRightColor]),
    ("border-block", &[
        P::BorderTopWidth, P::BorderTopStyle, P::BorderTopColor, P::BorderBottomWidth, P::BorderBottomStyle,
        P::BorderBottomColor,
    ]),
    ("border-inline", &[
        P::BorderLeftWidth, P::BorderLeftStyle, P::BorderLeftColor, P::BorderRightWidth, P::BorderRightStyle,
        P::BorderRightColor,
    ]),
    ("border-radius", &[P::BorderTopLeftRadius, P::BorderTopRightRadius, P::BorderBottomRightRadius, P::BorderBottomLeftRadius]),
    ("background", &[P::BackgroundColor, P::BackgroundImage, P::BackgroundPosition, P::BackgroundSize, P::BackgroundRepeat, P::BackgroundClip]),
    ("mask", &[P::MaskImage, P::MaskPosition, P::MaskSize, P::MaskRepeat, P::MaskMode]),
    ("-webkit-mask", &[P::MaskImage, P::MaskPosition, P::MaskSize, P::MaskRepeat, P::MaskMode]),
    ("transition", &[P::TransitionProperty, P::TransitionDuration, P::TransitionTimingFunction, P::TransitionDelay]),
    ("animation", &[
        P::AnimationName, P::AnimationDuration, P::AnimationTimingFunction, P::AnimationDelay,
        P::AnimationIterationCount, P::AnimationDirection, P::AnimationFillMode,
    ]),
    ("flex", &[P::FlexGrow, P::FlexShrink, P::FlexBasis]),
    ("-webkit-flex", &[P::FlexGrow, P::FlexShrink, P::FlexBasis]),
    ("flex-flow", &[P::FlexDirection, P::FlexWrap]),
    ("gap", &[P::RowGap, P::ColumnGap]),
    ("grid-gap", &[P::RowGap, P::ColumnGap]),
    ("place-items", &[P::AlignItems, P::JustifyItems]),
    ("place-content", &[P::AlignContent, P::JustifyContent]),
    ("place-self", &[P::AlignSelf, P::JustifySelf]),
    ("grid-template", &[P::GridTemplateRows, P::GridTemplateColumns, P::GridTemplateAreas]),
    ("grid-column", &[P::GridColumnStart, P::GridColumnEnd]),
    ("grid-row", &[P::GridRowStart, P::GridRowEnd]),
    ("grid-area", &[P::GridRowStart, P::GridColumnStart, P::GridRowEnd, P::GridColumnEnd]),
    ("font", &[P::FontStyle, P::FontWeight, P::FontSize, P::LineHeight, P::FontFamily]),
    ("font-synthesis", &[P::FontSynthesisWeight, P::FontSynthesisStyle]),
    ("text-decoration", &[P::TextDecorationLine]),
    ("-webkit-text-decoration", &[P::TextDecorationLine]),
    ("list-style", &[P::ListStyleType]),
    ("overflow", &[P::OverflowX, P::OverflowY]),
    ("outline", &[P::OutlineWidth, P::OutlineStyle, P::OutlineColor]),
    ("container", &[P::ContainerName, P::ContainerType]),
    ("scroll-margin", &[P::ScrollMarginTop, P::ScrollMarginRight, P::ScrollMarginBottom, P::ScrollMarginLeft]),
    ("scroll-margin-block", &[P::ScrollMarginTop, P::ScrollMarginBottom]),
    ("scroll-margin-inline", &[P::ScrollMarginLeft, P::ScrollMarginRight]),
    ("scroll-padding", &[P::ScrollPaddingTop, P::ScrollPaddingRight, P::ScrollPaddingBottom, P::ScrollPaddingLeft]),
    ("scroll-padding-block", &[P::ScrollPaddingTop, P::ScrollPaddingBottom]),
    ("scroll-padding-inline", &[P::ScrollPaddingLeft, P::ScrollPaddingRight]),
];

/// The shorthand's canonical (static) name and its longhands.
pub(crate) fn longhands_entry(name: &str) -> Option<(&'static str, &'static [Prop])> {
    LONGHANDS.iter().find(|(n, _)| *n == name).map(|(n, l)| (*n, *l))
}

pub(crate) fn longhands(name: &str) -> Option<&'static [Prop]> {
    longhands_entry(name).map(|(_, l)| l)
}

/// The `<position> [/ <bg-size>]`, repeat and `<box>` words of one `background` layer (images
/// and colors skipped). None for words the engine does not know (attachment).
fn background_layer_parts(layer: &str) -> Option<(String, String, String, Vec<String>)> {
    let mut boxes: Vec<String> = Vec::new();
    let mut pos: Vec<String> = Vec::new();
    let mut size: Vec<String> = Vec::new();
    let mut repeat: Vec<String> = Vec::new();
    let mut after_slash = false;
    for tok in text::components_ex(layer, true) {
        let lt = text::lower(&tok);
        if lt == "/" {
            if pos.is_empty() || after_slash {
                return None;
            }
            after_slash = true;
            continue;
        }
        if lt.starts_with("url(") || lt.contains("gradient(") || lt.contains("image-set(") || lt == "none" {
            continue;
        }
        if matches!(lt.as_str(), "repeat" | "no-repeat" | "repeat-x" | "repeat-y" | "space" | "round") {
            repeat.push(lt);
            continue;
        }
        if lt == "scroll" {
            continue;
        }
        if matches!(lt.as_str(), "border-box" | "padding-box" | "content-box" | "text") {
            boxes.push(lt);
            continue;
        }
        let positional = matches!(lt.as_str(), "left" | "right" | "top" | "bottom" | "center")
            || crate::lengths::parse_math_len(&lt).is_some();
        if after_slash && (positional || matches!(lt.as_str(), "auto" | "cover" | "contain")) && size.len() < 2
            && !matches!(lt.as_str(), "left" | "right" | "top" | "bottom" | "center")
        {
            size.push(tok);
            continue;
        }
        if !after_slash && positional {
            pos.push(tok);
            continue;
        }
        // Colors, and words native does not draw (attachment), which the cascade has always
        // skipped here.
        let _ = colors::parse(&tok);
    }
    if after_slash && size.is_empty() {
        return None;
    }
    Some((pos.join(" "), repeat.join(" "), size.join(" "), boxes))
}

fn zip(longs: &[Prop], vals: Vec<String>) -> Vec<(Prop, String)> {
    longs.iter().copied().zip(vals).collect()
}

pub(crate) fn expand(name: &str, value: &str) -> Option<Vec<(Prop, String)>> {
    let longs = longhands(name)?;
    let t = text::lower(text::trim(value));
    if properties::wide(&t).is_some() {
        return Some(longs.iter().map(|&p| (p, t.clone())).collect());
    }
    if name == "transition" {
        return motion::expand_transition(value);
    }
    if name == "animation" {
        return motion::expand_animation(value);
    }
    let c = text::components(value);
    if c.is_empty() {
        return None;
    }
    let has = |s: &str| c.iter().any(|x| x == s);

    match name {
        "margin" | "padding" | "inset" | "border-width" | "border-style" | "border-color"
        | "scroll-margin" | "scroll-padding" => {
            if !(c.len() <= 4 && !has("/") && !has(",")) {
                return None;
            }
            let top = c[0].clone();
            let right = if c.len() > 1 { c[1].clone() } else { c[0].clone() };
            let bottom = if c.len() > 2 { c[2].clone() } else { c[0].clone() };
            let left = if c.len() > 3 { c[3].clone() } else { right.clone() };
            Some(zip(longs, vec![top, right, bottom, left]))
        }
        "margin-block" | "margin-inline" | "padding-block" | "padding-inline" | "inset-block" | "inset-inline" | "gap"
        | "grid-gap" | "overflow" | "border-block-width" | "border-block-style" | "border-block-color"
        | "border-inline-width" | "border-inline-style" | "border-inline-color"
        | "scroll-margin-block" | "scroll-margin-inline" | "scroll-padding-block" | "scroll-padding-inline" => {
            if !(c.len() <= 2 && !has("/") && !has(",")) {
                return None;
            }
            let second = if c.len() > 1 { c[1].clone() } else { c[0].clone() };
            Some(zip(longs, vec![c[0].clone(), second]))
        }
        "place-items" | "place-content" | "place-self" => {
            if c.len() > 2 {
                return None;
            }
            let second = if c.len() > 1 { c[1].clone() } else { c[0].clone() };
            Some(zip(longs, vec![c[0].clone(), second]))
        }
        "border" | "border-top" | "border-right" | "border-bottom" | "border-left" | "border-block-start"
        | "border-block-end" | "border-inline-start" | "border-inline-end" | "border-block" | "border-inline" => {
            let (w, s, col) = border_side(&c)?;
            let sides = longs.len() / 3;
            if name == "border" {
                let mut v = Vec::with_capacity(12);
                for _ in 0..4 {
                    v.push(w.clone());
                }
                for _ in 0..4 {
                    v.push(s.clone());
                }
                for _ in 0..4 {
                    v.push(col.clone());
                }
                return Some(zip(longs, v));
            }
            let mut v = Vec::with_capacity(sides * 3);
            for _ in 0..sides {
                v.push(w.clone());
                v.push(s.clone());
                v.push(col.clone());
            }
            Some(zip(longs, v))
        }
        "outline" => {
            // `outline: auto` is a style; otherwise the border grammar.
            let (mut w, mut s, mut col): (Option<String>, Option<String>, Option<String>) = (None, None, None);
            if c.len() > 3 {
                return None;
            }
            for x in &c {
                let lx = text::lower(x);
                if s.is_none() && crate::effects::OUTLINE_STYLES.contains(&lx.as_str()) {
                    s = Some(lx);
                } else if w.is_none() && properties::border_width(&lx).is_some() {
                    w = Some(x.clone());
                } else if col.is_none() && colors::parse(x).is_some() {
                    col = Some(x.clone());
                } else {
                    return None;
                }
            }
            Some(zip(longs, vec![
                w.unwrap_or_else(|| "medium".into()),
                s.unwrap_or_else(|| "none".into()),
                col.unwrap_or_else(|| "currentcolor".into()),
            ]))
        }
        "border-radius" => {
            let mut h: Vec<String> = Vec::new();
            let mut v: Vec<String> = Vec::new();
            let mut after_slash = false;
            for x in &c {
                if x == "/" {
                    if after_slash {
                        return None;
                    }
                    after_slash = true;
                    continue;
                }
                if after_slash {
                    v.push(x.clone());
                } else {
                    h.push(x.clone());
                }
            }
            let v_ok = if v.is_empty() { !after_slash } else { (1..=4).contains(&v.len()) };
            if !((1..=4).contains(&h.len()) && v_ok) {
                return None;
            }
            let hc = corners(&h);
            let vc = if v.is_empty() { hc.clone() } else { corners(&v) };
            Some(zip(
                longs,
                (0..4).map(|i| if hc[i] == vc[i] { hc[i].clone() } else { format!("{} {}", hc[i], vc[i]) }).collect(),
            ))
        }
        "mask" | "-webkit-mask" => {
            let (image, position, size, repeat, mode) = crate::mask::expand_mask_shorthand(value)?;
            Some(zip(longs, vec![image, position, size, repeat, mode]))
        }
        "background" => {
            let layers = text::split_top_level(value, b',');
            let mut color = "transparent".to_owned();
            let mut has_image = false;
            // Each layer's image token (a `url()` layer hands `background-image` only
            // its images, as the longhand would be written).
            let mut images: Vec<String> = Vec::new();
            for (i, layer) in layers.iter().enumerate() {
                for tok in text::components(layer) {
                    let lt = text::lower(&tok);
                    if lt.starts_with("url(")
                        || lt.contains("gradient(")
                        || lt.starts_with("image-set(")
                        || lt.starts_with("-webkit-image-set(")
                    {
                        has_image = true;
                        images.push(tok.clone());
                    } else if i == layers.len() - 1 && colors::parse(&tok).is_some() {
                        color = tok;
                    }
                }
            }
            let image = if !has_image {
                "none".to_owned()
            } else if images.iter().any(|t| text::lower(t).starts_with("url(")) {
                images.join(", ")
            } else {
                value.to_owned()
            };
            // Position / size / repeat of a single layer (several layers keep their
            // initial values: the lint rejects them, `css-background-layers`).
            // Only a layer that draws an image there (a `url()`) or names them sets them: a color
            // or gradient shorthand leaves them out (they do not change what native draws, and
            // the snapshot styles keep their bytes).
            let (mut position, mut size, mut repeat) = ("0% 0%".to_owned(), "auto".to_owned(), "repeat".to_owned());
            let mut explicit = images.iter().any(|t| text::lower(t).starts_with("url("));
            // `background-clip`: the layer's second `<box>`, or its only one (which sets the
            // origin too); a shorthand without one resets it to border-box.
            let mut clip = "border-box".to_owned();
            if layers.len() == 1 {
                let (pos, rep, sz, boxes) = background_layer_parts(&layers[0])?;
                if boxes.len() > 2 {
                    return None;
                }
                if let Some(b) = boxes.last() {
                    clip = b.clone();
                }
                explicit |= !(pos.is_empty() && sz.is_empty() && rep.is_empty());
                if !pos.is_empty() {
                    position = pos;
                }
                if !sz.is_empty() {
                    size = sz;
                }
                if !rep.is_empty() {
                    repeat = rep;
                }
            }
            let mut out = zip(&longs[..2], vec![color, image]);
            if explicit {
                out.extend(zip(&longs[2..5], vec![position, size, repeat]));
            }
            out.push((P::BackgroundClip, clip));
            Some(out)
        }
        "flex" | "-webkit-flex" => {
            if t == "none" {
                return Some(zip(longs, vec!["0".into(), "0".into(), "auto".into()]));
            }
            if t == "auto" {
                return Some(zip(longs, vec!["1".into(), "1".into(), "auto".into()]));
            }
            let mut nums: Vec<String> = Vec::new();
            let mut basis: Option<String> = None;
            for x in &c {
                if text::number(x).is_some()
                    && (basis.is_none() || nums.is_empty())
                    && nums.len() < 2
                    && !(x == "0" && nums.len() == 2)
                {
                    nums.push(x.clone());
                } else if basis.is_none() {
                    basis = Some(x.clone());
                } else {
                    return None;
                }
            }
            if nums.is_empty() && basis.is_none() {
                return None;
            }
            let grow = nums.first().cloned().unwrap_or_else(|| "1".into());
            let shrink = if nums.len() > 1 { nums[1].clone() } else { "1".into() };
            let b = basis.unwrap_or_else(|| if nums.is_empty() { "auto".into() } else { "0%".into() });
            Some(zip(longs, vec![grow, shrink, b]))
        }
        "flex-flow" => {
            let mut dir = "row".to_owned();
            let mut wrap = "nowrap".to_owned();
            for x in &c {
                let lx = text::lower(x);
                if CssFlexDirection::from_keyword(&lx).is_some() {
                    dir = lx;
                } else if CssFlexWrap::from_keyword(&lx).is_some() {
                    wrap = lx;
                } else {
                    return None;
                }
            }
            Some(zip(longs, vec![dir, wrap]))
        }
        "grid-template" => {
            if t == "none" {
                return Some(zip(longs, vec!["none".into(), "none".into(), "none".into()]));
            }
            if c.iter().any(|x| is_string(x)) {
                return grid_template_areas_form(&c).map(|v| zip(longs, v));
            }
            let slash = c.iter().position(|x| x == "/")?;
            Some(zip(longs, vec![c[..slash].join(" "), c[slash + 1..].join(" "), "none".into()]))
        }
        "grid-column" | "grid-row" => {
            let parts = split(&c, "/");
            if !(1..=2).contains(&parts.len()) {
                return None;
            }
            let start = parts[0].join(" ");
            let end = if parts.len() > 1 {
                parts[1].join(" ")
            } else if is_custom_ident(&start) {
                start.clone()
            } else {
                "auto".to_owned()
            };
            Some(zip(longs, vec![start, end]))
        }
        "grid-area" => {
            let parts: Vec<String> = split(&c, "/").iter().map(|p| p.join(" ")).collect();
            if !(1..=4).contains(&parts.len()) {
                return None;
            }
            let at = |i: usize, fallback: usize| -> String {
                if i < parts.len() {
                    return parts[i].clone();
                }
                let f = if fallback < parts.len() { &parts[fallback] } else { &parts[0] };
                if is_custom_ident(f) { f.clone() } else { "auto".to_owned() }
            };
            Some(zip(longs, vec![parts[0].clone(), at(1, 0), at(2, 0), at(3, 1)]))
        }
        "font" => font(&c),
        // `<container-name> [ / <container-type> ]?` (CSS Containment 3).
        "container" => {
            let parts = split(&c, "/");
            if parts.is_empty() || parts.len() > 2 {
                return None;
            }
            let name_str = parts[0].join(" ");
            if name_str.is_empty() {
                return None;
            }
            let type_str = if parts.len() == 2 {
                if parts[1].len() != 1 {
                    return None;
                }
                parts[1][0].clone()
            } else {
                "normal".to_owned()
            };
            Some(zip(longs, vec![name_str, type_str]))
        }
        // none | [weight || style || small-caps || position]
        "font-synthesis" => {
            let words: Vec<String> = c.iter().map(|x| text::lower(x)).collect();
            if words.len() == 1 && words[0] == "none" {
                return Some(zip(longs, vec!["none".to_owned(), "none".to_owned()]));
            }
            if words.iter().any(|w| !["weight", "style", "small-caps", "position"].contains(&w.as_str())) {
                return None;
            }
            let on = |k: &str| if words.iter().any(|w| w == k) { "auto" } else { "none" }.to_owned();
            Some(zip(longs, vec![on("weight"), on("style")]))
        }
        "text-decoration" | "-webkit-text-decoration" => {
            let mut lines: Vec<String> = Vec::new();
            for x in &c {
                let lx = text::lower(x);
                if ["underline", "overline", "line-through", "blink"].contains(&lx.as_str()) {
                    lines.push(lx);
                }
            }
            Some(zip(longs, vec![if lines.is_empty() { "none".to_owned() } else { lines.join(" ") }]))
        }
        "list-style" => {
            let mut ty: Option<String> = None;
            let mut saw_none = false;
            for x in &c {
                let lx = text::lower(x);
                if lx == "none" {
                    saw_none = true;
                    continue;
                }
                if lx == "inside" || lx == "outside" || lx.starts_with("url(") {
                    continue;
                }
                if ty.is_none() && (LIST_STYLE_TYPES.contains(&lx.as_str()) || x.starts_with('"') || x.starts_with('\'')) {
                    ty = Some(x.clone());
                    continue;
                }
                return None;
            }
            Some(zip(longs, vec![ty.unwrap_or_else(|| if saw_none { "none".into() } else { "disc".into() })]))
        }
        _ => None,
    }
}

fn corners(v: &[String]) -> Vec<String> {
    match v.len() {
        1 => vec![v[0].clone(), v[0].clone(), v[0].clone(), v[0].clone()],
        2 => vec![v[0].clone(), v[1].clone(), v[0].clone(), v[1].clone()],
        3 => vec![v[0].clone(), v[1].clone(), v[2].clone(), v[1].clone()],
        _ => vec![v[0].clone(), v[1].clone(), v[2].clone(), v[3].clone()],
    }
}

fn split(c: &[String], sep: &str) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = vec![Vec::new()];
    for x in c {
        if x == sep {
            out.push(Vec::new());
        } else {
            out.last_mut().unwrap().push(x.clone());
        }
    }
    out
}

fn is_string(s: &str) -> bool {
    s.starts_with('"') || s.starts_with('\'')
}

/// `[name ...]` -> the names.
fn bracket_names(s: &str) -> Option<Vec<String>> {
    let inner = s.strip_prefix('[')?.strip_suffix(']')?;
    Some(text::split_spaces(inner).iter().map(|w| w.to_string()).collect())
}

/// `grid-template: [ <line-names>? <string> <track-size>? <line-names>? ]+ [ / <track-list> ]?`:
/// rows (the names after one row and before the next name the same line), columns
/// and areas. `repeat()` is not allowed in the rows, nor auto repetitions in the columns; each
/// longhand is validated when it is parsed.
fn grid_template_areas_form(c: &[String]) -> Option<Vec<String>> {
    let (rows, columns) = match c.iter().position(|x| x == "/") {
        Some(i) => (&c[..i], c[i + 1..].join(" ")),
        None => (c, "none".to_owned()),
    };
    if columns.is_empty() || text::lower(&columns).contains("repeat(auto") {
        return None;
    }
    let mut strings: Vec<String> = Vec::new();
    let mut tracks: Vec<String> = Vec::new();
    let mut pending: Vec<String> = Vec::new();
    let mut i = 0;
    while i < rows.len() {
        if rows[i].starts_with('[') {
            pending.extend(bracket_names(&rows[i])?);
            i += 1;
        }
        let s = rows.get(i)?;
        if !is_string(s) {
            return None;
        }
        if !pending.is_empty() {
            tracks.push(format!("[{}]", pending.join(" ")));
            pending.clear();
        }
        strings.push(s.clone());
        i += 1;
        match rows.get(i) {
            Some(x) if !x.starts_with('[') && !is_string(x) => {
                if text::lower(x).starts_with("repeat(") {
                    return None;
                }
                tracks.push(x.clone());
                i += 1;
            }
            _ => tracks.push("auto".to_owned()),
        }
        if let Some(x) = rows.get(i)
            && x.starts_with('[')
        {
            pending.extend(bracket_names(x)?);
            i += 1;
        }
    }
    if !pending.is_empty() {
        tracks.push(format!("[{}]", pending.join(" ")));
    }
    Some(vec![tracks.join(" "), columns, strings.join(" ")])
}

fn is_custom_ident(s: &str) -> bool {
    let Some(f) = s.chars().next() else { return false };
    if !(f.is_alphabetic() || f == '_') {
        return false;
    }
    let l = text::lowercased(s);
    l != "auto" && !l.starts_with("span")
}

fn border_side(c: &[String]) -> Option<(String, String, String)> {
    if c.len() > 3 {
        return None;
    }
    let (mut w, mut s, mut col): (Option<String>, Option<String>, Option<String>) = (None, None, None);
    for x in c {
        let lx = text::lower(x);
        if s.is_none() && BORDER_STYLES.contains(&lx.as_str()) {
            s = Some(lx);
        } else if w.is_none() && properties::border_width(&lx).is_some() {
            w = Some(x.clone());
        } else if col.is_none() && colors::parse(x).is_some() {
            col = Some(x.clone());
        } else {
            return None;
        }
    }
    Some((
        w.unwrap_or_else(|| "medium".into()),
        s.unwrap_or_else(|| "none".into()),
        col.unwrap_or_else(|| "currentcolor".into()),
    ))
}

const SYSTEM_FONTS: [&str; 9] = [
    "caption", "icon", "menu", "message-box", "small-caption", "status-bar", "-webkit-small-control",
    "-webkit-control", "-webkit-mini-control",
];

fn font(c: &[String]) -> Option<Vec<(Prop, String)>> {
    let longs: &[Prop] = &[P::FontStyle, P::FontWeight, P::FontSize, P::LineHeight, P::FontFamily];
    if c.len() == 1 {
        let l = text::lower(&c[0]);
        if SYSTEM_FONTS.contains(&l.as_str()) || l.starts_with("-apple-system-") {
            let size = if l == "-webkit-small-control" { "11px" } else { "13px" };
            return Some(zip(
                longs,
                vec!["normal".into(), "normal".into(), size.into(), "normal".into(), "system-ui".into()],
            ));
        }
    }
    let mut style = "normal".to_owned();
    let mut weight = "normal".to_owned();
    let mut i = 0;
    let mut pre = 0;
    while i < c.len() && pre < 4 {
        let l = text::lower(&c[i]);
        if l == "normal" || l == "small-caps" || l.ends_with("condensed") || l.ends_with("expanded") {
            i += 1;
            pre += 1;
            continue;
        }
        if l == "italic" || l == "oblique" {
            style = l;
            i += 1;
            pre += 1;
            continue;
        }
        if l == "bold" || l == "bolder" || l == "lighter" {
            weight = l;
            i += 1;
            pre += 1;
            continue;
        }
        if let Some(n) = text::number(&l)
            && n >= 1.0
            && n <= 1000.0
        {
            weight = l;
            i += 1;
            pre += 1;
            continue;
        }
        break;
    }
    if !(i < c.len() && properties::font_size(&c[i]).is_some()) {
        return None;
    }
    let size = c[i].clone();
    i += 1;
    let mut lh = "normal".to_owned();
    if i < c.len() && c[i] == "/" {
        if i + 1 >= c.len() {
            return None;
        }
        lh = c[i + 1].clone();
        i += 2;
    }
    if i >= c.len() {
        return None;
    }
    let family = c[i..].join(" ").replace(" , ", ", ");
    Some(zip(longs, vec![style, weight, size, lh, family]))
}
