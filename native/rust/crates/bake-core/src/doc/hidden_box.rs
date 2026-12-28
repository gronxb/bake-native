//! What leaves the screen with a hidden box, and what its host still has to hear when the box comes back.
use super::*;

impl<H: NativeHostConfig> Doc<H> {
    /// The host pass came to a box with `display: none`, whose styles are up to date.
    pub(super) unsafe fn hide_box(&mut self, node: *mut Node, layout_ran: bool, stats: &mut CommitStats) {
        // The view leaves first. Android takes the focus from a view with an empty frame, and its keyboard
        // would stay: only the view that leaves with the focus closes it.
        stats.host_calls += self.detach_view(node);
        if layout_ran || !is_cleared(&*node) {
            self.clear_hidden_frames(node, stats);
        } else {
            keep_marks_below(node);
        }
    }

    // CSS Display 3 §2.5. Clear retained geometry without creating views.
    unsafe fn clear_hidden_frames(&mut self, node: *mut Node, stats: &mut CommitStats) {
        let lifted = (*node).applied.lifted.is_some();
        // A host puts native chrome outside the page, so it does not leave with the view over it either.
        if lifted || (*node).is_chrome() {
            stats.host_calls += self.detach_view(node);
        }
        self.end_overscroll(node);
        // An inline span still belongs to its paragraph. Giving it a place of its
        // own would let a fixed-size text edit bypass paragraph shaping.
        let parent = (*node).parent;
        (*node).applied.place = if !parent.is_null() && (*parent).paragraph.as_ref().is_some_and(|p| !p.plain) {
            PagePlace::NONE
        } else {
            PagePlace::ORIGIN
        };
        (*node).hidden_frame = true;
        self.sync_frame(node, Frame::default(), Frame::default(), lifted, stats);
        keep_marks(&mut *node);
        self.clear_skipped_children(node, true, stats);
    }

    // Inline descendants are placed by their paragraph, outside the host walk.
    // Its line boxes omit display:none spans, including nested ones.
    pub(super) unsafe fn clear_skipped_children(&mut self, node: *mut Node, hidden: bool, stats: &mut CommitStats) {
        for &child in &(*node).children {
            if hidden || (*child).computed.display == DISPLAY_NONE {
                self.clear_hidden_frames(child, stats);
            } else if (*child).paragraph.is_some() {
                self.clear_skipped_children(child, false, stats);
            }
        }
    }
}

/// Whether the box was hidden already when the host pass last came to it.
pub(super) fn is_cleared(node: &Node) -> bool {
    node.hidden_frame
}

/// The style pass is done with the marks of this commit. A mark that stayed would stop the next one on its way up
/// ([`mark_dirty`]), and that change would not be seen.
pub(super) fn keep_marks(node: &mut Node) {
    node.unheard |= node.dirty & !(DIRTY_SUBTREE | DIRTY_RESTYLE_SUBTREE);
    node.dirty = 0;
}

