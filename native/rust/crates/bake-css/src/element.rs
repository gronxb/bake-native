//! The host tree mounted under the synthetic `<html><body><div id="root">` chain.

use std::borrow::Cow;

use std::sync::Arc;

use crate::types::{CssElement, Side};

/// What JS set on one of the document's own elements (`document.documentElement` /
/// `document.body`): its id, classes and attributes, which selectors match, and its inline style.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PageElement {
    pub id: Option<String>,
    pub classes: Vec<String>,
    /// Attributes other than `class`, `id` and `style`, by lowercase name.
    pub attributes: Vec<(String, String)>,
    /// The inline style (camelCase keys, as an element's `style` prop).
    pub style: Vec<(String, crate::InlineValue)>,
}

/// The html and body elements as JS left them (nothing set: the plain synthetic ones).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Page {
    pub html: PageElement,
    pub body: PageElement,
}

thread_local! {
    /// The page of the resolver matching on this thread (`StyleResolver::with_page`): what a host
    /// element's ancestor chain reaches above its top node.
    static CURRENT_PAGE: std::cell::RefCell<Option<Arc<Page>>> = const { std::cell::RefCell::new(None) };
}

/// Runs `f` with `page` as the page host elements' ancestor chains reach.
pub(crate) fn with_page<T>(page: Option<Arc<Page>>, f: impl FnOnce() -> T) -> T {
    let before = CURRENT_PAGE.with(|c| std::mem::replace(&mut *c.borrow_mut(), page));
    let out = f();
    CURRENT_PAGE.with(|c| *c.borrow_mut() = before);
    out
}

fn current_page() -> Option<Arc<Page>> {
    CURRENT_PAGE.with(|c| c.borrow().clone())
}

/// A host element or one of the synthetic document elements (Swift `DocumentElement`), the
/// latter with the page JS set on html and body.
#[derive(Clone)]
pub(crate) enum El<E> {
    Host(E),
    Html(Option<Arc<Page>>),
    Body(Option<Arc<Page>>),
    Root(Option<Arc<Page>>),
}

impl<E: CssElement> El<E> {
    #[inline]
    pub fn tag(&self) -> &str {
        match self {
            El::Host(e) => e.tag(),
            El::Html(_) => "html",
            El::Body(_) => "body",
            El::Root(_) => "div",
        }
    }
    #[inline]
    pub fn is_html_element(&self) -> bool {
        match self {
            El::Host(e) => e.is_html_element(),
            El::Html(_) | El::Body(_) | El::Root(_) => true,
        }
    }
    #[inline]
    pub fn id(&self) -> Option<&str> {
        match self {
            El::Host(e) => e.id(),
            El::Root(_) => Some("root"),
            El::Html(p) => p.as_ref().and_then(|p| p.html.id.as_deref()),
            El::Body(p) => p.as_ref().and_then(|p| p.body.id.as_deref()),
        }
    }
    #[inline]
    pub fn classes(&self) -> &[String] {
        match self {
            El::Host(e) => e.classes(),
            El::Html(Some(p)) => &p.html.classes,
            El::Body(Some(p)) => &p.body.classes,
            _ => &[],
        }
    }
    #[inline]
    pub fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
        match self {
            El::Host(e) => e.attribute(name),
            El::Root(_) if name == "id" => Some(Cow::Borrowed("root")),
            El::Html(Some(p)) => page_attribute(&p.html, name),
            El::Body(Some(p)) => page_attribute(&p.body, name),
            _ => None,
        }
    }
    #[inline]
    pub fn parent(&self) -> Option<El<E>> {
        match self {
            El::Host(e) => Some(e.parent().map(El::Host).unwrap_or_else(|| El::Root(current_page()))),
            El::Root(p) => Some(El::Body(p.clone())),
            El::Body(p) => Some(El::Html(p.clone())),
            El::Html(_) => None,
        }
    }
    #[inline]
    pub fn previous_sibling(&self) -> Option<El<E>> {
        match self {
            El::Host(e) => e.previous_sibling().map(El::Host),
            _ => None,
        }
    }
    #[inline]
    pub fn next_sibling(&self) -> Option<El<E>> {
        match self {
            El::Host(e) => e.next_sibling().map(El::Host),
            _ => None,
        }
    }
    #[inline]
    fn host(&self) -> Option<&E> {
        match self {
            El::Host(e) => Some(e),
            _ => None,
        }
    }
    /// [`CssElement::siblings`]. The synthetic html / body / `div#root` chain has none.
    #[inline]
    pub fn siblings(&self, side: Side) -> impl Iterator<Item = El<E>> {
        self.host().into_iter().flat_map(move |e| e.siblings(side)).map(El::Host)
    }
    /// The element children. The synthetic html / body / `div#root` chain reports none: `:has()`
    /// on them is a lint error (`css-pseudo-never`), not a silent miss.
    #[inline]
    pub fn children(&self) -> impl Iterator<Item = El<E>> {
        self.host().into_iter().flat_map(|e| e.children()).map(El::Host)
    }
    /// Interaction state. The synthetic `html` / `body` / `div#root` chain is never
    /// hovered or active: native has no document element to report (a documented difference).
    #[inline]
    pub fn state(&self) -> crate::types::ElementState {
        match self {
            El::Host(e) => e.state(),
            _ => crate::types::ElementState::NONE,
        }
    }
    #[inline]
    pub fn container_query_size(&self, name: Option<&str>, asks_height: bool) -> Option<(f64, f64, bool)> {
        match self {
            El::Host(e) => e.container_query_size(name, asks_height),
            _ => None,
        }
    }
}

/// Element type for resolving only the synthetic document chain.
#[derive(Clone)]
pub(crate) enum NoElement {}

impl CssElement for NoElement {
    fn tag(&self) -> &str {
        match *self {}
    }
    fn id(&self) -> Option<&str> {
        match *self {}
    }
    fn classes(&self) -> &[String] {
        match *self {}
    }
    fn attribute(&self, _: &str) -> Option<Cow<'_, str>> {
        match *self {}
    }
    fn parent(&self) -> Option<Self> {
        match *self {}
    }
    fn previous_sibling(&self) -> Option<Self> {
        match *self {}
    }
    fn next_sibling(&self) -> Option<Self> {
        match *self {}
    }
    fn siblings(&self, _: Side) -> impl Iterator<Item = Self> {
        std::iter::empty()
    }
    fn children(&self) -> impl Iterator<Item = Self> {
        std::iter::empty()
    }
}

fn page_attribute<'a>(e: &'a PageElement, name: &str) -> Option<Cow<'a, str>> {
    match name {
        "id" => e.id.as_deref().map(Cow::Borrowed),
        "class" => (!e.classes.is_empty()).then(|| Cow::Owned(e.classes.join(" "))),
        _ => e.attributes.iter().find(|(k, _)| k == name).map(|(_, v)| Cow::Borrowed(v.as_str())),
    }
}
