//! Brace-level stylesheet parser (port of `Parser/StyleSheet.swift`).

use std::sync::{Arc, OnceLock};

use crate::nesting;
use crate::font_face::FontFaceRule;
use crate::layers::{LayerPath, LayerSegment, parse_layer_name, parse_layer_statement};
use crate::motion::KeyframesRule;
use crate::registered_props::{RegisteredProperty, parse_property_rule};
use crate::selectors::{self, ComplexSelector};
use crate::shorthands::{self, Declaration};
use crate::supports::native_gate;
use crate::syntax;
use crate::text;
use crate::user_agent::{DRAWN_SWITCH_CSS, USER_AGENT_CSS};

#[derive(Clone, Debug)]
pub(crate) struct StyleRule {
    pub selectors: Vec<ComplexSelector>,
    pub declarations: Vec<Declaration>,
    /// Media query lists of enclosing @media blocks; all must match.
    pub media: Vec<String>,
    /// Enclosing `@container` queries; all must match an ancestor query container.
    pub containers: Vec<crate::media::ContainerQuery>,
    /// Enclosing `@layer` path, or `None` for unlayered rules.
    pub layer: Option<LayerPath>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Origin {
    UserAgent,
    Author,
}

/// A parsed stylesheet. Immutable and shareable; parsing never fails (invalid rules and
/// declarations are skipped the way a browser would).
#[derive(Debug)]
pub struct StyleSheet {
    pub origin: Origin,
    pub(crate) rules: Vec<StyleRule>,
    pub(crate) keyframes: Vec<KeyframesRule>,
    /// First-seen `@layer` paths declared by statements and blocks in this sheet.
    pub(crate) layer_order: Vec<LayerPath>,
    /// Valid `@property` registrations in source order.
    pub(crate) registered_properties: Vec<RegisteredProperty>,
    /// The valid `@font-face` rules, in source order (invalid ones are lint errors).
    pub font_faces: Vec<FontFaceRule>,
}

impl StyleSheet {
    pub fn new(css: &str) -> StyleSheet {
        Self::with_origin(css, Origin::Author)
    }

    pub fn with_origin(css: &str, origin: Origin) -> StyleSheet {
        let stripped = text::strip_comments(css);
        let mut parser = CssParser::new(stripped.as_bytes());
        let rules = parser.parse_stylesheet();
        StyleSheet {
            origin,
            rules,
            keyframes: parser.keyframes,
            layer_order: parser.layer_order,
            registered_properties: parser.registered_properties,
            font_faces: parser.font_faces,
        }
    }

    /// Number of style rules that survived parsing (debugging/tests).
    pub fn rule_count(&self) -> usize {
        self.rules.len()
    }

    /// Chromium's user-agent defaults relevant to the host (`USER_AGENT_CSS`).
    pub fn user_agent() -> &'static Arc<StyleSheet> {
        static UA: OnceLock<Arc<StyleSheet>> = OnceLock::new();
        UA.get_or_init(|| Arc::new(StyleSheet::with_origin(UA_TEXT.get_or_init(|| USER_AGENT_CSS), Origin::UserAgent)))
    }

    /// [`StyleSheet::user_agent`] for a host that draws the switch itself.
    pub fn user_agent_with_drawn_switch() -> &'static Arc<StyleSheet> {
        static UA: OnceLock<Arc<StyleSheet>> = OnceLock::new();
        UA.get_or_init(|| {
            let css = [*UA_TEXT.get_or_init(|| USER_AGENT_CSS), DRAWN_SWITCH_CSS].concat();
            Arc::new(StyleSheet::with_origin(&css, Origin::UserAgent))
        })
    }

    /// Makes `css` this process's user-agent sheet in place of `USER_AGENT_CSS`. Only for tests
    /// that replay bytes the frozen Swift engine wrote with its WebKit sheet
    /// (`WEBKIT_USER_AGENT_CSS`); call it before the first style is resolved.
    #[doc(hidden)]
    pub fn replay_user_agent(css: &'static str) {
        assert_eq!(*UA_TEXT.get_or_init(|| css), css, "the user-agent sheet is already in use");
    }
}

static UA_TEXT: OnceLock<&'static str> = OnceLock::new();

