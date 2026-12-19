//! Zero-copy Stylo DOM adapter (`DomDoc`, `DomNode`, `TDocument`, `TNode`, `TShadowRoot`)
//! over `bake-core`'s mutable `Node` tree, mirroring `bake-css`'s synthetic
//! `<html><body><div id="root">` document chain. Element matching traits live in `stylo_dom_element.rs`.

use std::borrow::Cow;
use std::cell::{Cell, RefCell, UnsafeCell};
use std::collections::HashMap;
use std::fmt;
use std::hash::{Hash, Hasher};

use selectors::matching::{ElementSelectorFlags, QuirksMode};
use servo_arc::Arc;
use style::data::{ElementDataMut, ElementDataRef, ElementDataWrapper};
use style::dom::{NodeInfo, OpaqueNode, TDocument, TNode, TShadowRoot};
use style::properties::ComputedValues;
use style::shared_lock::SharedRwLock;
use style::stylist::CascadeData;
use stylo_atoms::Atom as WeakAtom;
use stylo_dom::ElementState;

use crate::node::Node;
use crate::tags::Tag;

/// Lightweight XML element descriptor for resolving inline `<svg>` descendant styles via Stylo.
pub(crate) struct XmlElem {
    pub(crate) tag: String,
    pub(crate) id: Option<String>,
    pub(crate) classes: Vec<String>,
    pub(crate) attrs: Vec<(String, String)>,
    pub(crate) parent: Option<DomKind>,
    pub(crate) first_child: Option<*const XmlElem>,
    pub(crate) last_child: Option<*const XmlElem>,
    pub(crate) prev_sibling: Option<*const XmlElem>,
    pub(crate) next_sibling: Option<*const XmlElem>,
}

/// Identity of a node in the Stylo DOM tree.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum DomKind {
    Document,
    Html,
    Body,
    Root,
    Host(*const Node),
    Xml(*const XmlElem),
}

impl DomKind {
    #[inline]
    pub(crate) fn key(self) -> usize {
        match self {
            Self::Document => 1,
            Self::Html => 2,
            Self::Body => 3,
            Self::Root => 4,
            Self::Host(p) => p as usize,
            Self::Xml(p) => (p as usize) | 1,
        }
    }
}

/// Document-wide side tables owned by `StyloResolver`: lock, `:has()` selector flags,
/// cached Stylo `ElementDataWrapper`s (so `@container` queries and parent style inheritance
/// see each ancestor's `ComputedValues`), and pinned atom caches for zero-copy trait getters.
pub(crate) struct DomDoc {
    pub(crate) shared_lock: SharedRwLock,
    pub(crate) host_root: Cell<*const Node>,
    selector_flags: RefCell<HashMap<usize, ElementSelectorFlags>>,
    element_data: UnsafeCell<HashMap<usize, Box<ElementDataWrapper>>>,
    local_names: UnsafeCell<HashMap<String, Box<web_atoms::LocalName>>>,
    id_atoms: UnsafeCell<HashMap<String, Box<stylo_atoms::Atom>>>,
    html_ns: web_atoms::Namespace,
    svg_ns: web_atoms::Namespace,
}

impl DomDoc {
    pub(crate) fn new(shared_lock: SharedRwLock) -> Self {
        Self {
            shared_lock,
            host_root: Cell::new(std::ptr::null()),
            selector_flags: RefCell::new(HashMap::new()),
            element_data: UnsafeCell::new(HashMap::new()),
            local_names: UnsafeCell::new(HashMap::new()),
            id_atoms: UnsafeCell::new(HashMap::new()),
            html_ns: web_atoms::ns!(html),
            svg_ns: web_atoms::ns!(svg),
        }
    }

