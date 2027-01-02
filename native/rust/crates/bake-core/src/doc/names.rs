//! Who takes a name from the content of other nodes, and hears of each change of it.
use super::*;
use crate::a11y::name::{ReferencedName, error_message_from, is_press_label, label_element_name, label_for};
use crate::a11y::{AppliedA11y, named_by_another, named_by_content, names_another};

#[cfg(test)]
mod same_value_tests;

#[cfg(test)]
thread_local! {
    /// How often the ancestors of a node were walked, and how many nodes were asked for a label.
    static WALKS: std::cell::Cell<(u32, u32)> = const { std::cell::Cell::new((0, 0)) };
    /// How many ancestors these walks passed.
    static STEPS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

unsafe fn holds_label(n: *const Node) -> bool {
    #[cfg(test)]
    WALKS.set((WALKS.get().0, WALKS.get().1 + 1));
    names_another(&*n) || (*n).children.iter().any(|&c| !c.is_null() && holds_label(c))
}

/// Without the table of names: this walk can pass the whole page, and in most pages nobody points at another element.
unsafe fn mark_labelable_in(n: *mut Node) {
    if n.is_null() || (*n).removed {
        return;
    }
    #[cfg(test)]
    references::VISITS.set(references::VISITS.get() + 1);
    if named_by_another(&*n) {
        mark_dirty(n, DIRTY_A11Y);
    }
    (*n).children.iter().for_each(|&c| mark_labelable_in(c));
}

/// Whom a walk over the ancestors still marks, besides labels. Each one marks all that the one before it marks.
#[derive(Clone, Copy, PartialEq, PartialOrd)]
#[repr(u8)]
enum Reach {
    /// An element with a name of its own is in between.
    Labels = 1,
    NamedByContent,
    Nearest,
}

impl DocCore {
    /// The name that `inside` gives to the nodes around it changed. Marks each one that is named by its content,
    /// up to a node with a name of its own, which hides the change from those further out.
    ///
    /// Returns whether it marked one, or whether only a commit finds who is named by `inside`. Who points at one of them,
    /// with a reference or with the `for` of a label, is asked, not marked.
    pub(super) unsafe fn rename_outer(&mut self, inside: *const Node) -> bool {
        self.rename_outer_until(inside, false, |_, _| false)
    }

    /// [`Self::rename_outer`] for a change in a restyle. Many nodes can change there at once, so it stops where an
    /// earlier walk of this restyle has marked everyone that this one would mark. That an ancestor is dirty does not
    /// say this: it can be dirty for another cause, and then nobody further out is marked.
    pub(super) unsafe fn rename_outer_once(&mut self, inside: *const Node) {
        let mut passed = std::mem::take(&mut self.renamed);
        self.rename_outer_until(inside, false, |outer, reach| {
            let before = (*outer).renamed;
            if before == 0 {
                passed.push(outer);
            }
            (*outer).renamed = before.max(reach as u8);
            before >= reach as u8
        });
        self.renamed = passed;
    }

    /// A restyle ends, or the layout, which can restyle too: the next walk starts anew.
    pub(super) unsafe fn end_renames(&mut self) {
        self.renamed.drain(..).for_each(|node| (*node).renamed = 0);
    }

    /// `moved`: `inside` comes, goes, hides or shows, so a label around it can name another control now.
    unsafe fn rename_outer_until(&mut self, inside: *const Node, moved: bool, mut done: impl FnMut(*mut Node, Reach) -> bool) -> bool {
        #[cfg(test)]
        WALKS.set((WALKS.get().0 + 1, WALKS.get().1));
        self.references.ask_for(inside);
        // A label names its control by its own text and `aria-label` too, not only by what is inside it.
        let mut marked = false;
        if self.is_label(&*inside) {
            self.ask_labelled(inside, moved);
            marked = self.labels_dirty || label_for(&*inside).is_none();
        }
        let mut found = false;
        let mut seen = true;
        let mut outer = (*inside).parent;
        while !outer.is_null() {
            self.references.ask_for(outer);
            if (*outer).is_root {
                break;
            }
            let reach = if !seen { Reach::Labels } else if found { Reach::NamedByContent } else { Reach::Nearest };
            if done(outer, reach) {
                break;
            }
            #[cfg(test)]
            STEPS.set(STEPS.get() + 1);
            let n = &*outer;
            // A label also chooses its control by the nodes inside it, so nothing hides a change from it.
            if self.is_label(n) {
                mark_dirty(outer, DIRTY_A11Y);
                marked = true;
                self.ask_labelled(outer, moved);
            }
            // The nearest one, and every one further out that is named by the text inside it.
            if seen
                && (n.handlers & HANDLER_PRESS != 0
                    || n.a11y.role_override.is_some()
                    || (n.a11y.heading_level != 0 && AxRole::from_node(n) == AxRole::Heading))
                && (!found || named_by_content(outer))
            {
                mark_dirty(outer, DIRTY_A11Y);
                marked = true;
                found = true;
            }
            seen &= !n.a11y.hidden && n.a11y.label.as_deref().is_none_or(|label| label.trim().is_empty());
            outer = n.parent;
        }
        marked
    }

    /// Whether `n` can name another element. Reads no attribute in a page that never had a `for`.
    fn is_label(&self, n: &Node) -> bool {
        debug_assert!(self.has_for || label_for(n).is_none(), "a `for` came unseen");
        if self.has_for { names_another(n) } else { is_press_label(n) }
    }

    /// `node` can start or stop to be a control or a label. Besides the fields, this asks the labels that had it or get it
    /// as their control: those with a `for` for it, and those around it.
    pub(super) unsafe fn relabel(&mut self, node: *mut Node) {
        self.labels_dirty = true;
        self.references.ask_labels(node);
        let mut outer = (*node).parent;
        while !outer.is_null() {
            #[cfg(test)]
            STEPS.set(STEPS.get() + 1);
            if is_press_label(&*outer) {
                mark_dirty(outer, DIRTY_A11Y);
            }
            outer = (*outer).parent;
        }
    }

    /// The words of `label` changed. One without a `for` names the first control inside it: when a node `moved`, that can
    /// be another one now, and the one before it can be anywhere.
    unsafe fn ask_labelled(&mut self, label: *const Node, moved: bool) {
        self.labels_dirty |= moved && label_for(&*label).is_none();
        if !self.labels_dirty {
            self.references.relabel_later(label.cast_mut());
        }
    }

    /// `child` comes or goes. `deep`: it can hold a label that [`Self::ask_in_page`] does not find.
    pub(super) unsafe fn rename_by_moved(&mut self, child: *const Node, deep: bool) {
        self.rename_around(child, deep, true);
    }

    /// `child` hides, shows or gets another kind of box, and keeps its place. `deep` as in [`Self::rename_by_moved`].
    pub(super) unsafe fn rename_by_child(&mut self, child: *const Node, deep: bool) {
        self.rename_around(child, deep, false);
    }

    unsafe fn rename_around(&mut self, child: *const Node, deep: bool, moved: bool) {
        // Only a restyle hides, shows or moves a pseudo-element, often many at once.
        if (*child).is_generated() {
            self.rename_outer_once(child);
        } else {
            self.rename_outer_until(child, true, |_, _| false);
        }
        self.ask_in_page(&[child.cast_mut()], moved);
        self.labels_dirty = self.labels_dirty || deep && holds_label(child);
        if moved {
            self.relabel_by_children((*child).parent);
        }
    }

    /// A text that hears a press is a label while it has children, and a control without them. Call it when a child of
    /// `parent` comes or goes: before the child leaves, or after.
    unsafe fn relabel_by_children(&mut self, parent: *mut Node) {
        if let Some(n) = parent.as_ref()
            && n.kind == Tag::Text && n.handlers & HANDLER_PRESS != 0 && n.children.len() < 2
        {
            self.relabel(parent);
        }
    }

    /// `children` have one parent. A subtree that is built before it comes into the page is asked once, when it comes: a commit can have been in
    /// between. So is one that moves, as the order of the labels is the order of their texts in the name.
    /// `moved`: it comes or goes, see `References::ask_inside`.
    pub(super) unsafe fn ask_in_page(&mut self, children: &[*mut Node], moved: bool) {
        let find_label = self.has_for && !self.labels_dirty;
        if (find_label || !self.references.is_empty()) && self.is_connected(children[0]) {
            children.iter().for_each(|&child| self.references.ask_inside(child, moved));
            self.labels_dirty = self.labels_dirty || find_label && children.iter().any(|&child| holds_label(child));
        }
    }

    /// All `children` of one parent go. The nodes around them are the same for each, so one asks for all.
    pub(super) unsafe fn rename_by_cleared(&mut self, children: &[*mut Node]) {
        if let Some(&first) = children.first() {
            self.rename_outer_until(first, true, |_, _| false);
            self.ask_in_page(children, true);
            self.labels_dirty = self.labels_dirty || children.iter().any(|&child| holds_label(child));
            self.relabel_by_children((*first).parent);
        }
    }

    /// The name and the error of `node` now that a text which it points at changed, and nothing else did.
    /// `None`: only a commit can tell.
    unsafe fn renamed(&mut self, node: *mut Node) -> Option<(Option<String>, String)> {
        let (n, root) = (&*node, self.root);
        if n.view.is_null() || n.applied.a11y.is_none() || !self.is_connected(node) {
            return None;
        }
        let name = match n.a11y.labelled_by.as_deref() {
            _ if n.a11y.label.is_some() => None,
            Some(ids) => {
                let mut name = ReferencedName::new(node);
                while !ids.split_whitespace().all(|id| {
                    let target = self.references.target(root, id);
                    name.add(target, Some(&self.references))
                }) {}
                Some(name.out)
            }
            // A field without a label of its own is asked for its error only.
            None => n.id.as_deref().and_then(|id| self.references.labels(id).next())
                .map(|_| label_element_name(node, Some(&self.references))),
        };
        // Without a text there, the name comes from another source, such as the element itself.
        if name.as_deref() == Some("") {
            return None;
        }
        Some((name, error_message_from(node, |id| self.references.target(root, id))))
    }

    /// Marks who takes a name or an error from an element that changed since the last commit. Call it once in a commit,
    /// after all that can change one.
    pub(super) unsafe fn mark_named_by_others(&mut self) {
        self.end_renames();
        if std::mem::take(&mut self.labels_dirty) {
            drop(self.references.relabelled.drain());
            self.ask_labelable_in(self.root);
        }
        self.ask_named_by_labels();
        self.references.mark_asked(self.root);
    }

    /// Asks the elements that the labels with other words name.
    unsafe fn ask_named_by_labels(&mut self) {
        if self.references.relabelled.is_empty() {
            return;
        }
        let mut labels = std::mem::take(&mut self.references.relabelled);
        for label in labels.drain() {
            match label_for(&*label) {
                Some(id) => self.references.ask_labelable(self.root, id),
                None => self.ask_labelable_in(label),
            }
        }
        self.references.relabelled = labels;
    }

    /// Marks each element in `n` that a label can name for a new accessible name, and asks who takes that name from it.
    unsafe fn ask_labelable_in(&mut self, n: *mut Node) {
        mark_labelable_in(n);
        if !self.references.is_empty() {
            self.ask_named_by_labelable_in(n);
        }
    }

    unsafe fn ask_named_by_labelable_in(&mut self, n: *mut Node) {
        if n.is_null() || (*n).removed {
            return;
        }
        if named_by_another(&*n) {
            self.references.ask_for(n);
        }
        (*n).children.iter().for_each(|&c| self.ask_named_by_labelable_in(c));
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// For a commit that has nothing else to do, after texts that went to the host without one: sends the names that
    /// changed with them, each once, however many of its texts have new words. Returns whether a name needs a full commit.
    pub(super) unsafe fn send_names(&mut self) -> bool {
        if !self.references.waits() {
            return false;
        }
        self.core.ask_named_by_labels();
        let mut asked = std::mem::take(&mut self.references.asked);
        for node in asked.drain() {
            let renamed = self.renamed(node);
            let (Some((name, error)), Some(had)) = (renamed, (*node).applied.a11y.as_mut()) else {
                mark_dirty(node, DIRTY_A11Y);
                continue;
            };
            if had.error != error || name.as_ref().is_some_and(|name| *name != had.label) {
                let label = name.unwrap_or_else(|| std::mem::take(&mut had.label));
                let new = AppliedA11y { label, error, ..std::mem::take(had) };
                self.send_a11y(node, new);
            }
        }
        self.references.asked = asked;
        (*self.root).dirty != 0
    }

    /// Returns whether the host takes accessibility data.
    pub(super) unsafe fn send_a11y(&mut self, node: *mut Node, new: AppliedA11y) -> bool {
        let takes = self.host.supports(|h| h.set_a11y.is_some());
        if takes {
            self.host.set_a11y(H::view_from_raw((*node).view), &bake_host::ResolvedA11y {
                role: new.role, heading_level: new.heading_level, flags: new.flags,
                label_ptr: new.label.as_ptr(), label_len: new.label.len(),
                value_ptr: new.value.as_ptr(), value_len: new.value.len(),
                test_id_ptr: new.test_id.as_ptr(), test_id_len: new.test_id.len(),
                ..Default::default()
            });
        }
        (*node).applied.a11y = Some(new);
        takes
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use crate::doc::references::{SEARCHES, VISITS};

    /// The walks that clearing 1,000 rows in a button takes, and whether every label is asked again.
    unsafe fn clear(rows: usize, last: &str) -> ((u32, u32), bool) {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let button = doc.create_node(Tag::View);
        doc.set_handlers(button, HANDLER_PRESS);
        doc.insert_node(doc.root, button, std::ptr::null_mut());
        for i in 0..rows {
            let row = doc.create_node(Tag::Text);
            doc.set_text(row, "a");
            if i + 1 == rows && !last.is_empty() {
                doc.set_attr(row, last, Some("x"));
            }
            doc.insert_node(button, row, std::ptr::null_mut());
        }
        doc.commit(400., 800.);
        WALKS.set((0, 0));
        doc.clear_children(button);
        let renamed = (*button).dirty & DIRTY_A11Y != 0;
        assert_eq!(renamed, rows > 0, "the button lost its text");
        (WALKS.get(), doc.labels_dirty)
    }

    #[test]
    fn clearing_a_list_walks_its_ancestors_once() {
        unsafe {
            assert_eq!(clear(1000, ""), ((1, 1000), false));
            assert_eq!(clear(1000, "for"), ((1, 1000), true), "a label among them is found");
            assert_eq!(clear(0, ""), ((0, 0), false));
        }
    }

    /// `depth` boxes in each other, the outermost a button, and in the last one `many` texts with an `::after`.
    unsafe fn deep(depth: usize, many: usize) -> (Box<Doc<MockHostConfig>>, *mut Node, *mut Node) {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("app.css", ".t::after { content: '*' } .words .t::after { content: '+' } .look .t::after { color: red; margin-left: 3px }");
        let mut last = doc.root;
        for _ in 0..depth {
            let next = doc.create_node(Tag::View);
            doc.insert_node(last, next, std::ptr::null_mut());
            last = next;
        }
        for _ in 0..many {
            let text = doc.create_node(Tag::Text);
            doc.set_text(text, "a");
            doc.set_class_list(text, "t");
            doc.insert_node(last, text, std::ptr::null_mut());
        }
        let button = (&(*doc.root).children)[0];
        doc.set_attr(button, "role", Some("button"));
        doc.commit(320., 480.);
        (doc, button, last)
    }

    unsafe fn name(node: *const Node) -> String {
        (*node).applied.a11y.as_ref().unwrap().label.clone()
    }

    /// The walks and the steps of a commit after `outer` got `class`.
    unsafe fn walked(doc: &mut Doc<MockHostConfig>, outer: *mut Node, class: &str) -> (u32, u32) {
        doc.set_class_list(outer, class);
        WALKS.set((0, 0));
        STEPS.set(0);
        doc.commit(320., 480.);
        (WALKS.get().0, STEPS.get())
    }

    #[test]
    fn many_pseudo_elements_with_new_words_walk_their_ancestors_once() {
        unsafe {
            for (depth, many) in [(10, 1), (50, 1), (10, 1000), (50, 1000)] {
                let (mut doc, button, _) = deep(depth, many);
                // Each text is a parent of its own, and all others are shared.
                let (once, steps) = (many as u32, (many + depth) as u32);
                assert_eq!(walked(&mut doc, button, "look"), (once, steps), "a margin can move it in the line: the restyle asks, its words do not");
                for (class, sign) in [("words", "+"), ("", "*"), ("words", "+")] {
                    assert_eq!(walked(&mut doc, button, class), (2 * once, steps), "{depth} deep, {many} texts");
                    assert!(name(button).starts_with(&format!("a{sign}")) && name(button).matches(sign).count() == many);
                }
            }
        }
    }

    #[test]
    fn an_ancestor_that_is_dirty_for_another_cause_does_not_end_the_walk() {
        unsafe {
            // The class is on a box in the button, so only the walk makes the name of the button again.
            let (mut doc, button, last) = deep(5, 2);
            let middle = (&(*button).children)[0];
            doc.set_attr(middle, "aria-selected", Some("true"));
            assert!((*middle).dirty & DIRTY_A11Y != 0 && (*button).dirty & DIRTY_A11Y == 0, "SETUP");
            walked(&mut doc, middle, "words");
            assert_eq!(name(button), "a+ a+");

            // The first text is in an element with a name of its own, so the walk from it marks no button. The second is not.
            let own = doc.create_node(Tag::View);
            doc.set_attr(own, "aria-label", Some("own"));
            doc.insert_node(last, own, (&(*last).children)[0]);
            let first = (&(*last).children)[1];
            doc.insert_node(own, first, std::ptr::null_mut());
            doc.commit(320., 480.);
            assert_eq!(name(button), "own a+");
            walked(&mut doc, middle, "");
            assert_eq!(name(button), "own a*");
        }
    }

    /// Two texts change: one in a box of its own, one beside that box. Each box, and each of the three around both, is of every kind.
    #[test]
    fn a_walk_that_stops_marks_the_same_elements_as_one_that_does_not() {
        const KINDS: [&[(&str, &str)]; 6] =
            [&[], &[("role", "group")], &[("role", "button")], &[("aria-label", "own")], &[("aria-hidden", "true")], &[("for", "f")]];
        unsafe {
            let (mut stopped, mut marks) = (0, 0);
            for case in 0..KINDS.len().pow(4) {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                let mut boxes = vec![doc.root];
                for at in 0..4 {
                    let next = doc.create_node(Tag::View);
                    KINDS[case / KINDS.len().pow(at) % KINDS.len()].iter().for_each(|(name, value)| doc.set_attr(next, name, Some(value)));
                    doc.insert_node(boxes[at as usize], next, std::ptr::null_mut());
                    boxes.push(next);
                }
                let texts = [boxes[4], boxes[3]].map(|parent| {
                    let text = doc.create_node(Tag::Text);
                    doc.insert_node(parent, text, std::ptr::null_mut());
                    text
                });
                for order in [[0, 1], [1, 0]] {
                    let [all, once] = [false, true].map(|once| {
                        boxes.iter().for_each(|&node| (*node).dirty = 0);
                        doc.labels_dirty = false;
                        doc.end_renames();
                        STEPS.set(0);
                        for text in order {
                            if once { doc.rename_outer_once(texts[text]) } else { _ = doc.rename_outer(texts[text]) }
                        }
                        let marked: Vec<bool> = boxes[1..].iter().map(|&node| (*node).dirty & DIRTY_A11Y != 0).collect();
                        let labels: std::collections::HashSet<_> = doc.references.relabelled.drain().collect();
                        (marked, (doc.labels_dirty, labels), STEPS.get())
                    });
                    assert_eq!((&all.0, &all.1), (&once.0, &once.1), "case {case}, {order:?}");
                    stopped += usize::from(once.2 < all.2);
                    marks += all.0.iter().filter(|&&marked| marked).count();
                }
            }
            assert!(stopped > 1000 && marks > 1000, "SETUP: {stopped} stopped, {marks} marked");
        }
    }

    /// The first restyle hides the element with the focus, so the focus goes, and the same commit restyles again.
    #[test]
    fn words_that_change_again_in_the_second_restyle_of_a_commit_are_in_the_name() {
        unsafe {
            for (class, focused, want) in [("kept", true, "a+"), ("gone", false, "a-")] {
                let (mut doc, button, last) = deep(3, 1);
                doc.set_stylesheet("focus.css", ".gone .field { display: none } .gone .t::after { content: '-' }
                    .gone:focus-within .t::after, .kept:focus-within .t::after { content: '+' }");
                let field = doc.create_node(Tag::View);
                doc.set_class_list(field, "field");
                doc.insert_node(last, field, std::ptr::null_mut());
                doc.focus_node(field, false);
                doc.commit(320., 480.);
                assert_eq!(name(button), "a*", "SETUP");
                doc.host.calls.clear();
                doc.set_class_list(button, class);
                doc.commit(320., 480.);
                assert_eq!(!doc.input.focused.is_null(), focused, "SETUP: {class}");
                assert_eq!(name(button), want, "{class}");
                let view = bake_host::MockViewId((*button).view as usize);
                let told = |call: &&bake_host::HostCall| matches!(call, bake_host::HostCall::SetA11y { view: of, .. } if *of == view);
                assert_eq!(doc.host.calls.iter().filter(told).count(), 1, "{class}: the host hears the last name only");
            }
        }
    }

    #[test]
    fn a_walk_of_an_earlier_restyle_does_not_end_the_next_one() {
        unsafe {
            let (mut doc, button, last) = deep(3, 1);
            walked(&mut doc, button, "words");
            assert!((*button).renamed == 0 && (*last).renamed == 0 && doc.renamed.is_empty() && doc.renamed.capacity() > 0, "SETUP: the walk passed them");
            assert_eq!(walked(&mut doc, button, ""), (2, 4));
            assert_eq!(name(button), "a*");
        }
    }

    #[test]
    fn a_page_is_searched_for_the_element_once() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("app.css", ".fixed { width: 200px; height: 20px }");
            let root = doc.root;
            let [named, other, text] = [Tag::View, Tag::View, Tag::Text].map(|tag| {
                let node = doc.create_node(tag);
                doc.insert_node(root, node, std::ptr::null_mut());
                node
            });
            doc.set_attr(named, "role", Some("group"));
            doc.set_attr(named, "aria-labelledby", Some("none t"));
            doc.set_attr(text, "id", Some("t"));
            doc.set_class_list(text, "fixed");
            doc.set_text(text, "0");
            SEARCHES.set(0);
            doc.commit(400., 800.);
            // With those of the commit before the texts.
            let searches = |doc: &mut Doc<MockHostConfig>, from: u32| {
                for i in from..from + 10 {
                    doc.set_text(text, &i.to_string());
                    assert_eq!((*root).dirty, 0, "the commit has nothing else to do");
                    doc.commit(400., 800.);
                    assert_eq!((*named).applied.a11y.as_ref().unwrap().label, i.to_string());
                }
                SEARCHES.take()
            };
            assert_eq!(searches(&mut doc, 10), 1, "one for both ids");
            assert_eq!(searches(&mut doc, 20), 0);
            doc.set_attr(other, "id", Some("else"));
            doc.commit(400., 800.);
            assert_eq!(searches(&mut doc, 30), 0, "an id that nobody names");
            doc.set_attr(other, "id", Some("t"));
            doc.set_attr(other, "id", None);
            doc.commit(400., 800.);
            assert_eq!(searches(&mut doc, 40), 1, "the id came and went elsewhere");
        }
    }

    /// The same in a commit: the text has no fixed size. The first element with the id gives the name.
    #[test]
    fn a_commit_searches_the_page_for_the_element_once() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let [named, field, first, text] = [Tag::View, Tag::TextInput, Tag::Text, Tag::Text].map(|tag| {
                let node = doc.create_node(tag);
                doc.insert_node(root, node, std::ptr::null_mut());
                node
            });
            doc.set_attr(named, "role", Some("group"));
            doc.set_attr(named, "aria-labelledby", Some("none t"));
            doc.set_attr(field, "aria-invalid", Some("true"));
            doc.set_attr(field, "aria-errormessage", Some("t"));
            doc.set_attr(text, "id", Some("t"));
            doc.set_text(text, "0");
            doc.set_text(first, "first");
            SEARCHES.set(0);
            doc.commit(400., 800.);
            let searches = |doc: &mut Doc<MockHostConfig>, from: u32, first: Option<&str>| {
                for i in from..from + 10 {
                    doc.set_text(text, &"wide ".repeat(i as usize));
                    assert_ne!((*root).dirty, 0, "a commit is needed");
                    doc.commit(400., 800.);
                    let want = first.map_or("wide ".repeat(i as usize), str::to_owned);
                    assert_eq!((*named).applied.a11y.as_ref().unwrap().label.trim(), want.trim());
                    assert_eq!((*field).applied.a11y.as_ref().unwrap().error.trim(), want.trim());
                }
                SEARCHES.take()
            };
            assert_eq!(searches(&mut doc, 1, None), 1, "one for both elements and both ids, in the first commit");
            assert_eq!(searches(&mut doc, 20, None), 0);
            doc.set_stylesheet("app.css", ".gone { display: none } .box { display: block }");
            for class in ["gone", "", "box", "gone", "box", ""] {
                doc.set_class_list(text, class);
                doc.set_attr(text, "aria-hidden", (class == "box").then_some("true"));
                doc.commit(400., 800.);
                assert_eq!(SEARCHES.take(), 0, "it hides, shows or is another box, and stays where it is: `{class}`");
            }
            doc.set_attr(first, "id", Some("t"));
            assert_eq!(searches(&mut doc, 40, Some("first")), 1, "another element has the id, before it in the page");
            doc.set_attr(first, "id", None);
            assert_eq!(searches(&mut doc, 60, None), 1, "it lost the id");
            doc.set_attr(first, "id", Some("t"));
            assert_eq!(searches(&mut doc, 80, Some("first")), 1, "it has the id again");
            doc.remove_node(root, first);
            assert_eq!(searches(&mut doc, 100, None), 1, "it left the page, so the second one with the id gives the name");
        }
    }

    /// A label with new words asks the elements that it can name, and not those of other labels. Two fields have one id.
    #[test]
    fn a_label_with_new_words_asks_only_its_own_fields() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let mut add = |tag, attr: &str, value: &str| {
                let node = doc.create_node(tag);
                doc.set_attr(node, attr, Some(value));
                doc.insert_node(root, node, std::ptr::null_mut());
                node
            };
            let labels = ["a", "b", "c"].map(|id| add(Tag::Text, "for", id));
            let fields = ["a", "b", "c", "b"].map(|id| add(Tag::TextInput, "id", id));
            doc.commit(400., 800.);
            let mut asked = |changed: &[usize]| {
                fields.iter().for_each(|&field| (*field).dirty = 0);
                changed.iter().for_each(|&at| _ = doc.rename_outer(labels[at]));
                assert!(!doc.labels_dirty);
                doc.mark_named_by_others();
                fields.map(|field| (*field).dirty & DIRTY_A11Y != 0)
            };
            assert_eq!(asked(&[1]), [false, true, false, true]);
            assert_eq!(asked(&[0, 2, 0]), [true, false, true, false]);
            assert_eq!(asked(&[]), [false; 4]);
        }
    }

    /// How many nodes new words in the text `label` look at, and how often they search the page. The first count has the
    /// names only, the second one also has the commit.
    unsafe fn looks(doc: &mut Doc<MockHostConfig>, labels: &[*mut Node], words: &str) -> (u32, u32, u32) {
        (VISITS.set(0), SEARCHES.set(0));
        labels.iter().for_each(|&label| _ = doc.set_text(label, words));
        if (*doc.root).dirty != 0 {
            doc.mark_named_by_others();
        } else {
            // All that this commit does is to send the names.
            doc.send_names();
            assert_eq!((*doc.root).dirty, 0);
        }
        let names = VISITS.get();
        doc.commit(400., 800.);
        (names, VISITS.get(), SEARCHES.get())
    }

    /// New words in a label look at the nodes that it names, however long the page is. In a box of a fixed size that is
    /// all: the commit that sends the names passes no row.
    #[test]
    fn new_words_in_a_label_look_at_no_other_row() {
        for fixed in [false, true] {
            unsafe {
                let looked = [10, 5000].map(|rows| {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.set_stylesheet("app.css", ".fixed { width: 200px; height: 20px }");
                    let root = doc.root;
                    let mut add = |parent, tag, attr: &str, value: &str| {
                        let node = doc.create_node(tag);
                        doc.set_attr(node, attr, Some(value));
                        if fixed && tag == Tag::Text {
                            doc.set_class_list(node, "fixed");
                        }
                        doc.insert_node(parent, node, std::ptr::null_mut());
                        node
                    };
                    let ids: Vec<String> = (0..rows).map(|at| format!("f{at}")).collect();
                    let labels: Vec<_> = ids.iter().map(|id| add(root, Tag::Text, "for", id)).collect();
                    let fields: Vec<_> = ids.iter().map(|id| add(root, Tag::TextInput, "id", id)).collect();
                    let other = add(root, Tag::Text, "id", "other");
                    let around = add(root, Tag::Text, "title", "around");
                    let words = add(around, Tag::Text, "title", "words");
                    let inside = add(around, Tag::TextInput, "title", "inside");
                    doc.set_handlers(around, HANDLER_PRESS);
                    labels.iter().chain([&other, &words]).for_each(|&text| doc.set_text(text, "a"));
                    doc.commit(400., 800.);
                    let first = looks(&mut doc, &labels[3..4], "b");
                    assert_eq!(first.2, 1, "the first new word looks up the fields of all labels");
                    assert!(first.0 > rows);
                    let looked = [
                        looks(&mut doc, &labels[4..5], "c"),
                        looks(&mut doc, &labels[..10], "d"),
                        looks(&mut doc, &labels[4..5], "e"),
                        // One of the ten has these words already.
                        looks(&mut doc, &labels[..10], "e"),
                        looks(&mut doc, &labels[..10], "e"),
                        looks(&mut doc, &[other], "f"),
                        looks(&mut doc, &[], ""),
                    ];
                    let in_label = looks(&mut doc, &[words], "g").0;
                    assert_eq!([3, 4, 9].map(|at| name(fields[at])), ["e"; 3]);
                    assert_eq!(name(inside), "g");
                    (looked, in_label)
                });
                if fixed {
                    let commits = looked.map(|(looked, _)| looked.map(|(names, all, _)| all - names));
                    assert_eq!(commits, [[0; 7]; 2], "no commit passes the 10 and the 5,000 rows");
                }
                for (looked, in_label) in looked {
                    assert_eq!(looked.map(|(names, ..)| names), [1, 10, 1, 9, 0, 0, 0], "fixed {fixed}");
                    assert_eq!(looked.map(|(.., searches)| searches), [0; 7]);
                    assert_eq!(in_label, 3);
                }
            }
        }
    }

    #[test]
    fn once_the_labels_are_asked_again_no_node_is_searched_for_one() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let list = doc.create_node(Tag::View);
            doc.insert_node(doc.root, list, std::ptr::null_mut());
            let rows = [(); 3].map(|()| {
                let row = doc.create_node(Tag::View);
                doc.insert_node(list, row, std::ptr::null_mut());
                row
            });
            doc.labels_dirty = true;
            WALKS.set((0, 0));
            doc.remove_node(list, rows[0]);
            doc.clear_children(list);
            assert_eq!(WALKS.get(), (2, 0));
            assert!(doc.labels_dirty);
        }
    }
}
