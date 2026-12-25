//! How many lines the painters really drew for each text, for the parity layout dump. The desktop
//! painters break plain text again while painting, so the core's own count does not show what is on
//! screen. Only a build with the `layout-dump` feature (the parity host) records anything: without it
//! `DrawnText` has no fields, and every method is empty.

#[cfg(any(test, feature = "layout-dump"))]
use std::collections::HashMap;

use std::cell::RefCell;

use crate::images::SvgImageCache;

/// Why the scene or a painter left a node, and everything in it, out.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotDrawn {
    /// It has no visible part inside what its ancestors clip.
    Clipped,
    Hidden,
    Transparent,
    /// Its content box is too small to hold text.
    NoBox,
}

impl NotDrawn {
    #[cfg(any(test, feature = "layout-dump"))]
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Clipped => "clipped",
            Self::Hidden => "hidden",
            Self::Transparent => "transparent",
            Self::NoBox => "no box",
        }
    }
}

#[cfg(any(test, feature = "layout-dump"))]
#[derive(Clone, Debug, Default)]
struct Drawn {
    /// One count per painter that broke the text into lines: on screen, and behind a backdrop blur.
    lines: Vec<u32>,
    from_core: bool,
    left_out: Option<NotDrawn>,
}

/// Keyed by the node's address, as the paint records are.
#[derive(Clone, Debug, Default)]
pub struct DrawnText {
    #[cfg(any(test, feature = "layout-dump"))]
    nodes: HashMap<usize, Drawn>,
}

#[cfg(any(test, feature = "layout-dump"))]
impl DrawnText {
    pub(crate) fn clear(&mut self) {
        self.nodes.clear();
    }

    /// A painter broke the text itself and drew `count` lines; 0 when the box has no room for text.
    pub(crate) fn lines(&mut self, node: usize, count: u32) {
        if count == 0 {
            self.left_out(node, NotDrawn::NoBox);
        } else {
            self.nodes.entry(node).or_default().lines.push(count);
        }
    }

    /// The text was drawn from the lines the core laid out.
    pub(crate) fn from_core(&mut self, node: usize) {
        self.nodes.entry(node).or_default().from_core = true;
    }

    pub(crate) fn left_out(&mut self, node: usize, why: NotDrawn) {
        self.nodes.entry(node).or_default().left_out = Some(why);
    }

    pub(crate) fn add(&mut self, other: &Self) {
        for (&node, more) in &other.nodes {
            let drawn = self.nodes.entry(node).or_default();
            drawn.lines.extend_from_slice(&more.lines);
            drawn.from_core |= more.from_core;
            drawn.left_out = drawn.left_out.or(more.left_out);
        }
    }

    /// The lines of each text that a painter broke itself, one count per painter. For `tests/blurred_text.rs`.
    #[doc(hidden)]
    pub fn counts(&self) -> Vec<Vec<u32>> {
        self.nodes.values().filter(|d| !d.lines.is_empty()).map(|d| d.lines.clone()).collect()
    }

    pub(crate) fn is_drawn(&self, node: usize) -> bool {
        self.nodes.get(&node).is_some_and(|d| d.from_core || !d.lines.is_empty())
    }

    pub(crate) fn is_from_core(&self, node: usize) -> bool {
        self.nodes.get(&node).is_some_and(|d| d.from_core)
    }

    /// The lines drawn. Where the painters disagree, a count that is not the core's `laid_out`.
    pub(crate) fn drawn_lines(&self, node: usize, laid_out: Option<u64>) -> Option<u32> {
        let lines = &self.nodes.get(&node)?.lines;
        lines.iter().find(|&&n| Some(u64::from(n)) != laid_out).or(lines.first()).copied()
    }

    /// Why this node was left out. A node that was drawn after all (a sheet, by its own layer) was not.
    pub(crate) fn why_left_out(&self, node: usize) -> Option<NotDrawn> {
        if self.is_drawn(node) { None } else { self.nodes.get(&node)?.left_out }
    }
}

/// A build without the feature carries no record: this fails to compile if one gets in.
#[cfg(not(any(test, feature = "layout-dump")))]
const _: () = assert!(std::mem::size_of::<DrawnText>() == 0);

#[cfg(not(any(test, feature = "layout-dump")))]
#[allow(clippy::unused_self)]
impl DrawnText {
    #[inline(always)]
    pub(crate) fn lines(&mut self, _node: usize, _count: u32) {}
    #[inline(always)]
    pub(crate) fn left_out(&mut self, _node: usize, _why: NotDrawn) {}
    #[inline(always)]
    pub(crate) fn add(&mut self, _other: &Self) {}
}

/// Starts a paint pass: the page's own clears the last frame, the modal layer over it adds to it.
#[inline(always)]
pub(crate) fn begin(cache: &RefCell<SvgImageCache>, left_out: &DrawnText, page: bool) {
    #[cfg(any(test, feature = "layout-dump"))]
    {
        let mut cache = cache.borrow_mut();
        if page {
            cache.drawn_text.clear();
        }
        cache.drawn_text.add(left_out);
    }
    #[cfg(not(any(test, feature = "layout-dump")))]
    let _ = (cache, left_out, page);
}

/// Records what an on-screen painter drew. Without the feature not even the cache is borrowed.
#[inline(always)]
pub(crate) fn painted(cache: &RefCell<SvgImageCache>, node: usize, lines: u32) {
    #[cfg(any(test, feature = "layout-dump"))]
    cache.borrow_mut().drawn_text.lines(node, lines);
    #[cfg(not(any(test, feature = "layout-dump")))]
    let _ = (cache, node, lines);
}

#[inline(always)]
pub(crate) fn painted_from_core(cache: &RefCell<SvgImageCache>, node: usize) {
    #[cfg(any(test, feature = "layout-dump"))]
    cache.borrow_mut().drawn_text.from_core(node);
    #[cfg(not(any(test, feature = "layout-dump")))]
    let _ = (cache, node);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn painters_that_disagree_report_the_count_that_is_not_the_cores() {
        let mut drawn = DrawnText::default();
        drawn.lines(1, 2);
        drawn.lines(1, 1);
        assert_eq!(drawn.drawn_lines(1, Some(2)), Some(1));
        assert_eq!(drawn.drawn_lines(1, Some(1)), Some(2));
        assert_eq!(drawn.drawn_lines(2, Some(1)), None);
        drawn.lines(3, 2);
        assert_eq!(drawn.drawn_lines(3, Some(2)), Some(2));
    }

    #[test]
    fn a_node_is_left_out_only_when_no_painter_drew_it() {
        let mut drawn = DrawnText::default();
        drawn.left_out(1, NotDrawn::Hidden);
        assert_eq!(drawn.why_left_out(1), Some(NotDrawn::Hidden));
        drawn.lines(1, 1);
        assert_eq!(drawn.why_left_out(1), None);
        drawn.lines(2, 0);
        assert_eq!(drawn.why_left_out(2), Some(NotDrawn::NoBox));
        assert_eq!(drawn.drawn_lines(2, Some(1)), None);
    }

    #[test]
    fn what_a_kept_backdrop_drew_is_counted_again_in_the_next_frame() {
        let mut behind = DrawnText::default();
        behind.lines(1, 3);
        let mut frame = DrawnText::default();
        frame.lines(1, 2);
        frame.clear();
        frame.from_core(1);
        frame.add(&behind);
        assert!(frame.is_from_core(1));
        assert_eq!(frame.drawn_lines(1, Some(2)), Some(3));
    }
}
