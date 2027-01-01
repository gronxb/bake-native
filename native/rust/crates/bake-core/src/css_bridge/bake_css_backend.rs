//! [`BakeCssBackend`]: adapts BakeNative's built-in `bake-css` engine to [`CssBackend`].

use std::borrow::Cow;
use std::sync::Arc;

use bake_css::{
    ComputedStyle as CssComputed, CssElement, ElementState, InvalidationIndex, MediaEnvironment,
    PseudoElement, Rgba, SafeAreaInsets, Side, StyleResolver, StyleSheet,
};
use roxmltree::Node as XmlNode;

use super::backend::{CssBackend, CssBackendResolver, CssSvgSession};
use super::element::NodeCssHandle;
use crate::node::Node;

/// Built-in zero-dependency `bake-css` backend.
pub struct BakeCssBackend;

impl CssBackend for BakeCssBackend {
    type Sheet = StyleSheet;
    type Resolver = StyleResolver;
    const NAME: &'static str = "bake-css";

    fn parse_sheet(css: &str) -> Self::Sheet {
        StyleSheet::new(css)
    }

    fn build_resolver(sheets: &[&Self::Sheet], env: MediaEnvironment, host_draws_switch: bool) -> Self::Resolver {
        let user_agent = if host_draws_switch {
            StyleSheet::user_agent_with_drawn_switch()
        } else {
            StyleSheet::user_agent()
        };
        StyleResolver::with_user_agent(user_agent, sheets, env)
    }
}

impl CssBackendResolver for StyleResolver {
    type SvgSession<'a> = BakeCssSvgSession<'a>;

    fn html_style(&self) -> &CssComputed {
        StyleResolver::html_style(self)
    }

    fn body_style(&self) -> &CssComputed {
        StyleResolver::body_style(self)
    }

    fn root_style(&self) -> &CssComputed {
        StyleResolver::root_style(self)
    }

    fn canvas_background(&self) -> Rgba {
        StyleResolver::canvas_background(self)
    }

    fn reads_safe_area(&self) -> bool {
        StyleResolver::reads_safe_area(self)
    }

    fn set_safe_area(&mut self, insets: SafeAreaInsets) {
        self.environment.safe_area = insets;
    }

    fn has_container_queries(&self) -> bool {
        StyleResolver::has_container_queries(self)
    }

    fn invalidation(&self) -> &InvalidationIndex {
        StyleResolver::invalidation(self)
    }

    fn has_pseudo_rules(&self) -> bool {
        StyleResolver::has_pseudo_rules(self)
    }

    fn has_pseudo_rules_for(&self, pe: PseudoElement) -> bool {
        StyleResolver::has_pseudo_rules_for(self, pe)
    }

    fn resolve_node_shared(
        &self,
        node: *const Node,
        parent: &Arc<CssComputed>,
    ) -> (Arc<CssComputed>, bool) {
        let handle = NodeCssHandle(node);
        StyleResolver::resolve_shared(self, &handle, unsafe { (*node).style.inline_font_size() }, parent)
    }

    fn resolve_node_style_attribute(
        &self,
        node: *const Node,
        style_attr: &str,
        parent: Option<&CssComputed>,
    ) -> CssComputed {
        let handle = NodeCssHandle(node);
        StyleResolver::resolve_style_attribute(self, &handle, style_attr, unsafe { (*node).style.inline_font_size() }, parent)
    }

    fn resolve_pseudo(
        &self,
        node: *const Node,
        pe: PseudoElement,
        base_style: &CssComputed,
    ) -> Option<CssComputed> {
        let handle = NodeCssHandle(node);
        StyleResolver::resolve_pseudo(self, &handle, pe, base_style)
    }

    fn begin_svg_session<'a>(
        &'a self,
        _svg_root_id: usize,
        host_svg: Option<NodeCssHandle>,
    ) -> Self::SvgSession<'a> {
        BakeCssSvgSession { resolver: self, host_svg }
    }
}

pub struct BakeCssSvgSession<'a> {
    resolver: &'a StyleResolver,
    host_svg: Option<NodeCssHandle>,
}

impl CssSvgSession for BakeCssSvgSession<'_> {
    fn resolve_root_inline(
        &mut self,
        svg: XmlNode<'_, '_>,
        combined_inline: &str,
        parent: &CssComputed,
    ) -> CssComputed {
        let part = match self.host_svg {
            Some(h) => Part::Host(h),
            None => Part::xml(svg, None),
        };
        self.resolver.resolve_style_attribute(&part, combined_inline, None, Some(parent))
    }

    fn resolve_descendant(
        &mut self,
        node: XmlNode<'_, '_>,
        parent: &Arc<CssComputed>,
    ) -> Arc<CssComputed> {
        let part = Part::xml(node, self.host_svg);
        if let Some(inline) = node.attribute("style") {
            Arc::new(self.resolver.resolve_style_attribute(&part, inline, None, Some(parent)))
        } else {
            self.resolver.resolve_shared(&part, None, parent).0
        }
    }
}

#[derive(Clone)]
enum Part<'a, 'input> {
    Xml {
        node: XmlNode<'a, 'input>,
        classes: Vec<String>,
        host_svg: Option<NodeCssHandle>,
    },
    Host(NodeCssHandle),
}

