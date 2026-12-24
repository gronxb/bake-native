//! When a page's look ([`crate::page_appearance`]) may have changed: one number per document, so
//! that a host asks again only then, and a commit that changes text or a list costs it one read.
//!
//! The search for a page's background marks the nodes it reads. Whoever changes something on a
//! marked node, at the place that handles the change already, raises the number; nobody walks the
//! tree for it. When in doubt it is raised: that costs one search, a missed change a wrong answer.
use super::page_appearance::{node_scheme, node_surface};
use super::*;
use crate::page_appearance::{FillRange, Opacity, Surface};
use bake_css::ColorScheme;
use std::cell::Cell;

/// The search read this node's own background, scheme or whether it shows.
pub(super) const READ: u8 = 1;
/// It looked for a box that fills the page among this node's children.
pub(super) const CHILDREN: u8 = 1 << 1;
/// It was asked about this node, so its size decides which boxes fill it.
pub(super) const PAGE: u8 = 1 << 2;

pub(super) fn mark(node: *const Node, bits: u8) {
    // SAFETY: the search only passes live nodes of its document.
    let search = unsafe { &(*node).page_search };
    search.set(search.get() | bits);
}

/// What changed. Only the tests tell them apart: each one is needed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Signal {
    /// The stylesheets, the system's mode, the viewport or another input of every style.
    Document,
    /// A marked box restyled to another background, `color-scheme` or opacity, or was hidden or shown.
    Style,
    /// An inline background, which can skip the restyle.
    InlineBackground,
    /// An opacity from a `ViewRef`, which skips the restyle and the commit.
    DirectOpacity,
    /// A transition or animation painted a marked box.
    Motion,
    /// The first frame of an animation, painted before its first tick.
    InitialPaint,
    /// A box next to a page's background got a frame that may fill the page, or no longer does.
    Frame,
    /// A page got another size.
    PageSize,
    Moved,
    Removed,
    OwnScreen,
    /// A box went into or left the top layer.
    Overlay,
}

#[derive(Default)]
pub(super) struct PageLookVersion {
    version: Cell<u64>,
    /// The pages searched since the number last rose. The older answers are no longer used.
    fills: Cell<Option<FillRange>>,
    #[cfg(test)]
    muted: Cell<Option<Signal>>,
}

impl PageLookVersion {
    pub(super) fn searched_page(&self, size: (f32, f32)) {
        self.fills.set(FillRange::with(self.fills.get(), size));
    }

    fn raise(&self, _signal: Signal) {
        #[cfg(test)]
        if self.muted.get() == Some(_signal) {
            return;
        }
        self.version.set(self.version.get().wrapping_add(1));
        self.fills.set(None);
    }
}

/// What the search reads on one node besides its frame. How the scheme around it is passed on
/// shows with one and without one.
#[derive(PartialEq)]
pub(super) struct Facts(Surface, Option<ColorScheme>, Option<ColorScheme>, bool, Opacity);

impl DocCore {
    /// The number to compare with the one kept next to an answer of [`Self::page_look`]: while
    /// it stays, so does the answer. The pointer is valid as long as the document.
    pub fn page_look_version(&self) -> *const u64 {
        self.page_look.version.as_ptr()
    }

    /// Something about every node may have changed.
    pub(super) fn page_looks_changed(&self) {
        self.page_look.raise(Signal::Document);
    }

    pub(super) unsafe fn page_look_touched(&self, node: *const Node, signal: Signal) {
        if (*node).page_search.get() != 0 {
            self.page_look.raise(signal);
        }
    }

    /// The facts of a node before a change, for [`Self::page_facts_changed`]. None: nobody read them.
    pub(super) unsafe fn page_facts(&self, node: *const Node) -> Option<Facts> {
        ((*node).page_search.get() & READ != 0).then(|| {
            Facts(
                node_surface(node),
                node_scheme(node, None),
                node_scheme(node, Some(ColorScheme::Light)),
                (*node).computed.is_hidden(),
                Opacity::of((*node).computed.opacity),
            )
        })
    }

    pub(super) unsafe fn page_facts_changed(&self, node: *const Node, before: Option<Facts>, signal: Signal) {
        if before.is_some() && before != self.page_facts(node) {
            self.page_look.raise(signal);
        }
    }

    /// A direct write takes `node` to `opacity`. A fade raises the number only where the answer can
    /// change, not on each of its frames.
    pub(super) unsafe fn page_look_faded(&self, node: *const Node, opacity: f32) {
        if (*node).page_search.get() & READ != 0
            && Opacity::of((*node).computed.opacity) != Opacity::of(opacity)
        {
            self.page_look.raise(Signal::DirectOpacity);
        }
    }

    /// `child` goes to another place in the tree or among its siblings, where the first box that
    /// paints wins.
    pub(super) unsafe fn page_look_moved(&self, child: *const Node) {
        let (top, size) = (*child).laid;
        let may_fill = self.page_look.fills.get().is_some_and(|range| range.seen(top, size).is_some());
        if may_fill || (*child).page_search.get() != 0 {
            self.page_look.raise(Signal::Moved);
        }
    }

    /// Layout gave `node` this top and size.
    pub(super) unsafe fn page_look_laid(&self, node: *mut Node, top: f32, size: (f32, f32)) {
        let old = std::mem::replace(&mut (*node).laid, (top, size));
        if old == (top, size) {
            return;
        }
        if (*node).page_search.get() & PAGE != 0 && old.1 != size {
            self.page_look.raise(Signal::PageSize);
        }
        let parent = (*node).parent;
        if !parent.is_null()
            && (*parent).page_search.get() & CHILDREN != 0
            && let Some(range) = self.page_look.fills.get()
            && range.seen(old.0, old.1) != range.seen(top, size)
        {
            self.page_look.raise(Signal::Frame);
        }
    }
}

#[cfg(test)]
#[path = "page_look_tests.rs"]
mod tests;
