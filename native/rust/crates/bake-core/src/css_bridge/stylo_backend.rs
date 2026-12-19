//! [`StyloBackend`]: adapts Firefox's Stylo 0.26.0 engine ([`StyloResolver`]) to [`CssBackend`].

use std::collections::HashMap;
use std::sync::Arc;

use bake_css::{
    ComputedStyle as CssComputed, InvalidationIndex, MediaEnvironment, PseudoElement, Rgba,
    SafeAreaInsets,
};
use roxmltree::Node as XmlNode;

use super::backend::{CssBackend, CssBackendResolver, CssSvgSession};
use super::element::NodeCssHandle;
use super::stylo_dom::{DomKind, XmlElem};
use super::stylo_resolver::StyloResolver;
use crate::node::Node;

/// Firefox/Servo Stylo 0.26.0 W3C CSS backend.
pub struct StyloBackend;

impl CssBackend for StyloBackend {
    type Sheet = String;
    type Resolver = StyloResolver;
    const NAME: &'static str = "stylo";

    fn parse_sheet(css: &str) -> Self::Sheet {
        css.to_owned()
    }

    fn build_resolver(sheets: &[&Self::Sheet], env: MediaEnvironment) -> Self::Resolver {
        let raws: Vec<&str> = sheets.iter().map(|s| s.as_str()).collect();
        StyloResolver::new(&raws, env)
    }
}

impl CssBackendResolver for StyloResolver {
    type SvgSession<'a> = StyloSvgSession<'a>;

    fn html_style(&self) -> &CssComputed {
        StyloResolver::html_style(self)
    }

    fn body_style(&self) -> &CssComputed {
        StyloResolver::body_style(self)
    }

    fn root_style(&self) -> &CssComputed {
        StyloResolver::root_style(self)
    }

    fn canvas_background(&self) -> Rgba {
        StyloResolver::canvas_background(self)
    }

    fn reads_safe_area(&self) -> bool {
        StyloResolver::reads_safe_area(self)
    }

    fn set_safe_area(&mut self, insets: SafeAreaInsets) {
        self.environment.safe_area = insets;
    }

    fn has_container_queries(&self) -> bool {
        StyloResolver::has_container_queries(self)
    }

    fn invalidation(&self) -> &InvalidationIndex {
        StyloResolver::invalidation(self)
    }

    fn has_pseudo_rules(&self) -> bool {
        StyloResolver::has_pseudo_rules(self)
    }

    fn has_pseudo_rules_for(&self, pe: PseudoElement) -> bool {
        StyloResolver::has_pseudo_rules_for(self, pe)
    }

    fn resolve_node_shared(
        &self,
        node: *const Node,
        parent: &Arc<CssComputed>,
    ) -> (Arc<CssComputed>, bool) {
        StyloResolver::resolve_node_shared(self, node, parent)
    }

    fn resolve_node_style_attribute(
        &self,
        node: *const Node,
        style_attr: &str,
        parent: Option<&CssComputed>,
    ) -> CssComputed {
        StyloResolver::resolve_node_style_attribute(self, node, style_attr, parent)
    }

    fn resolve_pseudo(
        &self,
        node: *const Node,
        pe: PseudoElement,
        base_style: &CssComputed,
    ) -> Option<CssComputed> {
        StyloResolver::resolve_node_pseudo(self, node, pe, base_style)
    }

    fn begin_svg_session<'a>(
        &'a self,
        svg_root_id: usize,
        host_svg: Option<NodeCssHandle>,
    ) -> Self::SvgSession<'a> {
        StyloSvgSession {
            resolver: self,
            svg_root_id,
            host_svg,
            xml_arena: Vec::new(),
            xml_map: HashMap::new(),
        }
    }
}

pub struct StyloSvgSession<'a> {
    resolver: &'a StyloResolver,
    svg_root_id: usize,
    host_svg: Option<NodeCssHandle>,
    xml_arena: Vec<Box<XmlElem>>,
    xml_map: HashMap<usize, *const XmlElem>,
}

fn build_xml_elem(node: XmlNode<'_, '_>, parent: Option<DomKind>) -> Box<XmlElem> {
    Box::new(XmlElem {
        tag: node.tag_name().name().to_owned(),
        id: node.attribute("id").map(str::to_owned),
        classes: node
            .attribute("class")
            .unwrap_or("")
            .split_ascii_whitespace()
            .map(str::to_owned)
            .collect(),
        attrs: node
            .attributes()
            .map(|a| (a.name().to_owned(), a.value().to_owned()))
            .collect(),
        parent,
        first_child: None,
        last_child: None,
        prev_sibling: None,
        next_sibling: None,
    })
}

impl CssSvgSession for StyloSvgSession<'_> {
    fn resolve_root_inline(
        &mut self,
        svg: XmlNode<'_, '_>,
        combined_inline: &str,
        parent: &CssComputed,
    ) -> CssComputed {
        match self.host_svg {
            Some(h) => self.resolver.resolve_node_style_attribute(h.0, combined_inline, Some(parent)),
            None => {
                let elem = build_xml_elem(svg, None);
                self.resolver.resolve_xml_element(elem.as_ref(), Some(combined_inline), parent)
            }
        }
    }

    fn resolve_descendant(
        &mut self,
        node: XmlNode<'_, '_>,
        parent: &Arc<CssComputed>,
    ) -> Arc<CssComputed> {
        let parent_kind = match node.parent_element() {
            Some(pe) if pe.id().get_usize() == self.svg_root_id => {
                self.host_svg.map(|h| DomKind::Host(h.0))
            }
            Some(pe) => self.xml_map.get(&pe.id().get_usize()).copied().map(DomKind::Xml),
            None => None,
        };
        let elem = build_xml_elem(node, parent_kind);
        let ptr: *const XmlElem = elem.as_ref();
        self.xml_map.insert(node.id().get_usize(), ptr);
        self.xml_arena.push(elem);
        Arc::new(self.resolver.resolve_xml_element(ptr, node.attribute("style"), parent))
    }
}