/// Brace-level CSS parser.
pub(crate) struct CssParser<'a> {
    pub b: &'a [u8],
    pub i: usize,
    pub keyframes: Vec<KeyframesRule>,
    pub font_faces: Vec<FontFaceRule>,
    pub layer_order: Vec<LayerPath>,
    pub registered_properties: Vec<RegisteredProperty>,
    anon_layers: usize,
}

impl<'a> CssParser<'a> {
    pub fn new(b: &'a [u8]) -> Self {
        CssParser {
            b,
            i: 0,
            keyframes: Vec::new(),
            font_faces: Vec::new(),
            layer_order: Vec::new(),
            registered_properties: Vec::new(),
            anon_layers: 0,
        }
    }

    fn parse_stylesheet(&mut self) -> Vec<StyleRule> {
        let mut out = Vec::new();
        let end = self.b.len();
        self.parse_rules(end, &[], &[], &[], &mut out);
        out
    }

    fn extend_layer(&mut self, parent: &[LayerSegment], raw_name: &str) -> Option<LayerPath> {
        let mut path = parent.to_vec();
        if text::trim(raw_name).is_empty() {
            let id = self.anon_layers;
            self.anon_layers += 1;
            path.push(LayerSegment::Anon(0, id));
        } else {
            let segs = parse_layer_name(raw_name)?;
            path.extend(segs.into_iter().map(LayerSegment::Named));
        }
        self.layer_order.push(path.clone());
        Some(path)
    }

    pub fn str(&self, start: usize, end: usize) -> String {
        text::decode(&self.b[start..end])
    }

    fn skip_ws(&mut self) {
        while self.i < self.b.len() && text::is_ws(self.b[self.i]) {
            self.i += 1;
        }
    }

    /// Scans forward to the first `{` or `;` (or `}`) at depth 0 (or `end`); returns its index.
    pub fn scan_prelude(&self, start: usize, end: usize) -> usize {
        syntax::scan_prelude(self.b, start, end)
    }

    /// Given the index of `{`, returns the index of its matching `}` (or `end`).
    pub fn matching_brace(&self, open: usize, end: usize) -> usize {
        syntax::matching_brace(self.b, open, end)
    }

    fn bytes_eq(&self, start: usize, end: usize, lit: &[u8]) -> bool {
        // Swift compares decoded strings; a cut multi-byte sequence never equals ASCII anyway.
        end <= self.b.len() && end >= start && &self.b[start..end] == lit
    }

