//! SVG presentation/CSS style cascade (`Doc`, `Style`), unit/length parsing, and paint specs.

use std::collections::HashMap;
use std::rc::Rc;

use crate::{
    Size, SvgElement, SvgPaint, SvgRgba,
    color::clamp,
    css::{self, Declaration, Sheet},
    number::{Scanner, double, trim_spaces, trim_spaces_and_newlines},
    parse_paint,
};

use super::{FillRule, LineCap, LineJoin, MaskKind, StrokeStyle};

pub(super) fn absolute_length(raw: &str) -> Option<f64> {
    let raw = trim_spaces(raw);
    if raw.ends_with('%') {
        None
    } else {
        length(raw, 0.0)
    }
}

pub(super) fn length(raw: &str, reference: f64) -> Option<f64> {
    length_em(raw, reference, 16.0)
}

pub(super) fn length_em(raw: &str, reference: f64, em: f64) -> Option<f64> {
    let raw = trim_spaces(raw).to_lowercase();
    let mut s = Scanner::new(&raw);
    let value = s.number()?;
    Some(match trim_spaces(&raw[s.index..]) {
        "" | "px" => value,
        "%" => value / 100.0 * reference,
        "pt" => value * 4.0 / 3.0,
        "pc" => value * 16.0,
        "em" => value * em,
        "rem" => value * 16.0,
        "in" => value * 96.0,
        "cm" => value * 96.0 / 2.54,
        "mm" => value * 96.0 / 25.4,
        "q" => value * 96.0 / 101.6,
        "ex" => value * em / 2.0,
        _ => return None,
    })
}

pub(crate) fn text_length(raw: &str, reference: f64, em: f64) -> Option<f64> {
    length_em(raw, reference, em)
}

/// A number or a percentage as a fraction (objectBoundingBox units).
pub(super) fn fraction(raw: &str) -> Option<f64> {
    let raw = trim_spaces(raw);
    match raw.strip_suffix('%') {
        Some(p) => Some(double(trim_spaces(p))? / 100.0),
        None => double(raw),
    }
}

/// `fill` / `stroke` as specified: a paint server reference keeps its id and fallback.
#[derive(Clone, Debug, PartialEq)]
pub(super) enum PaintSpec {
    Plain(SvgPaint),
    Server(String, Option<SvgPaint>),
}

pub(super) fn parse_paint_spec(raw: &str) -> Option<PaintSpec> {
    let value = trim_spaces_and_newlines(raw);
    if value.len() >= 4 && value[..4].eq_ignore_ascii_case("url(") {
        let close = value.find(')')?;
        let inner = trim_spaces(&value[4..close]).trim_matches(['"', '\'']);
        let id = inner.strip_prefix('#')?.to_owned();
        let rest = trim_spaces_and_newlines(&value[close + 1..]);
        let fallback = if rest.is_empty() { None } else { Some(parse_paint(rest)?) };
        return Some(PaintSpec::Server(id, fallback));
    }
    parse_paint(value).map(PaintSpec::Plain)
}

