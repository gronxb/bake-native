//! SVG descendants share one native view. Resolve their author colors before
//! sending XML to the host, keeping the original payload for theme changes.
use super::{CssComputed, CssElement, CssEngine, StyleContext, rgba_to_argb};
use roxmltree::{Document, Node};
use std::borrow::Cow;
use std::fmt::Write;
use std::sync::Arc;

#[derive(Clone)]
struct Part<'a, 'input> {
    node: Node<'a, 'input>,
    classes: Vec<String>,
}

impl<'a, 'input> Part<'a, 'input> {
    fn new(node: Node<'a, 'input>) -> Self {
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

impl CssEngine {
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
        for node in svg.descendants().skip(1).filter(Node::is_element) {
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