    fn parse_rules(
        &mut self,
        end: usize,
        media: &[String],
        containers: &[crate::media::ContainerQuery],
        layer: &[LayerSegment],
        out: &mut Vec<StyleRule>,
    ) {
        loop {
            self.skip_ws();
            if self.i >= end {
                return;
            }
            let i = self.i;
            let b = self.b;
            if b[i] == b'}' || b[i] == b';' {
                self.i += 1;
                continue;
            }
            if b[i] == b'<' || (b[i] == b'-' && i + 3 < end && self.bytes_eq(i, i + 3, b"-->")) {
                // CDO/CDC tokens
                if self.bytes_eq(i, end.min(i + 4), b"<!--") {
                    self.i += 4;
                    continue;
                }
                if self.bytes_eq(i, end.min(i + 3), b"-->") {
                    self.i += 3;
                    continue;
                }
            }
            let prelude_end = self.scan_prelude(i, end);
            if b[i] == b'@' {
                let mut name_end = i + 1;
                while name_end < prelude_end
                    && !text::is_ws(b[name_end])
                    && b[name_end] != b'('
                    && b[name_end] != b'{'
                    && b[name_end] != b';'
                {
                    name_end += 1;
                }
                let name = text::lower(&self.str(i + 1, name_end));
                let condition = text::trim(&self.str(name_end, prelude_end)).to_owned();
                if prelude_end >= end || b[prelude_end] != b'{' {
                    if name == "layer" {
                        for segs in parse_layer_statement(&condition) {
                            let mut path = layer.to_vec();
                            path.extend(segs.into_iter().map(LayerSegment::Named));
                            self.layer_order.push(path);
                        }
                    }
                    self.i = end.min(prelude_end + 1); // statement at-rule (@import, @charset, @layer a, b;, ...)
                    continue;
                }
                let close = self.matching_brace(prelude_end, end);
                match name.as_str() {
                    "media" => {
                        self.i = prelude_end + 1;
                        let mut m = media.to_vec();
                        m.push(condition);
                        self.parse_rules(close, &m, containers, layer, out);
                    }
                    "container" => {
                        if let Some(cq) = crate::media::parse_container_prelude(&condition) {
                            self.i = prelude_end + 1;
                            let mut c = containers.to_vec();
                            c.push(cq);
                            self.parse_rules(close, media, &c, layer, out);
                        }
                    }
                    "layer" => {
                        if let Some(next_layer) = self.extend_layer(layer, &condition) {
                            self.i = prelude_end + 1;
                            self.parse_rules(close, media, containers, &next_layer, out);
                        }
                    }
                    "keyframes" | "-webkit-keyframes" => {
                        if let Some(rule) = keyframes(&condition, &self.str(prelude_end + 1, close)) {
                            self.keyframes.push(rule);
                        }
                    }
                    "supports" | "-webkit-supports" | "document" | "-moz-document" | "starting-style" => {
                        // `@supports not (-bake-native: true)` holds web-only rules.
                        if name != "starting-style" && !(name == "supports" && native_gate(&condition) == Some(false)) {
                            self.i = prelude_end + 1;
                            self.parse_rules(close, media, containers, layer, out);
                        }
                    }
                    "font-face" => {
                        if let Ok(face) = crate::font_face::parse_font_face(&self.str(prelude_end + 1, close)) {
                            self.font_faces.push(face);
                        }
                    }
                    "property" => {
                        if let Some(rp) = parse_property_rule(&condition, &self.str(prelude_end + 1, close)) {
                            self.registered_properties.push(rp);
                        }
                    }
                    _ => {} // @page, @scope, ...
                }
                self.i = end.min(close + 1);
                continue;
            }
            // Qualified (style) rule.
            if prelude_end >= end || b[prelude_end] != b'{' {
                self.i = end.min(prelude_end + 1);
                continue;
            }
            let close = self.matching_brace(prelude_end, end);
            let prelude = self.str(i, prelude_end);
            self.style_rule(text::trim(&prelude), prelude_end + 1, close, media, containers, layer, out);
            self.i = end.min(close + 1);
        }
    }

    /// A style rule with selector list `selector` and block `start..end`, its nested rules
    /// lowered ([`crate::nesting`]): each run of declarations is a rule of its own, in order,
    /// nested style rules get the resolved selector, nested `@media` / `@container` add their conditions.
    fn style_rule(
        &mut self,
        selector: &str,
        start: usize,
        end: usize,
        media: &[String],
        containers: &[crate::media::ContainerQuery],
        layer: &[LayerSegment],
        out: &mut Vec<StyleRule>,
    ) {
        let Some(selectors) = selectors::parse_list(selector, false) else { return };
        let rule_layer = if layer.is_empty() { None } else { Some(layer.to_vec()) };
        if !nesting::has_nested_rule(self.b, start, end) {
            let decls = parse_declarations(&self.str(start, end));
            if !decls.is_empty() {
                out.push(StyleRule {
                    selectors,
                    declarations: decls,
                    media: media.to_vec(),
                    containers: containers.to_vec(),
                    layer: rule_layer,
                });
            }
            return;
        }
        let mut run = String::new();
        let flush = |run: &mut String, out: &mut Vec<StyleRule>| {
            let decls = parse_declarations(run);
            if !decls.is_empty() {
                out.push(StyleRule {
                    selectors: selectors.clone(),
                    declarations: decls,
                    media: media.to_vec(),
                    containers: containers.to_vec(),
                    layer: rule_layer.clone(),
                });
            }
            run.clear();
        };
        for item in nesting::split_body(self.b, start, end) {
            match item {
                nesting::BodyItem::Decl(s, e) => {
                    run.push_str(&self.str(s, e));
                    run.push(';');
                }
                nesting::BodyItem::Rule { prelude, body } => {
                    flush(&mut run, out);
                    let p = self.str(prelude.0, prelude.1);
                    let p = text::trim(&p);
                    if let Some(at) = p.strip_prefix('@') {
                        let name_len = at.find(|c: char| c.is_whitespace() || c == '(').unwrap_or(at.len());
                        let name = text::lower(&at[..name_len]);
                        let condition = text::trim(&at[name_len..]).to_owned();
                        match name.as_str() {
                            "media" => {
                                let mut m = media.to_vec();
                                m.push(condition);
                                self.style_rule(selector, body.0, body.1, &m, containers, layer, out);
                            }
                            "container" => {
                                if let Some(cq) = crate::media::parse_container_prelude(&condition) {
                                    let mut c = containers.to_vec();
                                    c.push(cq);
                                    self.style_rule(selector, body.0, body.1, media, &c, layer, out);
                                }
                            }
                            "layer" => {
                                if let Some(next_layer) = self.extend_layer(layer, &condition) {
                                    self.style_rule(selector, body.0, body.1, media, containers, &next_layer, out);
                                }
                            }
                            "supports" if native_gate(&condition) != Some(false) => {
                                self.style_rule(selector, body.0, body.1, media, containers, layer, out);
                            }
                            _ => {} // @starting-style, ...: skipped as at top level
                        }
                    } else {
                        self.style_rule(&nesting::nest_selector(selector, p), body.0, body.1, media, containers, layer, out);
                    }
                }
            }
        }
        flush(&mut run, out);
    }
}

