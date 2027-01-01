//! Who takes a name from the content of other nodes, and hears of each change of it.
use super::*;
use crate::a11y::name::{error_message_from, find_node_by_id, referenced_from};
use crate::a11y::{AppliedA11y, named_by_another, named_by_content, names_another};
use std::collections::{HashMap, HashSet};

#[cfg(test)]
thread_local! {
    /// How often the ancestors of a node were walked, and how many nodes were asked for a label.
    static WALKS: std::cell::Cell<(u32, u32)> = const { std::cell::Cell::new((0, 0)) };
    /// How often a page was searched for an id.
    static SEARCHES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

unsafe fn holds_label(n: *const Node) -> bool {
    #[cfg(test)]
    WALKS.set((WALKS.get().0, WALKS.get().1 + 1));
    names_another(&*n) || (*n).children.iter().any(|&c| !c.is_null() && holds_label(c))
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
        if let Some(named) = (*target).id.as_deref().and_then(|id| self.by_id.get(id)) {
            self.asked.extend(&named.by);
        }
    }

    /// The text of `node` changed: asks who points at it or at an element around it.
    unsafe fn ask_outer(&mut self, mut node: *const Node) {
        while !self.by_id.is_empty() && !node.is_null() {
            self.ask_for(node);
            node = (*node).parent;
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

    pub(super) unsafe fn mark_asked(&mut self) {
        if !self.asked.is_empty() {
            std::mem::take(&mut self.asked).into_iter().for_each(|node| mark_dirty(node, DIRTY_A11Y));
        }
    }
}

impl DocCore {
    /// The name that `inside` gives to the nodes around it changed. Marks each one that is named by its content,
    /// up to a node with a name of its own, which hides the change from those further out.
    ///
    /// Returns whether it marked one. Who points at one of them is asked, not marked.
    pub(super) unsafe fn rename_outer(&mut self, inside: *const Node) -> bool {
        #[cfg(test)]
        WALKS.set((WALKS.get().0 + 1, WALKS.get().1));
        self.references.ask_outer(inside);
        let mut marked = false;
        let mut found = false;
        let mut seen = true;
        let mut outer = (*inside).parent;
        while !outer.is_null() && !(*outer).is_root {
            let n = &*outer;
            // A label also chooses its control by the nodes inside it, so nothing hides a change from it.
            if names_another(n) {
                mark_dirty(outer, DIRTY_A11Y);
                marked = true;
                self.labels_dirty = true;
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

    /// `child` comes, goes, hides or shows. `deep`: it can hold a label that was not seen on its own. React builds
    /// a subtree bottom-up, so a label in a new one was seen when it came into its own parent.
    pub(super) unsafe fn rename_by_child(&mut self, child: *const Node, deep: bool) {
        self.rename_outer(child);
        self.ask_in_page(child);
        self.labels_dirty = self.labels_dirty || if deep { holds_label(child) } else { names_another(&*child) };
    }

    /// A subtree that is built before it comes into the page is asked once, when it comes.
    unsafe fn ask_in_page(&mut self, child: *const Node) {
        if !self.references.by_id.is_empty() && self.is_connected(child.cast_mut()) {
            self.references.ask_inside(child);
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

    /// Marks every element another can name for a new accessible name.
    pub(super) unsafe fn mark_labelable_dirty(&mut self) {
        unsafe fn walk(n: *mut Node) {
            if n.is_null() || (*n).removed {
                return;
            }
            if named_by_another(&*n) {
                mark_dirty(n, DIRTY_A11Y);
            }
            (*n).children.iter().for_each(|&c| walk(c));
        }
        walk(self.root);
    }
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
