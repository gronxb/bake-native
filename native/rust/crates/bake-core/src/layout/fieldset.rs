//! `<fieldset>` / `<legend>` splitting into border box + legend + anonymous content box.

use taffy::prelude::{Display, Position, Style};

use super::style_map::split_styles;
use super::{LayoutNodeId, TaffyLayout};

/// A `<fieldset>` laid out as Chromium does (LayoutNG's fieldset algorithm): with a rendered
/// legend (its first in-flow `<legend>` child), its border box holds two boxes in a column: the
/// legend, shrunk to fit and placed by its inline margins (its block-start margin is ignored), at
/// the top; then an anonymous content box with the fieldset's `display`, flex, grid and gap
/// properties and the other children, starting `padding-top` below the legend's margin box and
/// filling a fixed height. The fieldset keeps its size, padding, border and margins, so its box
/// sizing is unchanged. Without a rendered legend the fieldset is laid out as written.
///
/// Limit: the legend starts at the top of the border box, which is where Chromium puts it when
/// its margin box is at least as tall as the top border. A fieldset that paints a box under a
/// rendered legend (Chromium centers the legend on its top border and paints the box from the
/// legend's middle) is not supported and fails closed ([`crate::doc::Doc::unsupported_reason`]).
pub(super) struct Fieldset {
    pub(super) content: LayoutNodeId,
    /// The fieldset's own style and children, as the document gives them.
    pub(super) style: Style,
    pub(super) children: Vec<LayoutNodeId>,
    /// The rendered legend applied by the last [`TaffyLayout::prepare`].
    pub(super) legend: Option<LayoutNodeId>,
    pub(super) stale: bool,
}

impl TaffyLayout {
    /// The fieldset whose children include `id`, if any (the document's parent of `id`).
    pub(super) fn fieldset_of(&self, id: LayoutNodeId) -> Option<LayoutNodeId> {
        let ptr = *self.tree.get_node_context(id)?;
        if ptr.is_null() {
            return None;
        }
        // SAFETY: a live node's parent is live or null.
        let parent = unsafe { (*ptr).parent };
        if parent.is_null() {
            return None;
        }
        let lid = unsafe { (*parent).layout_id };
        self.fieldsets.contains_key(&lid).then_some(lid)
    }

    /// Splits every fieldset whose style, children or legend changed (see [`Fieldset`]), then
    /// reconciles anonymous inline-run wrappers for mixed block containers.
    pub(super) fn prepare(&mut self) {
        let stale: Vec<LayoutNodeId> =
            self.fieldsets.iter().filter(|(_, f)| f.stale).map(|(&id, _)| id).collect();
        for id in stale {
            self.split_fieldset(id);
        }
        self.reconcile_block_runs();
    }

    fn split_fieldset(&mut self, id: LayoutNodeId) {
        let Some(f) = self.fieldsets.get_mut(&id) else { return };
        let content = f.content;
        f.stale = false;
        let lays_out_children =
            matches!(f.style.display, Display::Flex | Display::Block | Display::Grid);
        let legends = &self.legends;
        let legend = lays_out_children
            .then(|| {
                f.children.iter().copied().find(|c| {
                    legends.get(c).is_some_and(|s| {
                        s.display != Display::None
                            && !matches!(s.position, Position::Absolute | Position::Fixed)
                    })
                })
            })
            .flatten();
        let (style, old) = (f.style.clone(), f.legend);
        let children = f.children.clone();
        f.legend = legend;
        self.clear_block_runs(id);
        self.clear_block_runs(content);
        if let Some(old) = old.filter(|&o| Some(o) != legend) {
            if let Some(own) = self.legends.get(&old) {
                let _ = self.tree.set_style(old, own.clone());
            }
        }
        let _ = self.tree.set_children(content, &[]);
        let Some(legend) = legend else {
            let _ = self.tree.set_style(id, style);
            let _ = self.tree.set_children(id, &children);
            self.mark_runs_stale(id);
            return;
        };
        let own_legend = self.legends[&legend].clone();
        let (outer, inner, legend_style) = split_styles(style, own_legend);
        let rest: Vec<LayoutNodeId> = children.into_iter().filter(|&c| c != legend).collect();
        let _ = self.tree.set_style(id, outer);
        let _ = self.tree.set_style(content, inner);
        let _ = self.tree.set_style(legend, legend_style);
        let _ = self.tree.set_children(content, &rest);
        let _ = self.tree.set_children(id, &[legend, content]);
        self.mark_runs_stale(content);
    }
}
