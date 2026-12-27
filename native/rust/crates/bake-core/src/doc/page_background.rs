//! The colour of a page: the root's own, else that of the first box that fills the page. An app often
//! paints its page on a wrapper, and a host paints what is around the page (the window, its bars) alike.
use super::*;
use crate::tags::{VIEW_KIND_MODAL, VIEW_KIND_VIEW};
use std::cell::Cell;

/// How many boxes inside each other are looked at.
const MAX_LEVELS: u8 = 3;

/// Whether a box is the background of a page of this size rather than a card in it. `top`: how far below
/// the top of the page the box begins.
pub(crate) fn fills_page(top: f32, size: (f32, f32), page: (f32, f32)) -> bool {
    page.0 > 0. && page.1 > 0. && top <= 16. && size.0 >= page.0 * 0.9 && size.1 >= page.1 * 0.75
}

/// The alpha from which a colour counts as the one of the page.
fn covers(argb: u32) -> bool {
    argb >> 24 > 128
}

/// What can change the answer. Only the tests tell them apart: each one is needed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Change {
    Frame,
    Paint,
    DirectColor,
    /// A box got another kind of view.
    Kind,
    /// A box has another place in the tree. One that was taken out cannot come back: `detach_subtree` marks it as
    /// removed, and `insert_node` refuses it. So a box that a commit has seen returns only by a move.
    Moved,
    Removed,
    Cleared,
    /// A `::before` or `::after` is gone.
    Generated,
    /// A layer opened or closed.
    Layer,
    Viewport,
}

#[derive(Default)]
pub(super) struct PageBackground {
    changes: u32,
    /// The last answer, with the number of changes it was found at. A cell: a host may ask while it reads the document.
    known: Cell<Option<(u32, Option<u32>)>>,
    #[cfg(test)]
    muted: Option<Change>,
    #[cfg(test)]
    walks: Cell<u32>,
}

impl DocCore {
    pub(super) fn page_background_changed(&mut self, _by: Change) {
        #[cfg(test)]
        if self.page_background.muted == Some(_by) {
            return;
        }
        self.page_background.changes = self.page_background.changes.wrapping_add(1);
    }

    /// As [`Self::page_background_changed`], for a change of one box. A text or an image never gives the colour,
    /// so a text that grows with each commit costs no search.
    pub(super) unsafe fn page_box_changed(&mut self, node: *const Node, by: Change) {
        if !matches!((*node).applied.view_kind, Some(VIEW_KIND_TEXT | VIEW_KIND_IMAGE)) {
            self.page_background_changed(by);
        }
    }

    /// Grows when [`Self::page_background_of`] may have another answer. Each caller keeps the number next to
    /// its answer and compares.
    ///
    /// Two changes do not raise it: an opacity that a `ViewRef` writes (it is seen with the next change of a
    /// box), and the colour of `html` and `body` ([`Self::root_bg_argb`], which costs no search).
    pub fn page_background_changes(&self) -> u32 {
        self.page_background.changes
    }

    /// The colour of the first box in `page` that fills it, in the order of the document, as the last commit
    /// sent it. A box gives its `background-color`, also when a gradient or an image lies over it.
    ///
    /// `None` = no box fills the page with a colour that this rule takes.
    ///
    /// Limits: which box is painted on top does not count. A custom view that places its children itself, and a
    /// page that the host shows on a screen of its own, are searched where they are in the document.
    ///
    /// # Safety
    /// `page` is a live node of this document.
    pub unsafe fn page_background_of(&self, page: *const Node) -> Option<u32> {
        let size = if (*page).is_root {
            (self.viewport_w, self.viewport_h)
        } else {
            let frame = (*page).applied.snapped_frame?;
            (frame.w, frame.h)
        };
        self.first_filling_box(page, 0., size, MAX_LEVELS)
    }

    unsafe fn first_filling_box(&self, parent: *const Node, top: f32, page: (f32, f32), levels: u8) -> Option<u32> {
        if levels == 0 {
            return None;
        }
        // A wrapper covers what the page paints itself, and `#root` covers `body`.
        let parent = &*parent;
        let (own, children) = parent.children.split_at(page_boxes(parent));
        for &child in children.iter().chain(own.iter().rev()) {
            let applied = &(*child).applied;
            let (Some(frame), Some(visual), Some(kind)) = (applied.snapped_frame, applied.visual, applied.view_kind)
            else {
                continue;
            };
            let top = top + frame.y;
            if !fills_page(top, (frame.w, frame.h), page) || visual.opacity <= 0.01 || self.overlays.in_window(child) {
                continue;
            }
            if matches!(kind, VIEW_KIND_VIEW | VIEW_KIND_SCROLL | VIEW_KIND_LIST | VIEW_KIND_MODAL)
                && covers(visual.bg_argb)
            {
                return Some(visual.bg_argb);
            }
            // Not in a list: the colour would follow the rows that scroll by.
            if matches!(kind, VIEW_KIND_VIEW | VIEW_KIND_SCROLL | VIEW_KIND_MODAL | VIEW_KIND_CUSTOM)
                && let Some(inner) = self.first_filling_box(child, top, page, levels - 1)
            {
                return Some(inner);
            }
        }
        None
    }

    /// A host can lay out its viewport before a bundle arrives. Leave the host's own
    /// background visible until the document has content, a stylesheet or root paint.
    pub unsafe fn page_background_if_present(&self) -> Option<u32> {
        // Android loads app.css and mounts an unbaked first screen in the same UI
        // turn. A page can style just html or body without ever adding a child.
        if (*self.root).children.is_empty() && self.css.is_empty() && self.root_bg_argb() == 0 {
            return None;
        }
        let color = self.page_background_argb();
        // A positive CSS alpha can round to zero in ARGB. A transparent pixel
        // shows the canvas, even for hosts that reserve zero for an absent page.
        Some(if color >> 24 == 0 { self.css.canvas_color_argb() } else { color })
    }

    /// What the host paints behind and around the page (ARGB). The root's own colour, or that of `html` or `body`,
    /// goes first, a box that fills the page next, then a root that shows only a little, and last the canvas.
    pub unsafe fn page_background_argb(&self) -> u32 {
        let root = self.root_bg_argb();
        if covers(root) {
            return root;
        }
        let changes = self.page_background.changes;
        let found = match self.page_background.known.get() {
            Some((at, found)) if at == changes => found,
            _ => {
                #[cfg(test)]
                {
                    self.page_background.walks.set(self.page_background.walks.get() + 1);
                }
                let found = self.page_background_of(self.root);
                self.page_background.known.set(Some((changes, found)));
                found
            }
        };
        found.unwrap_or_else(|| self.canvas_argb())
    }
}

#[cfg(test)]
#[path = "page_background_tests.rs"]
mod tests;
