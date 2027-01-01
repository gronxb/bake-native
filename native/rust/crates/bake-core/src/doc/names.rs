//! Who takes a name from the content of other nodes, and hears of each change of it.
use super::*;
use crate::a11y::name::{error_message_from, find_node_by_id, label_for, referenced_from};
use crate::a11y::{AppliedA11y, named_by_another, named_by_content, names_another};
use std::collections::{HashMap, HashSet};

#[cfg(test)]
thread_local! {
    /// How often the ancestors of a node were walked, and how many nodes were asked for a label.
    static WALKS: std::cell::Cell<(u32, u32)> = const { std::cell::Cell::new((0, 0)) };
    /// How many ancestors these walks passed.
    static STEPS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    /// How often a page was searched for an id.
    static SEARCHES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

unsafe fn holds_label(n: *const Node) -> bool {
    #[cfg(test)]
    WALKS.set((WALKS.get().0, WALKS.get().1 + 1));
    names_another(&*n) || (*n).children.iter().any(|&c| !c.is_null() && holds_label(c))
}

/// Whom a walk over the ancestors still marks, besides labels. Each one marks all that the one before it marks.
#[derive(Clone, Copy, PartialEq, PartialOrd)]
enum Reach {
    /// An element with a name of its own is in between.
    Labels,
    NamedByContent,
    Nearest,
}

/// The elements that name one id.
#[derive(Default)]
struct Named {
    by: HashSet<*mut Node>,
    /// The element with the id, null when the page has none. `None` until it is looked up, and again after an
    /// element with the id comes, goes or moves.
    target: Option<*const Node>,
}

/// The elements with `aria-labelledby` or `aria-errormessage`, by each id they name.
#[derive(Default)]
pub(super) struct References {
    by_id: HashMap<Box<str>, Named>,
    /// These are asked for their name and their error again, by [`Doc::send_names`] or by the next commit.
    asked: HashSet<*mut Node>,
}

unsafe fn referenced_ids<'a>(node: *const Node) -> impl Iterator<Item = &'a str> {
    let a11y: &'a crate::a11y::A11yProps = &(*node).a11y;
    [&a11y.labelled_by, &a11y.error_message].into_iter().flatten().flat_map(|ids| ids.split_whitespace())
}

impl References {
    pub(super) unsafe fn add(&mut self, node: *mut Node) {
        for id in referenced_ids(node) {
            self.by_id.entry(id.into()).or_default().by.insert(node);
        }
    }

    /// Call it before the ids of `node` change and before `node` is freed.
    pub(super) unsafe fn forget(&mut self, node: *mut Node) {
        if self.by_id.is_empty() {
            return;
        }
        for id in referenced_ids(node) {
            if let Some(named) = self.by_id.get_mut(id) {
                named.by.remove(&node);
                if named.by.is_empty() {
                    self.by_id.remove(id);
                }
            }
        }
        self.asked.remove(&node);
    }

    /// The id of `node` is not where it was.
    pub(super) unsafe fn forget_target(&mut self, node: *const Node) {
        if let Some(named) = (*node).id.as_deref().and_then(|id| self.by_id.get_mut(id)) {
            named.target = None;
        }
    }

    /// The id of `node` comes, goes, hides or shows: asks who points at it.
    pub(super) unsafe fn ask(&mut self, node: *const Node) {
        self.forget_target(node);
        self.ask_for(node);
    }

    unsafe fn ask_for(&mut self, target: *const Node) {
        if self.by_id.is_empty() {
            return;
        }
        if let Some(named) = (*target).id.as_deref().and_then(|id| self.by_id.get(id)) {
            self.asked.extend(&named.by);
        }
    }

    /// The first element of the page with `id`. Searches the page only after that element can have changed.
    unsafe fn target(&mut self, root: *const Node, id: &str) -> *const Node {
        let search = || {
            #[cfg(test)]
            SEARCHES.set(SEARCHES.get() + 1);
            find_node_by_id(root, id)
        };
        let Some(named) = self.by_id.get_mut(id) else { return search() };
        let target = *named.target.get_or_insert_with(search);
        debug_assert_eq!(target, find_node_by_id(root, id), "an element with the id `{id}` came or went unseen");
        target
    }

    /// All of `node` comes, goes, hides or shows: asks who points at an element in it.
    pub(super) unsafe fn ask_inside(&mut self, node: *const Node) {
        if self.by_id.is_empty() || node.is_null() {
            return;
        }
        self.ask(node);
        (*node).children.iter().for_each(|&child| self.ask_inside(child));
    }

    unsafe fn mark_asked(&mut self) {
        if !self.asked.is_empty() {
            std::mem::take(&mut self.asked).into_iter().for_each(|node| mark_dirty(node, DIRTY_A11Y));
        }
    }
}

impl DocCore {
    /// The name that `inside` gives to the nodes around it changed. Marks each one that is named by its content,
    /// up to a node with a name of its own, which hides the change from those further out.
    ///
    /// Returns whether it marked one, or whether `inside` is a label, which names a control in the next commit. Who
    /// points at one of them is asked, not marked.
    pub(super) unsafe fn rename_outer(&mut self, inside: *const Node) -> bool {
        self.rename_outer_until(inside, |_, _| false)
    }

    /// [`Self::rename_outer`] for a change in a restyle. Many nodes can change there at once, so it stops where an
    /// earlier walk of this restyle has marked everyone that this one would mark. That an ancestor is dirty does not
    /// say this: it can be dirty for another cause, and then nobody further out is marked.
    pub(super) unsafe fn rename_outer_once(&mut self, inside: *const Node) {
        let restyle = self.restyles << 2;
        self.rename_outer_until(inside, |outer, reach| {
            let now = restyle | reach as u64;
            let done = (*outer).renamed >= now;
            if !done {
                (*outer).renamed = now;
            }
            done
        });
    }

    unsafe fn rename_outer_until(&mut self, inside: *const Node, mut done: impl FnMut(*mut Node, Reach) -> bool) -> bool {
        #[cfg(test)]
        WALKS.set((WALKS.get().0 + 1, WALKS.get().1));
        self.references.ask_for(inside);
        // A label names its control by its own text and `aria-label` too, not only by what is inside it.
        let mut marked = names_another(&*inside);
        if marked {
            self.ask_labelled(inside);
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
            if names_another(n) {
                mark_dirty(outer, DIRTY_A11Y);
                marked = true;
                self.ask_labelled(outer);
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

    /// The words of `label` changed, and it still names the same control. One with a `for` names those with that id. One
    /// without it names the first control inside it, and what changed can be that control.
    unsafe fn ask_labelled(&mut self, label: *const Node) {
        match label_for(&*label) {
            None => self.labels_dirty = true,
            Some(id) if self.labels_dirty || self.labelled.contains(id) => {}
            Some(id) => _ = self.labelled.insert(id.into()),
        }
    }

    /// `child` comes, goes, hides or shows. `deep`: it can hold a label that [`Self::ask_in_page`] does not find.
    pub(super) unsafe fn rename_by_child(&mut self, child: *const Node, deep: bool) {
        // Only a restyle hides, shows or moves a pseudo-element, often many at once.
        if (*child).is_generated() {
            self.rename_outer_once(child);
        } else {
            self.rename_outer(child);
        }
        self.ask_in_page(child);
        self.labels_dirty = self.labels_dirty || deep && holds_label(child);
    }

    /// A subtree that is built before it comes into the page is asked once, when it comes: a commit can have been in
    /// between. So is one that moves, as the order of the labels is the order of their texts in the name.
    pub(super) unsafe fn ask_in_page(&mut self, child: *const Node) {
        let find_label = self.has_for && !self.labels_dirty;
        if (find_label || !self.references.by_id.is_empty()) && self.is_connected(child.cast_mut()) {
            self.references.ask_inside(child);
            self.labels_dirty = self.labels_dirty || find_label && holds_label(child);
        }
    }

    /// All `children` of one parent go. The nodes around them are the same for each, so one asks for all.
    pub(super) unsafe fn rename_by_cleared(&mut self, children: &[*mut Node]) {
        if let Some(&first) = children.first() {
            self.rename_outer(first);
            children.iter().for_each(|&child| self.ask_in_page(child));
            self.labels_dirty = self.labels_dirty || children.iter().any(|&child| holds_label(child));
        }
    }

    /// The name and the error of `node` now that a text which it points at changed, and nothing else did.
    /// `None`: only a commit can tell.
    unsafe fn renamed(&mut self, node: *mut Node) -> Option<(Option<String>, String)> {
        let (n, root) = (&*node, self.root);
        if n.view.is_null() || n.applied.a11y.is_none() || !self.is_connected(node) {
            return None;
        }
        let mut target = |id: &str| self.references.target(root, id);
        let by = n.a11y.labelled_by.as_deref().filter(|_| n.a11y.label.is_none());
        let name = by.map(|ids| referenced_from(Some(ids), &mut target));
        // Without a text there, the name comes from another source, such as a label.
        if name.as_deref() == Some("") {
            return None;
        }
        Some((name, error_message_from(node, target)))
    }

    /// Marks who takes a name or an error from an element that changed since the last commit. Call it once in a commit,
    /// after all that can change one.
    pub(super) unsafe fn mark_named_by_others(&mut self) {
        let labelled = std::mem::take(&mut self.labelled);
        if std::mem::take(&mut self.labels_dirty) {
            mark_labelled(self.root, &|_| true);
        } else if !labelled.is_empty() {
            mark_labelled(self.root, &|n| n.id.as_deref().is_some_and(|id| labelled.contains(id)));
        }
        self.references.mark_asked();
    }
}

/// Marks each element in `n` that a label can name, and that is one of `those`, for a new accessible name.
unsafe fn mark_labelled(n: *mut Node, those: &impl Fn(&Node) -> bool) {
    if n.is_null() || (*n).removed {
        return;
    }
    if named_by_another(&*n) && those(&*n) {
        mark_dirty(n, DIRTY_A11Y);
    }
    (*n).children.iter().for_each(|&c| mark_labelled(c, those));
}

impl<H: NativeHostConfig> Doc<H> {
    /// After a text that went to the host without a commit: sends the names that changed with it in the same way.
    pub(super) unsafe fn send_names(&mut self) {
        // With other changes in the page, the commit that they need finds the names too.
        if self.references.asked.is_empty() || (*self.root).dirty != 0 {
            return;
        }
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
                        (doc.labels_dirty, doc.restyles) = (false, doc.restyles + 1);
                        STEPS.set(0);
                        for text in order {
                            if once { doc.rename_outer_once(texts[text]) } else { _ = doc.rename_outer(texts[text]) }
                        }
                        let marked: Vec<bool> = boxes[1..].iter().map(|&node| (*node).dirty & DIRTY_A11Y != 0).collect();
                        (marked, (doc.labels_dirty, std::mem::take(&mut doc.labelled)), STEPS.get())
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
            assert!((*button).renamed != 0 && (*last).renamed != 0, "SETUP: the walk passed them");
            assert_eq!((*doc.create_node(Tag::View)).renamed, 0, "a new node has no past, whatever its address was before");
            assert_eq!(walked(&mut doc, button, ""), (2, 4));
            assert_eq!(name(button), "a*");
        }
    }

    #[test]
    fn each_document_counts_its_own_restyles() {
        unsafe {
            let [(mut old, old_button, _), (mut new, new_button, _)] = [deep(3, 1), deep(3, 1)];
            for turn in 0..20 {
                walked(&mut old, old_button, if turn % 2 == 0 { "words" } else { "" });
            }
            assert!(old.restyles > new.restyles + 10, "SETUP");
            for (class, want) in [("words", "a+"), ("", "a*")] {
                assert_eq!((walked(&mut new, new_button, class), name(new_button)), ((2, 4), want.into()));
                assert_eq!((walked(&mut old, old_button, class), name(old_button)), ((2, 4), want.into()));
            }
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
            doc.commit(400., 800.);
            let mut searches = |doc: &mut Doc<MockHostConfig>, from: u32| {
                SEARCHES.set(0);
                for i in from..from + 10 {
                    doc.set_text(text, &i.to_string());
                    assert_eq!((*root).dirty, 0, "no commit is needed");
                    assert_eq!((*named).applied.a11y.as_ref().unwrap().label, i.to_string());
                }
                SEARCHES.get()
            };
            assert_eq!(searches(&mut doc, 10), 2, "one for each id");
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

    /// Each commit searches the page for its labels once at most, and for no text that is in no label.
    #[test]
    fn a_commit_searches_the_page_once_for_all_labels_that_changed() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let mut add = |tag, attr: &str, value: &str| {
                let node = doc.create_node(tag);
                doc.set_attr(node, attr, Some(value));
                doc.insert_node(root, node, std::ptr::null_mut());
                node
            };
            let ids: Vec<String> = (0..20).map(|at| format!("f{at}")).collect();
            let labels: Vec<_> = ids.iter().map(|id| add(Tag::Text, "for", id)).collect();
            let fields: Vec<_> = ids.iter().map(|id| add(Tag::TextInput, "id", id)).collect();
            let other = add(Tag::Text, "id", "other");
            let mut searches = |changed: &[*mut Node], words: &str| {
                changed.iter().for_each(|&text| _ = doc.set_text(text, words));
                crate::a11y::name::LABEL_SEARCHES.set(0);
                doc.commit(400., 800.);
                assert!(doc.page_labels.is_none(), "no node is kept after the commit");
                crate::a11y::name::LABEL_SEARCHES.get()
            };
            assert_eq!(searches(&labels, "a"), 1, "the first screen");
            assert_eq!(searches(&labels[3..4], "b"), 1);
            assert_eq!(searches(&labels[..10], "c"), 1);
            assert_eq!(searches(&[other], "d"), 0);
            assert_eq!(searches(&[], ""), 0);
            let names: Vec<_> = fields.iter().map(|&field| name(field)).collect();
            assert_eq!(names, [["c"; 10], ["a"; 10]].concat());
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