/// After the style pass, each box with a mark is a child of one with a mark.
unsafe fn keep_marks_below(node: *mut Node) {
    keep_marks(&mut *node);
    for &child in &(*node).children {
        if (*child).dirty != 0 {
            keep_marks_below(child);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    #[test]
    fn a_visible_zero_size_box_without_a_host_view_is_not_hidden() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::dangling_mut());
            let node = doc.create_node(Tag::View);
            doc.insert_node(doc.root, node, null_mut());
            doc.set_style(node, StyleKey::Width, 0., UNIT_POINT);
            doc.set_style(node, StyleKey::Height, 0., UNIT_POINT);
            doc.set_style(node, StyleKey::Display, DISPLAY_NONE.into(), UNIT_POINT);
            doc.commit(320., 400.);
            assert!(is_cleared(&*node));
            doc.set_style(node, StyleKey::Display, DISPLAY_FLEX.into(), UNIT_POINT);
            doc.commit(320., 400.);
            assert!((*node).view.is_null());
            assert!(!is_cleared(&*node), "{:?}", (*node).applied.frame);
        }
    }

    #[test]
    fn an_empty_span_in_a_visible_paragraph_is_not_hidden() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let [panel, paragraph, span] = [Tag::View, Tag::Text, Tag::Text].map(|tag| doc.create_node(tag));
            doc.insert_node(doc.root, panel, null_mut());
            doc.insert_node(panel, paragraph, null_mut());
            doc.insert_node(paragraph, span, null_mut());
            doc.set_text(paragraph, "prefix");
            doc.set_text(span, "");
            doc.commit(320., 400.);
            assert!((*paragraph).paragraph.as_ref().is_some_and(|p| !p.plain));
            doc.set_style(panel, StyleKey::Display, DISPLAY_NONE.into(), UNIT_POINT);
            doc.commit(320., 400.);
            assert!(is_cleared(&*span));
            doc.set_style(panel, StyleKey::Display, DISPLAY_FLEX.into(), UNIT_POINT);
            doc.commit(320., 400.);
            assert!((*paragraph).paragraph.as_ref().is_some_and(|p| !p.plain));
            assert!(!is_cleared(&*span), "{:?}", (*span).applied.frame);
        }
    }

    /// `outer` > `middle` > `inner`, each with a size, on the screen.
    unsafe fn nested() -> (Box<Doc<MockHostConfig>>, [*mut Node; 3]) {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let mut parent = doc.root;
        let nodes = [40., 30., 20.].map(|height| {
            let node = doc.create_node(Tag::View);
            doc.set_style(node, StyleKey::Height, height, UNIT_POINT);
            doc.insert_node(parent, node, null_mut());
            parent = node;
            node
        });
        doc.commit(320., 400.);
        (doc, nodes)
    }

    unsafe fn apply_without_a_layout(doc: &mut Doc<MockHostConfig>) {
        let (root, mut stats) = (doc.root, CommitStats::default());
        doc.apply_tree(root, false, (0., 0.), (0., 0.), Frame { x: 0., y: 0., w: 320., h: 400. }, &mut stats);
    }

    /// Every change of `display` runs a layout today. A box that gets hidden without one leaves the screen all the same.
    #[test]
    fn a_box_that_gets_hidden_without_a_layout_leaves_the_screen() {
        unsafe {
            let (mut doc, nodes) = nested();
            (*nodes[0]).computed.display = DISPLAY_NONE;
            mark_dirty(nodes[0], DIRTY_VISUAL);
            apply_without_a_layout(&mut doc);
            assert!(!(*nodes[0]).view_attached);
            for node in nodes {
                assert_eq!((*node).applied.frame, Some(Frame::default()));
                assert!(is_cleared(&*node));
            }
        }
    }

    #[test]
    fn a_hidden_box_keeps_what_its_host_has_not_heard_and_no_mark() {
        unsafe {
            let (mut doc, nodes) = nested();
            doc.set_style(nodes[0], StyleKey::Display, DISPLAY_NONE.into(), UNIT_POINT);
            doc.commit(320., 400.);
            mark_dirty(nodes[2], DIRTY_IMAGE | DIRTY_RESTYLE_SUBTREE);
            apply_without_a_layout(&mut doc);
            assert_eq!(nodes.map(|node| (*node).dirty), [0; 3]);
            assert_eq!((*nodes[2]).unheard & DIRTY_IMAGE, DIRTY_IMAGE);
            assert_eq!(nodes.map(|node| (*node).unheard & (DIRTY_SUBTREE | DIRTY_RESTYLE_SUBTREE)), [0; 3]);
            // The next one climbs to the root again.
            mark_dirty(nodes[2], DIRTY_IMAGE);
            assert_eq!([nodes[1], nodes[0], doc.root].map(|node| (*node).dirty), [DIRTY_SUBTREE; 3]);

            doc.set_style(nodes[0], StyleKey::Display, DISPLAY_FLEX.into(), UNIT_POINT);
            doc.commit(320., 400.);
            assert_eq!(nodes.map(|node| ((*node).dirty, (*node).unheard)), [(0, 0); 3]);
        }
    }
}
