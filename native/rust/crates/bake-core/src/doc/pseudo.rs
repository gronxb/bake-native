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

fn can_host_pseudos(n: &Node) -> bool {
    !n.is_generated()
        && !n.is_root
        && !n.removed
        && !matches!(
            n.kind,
            Tag::Img
                | Tag::Image
                | Tag::Input
                | Tag::Textarea
                | Tag::Select
                | Tag::Svg
                | Tag::Canvas
                | Tag::Video
                | Tag::Br
                | Tag::NativeHeader
                | Tag::NativeTabBar
                | Tag::SwiftUi
                | Tag::Chart
                | Tag::Custom
        )
}

impl Doc {
    /// Synchronize generated `::before`, `::after`, and anonymous-text children on `node`.
    /// Returns `true` if `node.children` changed (calling code should re-sync Taffy children).
    pub(super) unsafe fn sync_pseudos(
        &mut self,
        node: *mut Node,
        base_css: &CssComputed,
        use_modal: bool,
    ) -> bool {
        if !can_host_pseudos(&*node) {
            return false;
        }
        let has_existing_generated = (*node).children.iter().any(|&c| (*c).is_generated());
        if !self.css.has_pseudo_rules(use_modal) && !has_existing_generated {
            return false;
        }

        let resolve_slot = |pe: PseudoElement| -> Option<(Arc<CssComputed>, String)> {
            let cs = self.css.resolve_pseudo_style(node, pe, base_css, use_modal)?;
            if cs.display == CssDisplay::None {
                return None;
            }
            let items = cs.c1.content.as_deref()?;
            let text = eval_pseudo_content(items, &*node);
            Some((cs, text))
        };

        let before_spec = resolve_slot(PseudoElement::Before);
        let after_spec = resolve_slot(PseudoElement::After);
        let has_before = before_spec.is_some();
        let has_after = after_spec.is_some();

        let mut children_changed = false;

        // 1. Sync ::before at index 0.
        children_changed |= self.sync_one_pseudo(node, GeneratedKind::Before, before_spec, true);

        // 2. Sync ::after at the end.
        children_changed |= self.sync_one_pseudo(node, GeneratedKind::After, after_spec, false);

        // 3. If the host element was a folded text leaf (`node.text` with no real DOM children),
        //    wrap its own text in an inline `GeneratedKind::AnonymousText` child between `::before`
        //    and `::after` so the element lays out all runs as an `InlineRole::Paragraph`.
        let has_dom_children = (*node).children.iter().any(|&c| !(*c).is_generated());
        let needs_anon = (has_before || has_after)
            && !has_dom_children
            && (*node).text.as_deref().is_some_and(|s| !s.is_empty());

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
                let insert_at = if (*node)
                    .children
                    .first()
                    .is_some_and(|&c| (*c).generated == Some(GeneratedKind::Before))
                {
                    1
                } else {
                    0
                };
                (*node).children.insert(insert_at, anon);
                children_changed = true;
            }
        } else if let Some(pos) = existing_anon {
            let anon = (*node).children.remove(pos);
            self.detach_view(anon);
            self.detach_subtree(anon);
            children_changed = true;
        }

        if children_changed {
            (*node).dirty |= DIRTY_CHILDREN | DIRTY_LAYOUT;
            self.layout_state.invalidate();
        }
        children_changed
    }

    unsafe fn sync_one_pseudo(
        &mut self,
        parent: *mut Node,
        kind: GeneratedKind,
        spec: Option<(Arc<CssComputed>, String)>,
        at_start: bool,
    ) -> bool {
        let existing_pos = (*parent)
            .children
            .iter()
            .position(|&c| (*c).generated == Some(kind));

        match spec {
            Some((css_arc, text)) => {
                let want_tag = if text.is_empty() { Tag::Div } else { Tag::Span };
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
                    // Ensure ::before stays first and ::after stays last.
                    let want_pos = if at_start { 0 } else { (*parent).children.len() - 1 };
                    if pos != want_pos {
                        (*parent).children.remove(pos);
                        if at_start {
                            (*parent).children.insert(0, ptr);
                        } else {
                            (*parent).children.push(ptr);
                        }
                        self.detach_view(ptr);
                        return true;
                    }
                    false
                } else {
                    let ptr = self.create_baked_node(want_tag);
                    (*ptr).generated = Some(kind);
                    (*ptr).parent = parent;
                    (*ptr).pending_pseudo_css = Some(css_arc);
                    (*ptr).text = want_text;
                    (*ptr).dirty |= DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT;
                    if at_start {
                        (*parent).children.insert(0, ptr);
                    } else {
                        (*parent).children.push(ptr);
                    }
                    true
                }
            }
            None => {
                if let Some(pos) = existing_pos {
                    let ptr = (*parent).children.remove(pos);
                    self.detach_view(ptr);
                    self.detach_subtree(ptr);
                    true
                } else {
                    false
                }
            }
        }
    }
}
