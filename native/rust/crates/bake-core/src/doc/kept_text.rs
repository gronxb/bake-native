//! Texts that got other words without a layout (`fixed_text.rs`). They end where nobody can scroll to, so the last layout
//! does not know how far they run out of their boxes. A transform around one can bring that end to the end of the page, so
//! before the box moves each such text that runs out by another amount is laid out.
use super::text_measure::measurer;
use super::*;
use std::cell::RefCell;

impl DocCore {
    /// Call when `node` has words or a font that the last layout does not know. Once all around it know, this stops at the
    /// first one.
    #[cold]
    pub(super) unsafe fn note_kept_text(&mut self, node: *mut Node) {
        (*node).kept_text = true;
        note_kept_text_around(node);
    }

    /// Call when `node` has another style than `old`. Most boxes hold no such text, or do not move.
    pub(super) unsafe fn note_move_of_texts(&mut self, node: *mut Node, old: &StyleComputed) {
        let n = &*node;
        let holds = n.kept_text || n.holds_kept_text;
        if !holds && !(*self.root).holds_kept_text {
            return;
        }
        let new = &n.computed;
        let place = |c: &StyleComputed| {
            (c.transform, [c.transform_origin_x, c.transform_origin_y, c.transform_origin_px_x, c.transform_origin_px_y])
        };
        // A transition begins at the old place.
        if place(new) != place(old) || old.animates_transform || !self.motion.is_empty() && self.motion.is_transform_animated(node) {
            self.look_at_texts(node, holds);
        }
    }

    /// Call at the end of animations: the page looks at the words in the boxes that they moved. While they ran it did not.
    pub(super) unsafe fn note_texts_after(&mut self, completions: &[MotionCompletion]) {
        for c in completions {
            let node = c.node;
            if !node.is_null() && !(*node).removed && (*self.root).holds_kept_text {
                self.look_at_texts(node, (*node).kept_text || (*node).holds_kept_text);
            }
        }
    }

    /// Notes the texts to measure before the page asks for its end: those in `node`, or all when `node` was at that end,
    /// since another one can be the last now.
    unsafe fn look_at_texts(&mut self, node: *mut Node, holds: bool) {
        if self.was_at_page_end(node) {
            self.moved_over_texts.push(self.root);
        } else if holds {
            self.moved_over_texts.push(node);
        }
    }
}

