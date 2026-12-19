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

impl<H: NativeHostConfig> Doc<H> {
    /// Synchronize generated `::before`, `::after`, and anonymous-text children on `node`.
    /// Returns `true` if `node.children` changed (calling code should re-sync Taffy children).
    pub(super) unsafe fn sync_pseudos(
        &mut self,
        node: *mut Node,
        base_css: &CssComputed,
        cx: StyleContext,
    ) -> bool {
        if !can_host_pseudos(&*node) {
            return false;
        }
        let has_existing_generated = (*node).children.iter().any(|&c| (*c).is_generated());
        let wants_marker = base_css.display == CssDisplay::ListItem && base_css.list_style_type != "none";
        let has_ba_rules = self.css.has_pseudo_rules_for(PseudoElement::Before, cx)
            || self.css.has_pseudo_rules_for(PseudoElement::After, cx);
        if !wants_marker && !has_ba_rules && !has_existing_generated {
            return false;
        }

        let marker_spec = if wants_marker {
            let ordinal = super::list_marker::compute_list_item_ordinal(node);
            super::list_marker::format_list_marker(&base_css.list_style_type, ordinal)
                .map(|text| (super::list_marker::build_marker_css(base_css), text))
        } else {
            None
        };

        let resolve_slot = |pe: PseudoElement| -> Option<(Arc<CssComputed>, String)> {
            let cs = self.css.resolve_pseudo_style(node, pe, base_css, cx)?;
            if cs.display == CssDisplay::None {
                return None;
            }
            let items = cs.c1.content.as_deref()?;
            let text = eval_pseudo_content(items, &*node);
            Some((cs, text))
        };

        let before_spec = if has_ba_rules { resolve_slot(PseudoElement::Before) } else { None };
        let after_spec = if has_ba_rules { resolve_slot(PseudoElement::After) } else { None };
        let has_marker = marker_spec.is_some();
        let has_before = before_spec.is_some();
        let has_after = after_spec.is_some();

        let mut children_changed = false;

        // 0. Sync list ::marker at index 0.
        children_changed |= self.sync_one_pseudo(node, GeneratedKind::Marker, marker_spec, Some(0));

        // 1. Sync ::before right after ::marker (index 0 or 1).
        let before_pos = usize::from(has_marker);
        children_changed |= self.sync_one_pseudo(node, GeneratedKind::Before, before_spec, Some(before_pos));

        // 2. Sync ::after at the end.
        children_changed |= self.sync_one_pseudo(node, GeneratedKind::After, after_spec, None);

        // 3. If the host element was a folded text leaf (`node.text` with no real DOM children),
        //    wrap its own text in an inline `GeneratedKind::AnonymousText` child between `::before`
        //    and `::after` so the element lays out all runs cleanly.
        let has_dom_children = (*node).children.iter().any(|&c| !(*c).is_generated());
        let needs_anon = (has_marker || has_before || has_after)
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
                let insert_at = usize::from(has_marker) + usize::from(has_before);
                let insert_at = insert_at.min((*node).children.len());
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
        target_index: Option<usize>,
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
                    let want_pos = match target_index {
                        Some(idx) => idx.min((*parent).children.len().saturating_sub(1)),
                        None => (*parent).children.len().saturating_sub(1),
                    };
                    if pos != want_pos {
                        (*parent).children.remove(pos);
                        let clamped = want_pos.min((*parent).children.len());
                        (*parent).children.insert(clamped, ptr);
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
                    match target_index {
                        Some(idx) => {
                            let clamped = idx.min((*parent).children.len());
                            (*parent).children.insert(clamped, ptr);
                        }
                        None => (*parent).children.push(ptr),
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
