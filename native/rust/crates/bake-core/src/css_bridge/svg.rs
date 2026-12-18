//! SVG descendants share one native view. Resolve their author colors and strip
//! host-owned root opacity before sending XML to the host, keeping the original
//! payload for theme and style changes.
use super::{CssComputed, CssElement, CssEngine, StyleContext, rgba_to_argb};
use crate::node::{DIRTY_CUSTOM, Node};
use crate::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};
use roxmltree::{Document, Node as XmlNode};
use std::borrow::Cow;
use std::fmt::Write;
use std::ops::Range;
use std::sync::Arc;

#[derive(Clone)]
struct Part<'a, 'input> {
    node: XmlNode<'a, 'input>,
    classes: Vec<String>,
}

impl<'a, 'input> Part<'a, 'input> {
    fn new(node: XmlNode<'a, 'input>) -> Self {
        let classes = node.attribute("class").unwrap_or("").split_ascii_whitespace().map(str::to_owned).collect();
        Self { node, classes }
    }
}

impl CssElement for Part<'_, '_> {
    fn tag(&self) -> &str { self.node.tag_name().name() }
    fn classes(&self) -> &[String] { &self.classes }
    fn id(&self) -> Option<&str> { self.node.attribute("id") }
    fn attribute(&self, name: &str) -> Option<Cow<'_, str>> { self.node.attribute(name).map(Cow::Borrowed) }
    fn parent(&self) -> Option<Self> { self.node.parent_element().map(Self::new) }
    fn previous_sibling(&self) -> Option<Self> { self.node.prev_sibling_element().map(Self::new) }
    fn next_sibling(&self) -> Option<Self> { self.node.next_sibling_element().map(Self::new) }
    fn first_child(&self) -> Option<Self> { self.node.first_element_child().map(Self::new) }
}