    pub(crate) fn node(&self, kind: DomKind) -> DomNode<'_> {
        DomNode { doc: self, kind }
    }

    #[inline]
    pub(crate) fn html_ns(&self) -> &web_atoms::Namespace {
        &self.html_ns
    }

    #[inline]
    pub(crate) fn svg_ns(&self) -> &web_atoms::Namespace {
        &self.svg_ns
    }

    pub(crate) fn add_selector_flags(&self, key: usize, flags: ElementSelectorFlags) {
        let mut map = self.selector_flags.borrow_mut();
        *map.entry(key).or_insert_with(ElementSelectorFlags::empty) |= flags;
    }

    pub(crate) fn get_selector_flags(&self, key: usize) -> ElementSelectorFlags {
        self.selector_flags
            .borrow()
            .get(&key)
            .copied()
            .unwrap_or_else(ElementSelectorFlags::empty)
    }

    /// Store or update the cached Stylo `ComputedValues` for `kind` so descendants
    /// (inheritance, custom properties, `@container` queries) can read it.
    pub(crate) fn store_primary_style(&self, kind: DomKind, cv: Arc<ComputedValues>) {
        let map = unsafe { &mut *self.element_data.get() };
        let wrapper = map
            .entry(kind.key())
            .or_insert_with(|| Box::new(ElementDataWrapper::default()));
        let mut data = wrapper.borrow_mut();
        data.styles.primary = Some(cv);
    }

    /// Look up the cached Stylo `ComputedValues` for `kind`, if previously resolved.
    pub(crate) fn get_primary_style(&self, kind: DomKind) -> Option<Arc<ComputedValues>> {
        let map = unsafe { &*self.element_data.get() };
        let wrapper = map.get(&kind.key())?;
        wrapper.borrow().styles.get_primary().cloned()
    }

    pub(crate) fn intern_local_name(&self, tag: &str) -> &web_atoms::LocalName {
        let map = unsafe { &mut *self.local_names.get() };
        if let Some(atom) = map.get(tag) {
            return unsafe { &*(atom.as_ref() as *const web_atoms::LocalName) };
        }
        let boxed = Box::new(web_atoms::LocalName::from(tag));
        let ptr: *const web_atoms::LocalName = boxed.as_ref();
        map.insert(tag.to_owned(), boxed);
        unsafe { &*ptr }
    }

    pub(crate) fn intern_id(&self, id: &str) -> &WeakAtom {
        let map = unsafe { &mut *self.id_atoms.get() };
        if let Some(atom) = map.get(id) {
            return unsafe { &*(atom.as_ref() as *const stylo_atoms::Atom) };
        }
        let boxed = Box::new(stylo_atoms::Atom::from(id));
        let ptr: *const stylo_atoms::Atom = boxed.as_ref();
        map.insert(id.to_owned(), boxed);
        unsafe { &*ptr }
    }

    pub(crate) fn borrow_element_data(&self, key: usize) -> Option<ElementDataRef<'_>> {
        let map = unsafe { &*self.element_data.get() };
        let wrapper = map.get(&key)?;
        let ptr: *const ElementDataWrapper = wrapper.as_ref();
        Some(unsafe { (*ptr).borrow() })
    }

    pub(crate) fn mutate_element_data(&self, key: usize) -> Option<ElementDataMut<'_>> {
        let map = unsafe { &*self.element_data.get() };
        let wrapper = map.get(&key)?;
        let ptr: *const ElementDataWrapper = wrapper.as_ref();
        Some(unsafe { (*ptr).borrow_mut() })
    }

    pub(crate) fn ensure_element_data(&self, key: usize) -> ElementDataMut<'_> {
        let map = unsafe { &mut *self.element_data.get() };
        let wrapper = map
            .entry(key)
            .or_insert_with(|| Box::new(ElementDataWrapper::default()));
        let ptr: *const ElementDataWrapper = wrapper.as_ref();
        unsafe { (*ptr).borrow_mut() }
    }

    pub(crate) fn has_element_data(&self, key: usize) -> bool {
        let map = unsafe { &*self.element_data.get() };
        map.contains_key(&key)
    }

    pub(crate) fn clear_element_data(&self, key: usize) {
        let map = unsafe { &mut *self.element_data.get() };
        map.remove(&key);
    }

    #[allow(dead_code)]
    pub(crate) fn clear_host_cache(&self) {
        let map = unsafe { &mut *self.element_data.get() };
        map.retain(|&k, _| k <= 4);
        self.selector_flags.borrow_mut().clear();
    }
}

/// Zero-copy `Copy` node/element handle passed into Stylo.
#[derive(Clone, Copy)]
pub(crate) struct DomNode<'a> {
    pub(crate) doc: &'a DomDoc,
    pub(crate) kind: DomKind,
}

impl<'a> PartialEq for DomNode<'a> {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.kind == other.kind
    }
}
impl<'a> Eq for DomNode<'a> {}

impl<'a> Hash for DomNode<'a> {
    #[inline]
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.kind.key().hash(state);
    }
}

impl<'a> fmt::Debug for DomNode<'a> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "DomNode({:?})", self.kind)
    }
}

/// Uninhabited shadow root placeholder (BakeNative does not expose Shadow DOM to Stylo).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct DomShadowRoot<'a>(std::marker::PhantomData<&'a DomDoc>);

impl<'a> TShadowRoot for DomShadowRoot<'a> {
    type ConcreteNode = DomNode<'a>;
    fn as_node(&self) -> DomNode<'a> {
        unreachable!("no shadow roots")
    }
    fn host(&self) -> DomNode<'a> {
        unreachable!("no shadow roots")
    }
    fn style_data<'b>(&self) -> Option<&'b CascadeData>
    where
        Self: 'b,
    {
        None
    }
}

