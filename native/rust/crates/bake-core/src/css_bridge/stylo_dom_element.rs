//! `selectors::Element` and `style::dom::TElement` implementations for `DomNode`.

use std::borrow::Cow;
use std::ptr::NonNull;

use app_units::Au;
use bake_css::ElementState as BakeElementState;
use euclid::default::Size2D;
use selectors::attr::{AttrSelectorOperation, CaseSensitivity, NamespaceConstraint};
use selectors::bloom::BloomFilter;
use selectors::matching::{ElementSelectorFlags, MatchingContext};
use selectors::sink::Push;
use selectors::{Element as SelectorsElement, OpaqueElement};
use servo_arc::{Arc, ArcBorrow};
use style::applicable_declarations::ApplicableDeclarationBlock;
use style::context::SharedStyleContext;
use style::data::{ElementDataMut, ElementDataRef};
use style::dom::{LayoutIterator, TElement, TNode};
use style::properties::PropertyDeclarationBlock;
use style::selector_parser::{AttrValue, Lang, NonTSPseudoClass, PseudoElement, SelectorImpl};
use style::shared_lock::Locked;
use style::values::AtomIdent;
use style::values::computed::Display;
use style::{LocalName, Namespace};
use stylo_atoms::Atom as WeakAtom;
use stylo_dom::ElementState;

use super::stylo_dom::{DomChildrenIter, DomKind, DomNode, DomShadowRoot};
use crate::tags::Tag;

impl<'a> SelectorsElement for DomNode<'a> {
    type Impl = SelectorImpl;

    fn opaque(&self) -> OpaqueElement {
        let ptr = NonNull::new(self.kind.key() as *mut ()).expect("non-zero node key");
        OpaqueElement::from_ptr(ptr)
    }

    fn parent_element(&self) -> Option<Self> {
        self.parent_node().and_then(|n| n.as_element())
    }

    fn parent_node_is_shadow_root(&self) -> bool {
        false
    }

    fn containing_shadow_host(&self) -> Option<Self> {
        None
    }

    fn is_pseudo_element(&self) -> bool {
        false
    }

    fn prev_sibling_element(&self) -> Option<Self> {
        self.prev_sibling()
    }

    fn next_sibling_element(&self) -> Option<Self> {
        self.next_sibling()
    }

    fn first_element_child(&self) -> Option<Self> {
        self.first_child()
    }

    fn is_html_element_in_html_document(&self) -> bool {
        !self.is_svg_element()
    }

    fn has_local_name(&self, local_name: &web_atoms::LocalName) -> bool {
        let name: &str = local_name.as_ref();
        self.tag_str() == name
    }

    fn has_namespace(&self, ns: &web_atoms::Namespace) -> bool {
        self.namespace() == ns
    }

    fn is_same_type(&self, other: &Self) -> bool {
        self.tag_str() == other.tag_str() && self.is_svg_element() == other.is_svg_element()
    }

    fn attr_matches(
        &self,
        ns: &NamespaceConstraint<&Namespace>,
        local_name: &LocalName,
        operation: &AttrSelectorOperation<&style::selector_parser::AttrValue>,
    ) -> bool {
        let ns_ok = match ns {
            NamespaceConstraint::Any => true,
            NamespaceConstraint::Specific(u) => {
                let s: &str = u.0.as_ref();
                s.is_empty()
            }
        };
        if !ns_ok {
            return false;
        }
        let Some(val) = self.attr_value(local_name.0.as_ref()) else {
            return false;
        };
        match operation {
            AttrSelectorOperation::Exists => true,
            AttrSelectorOperation::WithValue { operator, case_sensitivity, value } => {
                operator.eval_str(val.as_ref(), value.as_ref(), *case_sensitivity)
            }
        }
    }

    fn match_non_ts_pseudo_class(
        &self,
        pc: &NonTSPseudoClass,
        _context: &mut MatchingContext<Self::Impl>,
    ) -> bool {
        match pc {
            NonTSPseudoClass::AnyLink | NonTSPseudoClass::Link => self.is_link(),
            NonTSPseudoClass::Visited => false,
            NonTSPseudoClass::Lang(lang) => self.match_element_lang(None, lang),
            NonTSPseudoClass::CustomState(_) | NonTSPseudoClass::MozTableBorderNonzero => false,
            _ => {
                let flag = pc.state_flag();
                !flag.is_empty() && self.state().intersects(flag)
            }
        }
    }