fn split_css_decls(input: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let mut quote: Option<u8> = None;
    let mut in_comment = false;
    let mut paren_depth: usize = 0;
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_comment {
            if b == b'*' && bytes.get(i + 1) == Some(&b'/') {
                in_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if let Some(q) = quote {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            in_comment = true;
            i += 2;
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b'(' {
            paren_depth += 1;
        } else if b == b')' {
            paren_depth = paren_depth.saturating_sub(1);
        } else if b == b';' && paren_depth == 0 {
            parts.push(&input[start..i]);
            start = i + 1;
        }
        i += 1;
    }
    if start < input.len() {
        parts.push(&input[start..]);
    }
    parts
}

fn find_decl_colon(input: &str) -> Option<usize> {
    let bytes = input.as_bytes();
    let mut quote: Option<u8> = None;
    let mut in_comment = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_comment {
            if b == b'*' && bytes.get(i + 1) == Some(&b'/') {
                in_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if let Some(q) = quote {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            in_comment = true;
            i += 2;
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b':' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn strip_css_comments(input: &str) -> Cow<'_, str> {
    let Some(first) = input.find("/*") else {
        return Cow::Borrowed(input);
    };
    let mut out = String::with_capacity(input.len());
    out.push_str(&input[..first]);
    let mut rest = &input[first + 2..];
    while let Some(end) = rest.find("*/") {
        rest = &rest[end + 2..];
        if let Some(next) = rest.find("/*") {
            out.push_str(&rest[..next]);
            rest = &rest[next + 2..];
        } else {
            out.push_str(rest);
            break;
        }
    }
    Cow::Owned(out)
}

fn escape_xml_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Removes `opacity` from the root `<svg>` start tag (presentation `opacity` attribute and any
/// `opacity` declaration in its inline `style` attribute), leaving descendants and nested `<svg>`
/// elements untouched. Prevents double opacity multiplication when the native `<svg>` host view
/// already composites the SVG at the node's CSS/inline opacity.
pub(crate) fn strip_root_svg_opacity(xml: &str) -> Option<String> {
    if !xml.as_bytes().windows(7).any(|w| w.eq_ignore_ascii_case(b"opacity")) {
        return None;
    }
    let doc = Document::parse(xml).ok()?;
    let svg = doc.root_element();
    if !svg.tag_name().name().eq_ignore_ascii_case("svg") {
        return None;
    }

    let remove_range = |range: Range<usize>| {
        let start = if range.start > 0 && xml.as_bytes()[range.start - 1].is_ascii_whitespace() {
            range.start - 1
        } else {
            range.start
        };
        start..range.end
    };

    let mut edits: Vec<(Range<usize>, Option<String>)> = Vec::new();
    if let Some(attr) = svg.attribute_node("opacity") {
        edits.push((remove_range(attr.range()), None));
    }
    if let Some(style_attr) = svg.attribute_node("style") {
        let decoded = style_attr.value();
        let mut kept: Vec<&str> = Vec::new();
        let mut removed_any = false;
        for decl in split_css_decls(decoded) {
            let trimmed = decl.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(colon) = find_decl_colon(trimmed) {
                let prop = strip_css_comments(&trimmed[..colon]);
                if prop.trim().eq_ignore_ascii_case("opacity") {
                    removed_any = true;
                    continue;
                }
            }
            kept.push(trimmed);
        }
        if removed_any {
            if kept.is_empty() {
                edits.push((remove_range(style_attr.range()), None));
            } else {
                edits.push((style_attr.range_value(), Some(escape_xml_attr(&kept.join(";")))));
            }
        }
    }

    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|(r, _)| r.start);
    let mut out = String::with_capacity(xml.len());
    let mut cursor = 0;
    for (range, replacement) in edits {
        out.push_str(&xml[cursor..range.start]);
        if let Some(rep) = replacement {
            out.push_str(&rep);
        }
        cursor = range.end;
    }
    out.push_str(&xml[cursor..]);
    Some(out)
}

impl CssEngine {
    pub(crate) fn sync_inline_svg(
        &self,
        node: &mut Node,
        my_css: Option<&Arc<CssComputed>>,
        cx: StyleContext,
        motion_opacity: bool,
    ) {
        let host_owns_opacity = motion_opacity
            || node.style.get(StyleKey::Opacity).is_some_and(|e| {
                matches!(e.unit, UNIT_POINT | UNIT_PERCENT) && (e.value as f32).is_finite()
            })
            || node.direct_opacity.is_some()
            || my_css.is_some_and(|c| c.declared.contains_key("opacity"));
        if let Some(custom) = node.custom.as_mut() {
            let styled = custom.payload.as_deref().and_then(|xml| {
                self.prepare_inline_svg(xml, my_css, cx, host_owns_opacity)
            });
            if styled != custom.styled_svg {
                custom.styled_svg = styled;
                node.dirty |= DIRTY_CUSTOM;
            }
        }
    }

    pub(crate) fn prepare_inline_svg(
        &self,
        xml: &str,
        root: Option<&Arc<CssComputed>>,
        cx: StyleContext,
        host_owns_opacity: bool,
    ) -> Option<Box<str>> {
        let colored = root.and_then(|r| self.svg_colors(xml, r, cx));
        if !host_owns_opacity {
            return colored;
        }
        let base = colored.as_deref().unwrap_or(xml);
        strip_root_svg_opacity(base).map(String::into_boxed_str).or(colored)
    }

    pub(crate) fn svg_colors(&self, xml: &str, root: &Arc<CssComputed>, cx: StyleContext) -> Option<Box<str>> {
        if !xml.contains("currentColor") || !xml.contains("class=") {
            return None;
        }
        let (resolver, _) = self.pick(cx)?;
        let doc = Document::parse(xml).ok()?;
        let svg = doc.root_element();
        let mut ancestors = vec![(svg, root.clone())];
        let mut out = String::new();
        let mut copied = 0;
        for node in svg.descendants().skip(1).filter(XmlNode::is_element) {
            while ancestors.last()?.0 != node.parent_element()? {
                ancestors.pop();
            }
            let parent = &ancestors.last()?.1;
            let part = Part::new(node);
            let style = if let Some(inline) = node.attribute("style") {
                Arc::new(resolver.resolve_style_attribute(&part, inline, Some(parent)))
            } else {
                resolver.resolve_shared(&part, parent).0
            };
            if style.declared.contains_key("color") {
                // Only splice the presentation attribute. Preserve paths, embedded
                // styles, entities and text exactly as the renderer supplied them.
                let rgba = rgba_to_argb(style.color).rotate_left(8);
                if let Some(attr) = node.attribute_node("color") {
                    let range = attr.range_value();
                    out.push_str(&xml[copied..range.start]);
                    write!(out, "#{rgba:08x}").unwrap();
                    copied = range.end;
                } else {
                    let start = node.range().start;
                    let end = start + xml[start..].find([' ', '\t', '\r', '\n', '/', '>'])?;
                    out.push_str(&xml[copied..end]);
                    write!(out, " color=\"#{rgba:08x}\"").unwrap();
                    copied = end;
                }
            }
            if node.first_element_child().is_some() {
                ancestors.push((node, style));
            }
        }
        if copied == 0 { return None; }
        out.push_str(&xml[copied..]);
        Some(out.into_boxed_str())
    }
}

#[cfg(test)]
mod tests {
    use super::strip_root_svg_opacity;

    #[test]
    fn strip_root_svg_opacity_handles_root_only_and_preserves_descendants() {
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="opacity:0.5"><rect width="10" height="10" fill="red"/></svg>"#),
            Some(r#"<svg><rect width="10" height="10" fill="red"/></svg>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg opacity="0.2" style="color:red; OPACITY: 0.5; fill-opacity:0.8"><rect style="opacity:0.5"/><svg style="opacity:0.4"/></svg>"#),
            Some(r#"<svg style="color:red;fill-opacity:0.8"><rect style="opacity:0.5"/><svg style="opacity:0.4"/></svg>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="font-family:&quot;Inter&quot;;opacity:0.5"/>"#),
            Some(r#"<svg style="font-family:&quot;Inter&quot;"/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg fill-opacity="0.5" style="--opacity:0.5;stroke-opacity:0.5"><rect opacity="0.5"/></svg>"#),
            None
        );
        // Comments (including apostrophes and colons inside comments) and url(...) semicolons
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="/* don't */ opacity: 0.5; color: red"/>"#),
            Some(r#"<svg style="color: red"/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="/* a:b */ opacity: 0.5"/>"#),
            Some(r#"<svg/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="background: url(data:text/plain;opacity:1)"/>"#),
            None
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="background: url(data:text/plain;opacity:1); opacity: 0.5"/>"#),
            Some(r#"<svg style="background: url(data:text/plain;opacity:1)"/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="content: 'it\'s; opacity: 0.5'; opacity: 0.5"/>"#),
            Some(r#"<svg style="content: &apos;it\&apos;s; opacity: 0.5&apos;"/>"#.to_owned())
        );
    }
}