impl<'a> DomNode<'a> {
    pub(crate) fn tag_str(&self) -> &str {
        match self.kind {
            DomKind::Document => "#document",
            DomKind::Html => "html",
            DomKind::Body => "body",
            DomKind::Root => "div",
            DomKind::Host(p) => unsafe {
                let n = &*p;
                if n.kind == Tag::Text && n.get_attr("data-bake-text").is_some() {
                    "#text"
                } else {
                    n.kind.css_tag_name()
                }
            },
            DomKind::Xml(p) => unsafe { (*p).tag.as_str() },
        }
    }

    pub(crate) fn attr_value(&self, name: &str) -> Option<Cow<'_, str>> {
        match self.kind {
            DomKind::Document | DomKind::Html | DomKind::Body => None,
            DomKind::Root => {
                if name.eq_ignore_ascii_case("id") {
                    Some(Cow::Borrowed("root"))
                } else {
                    None
                }
            }
            DomKind::Host(p) => unsafe {
                let n = &*p;
                if name.eq_ignore_ascii_case("id") {
                    return n.id.as_deref().map(Cow::Borrowed);
                }
                if name.eq_ignore_ascii_case("class") {
                    if n.classes.is_empty() {
                        return None;
                    }
                    return Some(Cow::Owned(n.classes.join(" ")));
                }
                match n.get_attr(name) {
                    Some(v) => Some(Cow::Borrowed(v)),
                    None if n.kind == Tag::Switch && name.eq_ignore_ascii_case("type") => {
                        Some(Cow::Borrowed("checkbox"))
                    }
                    None => None,
                }
            },
            DomKind::Xml(p) => unsafe {
                let x = &*p;
                if name.eq_ignore_ascii_case("id") {
                    return x.id.as_deref().map(Cow::Borrowed);
                }
                if name.eq_ignore_ascii_case("class") {
                    if x.classes.is_empty() {
                        return None;
                    }
                    return Some(Cow::Owned(x.classes.join(" ")));
                }
                x.attrs
                    .iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(name))
                    .map(|(_, v)| Cow::Borrowed(v.as_str()))
            },
        }
    }

    fn host_children_slice(&self) -> Option<&[*mut Node]> {
        match self.kind {
            DomKind::Root => {
                let r = self.doc.host_root.get();
                if r.is_null() { None } else { Some(unsafe { &(*r).children }) }
            }
            DomKind::Host(p) => Some(unsafe { &(*p).children }),
            _ => None,
        }
    }

    pub(crate) fn dir_state(&self) -> ElementState {
        let mut cur = Some(*self);
        while let Some(el) = cur {
            if let Some(dir) = el.attr_value("dir") {
                if dir.eq_ignore_ascii_case("rtl") {
                    return ElementState::RTL | ElementState::HAS_DIR_ATTR | ElementState::HAS_DIR_ATTR_RTL;
                }
                if dir.eq_ignore_ascii_case("ltr") {
                    return ElementState::LTR | ElementState::HAS_DIR_ATTR | ElementState::HAS_DIR_ATTR_LTR;
                }
            }
            cur = TNode::parent_element(&el);
        }
        ElementState::LTR
    }
}

impl<'a> NodeInfo for DomNode<'a> {
    #[inline]
    fn is_element(&self) -> bool {
        !matches!(self.kind, DomKind::Document)
    }

    #[inline]
    fn is_text_node(&self) -> bool {
        false
    }
}

impl<'a> TDocument for DomNode<'a> {
    type ConcreteNode = DomNode<'a>;

    fn as_node(&self) -> DomNode<'a> {
        self.doc.node(DomKind::Document)
    }

    fn is_html_document(&self) -> bool {
        true
    }

    fn quirks_mode(&self) -> QuirksMode {
        QuirksMode::NoQuirks
    }

    fn shared_lock(&self) -> &SharedRwLock {
        &self.doc.shared_lock
    }
}

impl<'a> TNode for DomNode<'a> {
    type ConcreteElement = DomNode<'a>;
    type ConcreteDocument = DomNode<'a>;
    type ConcreteShadowRoot = DomShadowRoot<'a>;