/// `url(#id)` of `clip-path` / `mask`; `none` is None.
pub(super) fn url_reference(raw: &str) -> Option<String> {
    let value = trim_spaces_and_newlines(raw);
    if value.len() >= 4 && value[..4].eq_ignore_ascii_case("url(") {
        let close = value.find(')')?;
        let inner = trim_spaces(&value[4..close]).trim_matches(['"', '\'']);
        return inner.strip_prefix('#').map(str::to_owned);
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Anchor {
    Start,
    Middle,
    End,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Baseline {
    Alphabetic,
    Middle,
    Central,
    Hanging,
    TextTop,
    TextBottom,
    Mathematical,
}

#[derive(Clone)]
pub(crate) struct Style {
    // Inherited.
    pub(super) fill: PaintSpec,
    pub(super) stroke: PaintSpec,
    pub(super) color: SvgRgba,
    pub(super) fill_opacity: f64,
    pub(super) stroke_opacity: f64,
    pub(super) fill_rule: FillRule,
    pub(super) clip_rule: FillRule,
    pub(super) stroke_style: StrokeStyle,
    pub(super) visible: bool,
    font_family: Rc<Vec<String>>,
    pub(crate) font_size: f64,
    font_weight: i64,
    italic: bool,
    text_anchor: Anchor,
    dominant_baseline: Baseline,
    vars: Rc<HashMap<String, String>>,
    // Not inherited.
    pub(super) opacity: f64,
    pub(crate) display: bool,
    pub(super) clip_path: Option<String>,
    pub(super) mask: Option<String>,
    pub(super) mask_type: MaskKind,
    pub(super) stop_color: SvgRgba,
    pub(super) stop_opacity: f64,
    pub(super) overflow_visible: bool,
}

impl Style {
    pub(super) fn initial(color: SvgRgba) -> Self {
        Self {
            fill: PaintSpec::Plain(SvgPaint::Color(SvgRgba::BLACK)),
            stroke: PaintSpec::Plain(SvgPaint::None),
            color,
            fill_opacity: 1.0,
            stroke_opacity: 1.0,
            fill_rule: FillRule::Winding,
            clip_rule: FillRule::Winding,
            stroke_style: StrokeStyle {
                width: 1.0,
                line_cap: LineCap::Butt,
                line_join: LineJoin::Miter,
                miter_limit: 4.0,
                dash_array: Vec::new(),
                dash_phase: 0.0,
            },
            visible: true,
            font_family: Rc::new(vec!["serif".to_owned()]),
            font_size: 16.0,
            font_weight: 400,
            italic: false,
            text_anchor: Anchor::Start,
            dominant_baseline: Baseline::Alphabetic,
            vars: Rc::new(HashMap::new()),
            opacity: 1.0,
            display: true,
            clip_path: None,
            mask: None,
            mask_type: MaskKind::Luminance,
            stop_color: SvgRgba::BLACK,
            stop_opacity: 1.0,
            overflow_visible: false,
        }
    }

    fn resolved(&self, decls: &Decls, viewport: Size) -> Self {
        let mut s = self.clone();
        // Not inherited: back to initial values.
        s.opacity = 1.0;
        s.display = true;
        s.clip_path = None;
        s.mask = None;
        s.mask_type = MaskKind::Luminance;
        s.stop_color = SvgRgba::BLACK;
        s.stop_opacity = 1.0;
        s.overflow_visible = false;
        let custom: Vec<_> = decls.map.iter().filter(|(k, _)| k.starts_with("--")).collect();
        if !custom.is_empty() {
            let mut vars = (*self.vars).clone();
            for (k, v) in custom {
                vars.insert(k.clone(), v.clone());
            }
            s.vars = Rc::new(vars);
        }
        let vars = s.vars.clone();
        let value = |name: &str| -> Option<String> {
            let raw = decls.map.get(name)?;
            let raw = if raw.contains("var(") { css::substitute(raw, &vars)? } else { raw.clone() };
            let raw = trim_spaces_and_newlines(&raw).to_owned();
            (!raw.is_empty() && !raw.eq_ignore_ascii_case("inherit")).then_some(raw)
        };
        let diag = viewport.diagonal();
        s.opacity = value("opacity").as_deref().and_then(opacity).unwrap_or(1.0);
        s.display = !value("display").is_some_and(|v| v.eq_ignore_ascii_case("none"));
        if let Some(v) = value("color") {
            match parse_paint(&v) {
                Some(SvgPaint::Color(color)) => s.color = color,
                Some(SvgPaint::CurrentColor) => {}
                _ => {}
            }
        }
        if let Some(fill) = value("fill").as_deref().and_then(parse_paint_spec) {
            s.fill = fill;
        }
        if let Some(stroke) = value("stroke").as_deref().and_then(parse_paint_spec) {
            s.stroke = stroke;
        }
        if let Some(o) = value("fill-opacity").as_deref().and_then(opacity) {
            s.fill_opacity = o;
        }
        if let Some(o) = value("stroke-opacity").as_deref().and_then(opacity) {
            s.stroke_opacity = o;
        }
        // Font size first: em lengths below depend on it.
        if let Some(v) = value("font-size") {
            let parent = self.font_size;
            let size = match v.to_ascii_lowercase().as_str() {
                "xx-small" => Some(9.0),
                "x-small" => Some(10.0),
                "small" => Some(13.0),
                "medium" => Some(16.0),
                "large" => Some(18.0),
                "x-large" => Some(24.0),
                "xx-large" => Some(32.0),
                "smaller" => Some(parent / 1.2),
                "larger" => Some(parent * 1.2),
                _ => length_em(&v, parent, parent),
            };
            if let Some(size) = size.filter(|&f| f >= 0.0) {
                s.font_size = size;
            }
        }
        let em = s.font_size;
        if let Some(w) = value("stroke-width")
            .and_then(|v| length_em(&v, diag, em))
            .filter(|&w| w >= 0.0)
        {
            s.stroke_style.width = w;
        }
        let rule = |v: Option<String>, current: FillRule| match v.map(|v| v.to_ascii_lowercase()).as_deref() {
            Some("evenodd") => FillRule::EvenOdd,
            Some("nonzero") => FillRule::Winding,
            _ => current,
        };
        s.fill_rule = rule(value("fill-rule"), s.fill_rule);
        s.clip_rule = rule(value("clip-rule"), s.clip_rule);
        if let Some(v) = value("stroke-linecap") {
            match v.to_ascii_lowercase().as_str() {
                "butt" => s.stroke_style.line_cap = LineCap::Butt,
                "round" => s.stroke_style.line_cap = LineCap::Round,
                "square" => s.stroke_style.line_cap = LineCap::Square,
                _ => {}
            }
        }
        if let Some(v) = value("stroke-linejoin") {
            match v.to_ascii_lowercase().as_str() {
                "miter" | "miter-clip" => s.stroke_style.line_join = LineJoin::Miter,
                "round" => s.stroke_style.line_join = LineJoin::Round,
                "bevel" => s.stroke_style.line_join = LineJoin::Bevel,
                _ => {}
            }
        }
        if let Some(m) = value("stroke-miterlimit")
            .as_deref()
            .and_then(double)
            .filter(|&m| m >= 1.0)
        {
            s.stroke_style.miter_limit = m;
        }
        if let Some(v) = value("stroke-dasharray") {
            if v.eq_ignore_ascii_case("none") {
                s.stroke_style.dash_array.clear();
            } else if let Some(mut parts) = length_list(&v, diag) {
                if parts.iter().any(|&p| p < 0.0) || parts.iter().all(|&p| p == 0.0) {
                    parts.clear();
                } else if parts.len() % 2 == 1 {
                    parts.extend_from_within(..);
                }
                s.stroke_style.dash_array = parts;
            }
        }
        if let Some(o) = value("stroke-dashoffset").and_then(|v| length_em(&v, diag, em)) {
            s.stroke_style.dash_phase = o;
        }
        if let Some(v) = value("visibility") {
            match v.to_ascii_lowercase().as_str() {
                "visible" => s.visible = true,
                "hidden" | "collapse" => s.visible = false,
                _ => {}
            }
        }
        if let Some(v) = value("font-family") {
            let families: Vec<String> = v
                .split(',')
                .map(|f| f.trim().trim_matches(['"', '\'']).to_owned())
                .filter(|f| !f.is_empty())
                .collect();
            if !families.is_empty() {
                s.font_family = Rc::new(families);
            }
        }
        if let Some(v) = value("font-weight") {
            match v.to_ascii_lowercase().as_str() {
                "normal" => s.font_weight = 400,
                "bold" => s.font_weight = 700,
                "bolder" => {
                    s.font_weight = match self.font_weight {
                        ..350 => 400,
                        350..550 => 700,
                        _ => 900,
                    }
                }
                "lighter" => {
                    s.font_weight = match self.font_weight {
                        ..550 => 100,
                        550..750 => 400,
                        _ => 700,
                    }
                }
                n => {
                    if let Some(w) = double(n).filter(|w| (1.0..=1000.0).contains(w)) {
                        s.font_weight = w as i64;
                    }
                }
            }
        }
        if let Some(v) = value("font-style") {
            s.italic = matches!(v.to_ascii_lowercase().as_str(), "italic" | "oblique")
                || v.to_ascii_lowercase().starts_with("oblique");
        }
        if let Some(v) = value("text-anchor") {
            match v.to_ascii_lowercase().as_str() {
                "start" => s.text_anchor = Anchor::Start,
                "middle" => s.text_anchor = Anchor::Middle,
                "end" => s.text_anchor = Anchor::End,
                _ => {}
            }
        }
        if let Some(v) = value("dominant-baseline") {
            s.dominant_baseline = match v.to_ascii_lowercase().as_str() {
                "middle" => Baseline::Middle,
                "central" => Baseline::Central,
                "hanging" => Baseline::Hanging,
                "text-before-edge" | "text-top" => Baseline::TextTop,
                "text-after-edge" | "text-bottom" | "ideographic" => Baseline::TextBottom,
                "mathematical" => Baseline::Mathematical,
                _ => Baseline::Alphabetic,
            };
        }
        s.clip_path = value("clip-path").and_then(|v| url_reference(&v));
        s.mask = value("mask").and_then(|v| url_reference(&v));
        if let Some(v) = value("mask-type") {
            s.mask_type = if v.eq_ignore_ascii_case("alpha") { MaskKind::Alpha } else { MaskKind::Luminance };
        }
        if let Some(v) = value("stop-color") {
            match parse_paint(&v) {
                Some(SvgPaint::Color(c)) => s.stop_color = c,
                Some(SvgPaint::CurrentColor) => s.stop_color = s.color,
                _ => {}
            }
        }
        if let Some(o) = value("stop-opacity").as_deref().and_then(opacity) {
            s.stop_opacity = o;
        }
        if let Some(v) = value("overflow") {
            s.overflow_visible = v.eq_ignore_ascii_case("visible") || v.eq_ignore_ascii_case("auto");
        }
        s
    }
}

#[cfg_attr(not(feature = "text"), allow(dead_code))]
impl Style {
    pub(crate) fn font(&self) -> (Rc<Vec<String>>, f64, i64, bool) {
        (self.font_family.clone(), self.font_size, self.font_weight, self.italic)
    }
    pub(crate) fn anchor(&self) -> i8 {
        match self.text_anchor {
            Anchor::Start => 0,
            Anchor::Middle => 1,
            Anchor::End => 2,
        }
    }
    /// Downward shift of the alphabetic baseline for `dominant-baseline`, from font metrics.
    pub(crate) fn baseline_shift(&self, ascent: f64, descent: f64, x_height: f64) -> f64 {
        match self.dominant_baseline {
            Baseline::Alphabetic => 0.0,
            Baseline::Middle => x_height / 2.0,
            Baseline::Central => (ascent - descent) / 2.0,
            Baseline::Hanging => ascent * 0.8,
            Baseline::TextTop => ascent,
            Baseline::TextBottom => -descent,
            Baseline::Mathematical => ascent / 2.0,
        }
    }
}

fn opacity(raw: &str) -> Option<f64> {
    let raw = trim_spaces(raw);
    let value = if let Some(p) = raw.strip_suffix('%') {
        double(p)? / 100.0
    } else {
        double(raw)?
    };
    Some(clamp(value))
}

fn length_list(raw: &str, reference: f64) -> Option<Vec<f64>> {
    let parts: Vec<_> = raw
        .split([',', ' ', '\t', '\n'])
        .filter(|t| !t.is_empty())
        .map(|t| length(t, reference))
        .collect::<Option<_>>()?;
    (!parts.is_empty()).then_some(parts)
}

/// The cascaded declarations of one element: presentation attributes, then the `<style>`
/// sheet's rules, the `style` attribute, and the `!important` ones (later wins).
#[derive(Default)]
struct Decls {
    map: HashMap<String, String>,
}

/// `strokeWidth` -> `stroke-width`.
fn kebab(name: &str) -> String {
    let mut out = String::with_capacity(name.len() + 2);
    for c in name.chars() {
        if c.is_ascii_uppercase() {
            out.push('-');
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

/// The whole document: elements by id, the style sheet, cascaded declarations, parents.
pub(crate) struct Doc<'a> {
    root: &'a SvgElement,
    root_size: Size,
    ids: HashMap<&'a str, &'a SvgElement>,
    decls: HashMap<*const SvgElement, Decls>,
    parents: HashMap<*const SvgElement, &'a SvgElement>,
}

impl<'a> Doc<'a> {
    pub(super) fn new(root: &'a SvgElement, root_size: Size) -> Self {
        let sheet = Sheet::collect(root);
        let mut doc = Self {
            root,
            root_size,
            ids: HashMap::new(),
            decls: HashMap::new(),
            parents: HashMap::new(),
        };
        let mut ancestors: Vec<&'a SvgElement> = Vec::new();
        doc.index(root, &sheet, &mut ancestors);
        doc
    }

    fn index(&mut self, el: &'a SvgElement, sheet: &Sheet, ancestors: &mut Vec<&'a SvgElement>) {
        if el.is_text() {
            return;
        }
        if let Some(id) = el.exact("id") {
            self.ids.entry(id).or_insert(el);
        }
        let mut map = HashMap::new();
        for (k, v) in &el.attributes {
            let name = if k.starts_with("--") { k.clone() } else { kebab(k) };
            if name.starts_with("--") || css::PROPERTIES.contains(&name.as_str()) {
                map.insert(name, v.clone());
            }
        }
        let inline = el.exact("style").map(css::declarations).unwrap_or_default();
        let apply = |map: &mut HashMap<String, String>, ds: &[Declaration], important: bool| {
            for d in ds.iter().filter(|d| d.important == important) {
                map.insert(d.name.clone(), d.value.clone());
            }
        };
        if sheet.is_empty() {
            apply(&mut map, &inline, false);
            apply(&mut map, &inline, true);
        } else {
            let nearest_first: Vec<&SvgElement> = ancestors.iter().rev().copied().collect();
            let (normal, important) = sheet.matched(el, &nearest_first);
            apply(&mut map, &normal, false);
            apply(&mut map, &inline, false);
            apply(&mut map, &important, true);
            apply(&mut map, &inline, true);
        }
        self.decls.insert(el as *const _, Decls { map });
        ancestors.push(el);
        for c in &el.children {
            if !c.is_text() {
                self.parents.insert(c as *const _, el);
            }
            self.index(c, sheet, ancestors);
        }
        ancestors.pop();
    }

    fn decls(&self, el: &SvgElement) -> &Decls {
        static EMPTY: std::sync::OnceLock<Decls> = std::sync::OnceLock::new();
        self.decls
            .get(&(el as *const _))
            .unwrap_or_else(|| EMPTY.get_or_init(Decls::default))
    }

    pub(crate) fn style(&self, el: &SvgElement, parent: &Style, viewport: Size) -> Style {
        parent.resolved(self.decls(el), viewport)
    }

    /// The style `el` has where it is in the document (paint servers, clip paths and masks
    /// inherit from their own ancestors, not from the element that references them).
    pub(super) fn context_style(&self, el: &SvgElement, base: &Style) -> Style {
        let mut chain = vec![el];
        let mut at = el;
        while let Some(&p) = self.parents.get(&(at as *const _)) {
            chain.push(p);
            at = p;
        }
        let mut style = Style::initial(base.color);
        style.vars = base.vars.clone();
        for e in chain.into_iter().rev() {
            style = self.style(e, &style, self.root_size);
        }
        // The outermost <svg> inherits its color from the host element.
        let _ = self.root;
        style
    }

    pub(super) fn get(&self, id: &str) -> Option<&'a SvgElement> {
        self.ids.get(id).copied()
    }
}

/// The `href` (or `xlink:href`) target id.
pub(super) fn href(el: &SvgElement) -> Option<&str> {
    el.exact("href")
        .or_else(|| el.exact("xlink:href"))
        .or_else(|| el.exact("xlinkHref"))
        .and_then(|h| trim_spaces(h).strip_prefix('#'))
}

/// `objectBoundingBox` (or, with `user_default`, unless set to it) for a units attribute.
pub(super) fn units(el: &SvgElement, name: &str, user_default: bool) -> bool {
    match el.exact(name).map(trim_spaces) {
        Some("objectBoundingBox") => true,
        Some("userSpaceOnUse") => false,
        _ => !user_default,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_units_and_paint_spec_parsing() {
        assert_eq!(length("12px", 100.0), Some(12.0));
        assert_eq!(length("50%", 200.0), Some(100.0));
        assert_eq!(absolute_length("50%"), None);
        assert_eq!(absolute_length("1in"), Some(96.0));
        assert_eq!(length_em("2em", 100.0, 20.0), Some(40.0));
        assert_eq!(fraction("25%"), Some(0.25));
        assert_eq!(fraction("0.75"), Some(0.75));
        assert_eq!(kebab("strokeWidth"), "stroke-width");

        assert_eq!(
            parse_paint_spec("url('#grad1') red"),
            Some(PaintSpec::Server("grad1".to_owned(), Some(SvgPaint::Color(SvgRgba::new(1.0, 0.0, 0.0, 1.0)))))
        );
        assert_eq!(url_reference("url(#clipA)"), Some("clipA".to_owned()));
        assert_eq!(url_reference("none"), None);
    }

    #[test]
    fn dasharray_doubles_odd_lists_and_clears_invalid_or_zero() {
        let mut decls = Decls::default();
        decls.map.insert("stroke-dasharray".into(), "4, 2, 1".into());
        let style = Style::initial(SvgRgba::BLACK).resolved(&decls, Size::new(100.0, 100.0));
        assert_eq!(style.stroke_style.dash_array, vec![4.0, 2.0, 1.0, 4.0, 2.0, 1.0]);

        decls.map.insert("stroke-dasharray".into(), "0 0".into());
        let cleared = style.resolved(&decls, Size::new(100.0, 100.0));
        assert!(cleared.stroke_style.dash_array.is_empty());
    }
}
