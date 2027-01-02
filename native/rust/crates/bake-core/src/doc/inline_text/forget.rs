//! A paragraph remembers the nodes of its runs and boxes from one layout to the next. This takes those out that leave.
use super::*;

impl ParagraphState {
    /// Forgets each remembered node that `left` names, and asks for a new layout if there is one: this can be in the middle
    /// of a layout pass, which has read the marks of the nodes already, and placing the text would read a forgotten node.
    unsafe fn forget(&mut self, left: impl Fn(*mut Node) -> bool) {
        let boxes = self.boxes.iter_mut().map(|(node, _)| node);
        for node in boxes.chain(self.runs.iter_mut().map(|run| &mut run.node)) {
            if !node.is_null() && left(*node) {
                *node = std::ptr::null_mut();
                self.refresh = true;
            }
        }
    }
}

/// Before `child` leaves `parent` (`None`: all its children do): no text around it may remember it or what is in it, as
/// it can be freed before that text has its next layout. A hidden text can wait for that as long as it likes. A text that
/// is also around `to`, where the child goes, still has it: the child keeps its old place in there until the next layout.
///
/// # Safety
/// `parent` is live and the child is still linked. `to` is live or null.
pub(in crate::doc) unsafe fn forget_in_texts(parent: *mut Node, child: Option<*mut Node>, to: *mut Node) {
    let mut text = parent;
    while !text.is_null() && (*text).kind == Tag::Text && !is_in_text(to, text) {
        if let Some(paragraph) = (*text).paragraph.as_mut() {
            paragraph.forget(|mut node| {
                while node != text && !node.is_null() {
                    if (*node).parent == parent {
                        return child.is_none_or(|child| child == node);
                    }
                    node = (*node).parent;
                }
                false
            });
        }
        text = (*text).parent;
    }
}

/// Whether `node` is `text` or a part of its lines. A view in a line has texts of its own.
unsafe fn is_in_text(mut node: *const Node, text: *const Node) -> bool {
    while !node.is_null() && (*node).kind == Tag::Text {
        if node == text {
            return true;
        }
        node = (*node).parent;
    }
    false
}