/// `@keyframes <name> { from {…} 50% {…} to {…} }` body.
fn keyframes(raw: &str, body: &str) -> Option<KeyframesRule> {
    let name = text::unquote(text::trim(raw));
    if name.is_empty() {
        return None;
    }
    let mut p = CssParser::new(body.as_bytes());
    let mut blocks: Vec<(Vec<f64>, Vec<(String, String)>)> = Vec::new();
    loop {
        p.skip_ws();
        if p.i >= p.b.len() {
            break;
        }
        let pe = p.scan_prelude(p.i, p.b.len());
        if !(pe < p.b.len() && p.b[pe] == b'{') {
            break;
        }
        let close = p.matching_brace(pe, p.b.len());
        let mut offsets: Vec<f64> = Vec::new();
        for sel in text::split_top_level(&p.str(p.i, pe), b',').iter().map(|s| text::lower(text::trim(s))) {
            match sel.as_str() {
                "from" => offsets.push(0.0),
                "to" => offsets.push(1.0),
                _ => {
                    if let Some(n) = sel.strip_suffix('%')
                        && let Some(v) = text::parse_double(n)
                        && (0.0..=100.0).contains(&v)
                    {
                        offsets.push(v / 100.0);
                    }
                }
            }
        }
        let mut decls: Vec<(String, String)> = Vec::new();
        for item in text::split_top_level(&p.str(pe + 1, close), b';') {
            let Some(colon) = item.find(':') else { continue };
            decls.push((text::trim(&item[..colon]).to_owned(), text::trim(&item[colon + 1..]).to_owned()));
        }
        if !offsets.is_empty() {
            blocks.push((offsets, decls));
        }
        p.i = p.b.len().min(close + 1);
    }
    if blocks.is_empty() { None } else { Some(KeyframesRule { name, blocks }) }
}

/// Parses a declaration block body (also used for `style=""` attribute text).
pub(crate) fn parse_declarations(body: &str) -> Vec<Declaration> {
    let mut out: Vec<Declaration> = Vec::new();
    for item in syntax::split_declarations(body) {
        let Some(colon) = item.find(':') else { continue };
        let name = text::trim(&item[..colon]);
        if name.is_empty() || name.contains(' ') {
            continue;
        }
        let (value, important) = split_important(text::trim(&item[colon + 1..]));
        shorthands::build(name, value, important, &mut out);
    }
    out
}

/// Splits a trailing `!important` (any case/whitespace) off a trimmed value.
pub(crate) fn split_important(value: &str) -> (&str, bool) {
    if let Some(bang) = value.rfind('!') {
        let tail = text::lower(text::trim(&value[bang + 1..]));
        if tail == "important" {
            return (text::trim(&value[..bang]), true);
        }
    }
    (value, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_that_draws_the_switch_has_one_rule_more() {
        let rules = |sheet: &StyleSheet| sheet.rules.iter().map(|rule| format!("{rule:?}")).collect::<Vec<_>>();
        let [shared, drawn] = [StyleSheet::user_agent(), StyleSheet::user_agent_with_drawn_switch()];
        let mut wanted = rules(shared);
        let switch = StyleSheet::with_origin(DRAWN_SWITCH_CSS, Origin::UserAgent);
        assert_eq!(switch.rule_count(), 1);
        wanted.extend(rules(&switch));
        assert_eq!(rules(drawn), wanted);
    }
}