    fn match_pseudo_element(
        &self,
        _pe: &PseudoElement,
        _context: &mut MatchingContext<Self::Impl>,
    ) -> bool {
        false
    }

    fn apply_selector_flags(&self, flags: ElementSelectorFlags) {
        let self_flags = flags.for_self();
        if !self_flags.is_empty() {
            self.doc.add_selector_flags(self.kind.key(), self_flags);
        }
        let parent_flags = flags.for_parent();
        if !parent_flags.is_empty()
            && let Some(parent) = TNode::parent_element(self)
        {
            self.doc.add_selector_flags(parent.kind.key(), parent_flags);
        }
    }

    fn is_link(&self) -> bool {
        matches!(self.tag_str(), "a" | "area") && self.attr_value("href").is_some()
    }

    fn is_html_slot_element(&self) -> bool {
        self.tag_str() == "slot"
    }

    fn has_id(&self, id: &AtomIdent, case_sensitivity: CaseSensitivity) -> bool {
        let Some(mine) = self.attr_value("id") else {
            return false;
        };
        case_sensitivity.eq(mine.as_bytes(), id.0.as_bytes())
    }

    fn has_class(&self, name: &AtomIdent, case_sensitivity: CaseSensitivity) -> bool {
        let want = name.0.as_bytes();
        match self.kind {
            DomKind::Host(p) => unsafe {
                (*p).classes.iter().any(|c| case_sensitivity.eq(c.as_bytes(), want))
            },
            DomKind::Xml(p) => unsafe {
                (*p).classes.iter().any(|c| case_sensitivity.eq(c.as_bytes(), want))
            },
            _ => false,
        }
    }

    fn has_custom_state(&self, _name: &AtomIdent) -> bool {
        false
    }

    fn imported_part(&self, _name: &AtomIdent) -> Option<AtomIdent> {
        None
    }

    fn is_part(&self, _name: &AtomIdent) -> bool {
        false
    }

    fn is_empty(&self) -> bool {
        if self.first_child().is_some() {
            return false;
        }
        match self.kind {
            DomKind::Host(p) => unsafe { (*p).text.as_deref().is_none_or(str::is_empty) },
            _ => true,
        }
    }

    fn is_root(&self) -> bool {
        matches!(self.kind, DomKind::Html)
    }

    fn add_element_unique_hashes(&self, _filter: &mut BloomFilter) -> bool {
        false
    }
}

impl<'a> TElement for DomNode<'a> {
    type ConcreteNode = DomNode<'a>;
    type TraversalChildrenIterator = DomChildrenIter<'a>;

