//! Pluggable CSS style engine backend traits for `bake-core`.
//!
//! `CssEngine<B>` is generic over `B: CssBackend` (defaulting to [`DefaultCssBackend`]),
//! so callers and unit tests can swap CSS engines cleanly without `#![cfg]` branching in
//! `engine.rs`, `scope.rs`, or `svg.rs`, while static dispatch lets release LTO strip any
//! unselected backend from shipping binaries.

use std::sync::Arc;

use bake_css::{
    ComputedStyle as CssComputed, InvalidationIndex, MediaEnvironment, PseudoElement, Rgba,
    SafeAreaInsets,
};
use roxmltree::Node as XmlNode;

use super::element::NodeCssHandle;
use crate::node::Node;

/// Default CSS backend selected at compile time.
#[cfg(not(feature = "css-stylo"))]
pub type DefaultCssBackend = super::bake_css_backend::BakeCssBackend;

/// Default CSS backend selected at compile time (`css-stylo` feature).
#[cfg(feature = "css-stylo")]
pub type DefaultCssBackend = super::stylo_backend::StyloBackend;

/// A swappable CSS stylesheet parser and resolver factory.
pub trait CssBackend: 'static {
    /// Stored/parsed representation of one author stylesheet.
    type Sheet;
    /// Compiled cascade resolver for a set of author sheets and a [`MediaEnvironment`].
    type Resolver: CssBackendResolver;

    /// Stable human-readable backend name (e.g. `"bake-css"`, `"stylo"`).
    const NAME: &'static str;

    /// Parse or store one trimmed author stylesheet.
    fn parse_sheet(css: &str) -> Self::Sheet;

    /// Build a resolver from author `sheets` (in cascade order) for `env`.
    fn build_resolver(sheets: &[&Self::Sheet], env: MediaEnvironment) -> Self::Resolver;
}

/// Active CSS resolver for one document/scope/modal environment.
pub trait CssBackendResolver {
    /// Stateful session for resolving descendants inside an inline `<svg>` XML subtree.
    type SvgSession<'a>: CssSvgSession
    where
        Self: 'a;

    fn html_style(&self) -> &CssComputed;
    fn body_style(&self) -> &CssComputed;
    fn root_style(&self) -> &CssComputed;
    fn canvas_background(&self) -> Rgba;

    fn reads_safe_area(&self) -> bool;
    fn set_safe_area(&mut self, insets: SafeAreaInsets);
    fn has_container_queries(&self) -> bool;
    fn invalidation(&self) -> &InvalidationIndex;

    fn has_pseudo_rules(&self) -> bool;
    fn has_pseudo_rules_for(&self, pe: PseudoElement) -> bool;

    fn resolve_node_shared(
        &self,
        node: *const Node,
        parent: &Arc<CssComputed>,
    ) -> (Arc<CssComputed>, bool);

    fn resolve_node_style_attribute(
        &self,
        node: *const Node,
        style_attr: &str,
        parent: Option<&CssComputed>,
    ) -> CssComputed;

    fn resolve_pseudo(
        &self,
        node: *const Node,
        pe: PseudoElement,
        base_style: &CssComputed,
    ) -> Option<CssComputed>;

    /// Begin resolving CSS rules for an inline `<svg>` XML document mounted at `host_svg`.
    fn begin_svg_session<'a>(
        &'a self,
        svg_root_id: usize,
        host_svg: Option<NodeCssHandle>,
    ) -> Self::SvgSession<'a>;
}

/// Resolves inline `<svg>` root and descendant XML elements against the active CSS backend.
pub trait CssSvgSession {
    fn resolve_root_inline(
        &mut self,
        svg: XmlNode<'_, '_>,
        combined_inline: &str,
        parent: &CssComputed,
    ) -> CssComputed;

    fn resolve_descendant(
        &mut self,
        node: XmlNode<'_, '_>,
        parent: &Arc<CssComputed>,
    ) -> Arc<CssComputed>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::css_bridge::CssEngine;
    use crate::css_bridge::bake_css_backend::BakeCssBackend;
    use crate::doc::{Doc, HostCallbacks};
    use crate::tags::Tag;

    struct MockBackend;

    struct MockResolver {
        root: CssComputed,
        invalidation: InvalidationIndex,
    }

    struct MockSvgSession;

    impl CssSvgSession for MockSvgSession {
        fn resolve_root_inline(
            &mut self,
            _svg: XmlNode<'_, '_>,
            _combined_inline: &str,
            parent: &CssComputed,
        ) -> CssComputed {
            parent.clone()
        }

        fn resolve_descendant(
            &mut self,
            _node: XmlNode<'_, '_>,
            parent: &Arc<CssComputed>,
        ) -> Arc<CssComputed> {
            parent.clone()
        }
    }

    impl CssBackendResolver for MockResolver {
        type SvgSession<'a> = MockSvgSession;

