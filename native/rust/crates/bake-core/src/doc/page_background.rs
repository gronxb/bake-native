//! The colour of a page: the first box that fills it, else html's or body's. An app often paints its page on a
//! wrapper, and a host paints what is around the page (the window, its bars) alike.
//!
//! The answer is one opaque colour or none. A partly clear colour, a gradient, an image and an opacity below 1 say
//! nothing: what is seen there is no colour that a host could paint, so the next box behind answers, and the canvas
//! at the end.
//!
//! A host keeps an answer until one number per document changes ([`DocCore::page_background_changes`]). Whoever
//! gives the host's view another frame or paint raises it, and only where an answer can depend on it: a commit that
//! changes a text or the rows of a list costs a comparison. When in doubt it is raised: that costs one search, a
//! missed change a wrong colour.
use super::*;
use crate::page_appearance::{FillRange, PagePaint, fills_page, opaque};
use crate::tags::{VIEW_KIND_MODAL, VIEW_KIND_VIEW};
use std::cell::Cell;

/// How many boxes inside each other are looked at.
const MAX_LEVELS: u8 = 3;

/// What can change the answer. Only the tests tell them apart: each one is needed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Change {
    /// The stylesheets, the system's mode or another input of every style: html, body and the canvas.
    Document,
    Viewport,
    Frame,
    Paint,
    DirectColor,
    /// An opacity that a `ViewRef` writes past the commit.
    DirectOpacity,
    /// A box got another kind of view.
    Kind,
    /// A box has another place in the tree. One that was taken out cannot come back: `detach_subtree` marks it as
    /// removed, and `insert_node` refuses it. So a box that a commit has seen returns only by a move.
    Moved,
    Removed,
    Cleared,
    /// A `::before` or `::after` is gone.
    Generated,
    /// A layer went to the window or came back.
    Layer,
    /// The host shows a page on a screen of its own.
    OwnScreen,
}

#[derive(Default)]
pub(super) struct PageBackground {
    changes: Cell<u64>,
    /// The sizes of the pages searched since the number last rose. The older answers are no longer used.
    fills: Cell<Option<FillRange>>,
    /// The root's last answer, with the number it was found at. A cell: a host may ask while it reads the document.
    known: Cell<Option<(u64, Option<u32>)>>,
    #[cfg(test)]
    muted: Option<Change>,
    #[cfg(test)]
    walks: Cell<u32>,
}

fn paint_of(node: &Node, bg_argb: u32, opacity: f32) -> PagePaint {
    let picture = node.computed.gradient.is_active()
        || node.css_computed.as_deref().is_some_and(|css| css.bg.background_image.is_some());
    let paints = node.is_root
        || matches!(
            node.applied.view_kind,
            Some(VIEW_KIND_VIEW | VIEW_KIND_SCROLL | VIEW_KIND_LIST | VIEW_KIND_MODAL | VIEW_KIND_TEXT)
        );
    let argb = if paints && !picture { opaque(bg_argb).unwrap_or(0) } else { 0 };
    PagePaint { argb, faded: opacity < 1. }
}

/// Whether the search looks into this box. Not into a list: the colour would follow the rows that scroll by.
fn is_searched(node: &Node) -> bool {
    matches!(
        node.applied.view_kind,
        Some(VIEW_KIND_VIEW | VIEW_KIND_SCROLL | VIEW_KIND_MODAL | VIEW_KIND_CUSTOM)
    )
}

impl DocCore {
    pub(super) fn page_background_changed(&self, _by: Change) {
        #[cfg(test)]
        if self.page_background.muted == Some(_by) {
            return;
        }
        let state = &self.page_background;
        state.changes.set(state.changes.get().wrapping_add(1));
        state.fills.set(None);
    }

    /// As [`Self::page_background_changed`], for a change of one box: only when an answer can depend on it.
    pub(super) unsafe fn page_box_changed(&self, node: *const Node, by: Change) {
        if (*node).page_asked.get() || self.may_fill((*node).applied.snapped_frame).is_some() {
            self.page_background_changed(by);
        }
    }

    /// The host's view of `node` got the frame that is in `applied` now.
    pub(super) unsafe fn page_frame_changed(&self, node: *const Node, old: Option<Frame>) {
        let n = &*node;
        let new = n.applied.snapped_frame;
        let resized = n.page_asked.get() && old.map(|f| (f.w, f.h)) != new.map(|f| (f.w, f.h));
        if resized || (is_searched(n) || n.applied.page.argb != 0) && self.may_fill(old) != self.may_fill(new) {
            self.page_background_changed(Change::Frame);
        }
    }