    fn parent_node(&self) -> Option<Self> {
        match self.kind {
            DomKind::Document => None,
            DomKind::Html => Some(self.doc.node(DomKind::Document)),
            DomKind::Body => Some(self.doc.node(DomKind::Html)),
            DomKind::Root => Some(self.doc.node(DomKind::Body)),
            DomKind::Host(p) => unsafe {
                let parent = (*p).parent;
                if parent.is_null() || (*parent).is_root {
                    if !parent.is_null() && (*parent).is_root {
                        self.doc.host_root.set(parent);
                    }
                    Some(self.doc.node(DomKind::Root))
                } else {
                    Some(self.doc.node(DomKind::Host(parent)))
                }
            },
            DomKind::Xml(p) => unsafe { (*p).parent.map(|k| self.doc.node(k)) },
        }
    }

    fn first_child(&self) -> Option<Self> {
        match self.kind {
            DomKind::Document => Some(self.doc.node(DomKind::Html)),
            DomKind::Html => Some(self.doc.node(DomKind::Body)),
            DomKind::Body => Some(self.doc.node(DomKind::Root)),
            DomKind::Root | DomKind::Host(_) => {
                let kids = self.host_children_slice()?;
                kids.iter()
                    .copied()
                    .find(|&c| unsafe { !(*c).is_generated() })
                    .map(|c| self.doc.node(DomKind::Host(c)))
            }
            DomKind::Xml(p) => unsafe { (*p).first_child.map(|c| self.doc.node(DomKind::Xml(c))) },
        }
    }

    fn last_child(&self) -> Option<Self> {
        match self.kind {
            DomKind::Document => Some(self.doc.node(DomKind::Html)),
            DomKind::Html => Some(self.doc.node(DomKind::Body)),
            DomKind::Body => Some(self.doc.node(DomKind::Root)),
            DomKind::Root | DomKind::Host(_) => {
                let kids = self.host_children_slice()?;
                kids.iter()
                    .rev()
                    .copied()
                    .find(|&c| unsafe { !(*c).is_generated() })
                    .map(|c| self.doc.node(DomKind::Host(c)))
            }
            DomKind::Xml(p) => unsafe { (*p).last_child.map(|c| self.doc.node(DomKind::Xml(c))) },
        }
    }

    fn prev_sibling(&self) -> Option<Self> {
        match self.kind {
            DomKind::Document | DomKind::Html | DomKind::Body | DomKind::Root => None,
            DomKind::Host(p) => unsafe {
                let parent = (*p).parent;
                if parent.is_null() {
                    return None;
                }
                let kids = &(*parent).children;
                let pos = kids.iter().position(|&c| c as *const Node == p)?;
                kids[..pos]
                    .iter()
                    .rev()
                    .copied()
                    .find(|&c| !(*c).is_generated())
                    .map(|c| self.doc.node(DomKind::Host(c)))
            },
            DomKind::Xml(p) => unsafe { (*p).prev_sibling.map(|c| self.doc.node(DomKind::Xml(c))) },
        }
    }

    fn next_sibling(&self) -> Option<Self> {
        match self.kind {
            DomKind::Document | DomKind::Html | DomKind::Body | DomKind::Root => None,
            DomKind::Host(p) => unsafe {
                let parent = (*p).parent;
                if parent.is_null() {
                    return None;
                }
                let kids = &(*parent).children;
                let pos = kids.iter().position(|&c| c as *const Node == p)?;
                kids[pos + 1..]
                    .iter()
                    .copied()
                    .find(|&c| !(*c).is_generated())
                    .map(|c| self.doc.node(DomKind::Host(c)))
            },
            DomKind::Xml(p) => unsafe { (*p).next_sibling.map(|c| self.doc.node(DomKind::Xml(c))) },
        }
    }

    fn owner_doc(&self) -> DomNode<'a> {
        self.doc.node(DomKind::Document)
    }

    fn is_in_document(&self) -> bool {
        true
    }

    fn traversal_parent(&self) -> Option<DomNode<'a>> {
        TNode::parent_element(self)
    }

    fn opaque(&self) -> OpaqueNode {
        OpaqueNode(self.kind.key())
    }

    fn debug_id(self) -> usize {
        self.kind.key()
    }

    fn as_element(&self) -> Option<DomNode<'a>> {
        if self.is_element() { Some(*self) } else { None }
    }

    fn as_document(&self) -> Option<DomNode<'a>> {
        if matches!(self.kind, DomKind::Document) { Some(*self) } else { None }
    }

    fn as_shadow_root(&self) -> Option<DomShadowRoot<'a>> {
        None
    }
}

pub(crate) struct DomChildrenIter<'a>(pub(crate) Option<DomNode<'a>>);

impl<'a> Iterator for DomChildrenIter<'a> {
    type Item = DomNode<'a>;
    fn next(&mut self) -> Option<Self::Item> {
        let cur = self.0.take()?;
        self.0 = cur.next_sibling();
        Some(cur)
    }
}