        fn html_style(&self) -> &CssComputed { &self.root }
        fn body_style(&self) -> &CssComputed { &self.root }
        fn root_style(&self) -> &CssComputed { &self.root }
        fn canvas_background(&self) -> Rgba { Rgba::rgb(0.1, 0.2, 0.3) }
        fn reads_safe_area(&self) -> bool { false }
        fn set_safe_area(&mut self, _insets: SafeAreaInsets) {}
        fn has_container_queries(&self) -> bool { false }
        fn invalidation(&self) -> &InvalidationIndex { &self.invalidation }
        fn has_pseudo_rules(&self) -> bool { false }
        fn has_pseudo_rules_for(&self, _pe: PseudoElement) -> bool { false }

        fn resolve_node_shared(
            &self,
            _node: *const Node,
            _parent: &Arc<CssComputed>,
        ) -> (Arc<CssComputed>, bool) {
            let mut out = self.root.clone();
            out.opacity = 0.42;
            (Arc::new(out), false)
        }

        fn resolve_node_style_attribute(
            &self,
            _node: *const Node,
            _style_attr: &str,
            _parent: Option<&CssComputed>,
        ) -> CssComputed {
            let mut out = self.root.clone();
            out.opacity = 0.84;
            out
        }

        fn resolve_pseudo(
            &self,
            _node: *const Node,
            _pe: PseudoElement,
            _base_style: &CssComputed,
        ) -> Option<CssComputed> {
            None
        }

        fn begin_svg_session<'a>(
            &'a self,
            _svg_root_id: usize,
            _host_svg: Option<NodeCssHandle>,
        ) -> Self::SvgSession<'a> {
            MockSvgSession
        }
    }

    impl CssBackend for MockBackend {
        type Sheet = String;
        type Resolver = MockResolver;
        const NAME: &'static str = "mock";

        fn parse_sheet(css: &str) -> Self::Sheet {
            css.to_owned()
        }

        fn build_resolver(_sheets: &[&Self::Sheet], _env: MediaEnvironment) -> Self::Resolver {
            let mut root = CssComputed::default();
            root.font_size = 18.0;
            MockResolver { root, invalidation: InvalidationIndex::default() }
        }
    }

    #[test]
    fn custom_mock_backend_plugs_into_css_engine() {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let node = unsafe { doc.create_node(Tag::Div) };
        let mut engine = CssEngine::<MockBackend>::with_backend();
        assert_eq!(engine.backend_name(), "mock");
        assert!(engine.add_stylesheet(".card { opacity: 0.5; }"));
        engine.ensure_resolver();
        assert_eq!(engine.html_font_size(), Some(18.0));

        let computed = engine.resolve_node(node, None).unwrap();
        assert!((computed.opacity - 0.42).abs() < 1e-6);
    }

    #[test]
    fn bake_css_backend_resolves_through_trait() {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let node = unsafe { doc.create_node(Tag::Div) };
        unsafe { doc.set_class_list(node, "box") };

        let mut engine = CssEngine::<BakeCssBackend>::with_backend();
        assert_eq!(engine.backend_name(), "bake-css");
        engine.set_environment(400.0, 800.0, false, 2.0);
        assert!(engine.add_stylesheet(".box { padding: 12px; opacity: 0.75; }"));
        engine.ensure_resolver();

        let computed = engine.resolve_node(node, None).unwrap();
        assert_eq!(computed.padding.top, bake_css::Length::Px(12.0));
        assert!((computed.opacity - 0.75).abs() < 1e-6);
    }

    #[cfg(feature = "css-stylo")]
    #[test]
    fn bake_css_and_stylo_backends_are_side_by_side_swappable() {
        use crate::css_bridge::stylo_backend::StyloBackend;

        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let node = unsafe { doc.create_node(Tag::Div) };
        unsafe { doc.set_class_list(node, "card") };

        let css = ":root { --pad: 14px; } .card { padding: var(--pad); opacity: 0.6; vertical-align: middle; }";
        let mut bake_eng = CssEngine::<BakeCssBackend>::with_backend();
        let mut stylo_eng = CssEngine::<StyloBackend>::with_backend();
        assert_eq!(bake_eng.backend_name(), "bake-css");
        assert_eq!(stylo_eng.backend_name(), "stylo");

        bake_eng.set_environment(400.0, 800.0, false, 2.0);
        stylo_eng.set_environment(400.0, 800.0, false, 2.0);
        bake_eng.add_stylesheet(css);
        stylo_eng.add_stylesheet(css);
        bake_eng.ensure_resolver();
        stylo_eng.ensure_resolver();

        let a = bake_eng.resolve_node(node, None).unwrap();
        let b = stylo_eng.resolve_node(node, None).unwrap();
        assert_eq!(a.padding.top, bake_css::Length::Px(14.0));
        assert_eq!(b.padding.top, bake_css::Length::Px(14.0));
        assert_eq!(a.vertical_align, bake_css::CssVerticalAlign::Middle);
        assert_eq!(b.vertical_align, bake_css::CssVerticalAlign::Middle);
        assert!((a.opacity - b.opacity).abs() < 1e-5);
    }
}