    /// The host's view of `node` got this background and opacity.
    pub(super) unsafe fn page_painted(&self, node: *mut Node, bg_argb: u32, opacity: f32, by: Change) {
        let paint = paint_of(&*node, bg_argb, opacity);
        if std::mem::replace(&mut (*node).applied.page, paint) != paint {
            self.page_box_changed(node, by);
        }
    }

    /// What of a frame can matter for the pages somebody asked about.
    fn may_fill(&self, frame: Option<Frame>) -> Option<(f32, (f32, f32))> {
        let frame = frame?;
        self.page_background.fills.get()?.seen(frame.y, (frame.w, frame.h))
    }

    /// Changes when an answer of [`Self::page_color`], [`Self::page_look`] or [`Self::page_background_argb`] may
    /// have. Each caller keeps the number next to its answer and compares.
    pub fn page_background_changes(&self) -> u64 {
        self.page_background.changes.get()
    }

    /// The number of [`Self::page_background_changes`] in place, valid as long as the document.
    pub fn page_background_changes_ptr(&self) -> *const u64 {
        self.page_background.changes.as_ptr()
    }

    /// The colour of the first box in `page` that fills it, in the order of the document, as the last commit
    /// sent it. A box inside another one goes before it.
    ///
    /// `None` = no box fills the page with an opaque colour.
    ///
    /// Limits: which box is painted on top does not count, so of two opaque boxes on top of each other the lower
    /// one can answer. A custom view that places its children itself is searched where they are in the document.
    ///
    /// # Safety
    /// `page` is a live node of this document.
    pub unsafe fn page_background_of(&self, page: *const Node) -> Option<u32> {
        (*page).page_asked.set(true);
        let size = if (*page).is_root {
            (self.viewport_w, self.viewport_h)
        } else {
            let frame = (*page).applied.snapped_frame?;
            (frame.w, frame.h)
        };
        let fills = &self.page_background.fills;
        fills.set(FillRange::with(fills.get(), size));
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
            let node = &*child;
            let Some(frame) = node.applied.snapped_frame else { continue };
            let top = top + frame.y;
            if !fills_page(top, (frame.w, frame.h), page)
                || node.applied.page.faded
                || node.on_own_screen
                || self.overlays.in_window(child)
            {
                continue;
            }
            let inner = if is_searched(node) { self.first_filling_box(child, top, page, levels - 1) } else { None };
            if let Some(argb) = inner.or(opaque(node.applied.page.argb)) {
                return Some(argb);
            }
        }
        None
    }

    /// The opaque colour (ARGB) that paints `page`: that of the first box in it that fills it, else its own, else
    /// that of the boxes around it, else that of html or body. Null stands for the document root.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn page_color(&self, page: *const Node) -> Option<u32> {
        if !page.is_null() && page != self.root.cast_const() {
            return self.find_page_color(page);
        }
        let state = &self.page_background;
        let changes = state.changes.get();
        if let Some((at, color)) = state.known.get()
            && at == changes
        {
            return color;
        }
        #[cfg(test)]
        state.walks.set(state.walks.get() + 1);
        let color = self.find_page_color(self.root);
        state.known.set(Some((changes, color)));
        color
    }

    unsafe fn find_page_color(&self, page: *const Node) -> Option<u32> {
        let mut color = if page.is_null() { None } else { self.page_background_of(page) };
        let mut node = page;
        while !node.is_null() {
            (*node).page_asked.set(true);
            let paint = (*node).applied.page;
            color = if paint.faded { None } else { color.or(opaque(paint.argb)) };
            node = (*node).parent;
        }
        color.or_else(|| opaque(self.css.root_background_argb()))
    }

    /// A host can lay out its viewport before a bundle arrives. Leave the host's own
    /// background visible until the document has content, a stylesheet or root paint.
    pub unsafe fn page_background_if_present(&self) -> Option<u32> {
        // Android loads app.css and mounts an unbaked first screen in the same UI
        // turn. A page can style just html or body without ever adding a child.
        let absent = (*self.root).children.is_empty() && self.css.is_empty() && self.root_bg_argb() == 0;
        (!absent).then(|| self.page_background_argb())
    }

    /// What the host paints behind and around the page (ARGB, opaque): its colour, else the canvas.
    pub unsafe fn page_background_argb(&self) -> u32 {
        self.page_color(self.root).unwrap_or_else(|| self.css.canvas_color_argb())
    }
}

#[cfg(test)]
#[path = "page_background_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "page_background_changes_tests.rs"]
mod changes_tests;
