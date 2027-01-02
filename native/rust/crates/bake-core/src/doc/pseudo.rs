use std::sync::Arc;

use bake_css::{ContentItem, CssDisplay, PseudoElement};

use super::*;
use crate::node::GeneratedKind;

/// Evaluate a CSS `content` list (`"text"`, `attr(name)`) against the originating element.
pub(crate) fn eval_pseudo_content(items: &[ContentItem], host: &Node) -> String {
    let mut out = String::new();
    for item in items {
        match item {
            ContentItem::Text(s) => out.push_str(s),
            ContentItem::Attr(name) => {
                if name.eq_ignore_ascii_case("id") {
                    if let Some(id) = host.id.as_deref() {
                        out.push_str(id);
                    }
                } else if name.eq_ignore_ascii_case("class") {
                    if !host.classes.is_empty() {
                        out.push_str(&host.classes.join(" "));
                    }
                } else if let Some(val) = host.get_attr(name) {
                    out.push_str(val);
                }
            }
        }
    }
    out
}

impl Node {
    /// The text that stands in this element itself. Between `::before` and `::after` an anonymous child has it.
    pub(crate) unsafe fn text_outside_children(&self) -> Option<&str> {
        let anonymous = |&c: &*mut Node| (*c).generated == Some(GeneratedKind::AnonymousText);
        self.text.as_deref().filter(|_| !self.children.iter().any(anonymous))
    }
}

impl DocCore {
    /// Generated boxes participate in layout and painting, but never selector traversal.
    pub(super) unsafe fn sync_pseudos(
        &mut self,
        node: *mut Node,
        base: Option<&CssComputed>,
        cx: StyleContext,
    ) {
        let n = &*node;
        if n.is_generated() || is_text_run(n) || !matches!(n.kind, Tag::View | Tag::Text | Tag::ScrollView) {
            return;
        }
        let has_rules = self.css.has_pseudo_rules_for(PseudoElement::Before, cx)
            || self.css.has_pseudo_rules_for(PseudoElement::After, cx);
        if !has_rules && !n.children.first().is_some_and(|&c| (*c).is_generated())
            && !n.children.last().is_some_and(|&c| (*c).is_generated())
        {
            return;
        }
        let resolve = |pe| {
            let css = self.css.resolve_pseudo_style(node, pe, base?, cx)?;
            if css.display == CssDisplay::None {
                return None;
            }
            let text = eval_pseudo_content(css.c1.content.as_deref()?, n);
            Some((css, text))
        };
        let before = resolve(PseudoElement::Before);
        let after = resolve(PseudoElement::After);
        let has_before = before.is_some();
        let needs_anon = (has_before || after.is_some())
            && n.text.as_deref().is_some_and(|s| !s.is_empty())
            && n.children.iter().all(|&c| (*c).is_generated());
        let mut children_changed = self.sync_one_pseudo(node, GeneratedKind::Before, before, Some(0));
        children_changed |= self.sync_one_pseudo(node, GeneratedKind::After, after, None);

        let existing_anon = (*node)
            .children
            .iter()
            .position(|&c| (*c).generated == Some(GeneratedKind::AnonymousText));

        if needs_anon {
            let want_text = (*node).text.clone();
            if let Some(pos) = existing_anon {
                let anon = (&(*node).children)[pos];
                if (*anon).text != want_text {
                    (*anon).text = want_text;
                    (*anon).dirty |= DIRTY_TEXT | DIRTY_LAYOUT;
                    self.layout.mark_dirty((*anon).layout_id);
                    self.layout_state.invalidate();
                }
            } else {
                let anon = self.create_baked_node(Tag::Text);
                (*anon).generated = Some(GeneratedKind::AnonymousText);
                (*anon).parent = node;
                (*anon).text = want_text;
                let insert_at = usize::from(has_before);
                let insert_at = insert_at.min((*node).children.len());
                (*node).children.insert(insert_at, anon);
                children_changed = true;
            }
        } else if let Some(pos) = existing_anon {
            inline_text::forget_in_texts(node, Some((&(*node).children)[pos]), std::ptr::null_mut());
            let anon = (*node).children.remove(pos);
            self.retired_pseudos.push(anon);
            children_changed = true;
        }

        if children_changed {
            (*node).dirty |= DIRTY_CHILDREN | DIRTY_LAYOUT;
            self.layout_state.invalidate();
        }
    }

    /// `pseudo` comes, goes, or has other words: the names it is a part of are asked again. One without words is a box
    /// that can put a space into a name. A new element has renamed what is around it when it came.
    unsafe fn rename_by_pseudo(&mut self, pseudo: *const Node) {
        let element = (*pseudo).parent;
        if (*element).applied.frame.is_some() {
            (*element).dirty |= DIRTY_A11Y;
            self.rename_outer_once(pseudo);
        }
    }

    unsafe fn sync_one_pseudo(
        &mut self,
        parent: *mut Node,
        kind: GeneratedKind,
        spec: Option<(Arc<CssComputed>, String)>,
        target_index: Option<usize>,
    ) -> bool {
        let existing_pos = (*parent)
            .children
            .iter()
            .position(|&c| (*c).generated == Some(kind));

        match spec {
            Some((css_arc, text)) => {
                let want_tag = if text.is_empty() { Tag::View } else { Tag::Text };
                let want_text = if text.is_empty() { None } else { Some(text.into_boxed_str()) };
                if let Some(pos) = existing_pos {
                    let ptr = (&(*parent).children)[pos];
                    let style_differs = (*ptr)
                        .pending_pseudo_css
                        .as_deref()
                        .or((*ptr).css_computed.as_deref())
                        != Some(&*css_arc);
                    let tag_differs = (*ptr).kind != want_tag;
                    let text_differs = (*ptr).text != want_text;
                    if style_differs || tag_differs || text_differs {
                        (*ptr).kind = want_tag;
                        (*ptr).pending_pseudo_css = Some(css_arc);
                        (*ptr).text = want_text;
                        (*ptr).dirty |= DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT;
                        self.layout.mark_dirty((*ptr).layout_id);
                        self.layout_state.invalidate();
                    }
                    if tag_differs || text_differs {
                        self.rename_by_pseudo(ptr);
                    }
                    false
                } else {
                    let ptr = self.create_baked_node(want_tag);
                    (*ptr).generated = Some(kind);
                    (*ptr).parent = parent;
                    (*ptr).pending_pseudo_css = Some(css_arc);
                    (*ptr).text = want_text;
                    (*ptr).dirty |= DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT;
                    match target_index {
                        Some(idx) => {
                            let clamped = idx.min((*parent).children.len());
                            (*parent).children.insert(clamped, ptr);
                        }
                        None => (*parent).children.push(ptr),
                    }
                    self.rename_by_pseudo(ptr);
                    true
                }
            }
            None => {
                if let Some(pos) = existing_pos {
                    inline_text::forget_in_texts(parent, Some((&(*parent).children)[pos]), std::ptr::null_mut());
                    let ptr = (*parent).children.remove(pos);
                    self.retired_pseudos.push(ptr);
                    self.page_box_changed(ptr, page_background::Change::Generated);
                    self.rename_by_pseudo(ptr);
                    true
                } else {
                    false
                }
            }
        }
    }
}