/// Tells all around `node` that they hold a kept text.
pub(super) unsafe fn note_kept_text_around(node: *const Node) {
    let mut at = (*node).parent;
    while !at.is_null() && !(*at).holds_kept_text {
        (*at).holds_kept_text = true;
        at = (*at).parent;
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call after the styles and before the layout of a commit.
    pub(super) unsafe fn lay_out_moved_texts(&mut self) {
        for node in std::mem::take(&mut self.moved_over_texts) {
            // How much room a text has depends on the transforms around it.
            self.layout.forget_rooms();
            self.lay_out_kept_texts(node);
        }
    }

    unsafe fn lay_out_kept_texts(&mut self, node: *mut Node) {
        if std::mem::take(&mut (*node).kept_text) {
            let id = (*node).layout_id;
            let width = MeasureWidth::Definite(self.layout.leaf_width(id));
            narrow_text::refresh(node);
            let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
            let content = measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(node, width);
            if !self.layout.runs_out_alike(id, content) {
                self.layout.mark_dirty(id);
                self.layout_state.invalidate();
            }
        }
        if std::mem::take(&mut (*node).holds_kept_text) {
            for i in 0..(*node).children.len() {
                let child = (&(*node).children)[i];
                self.lay_out_kept_texts(child);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::{HostCall, MockHostConfig};
    use std::ptr::null_mut;

    /// After a text got other words and a box around it another transform, in any way, the page is as high as a new one.
    /// A layout runs only when the text runs out by another amount.
    #[test]
    fn a_box_moves_with_the_words_that_its_texts_have_now() {
        const LONG: &str = "one two three four five six seven eight nine ten eleven twelve";
        unsafe {
            // `late`: the words come in the middle of the animation.
            for (style, moves, words, late, layouts) in [
                ("transform: translateY(0)", "transform: translateY(900px)", LONG, false, 1),
                ("transform: translateY(0)", "transform: scale(9)", LONG, false, 1),
                ("transform: translateY(0)", "transform: translateY(900px)", "b", false, 0),
                ("transform: translateY(0)", "animation: go 100ms forwards", LONG, false, 1),
                ("transform: translateY(0)", "transform: translateY(900px); transition: transform 100ms", LONG, false, 1),
                ("transform: translateY(0)", "opacity: 0.5", LONG, false, 0),
                ("transform: translateY(0)", "animation: go 100ms forwards", LONG, true, 1),
                ("transform: translateY(0)", "animation: go 100ms forwards", "b", true, 0),
                ("transform: translateY(0)", "transform: translateY(900px); transition: transform 100ms", LONG, true, 1),
            ] {
                // `first`: the words of the first layout.
                let page = |first: &str, moved: bool| {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.load_stylesheet(&format!(
                        "html, body {{ margin: 0 }} @keyframes go {{ from {{ transform: translateY(0) }} to {{ transform: translateY(900px) }} }}
                         .a {{ {style}; width: 100px }} .a:hover {{ {moves} }}"
                    ));
                    let (root, outer) = (doc.root, doc.create_node(Tag::View));
                    doc.set_class_list(outer, "a");
                    doc.insert_node(root, outer, null_mut());
                    let (inner, text) = (doc.create_node(Tag::View), doc.create_node(Tag::Text));
                    doc.insert_node(outer, inner, null_mut());
                    doc.set_attr(text, "style", Some("font-size: 16px; line-height: 20px; width: 50px; height: 20px"));
                    doc.insert_node(inner, text, null_mut());
                    // Room for the long words without the transform.
                    let below = doc.create_node(Tag::View);
                    doc.set_attr(below, "style", Some("height: 800px; flex-shrink: 0"));
                    doc.insert_node(root, below, null_mut());
                    doc.set_text(text, first);
                    doc.input.set_hover(if moved { outer } else { null_mut() });
                    doc.commit(390., 844.);
                    (doc, outer, text)
                };
                let ends = |doc: &mut Doc<MockHostConfig>| {
                    for now in [0., 50., 100., 150.] {
                        doc.tick_motion_and_flush(now);
                    }
                    doc.page_extent()
                };
                let (mut doc, outer, text) = page("a", false);
                let runs = doc.layout_runs;
                if !late {
                    doc.set_text(text, words);
                    doc.commit(390., 844.);
                    assert_eq!(doc.layout_runs, runs, "SETUP: {moves}: the words alone run none");
                }
                doc.input.set_hover(outer);
                doc.commit(390., 844.);
                if late {
                    doc.tick_motion_and_flush(0.);
                    doc.tick_motion_and_flush(50.);
                    for words in [LONG, "a", words] {
                        doc.set_text(text, words);
                        doc.commit(390., 844.);
                    }
                    assert_eq!(doc.layout_runs, runs, "{moves}: no words run one while the box moves");
                }
                let got = ends(&mut doc);
                let (mut new, ..) = page(words, true);
                assert_eq!(got, ends(&mut new), "{moves}, {words}, late {late}");
                assert_eq!(doc.layout_runs - runs, layouts, "{moves}, {words}, late {late}");
            }
        }
    }

    /// Words that end above the last box of the page need no layout, until that box is drawn higher up: then the page ends
    /// with the words. In any order, the page is as high as a new one.
    #[test]
    fn a_page_ends_with_the_words_when_its_last_box_moves_up() {
        const LONG: &str = "one two three four five six seven eight nine ten eleven twelve";
        unsafe {
            for (style, moves) in [
                ("", "transform: translateY(-600px)"),
                ("", "transform: translateY(-600px) rotate(10deg)"),
                ("", "animation: go 100ms forwards"),
                ("", "transform: translateY(-600px); transition: transform 100ms"),
                ("transform: translateY(-600px)", ""),
                ("transform: translateY(-600px)", "opacity: 0.5"),
            ] {
                let page = |first: &str, moved: bool| {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.load_stylesheet(&format!(
                        "html, body {{ margin: 0 }} @keyframes go {{ to {{ transform: translateY(-600px) }} }}
                         .last {{ position: absolute; top: 820px; width: 50px; height: 300px; {style} }} .last:hover {{ {moves} }}"
                    ));
                    let (root, above) = (doc.root, doc.create_node(Tag::View));
                    doc.set_attr(above, "style", Some("height: 800px; flex-shrink: 0"));
                    doc.insert_node(root, above, null_mut());
                    let (text, last) = (doc.create_node(Tag::Text), doc.create_node(Tag::View));
                    doc.set_attr(text, "style", Some("font-size: 16px; line-height: 20px; width: 50px; height: 20px; flex-shrink: 0"));
                    doc.insert_node(root, text, null_mut());
                    doc.set_class_list(last, "last");
                    doc.insert_node(root, last, null_mut());
                    doc.set_text(text, first);
                    doc.input.set_hover(if moved { last } else { null_mut() });
                    doc.commit(390., 844.);
                    (doc, text, last)
                };
                let ends = |doc: &mut Doc<MockHostConfig>| {
                    for now in [0., 50., 100., 150.] {
                        doc.tick_motion_and_flush(now);
                    }
                    doc.page_extent()
                };
                let want = ends(&mut page(LONG, true).0);
                assert_ne!(want, ends(&mut page("a", true).0), "SETUP: {style}, {moves}: the page ends with the words");
                for words_first in [true, false] {
                    let (mut doc, text, last) = page("a", false);
                    for words in [words_first, !words_first] {
                        if words {
                            doc.set_text(text, LONG);
                        } else {
                            doc.input.set_hover(last);
                        }
                        doc.commit(390., 844.);
                    }
                    assert_eq!(ends(&mut doc), want, "{style}, {moves}, words first {words_first}");
                }
            }
        }
    }

    /// The host measures no words again in the frames of an animation, and none in a page where nothing moves.
    #[test]
    fn no_frame_measures_the_same_words_again() {
        unsafe {
            for (class, words) in [("go", "1.00"), ("go", "one two three four five six seven"), ("", "1.00")] {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.load_stylesheet("@keyframes go { to { transform: translateY(900px) } } .go { animation: go 1000ms }");
                let (root, outer, text) = (doc.root, doc.create_node(Tag::View), doc.create_node(Tag::Text));
                doc.set_class_list(outer, class);
                doc.insert_node(root, outer, null_mut());
                doc.set_attr(text, "style", Some("font-size: 16px; line-height: 20px; width: 50px; height: 20px"));
                doc.insert_node(outer, text, null_mut());
                doc.set_text(text, "a");
                doc.commit(390., 844.);
                doc.set_text(text, words);
                doc.commit(390., 844.);
                doc.tick_motion_and_flush(0.);
                doc.host.calls.clear();
                for frame in 1..=10 {
                    doc.tick_motion_and_flush(f64::from(frame) * 16.);
                    doc.commit(390., 844.);
                }
                let measured = doc.host.calls.iter().filter(|call| matches!(call, HostCall::MeasureText { .. })).count();
                assert_eq!(measured, 0, "{class}, {words}");
            }
        }
    }
}