/// Before everything in `text` leaves it, when no text around it remembers that any more.
pub(in crate::doc) unsafe fn forget_all(text: *mut Node) {
    if let Some(paragraph) = (*text).paragraph.as_mut() {
        paragraph.forget(|_| true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    // A word of a joined script in several texts: such a paragraph looks at its boxes again when its style changes.
    const CSS: &str = ".c { container-type: inline-size } .gone { display: none } .s::before { content: 'م' }
        @container (max-width: 150px) { .t { display: none } .s::before { content: none } }";

    struct Page {
        doc: Box<Doc<MockHostConfig>>,
        container: *mut Node,
        text: *mut Node,
        outer: *mut Node,
        inner: *mut Node,
    }

    /// Container > text > outer part > inner part, each part with a word of its own beside it.
    unsafe fn page() -> Page {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("page", CSS);
            let root = doc.root;
            let mut add = |parent: *mut Node, tag: Tag, class: &str, words: &str| {
                let node = doc.create_node(tag);
                doc.set_class_list(node, class);
                if !words.is_empty() {
                    doc.set_text(node, words);
                }
                doc.insert_node(parent, node, null_mut());
                node
            };
            let container = add(root, Tag::View, "c", "");
            let text = add(container, Tag::Text, "t", "");
            add(text, Tag::Text, "", "مح");
            let outer = add(text, Tag::Text, "s", "");
            add(outer, Tag::Text, "", "مد");
            let inner = add(outer, Tag::Text, "s", "");
            add(inner, Tag::Text, "", "مح");
            doc.commit(320., 480.);
            let state = (*text).paragraph.as_ref().unwrap();
            assert!(state.joined_edge && state.boxes.len() == 7, "SETUP: {} boxes", state.boxes.len());
            Page { doc, container, text, outer, inner }
        }
    }

    /// Every node that a text remembers must be in the document and below that text. It reads no node that is gone.
    unsafe fn remembers_only_its_own(doc: &Doc<MockHostConfig>, when: &str) {
        unsafe {
            for &text in &doc.nodes {
                let Some(state) = (*text).paragraph.as_ref() else { continue };
                for node in state.boxes.iter().map(|b| b.0).chain(state.runs.iter().map(|r| r.node)).filter(|n| !n.is_null()) {
                    assert!(doc.nodes.contains(&node), "{when}: a text remembers a node that is freed");
                    let mut above = node;
                    while !above.is_null() && above != text {
                        above = (*above).parent;
                    }
                    assert_eq!(above, text, "{when}: a text remembers a node that left it");
                }
            }
        }
    }

    unsafe fn release(nodes: &[*mut Node]) {
        for &node in nodes {
            unsafe { Doc::release_node_async(node) };
        }
    }

    #[test]
    fn a_text_remembers_no_node_that_left_it() {
        unsafe fn resize(_: &mut Page) -> f32 { 100. }
        type Change = unsafe fn(&mut Page) -> f32;
        let changes: [(&str, Change); 7] = [
            // The text and its `::before` go in one layout, by the answer of a container.
            ("a container query drops ::before", resize),
            ("a part is removed", |p| unsafe {
                let words = (&(*p.outer).children).iter().chain(&(*p.inner).children).copied();
                let words: Vec<_> = words.filter(|&n| (*n).generated.is_none() && n != p.inner).collect();
                p.doc.remove_node(p.text, p.outer);
                release(&words);
                release(&[p.inner, p.outer]);
                320.
            }),
            ("a part of a part is removed", |p| unsafe { p.doc.remove_node(p.outer, p.inner); release(&[p.inner]); 320. }),
            ("a part is emptied", |p| unsafe { p.doc.clear_children(p.outer); release(&[p.inner]); 320. }),
            ("a part moves away and goes from there", |p| unsafe {
                let root = p.doc.root;
                p.doc.insert_node(root, p.inner, null_mut());
                remembers_only_its_own(&p.doc, "a part moves away");
                p.doc.remove_node(root, p.inner);
                release(&[p.inner]);
                320.
            }),
            // A view is no part of the lines, so the texts around it do not hear of what leaves it.
            ("a part moves into a view of its text and goes from there", |p| unsafe {
                let view = p.doc.create_node(Tag::View);
                p.doc.insert_node(p.text, view, null_mut());
                p.doc.insert_node(view, p.inner, null_mut());
                p.doc.remove_node(view, p.inner);
                release(&[p.inner]);
                320.
            }),
            // The app still holds the text, and what was in it is freed.
            ("the text is removed and the app keeps it", |p| unsafe {
                p.doc.remove_node(p.container, p.text);
                release(&[p.outer, p.inner]);
                320.
            }),
        ];
        unsafe {
            for (what, change) in changes {
                for hidden in [false, true] {
                    let mut p = page();
                    if hidden {
                        p.doc.set_class_list(p.text, "t gone");
                    }
                    let width = change(&mut p);
                    remembers_only_its_own(&p.doc, &format!("{what}, hidden {hidden}, before the commit"));
                    p.doc.commit(width, 480.);
                    remembers_only_its_own(&p.doc, &format!("{what}, hidden {hidden}, after the commit"));
                    // The style of every node again: a text that waits for its layout looks at its boxes.
                    p.doc.set_stylesheet("more", ".other { color: red }");
                    p.doc.commit(width, 480.);
                    remembers_only_its_own(&p.doc, &format!("{what}, hidden {hidden}, after a stylesheet"));
                }
            }
        }
    }

    /// The answer of a container comes in the middle of a layout pass and styles what is in the container, not the container.
    /// A text that is one gets no marks then, so only what it forgot asks for its new layout. Without that the next step
    /// reads the node that is gone and the test program stops.
    #[test]
    fn a_text_that_is_a_container_has_a_new_layout_when_a_part_loses_its_generated_box() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("page", ".c { container-type: inline-size } .s::before { content: 'ab' }
                @container (max-width: 150px) { .s::before { content: none } }");
            let text = doc.create_node(Tag::Text);
            doc.set_class_list(text, "c");
            doc.insert_node(doc.root, text, null_mut());
            let part = doc.create_node(Tag::Text);
            doc.set_class_list(part, "s");
            doc.set_text(part, "cd");
            doc.insert_node(text, part, null_mut());
            doc.commit(320., 480.);
            let remembered = |text: *mut Node| {
                let state = (*text).paragraph.as_ref().unwrap();
                state.boxes.iter().map(|b| b.0).chain(state.runs.iter().map(|r| r.node)).collect::<Vec<_>>()
            };
            let before = remembered(text).len();
            doc.commit(100., 480.);
            assert!(remembered(text).len() < before, "SETUP: the generated box is gone");
            assert!(remembered(text).iter().all(|node| !node.is_null()), "the text has a new layout");
            remembers_only_its_own(&doc, "after the commit");
        }
    }

    /// A text in a flex box is a paragraph of its own. It keeps that when it becomes a part of the text around it, which
    /// places it from then on.
    #[test]
    fn a_text_that_became_a_part_of_another_one_remembers_no_node_that_left_it() {
        unsafe {
            let mut p = page();
            p.doc.set_style(p.text, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
            p.doc.commit(320., 480.);
            assert!((*p.outer).paragraph.is_some() && (*p.text).paragraph.is_none(), "SETUP: the part has lines of its own");
            p.doc.set_style(p.text, StyleKey::Display, DISPLAY_BLOCK as f64, UNIT_POINT);
            p.doc.commit(320., 480.);
            assert!((*p.outer).paragraph.is_some() && (*p.text).paragraph.is_some(), "SETUP: the part is in the lines of the text");
            p.doc.remove_node(p.outer, p.inner);
            release(&[p.inner]);
            p.doc.commit(320., 480.);
            remembers_only_its_own(&p.doc, "after the commit");
            p.doc.set_stylesheet("more", ".other { color: red }");
            p.doc.commit(320., 480.);
            remembers_only_its_own(&p.doc, "after a stylesheet");
        }
    }

    /// The words of a text with a generated box beside them stand in a box of their own, which goes with the generated one.
    #[test]
    fn a_text_remembers_no_words_of_a_part_that_lost_its_generated_box() {
        unsafe {
            let mut p = page();
            let part = p.doc.create_node(Tag::Text);
            p.doc.set_class_list(part, "s");
            p.doc.set_text(part, "مد");
            p.doc.insert_node(p.text, part, null_mut());
            p.doc.commit(320., 480.);
            let words = (&(*part).children).iter().filter(|&&n| (*n).generated == Some(crate::node::GeneratedKind::AnonymousText));
            assert_eq!(words.count(), 1, "SETUP: the words have a box");
            p.doc.commit(100., 480.);
            remembers_only_its_own(&p.doc, "after the commit");
            p.doc.set_stylesheet("more", ".other { color: red }");
            p.doc.commit(100., 480.);
            remembers_only_its_own(&p.doc, "after a stylesheet");
        }
    }

    /// The pieces of the last layout count their boxes and runs by number, so these stay in their places.
    #[test]
    fn the_other_parts_are_read_between_a_removal_and_the_next_layout() {
        unsafe {
            let mut p = page();
            let (outer, inner) = (p.outer, p.inner);
            let first = (&(*p.text).children)[0];
            let read = |p: &Page, node| {
                let state = (*p.text).paragraph.as_ref().unwrap();
                (state.first_piece(node), state.child_line_count(node, f64::INFINITY).is_some())
            };
            let old = (read(&p, first), read(&p, outer));
            p.doc.remove_node(outer, inner);
            assert_eq!((read(&p, first), read(&p, outer)), old);
            assert!(!read(&p, inner).1, "the part is in no line of this text");
        }
    }

    #[test]
    fn a_new_order_in_one_text_forgets_nothing() {
        unsafe {
            let mut p = page();
            let first = (&(*p.text).children)[0];
            p.doc.insert_node(p.text, p.outer, first);
            let state = (*p.text).paragraph.as_ref().unwrap();
            assert!(state.boxes.iter().all(|b| !b.0.is_null()) && state.runs.iter().all(|r| !r.node.is_null()));
        }
    }
}
