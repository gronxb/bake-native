//! Zero-copy `CssElement` adapter wrapping a raw `*const Node` pointer.

use std::borrow::Cow;

use bake_css::{CssElement, ElementState, Side};

use crate::node::Node;
use crate::tags::Tag;

#[cfg(test)]
thread_local! {
    /// How often a child list was read, one for each entry.
    pub(super) static READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// An entry of a child list. The matcher reads each one through here, so that a test can count.
#[inline]
fn read(child: &*mut Node) -> *mut Node {
    #[cfg(test)]
    READS.set(READS.get() + 1);
    *child
}

/// The nodes that selectors see: no generated boxes and no strings.
fn elements(nodes: impl Iterator<Item = *mut Node>) -> impl Iterator<Item = NodeCssHandle> {
    nodes.filter(|&c| unsafe { (*c).is_sibling() }).map(|c| NodeCssHandle(c))
}

/// Cheap, zero-copy `CssElement` handle wrapping a `*const Node` pointer.
#[derive(Clone, Copy)]
pub struct NodeCssHandle(pub *const Node);

impl CssElement for NodeCssHandle {
    fn tag(&self) -> &str {
        unsafe {
            let n = &*self.0;
            if n.kind == Tag::Text && n.get_attr("data-bake-text").is_some() {
                "#text"
            } else if n.is_custom(crate::custom_view::CUSTOM_TYPE_HEADER) {
                "bake-header"
            } else if n.is_custom(crate::custom_view::CUSTOM_TYPE_TABBAR) {
                "bake-tabbar"
            } else {
                n.kind.css_tag_name()
            }
        }
    }

    fn is_html_element(&self) -> bool {
        unsafe { (*self.0).kind != Tag::Svg }
    }

    fn id(&self) -> Option<&str> {
        unsafe { (*self.0).id.as_deref() }
    }

    fn classes(&self) -> &[String] {
        unsafe { &(*self.0).classes }
    }

    fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
        unsafe {
            let n = &*self.0;
            if n.kind == Tag::Svg {
                if name == "id" {
                    return n.id.as_deref().map(Cow::Borrowed);
                }
                if name == "class" {
                    if n.classes.is_empty() {
                        return None;
                    }
                    return Some(Cow::Owned(n.classes.join(" ")));
                }
                return n.get_attr_exact(name).map(Cow::Borrowed);
            }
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
                // A Switch is the web's `<input type="checkbox" role="switch">`: without its own
                // `type` / `role` it matches switch rules, not a text field's or bare checkbox's.
                None if n.kind == Tag::Switch && name.eq_ignore_ascii_case("type") => {
                    Some(Cow::Borrowed("checkbox"))
                }
                // The mark that controls.css draws a switch for, whatever its role.
                None if n.kind == Tag::Switch && name.eq_ignore_ascii_case("data-bake-switch") => {
                    Some(Cow::Borrowed(""))
                }
                None if n.kind == Tag::Switch
                    && name.eq_ignore_ascii_case("role")
                    && n.a11y.role_override.is_none() =>
                {
                    Some(Cow::Borrowed("switch"))
                }
                None if n.kind == Tag::Slider && name.eq_ignore_ascii_case("type") => {
                    Some(Cow::Borrowed("range"))
                }
                None => None,
            }
        }
    }

    fn parent(&self) -> Option<Self> {
        unsafe {
            let p = (*self.0).parent;
            if p.is_null() || (*p).is_root {
                None
            } else {
                Some(NodeCssHandle(p))
            }
        }
    }

    fn siblings(&self, side: Side) -> impl Iterator<Item = Self> {
        let own = self.0;
        let list: &[*mut Node] = unsafe { (*own).parent.as_ref() }.map_or(&[], |parent| &parent.children);
        elements(side.from_outside(list.iter()).map(read).take_while(move |&c| !std::ptr::eq(c, own)))
    }

    fn children(&self) -> impl Iterator<Item = Self> {
        elements(unsafe { &(*self.0).children }.iter().map(read))
    }

    fn previous_sibling(&self) -> Option<Self> {
        unsafe {
            let p = (*self.0).parent;
            if p.is_null() {
                return None;
            }
            let kids = &(*p).children;
            let pos = kids.iter().position(|c| read(c) as *const Node == self.0)?;
            elements(kids[..pos].iter().rev().map(read)).next()
        }
    }

    fn next_sibling(&self) -> Option<Self> {
        unsafe {
            let p = (*self.0).parent;
            if p.is_null() {
                return None;
            }
            let kids = &(*p).children;
            let pos = kids.iter().position(|c| read(c) as *const Node == self.0)?;
            elements(kids[pos + 1..].iter().map(read)).next()
        }
    }

    fn state(&self) -> ElementState {
        unsafe { (*self.0).element_state }
    }

    fn container_query_size(&self, name: Option<&str>, asks_height: bool) -> Option<(f64, f64, bool)> {
        unsafe {
            let mut cur = (*self.0).parent;
            while !cur.is_null() {
                if let Some(css) = (*cur).css_computed.as_deref() {
                    let ct = css.c1.container_type;
                    if ct != bake_css::CssContainerType::Normal {
                        let name_ok = match name {
                            None => true,
                            Some(want) => css.c1.container_name.iter().any(|n| n == want),
                        };
                        // One that contains its width alone is no container for a question about heights.
                        if name_ok && (!asks_height || ct == bake_css::CssContainerType::Size) {
                            return (*cur).container_size.map(|(w, h)| {
                                (w as f64, h as f64, ct == bake_css::CssContainerType::Size)
                            });
                        }
                    }
                }
                cur = (*cur).parent;
            }
            None
        }
    }
}