    fn as_node(&self) -> DomNode<'a> {
        *self
    }

    fn traversal_children(&self) -> LayoutIterator<Self::TraversalChildrenIterator> {
        LayoutIterator(DomChildrenIter(self.first_child()))
    }

    fn is_html_element(&self) -> bool {
        !self.is_svg_element()
    }

    fn is_mathml_element(&self) -> bool {
        false
    }

    fn is_svg_element(&self) -> bool {
        match self.kind {
            DomKind::Xml(_) => true,
            DomKind::Host(p) => unsafe { (*p).kind == Tag::Svg },
            _ => false,
        }
    }

    fn style_attribute(&self) -> Option<ArcBorrow<'_, Locked<PropertyDeclarationBlock>>> {
        None
    }

    fn animation_rule(
        &self,
        _: &SharedStyleContext,
    ) -> Option<Arc<Locked<PropertyDeclarationBlock>>> {
        None
    }

    fn transition_rule(
        &self,
        _: &SharedStyleContext,
    ) -> Option<Arc<Locked<PropertyDeclarationBlock>>> {
        None
    }

    fn state(&self) -> ElementState {
        let mut s = self.dir_state();
        if self.is_link() {
            s |= ElementState::UNVISITED;
        }
        if let DomKind::Host(p) = self.kind {
            let n = unsafe { &*p };
            let bs = n.element_state;
            if bs.contains(BakeElementState::HOVER) {
                s |= ElementState::HOVER;
            }
            if bs.contains(BakeElementState::ACTIVE) {
                s |= ElementState::ACTIVE;
            }
            if bs.contains(BakeElementState::FOCUS) {
                s |= ElementState::FOCUS;
            }
            if bs.contains(BakeElementState::FOCUS_VISIBLE) {
                s |= ElementState::FOCUSRING;
            }
            if bs.contains(BakeElementState::FOCUS_WITHIN) {
                s |= ElementState::FOCUS_WITHIN;
            }
            if bs.contains(BakeElementState::POPOVER_OPEN) {
                s |= ElementState::POPOVER_OPEN;
            }
            if bs.contains(BakeElementState::MODAL) {
                s |= ElementState::MODAL;
            }
            if n.get_attr("disabled").is_some() {
                s |= ElementState::DISABLED;
            } else if matches!(
                n.kind,
                Tag::Button | Tag::Input | Tag::TextInput | Tag::Textarea | Tag::Select | Tag::Switch
            ) {
                s |= ElementState::ENABLED;
            }
            if n.get_attr("checked").is_some()
                || n.get_attr("selected").is_some()
                || n.get_attr("aria-checked").is_some_and(|v| v.eq_ignore_ascii_case("true"))
            {
                s |= ElementState::CHECKED;
            }
            if n.get_attr("open").is_some() {
                s |= ElementState::OPEN;
            }
            if n.get_attr("readonly").is_some() {
                s |= ElementState::READONLY;
            }
            if n.get_attr("required").is_some() {
                s |= ElementState::REQUIRED;
            }
        }
        s
    }

    fn has_part_attr(&self) -> bool {
        false
    }

    fn exports_any_part(&self) -> bool {
        false
    }

    fn id(&self) -> Option<&WeakAtom> {
        match self.kind {
            DomKind::Root => Some(self.doc.intern_id("root")),
            DomKind::Host(p) => unsafe { (*p).id.as_deref() }.map(|id| self.doc.intern_id(id)),
            DomKind::Xml(p) => unsafe { (*p).id.as_deref() }.map(|id| self.doc.intern_id(id)),
            _ => None,
        }
    }

    fn each_class<F>(&self, mut callback: F)
    where
        F: FnMut(&AtomIdent),
    {
        match self.kind {
            DomKind::Host(p) => unsafe {
                for c in &(*p).classes {
                    callback(&AtomIdent::from(c.as_str()));
                }
            },
            DomKind::Xml(p) => unsafe {
                for c in &(*p).classes {
                    callback(&AtomIdent::from(c.as_str()));
                }
            },
            _ => {}
        }
    }

    fn each_custom_state<F>(&self, _callback: F)
    where
        F: FnMut(&AtomIdent),
    {
    }

    fn each_attr_name<F>(&self, mut callback: F)
    where
        F: FnMut(&LocalName),
    {
        match self.kind {
            DomKind::Root => callback(&LocalName::from("id")),
            DomKind::Host(p) => unsafe {
                let n = &*p;
                if n.id.is_some() {
                    callback(&LocalName::from("id"));
                }
                if !n.classes.is_empty() {
                    callback(&LocalName::from("class"));
                }
                for (k, _) in &n.attributes {
                    callback(&LocalName::from(k.as_str()));
                }
                if n.kind == Tag::Switch && n.get_attr("type").is_none() {
                    callback(&LocalName::from("type"));
                }
            },
            DomKind::Xml(p) => unsafe {
                let x = &*p;
                if x.id.is_some() {
                    callback(&LocalName::from("id"));
                }
                if !x.classes.is_empty() {
                    callback(&LocalName::from("class"));
                }
                for (k, _) in &x.attrs {
                    callback(&LocalName::from(k.as_str()));
                }
            },
            _ => {}
        }
    }

    fn has_dirty_descendants(&self) -> bool {
        false
    }
    fn has_snapshot(&self) -> bool {
        false
    }
    fn handled_snapshot(&self) -> bool {
        true
    }
    unsafe fn set_handled_snapshot(&self) {}
    unsafe fn set_dirty_descendants(&self) {}
    unsafe fn unset_dirty_descendants(&self) {}
    fn store_children_to_process(&self, _n: isize) {}
    fn did_process_child(&self) -> isize {
        0
    }

    unsafe fn ensure_data(&self) -> ElementDataMut<'_> {
        self.doc.ensure_element_data(self.kind.key())
    }
    unsafe fn clear_data(&self) {
        self.doc.clear_element_data(self.kind.key());
    }
    fn has_data(&self) -> bool {
        self.doc.has_element_data(self.kind.key())
    }
    fn borrow_data(&self) -> Option<ElementDataRef<'_>> {
        self.doc.borrow_element_data(self.kind.key())
    }
    fn mutate_data(&self) -> Option<ElementDataMut<'_>> {
        self.doc.mutate_element_data(self.kind.key())
    }

    fn skip_item_display_fixup(&self) -> bool {
        false
    }
    fn may_have_animations(&self) -> bool {
        false
    }
    fn set_may_have_animations(&self) {}
    fn has_animations(&self, _: &SharedStyleContext) -> bool {
        false
    }
    fn has_css_animations(&self, _: &SharedStyleContext, _: Option<PseudoElement>) -> bool {
        false
    }
    fn has_css_transitions(&self, _: &SharedStyleContext, _: Option<PseudoElement>) -> bool {
        false
    }
    fn shadow_root(&self) -> Option<DomShadowRoot<'a>> {
        None
    }
    fn containing_shadow(&self) -> Option<DomShadowRoot<'a>> {
        None
    }

    fn lang_attr(&self) -> Option<AttrValue> {
        self.attr_value("lang").map(|v| AttrValue::from(v.as_ref()))
    }

    fn match_element_lang(&self, override_lang: Option<Option<AttrValue>>, value: &Lang) -> bool {
        let lang = match override_lang {
            Some(l) => l.map(|v| v.as_ref().to_owned()),
            None => {
                let mut cur = Some(*self);
                let mut found = None;
                while let Some(el) = cur {
                    if let Some(v) = el.attr_value("lang") {
                        found = Some(v.into_owned());
                        break;
                    }
                    cur = TNode::parent_element(&el);
                }
                found
            }
        };
        lang.is_some_and(|l| {
            l.eq_ignore_ascii_case(value)
                || (l.len() > value.len()
                    && l.as_bytes()[value.len()] == b'-'
                    && l[..value.len()].eq_ignore_ascii_case(value))
        })
    }

    fn is_html_document_body_element(&self) -> bool {
        matches!(self.kind, DomKind::Body)
    }

    fn synthesize_presentational_hints_for_legacy_attributes<'b, V>(&self, _hints: &mut V)
    where
        V: Push<ApplicableDeclarationBlock<'b>>,
        Self: 'b,
    {
    }

    fn local_name(&self) -> &web_atoms::LocalName {
        self.doc.intern_local_name(self.tag_str())
    }

    fn namespace(&self) -> &web_atoms::Namespace {
        if self.is_svg_element() { self.doc.svg_ns() } else { self.doc.html_ns() }
    }

    fn query_container_size(&self, _display: &Display) -> Size2D<Option<Au>> {
        let DomKind::Host(p) = self.kind else {
            return Size2D::new(None, None);
        };
        let Some((w, h)) = (unsafe { (*p).container_size }) else {
            return Size2D::new(None, None);
        };
        let ctype = self
            .borrow_data()
            .and_then(|d| d.styles.get_primary().map(|s| *s.get_box().get_container_type()));
        let want_block = ctype
            .is_some_and(|ct| ct.intersects(style::values::specified::box_::ContainerType::SIZE));
        Size2D::new(
            Some(Au::from_f32_px(w)),
            if want_block { Some(Au::from_f32_px(h)) } else { None },
        )
    }

    fn has_selector_flags(&self, flags: ElementSelectorFlags) -> bool {
        self.doc.get_selector_flags(self.kind.key()).contains(flags)
    }

    fn relative_selector_search_direction(&self) -> ElementSelectorFlags {
        let flags = self.doc.get_selector_flags(self.kind.key());
        if flags.intersects(ElementSelectorFlags::RELATIVE_SELECTOR_SEARCH_DIRECTION_ANCESTOR_SIBLING) {
            ElementSelectorFlags::RELATIVE_SELECTOR_SEARCH_DIRECTION_ANCESTOR_SIBLING
        } else if flags.intersects(ElementSelectorFlags::RELATIVE_SELECTOR_SEARCH_DIRECTION_ANCESTOR) {
            ElementSelectorFlags::RELATIVE_SELECTOR_SEARCH_DIRECTION_ANCESTOR
        } else if flags.intersects(ElementSelectorFlags::RELATIVE_SELECTOR_SEARCH_DIRECTION_SIBLING) {
            ElementSelectorFlags::RELATIVE_SELECTOR_SEARCH_DIRECTION_SIBLING
        } else {
            ElementSelectorFlags::empty()
        }
    }

    fn get_attr(&self, attr: &LocalName, namespace: &Namespace) -> Option<String> {
        let ns_str: &str = namespace.0.as_ref();
        if !ns_str.is_empty() {
            return None;
        }
        let attr_str: &str = attr.0.as_ref();
        self.attr_value(attr_str).map(Cow::into_owned)
    }
}
