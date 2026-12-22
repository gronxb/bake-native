//! Style scopes: a subtree styled by one keyed stylesheet alone, the native counterpart of a
//! shadow root whose host sets `all: initial`.
//!
//! An element with `data-bake-style-scope="<key>"` and its descendants match only the rules of
//! the stylesheet set under `<key>` (`CssEngine::set_stylesheet`), plus the user agent's. They
//! inherit nothing from outside the scope: the scope root inherits from a fresh document root.
//! The document's other stylesheets never reach the subtree, whatever their specificity, and
//! the keyed sheet still applies to the rest of the document as before. `bake dev`'s error
//! overlay uses one so that it looks the same whatever CSS the app ships.

use std::sync::Arc;

use bake_css::{ComputedStyle as CssComputed, MediaEnvironment};

use super::backend::{CssBackend, CssBackendResolver};
use super::engine::{CssEngine, SheetEntry};
use crate::node::Node;

/// The attribute that makes an element the root of a style scope; its value names the sheet.
pub const STYLE_SCOPE_ATTR: &str = "data-bake-style-scope";

/// Which viewport environment styles a node: the root page area, the OS modal window, or
/// a native sheet's own presentation surface.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ViewportSlot {
    #[default]
    Page,
    Modal,
    Sheet,
}

/// Which resolver styles a node: the document's or a style scope's (an index from
/// [`CssEngine::style_scope`]), in the page, modal, or native sheet environment.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StyleContext {
    pub viewport: ViewportSlot,
    pub scope: Option<u16>,
}

/// A resolver and the style of its document root, which a scope root inherits from.
pub(super) struct Built<B: CssBackend> {
    pub(super) resolver: B::Resolver,
    pub(super) root: Arc<CssComputed>,
}

impl<B: CssBackend> Built<B> {
    pub(super) fn new(sheets: &[SheetEntry<B>], key: Option<&str>, env: MediaEnvironment) -> Self {
        let refs: Vec<&B::Sheet> = sheets
            .iter()
            .filter(|s| key.is_none() || s.key.as_deref() == key)
            .map(|s| &s.sheet)
            .collect();
        let resolver = B::build_resolver(&refs, env);
        let root = Arc::new(resolver.root_style().clone());
        Self { resolver, root }
    }
}

/// A registered scope and its resolvers, built on demand and dropped with the document's.
pub(super) struct ScopeEntry<B: CssBackend> {
    pub(super) key: String,
    pub(super) window: Option<Built<B>>,
    pub(super) modal: Option<Built<B>>,
    pub(super) sheet: Option<Built<B>>,
}

impl<B: CssBackend> CssEngine<B> {
    /// The scope for `key`, registered on first use. Registering changes no style by itself.
    pub fn style_scope(&mut self, key: &str) -> u16 {
        if let Some(at) = self.scope_index(key) {
            return at;
        }
        self.scopes.push(ScopeEntry {
            key: key.to_owned(),
            window: None,
            modal: None,
            sheet: None,
        });
        (self.scopes.len() - 1) as u16
    }

    pub fn scope_index(&self, key: &str) -> Option<u16> {
        self.scopes.iter().position(|s| s.key == key).map(|at| at as u16)
    }

    /// The scope `node` roots, if it carries [`STYLE_SCOPE_ATTR`] with a registered key.
    pub(crate) unsafe fn scope_root(&self, node: *const Node) -> Option<u16> {
        if self.scopes.is_empty() {
            return None;
        }
        unsafe { (*node).get_attr(STYLE_SCOPE_ATTR) }.and_then(|key| self.scope_index(key))
    }

    /// The scope `node` sits in: its own, else its nearest ancestor's.
    pub(crate) unsafe fn scope_of(&self, mut node: *const Node) -> Option<u16> {
        if self.scopes.is_empty() {
            return None;
        }
        while !node.is_null() {
            if let Some(scope) = unsafe { self.scope_root(node) } {
                return Some(scope);
            }
            node = unsafe { (*node).parent };
        }
        None
    }

    /// The resolver for `cx` and the root style the top of its tree inherits from. Modal and
    /// sheet layers fall back to the page resolver until their own is built.
    pub(super) fn pick(&self, cx: StyleContext) -> Option<(&B::Resolver, &Arc<CssComputed>)> {
        let (window, modal, sheet) = match cx.scope {
            Some(at) => {
                let scope = self.scopes.get(at as usize)?;
                (&scope.window, &scope.modal, &scope.sheet)
            }
            None => (&self.window, &self.modal, &self.sheet),
        };
        let built = match cx.viewport {
            ViewportSlot::Page => window.as_ref(),
            ViewportSlot::Modal => modal.as_ref().or(window.as_ref()),
            ViewportSlot::Sheet => sheet.as_ref().or(window.as_ref()),
        }?;
        Some((&built.resolver, &built.root))
    }
}