impl<'a, 'input> Part<'a, 'input> {
    fn xml(node: XmlNode<'a, 'input>, host_svg: Option<NodeCssHandle>) -> Self {
        let classes = node
            .attribute("class")
            .unwrap_or("")
            .split_ascii_whitespace()
            .map(str::to_owned)
            .collect();
        Self::Xml { node, classes, host_svg }
    }

    /// The XML node with the svg around it, or the host's node.
    fn split(&self) -> (Option<(XmlNode<'a, 'input>, Option<NodeCssHandle>)>, Option<&NodeCssHandle>) {
        match self {
            Self::Xml { node, host_svg, .. } => (Some((*node, *host_svg)), None),
            Self::Host(h) => (None, Some(h)),
        }
    }
}

impl CssElement for Part<'_, '_> {
    fn tag(&self) -> &str {
        match self {
            Self::Xml { node, .. } => node.tag_name().name(),
            Self::Host(h) => h.tag(),
        }
    }

    fn is_html_element(&self) -> bool {
        match self {
            Self::Xml { .. } => false,
            Self::Host(h) => h.is_html_element(),
        }
    }

    fn classes(&self) -> &[String] {
        match self {
            Self::Xml { classes, .. } => classes,
            Self::Host(h) => h.classes(),
        }
    }

    fn id(&self) -> Option<&str> {
        match self {
            Self::Xml { node, .. } => node.attribute("id"),
            Self::Host(h) => h.id(),
        }
    }

    fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
        match self {
            Self::Xml { node, .. } => node.attribute(name).map(Cow::Borrowed),
            Self::Host(h) => h.attribute(name),
        }
    }

    fn parent(&self) -> Option<Self> {
        match self {
            Self::Xml { node, host_svg, .. } => match node.parent_element() {
                // Hand off at the root `<svg>` element to the live DOM `NodeCssHandle` so
                // descendant selectors like `.parent .icon-blue`, `svg.active path`, and
                // `:hover` / `@container` queries match against the real document tree.
                Some(parent) if parent.parent_element().is_none() => {
                    host_svg.map(Self::Host).or_else(|| Some(Self::xml(parent, *host_svg)))
                }
                Some(parent) => Some(Self::xml(parent, *host_svg)),
                None => host_svg.and_then(|h| h.parent()).map(Self::Host),
            },
            Self::Host(h) => h.parent().map(Self::Host),
        }
    }

    fn previous_sibling(&self) -> Option<Self> {
        match self {
            Self::Xml { node, host_svg, .. } => node.prev_sibling_element().map(|n| Self::xml(n, *host_svg)),
            Self::Host(h) => h.previous_sibling().map(Self::Host),
        }
    }

    fn next_sibling(&self) -> Option<Self> {
        match self {
            Self::Xml { node, host_svg, .. } => node.next_sibling_element().map(|n| Self::xml(n, *host_svg)),
            Self::Host(h) => h.next_sibling().map(Self::Host),
        }
    }

    fn siblings(&self, side: Side) -> impl Iterator<Item = Self> {
        let (own, host) = self.split();
        let xml = own.into_iter().flat_map(move |(own, host_svg)| {
            let list = own.parent().into_iter().flat_map(|parent| parent.children());
            let before = side.from_outside(list).take_while(move |n| *n != own);
            before.filter(|n| n.is_element()).map(move |n| Self::xml(n, host_svg))
        });
        xml.chain(host.into_iter().flat_map(move |h| h.siblings(side)).map(Self::Host))
    }

    fn children(&self) -> impl Iterator<Item = Self> {
        let (own, host) = self.split();
        let xml = own.into_iter().flat_map(|(own, host_svg)| {
            own.children().filter(|n| n.is_element()).map(move |n| Self::xml(n, host_svg))
        });
        xml.chain(host.into_iter().flat_map(|h| h.children()).map(Self::Host))
    }

    fn state(&self) -> ElementState {
        match self {
            Self::Xml { .. } => ElementState::NONE,
            Self::Host(h) => h.state(),
        }
    }

    fn container_query_size(&self, name: Option<&str>, asks_height: bool) -> Option<(f64, f64, bool)> {
        match self {
            Self::Xml { host_svg, .. } => host_svg.and_then(|h| h.container_query_size(name, asks_height)),
            Self::Host(h) => h.container_query_size(name, asks_height),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names<'a, 'input: 'a>(parts: impl Iterator<Item = Part<'a, 'input>>) -> String {
        parts.map(|p| p.tag().to_owned()).collect()
    }

    #[test]
    fn the_parts_of_an_svg_have_only_elements_beside_them() {
        let doc = roxmltree::Document::parse("<svg>text<a/><!-- no element --><b/>text<c/><d/></svg>").unwrap();
        let svg = Part::xml(doc.root_element(), None);
        assert_eq!(names(svg.children()), "abcd");
        assert_eq!(names(svg.siblings(Side::Before)), "");
        // The outermost first on both sides.
        for (tag, before, after) in [("a", "", "dcb"), ("b", "a", "dc"), ("c", "ab", "d"), ("d", "abc", "")] {
            let part = svg.children().find(|p| p.tag() == tag).unwrap();
            assert_eq!(names(part.siblings(Side::Before)), before, "before {tag}");
            assert_eq!(names(part.siblings(Side::After)), after, "after {tag}");
        }
    }
}
