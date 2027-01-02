//! Which elements take a name or an error from the element with an id, and which labels name it: one table by id.
use super::*;
use crate::a11y::name::{find_node_by_id, label_for, root_of};
use crate::a11y::named_by_another;
use std::collections::HashMap;
#[cfg(debug_assertions)]
use std::collections::HashSet;

mod nodes;
pub(crate) use nodes::NodeSet;
use nodes::{Found, Nodes};

#[cfg(test)]
thread_local! {
    /// How often a page was searched for the elements with the ids of the table.
    pub(super) static SEARCHES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    /// How many nodes were looked at to find who names whom.
    pub(crate) static VISITS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// What the page says about one id.
#[derive(Default)]
struct Named {
    /// The elements with the id in their `aria-labelledby` or `aria-errormessage`.
    by: Nodes,
    /// The labels with the id in their `for`.
    labels: Nodes,
    /// The elements with the id. [`Found::Unknown`] until they are looked up, and again after one comes, goes or moves.
    elements: Found,
}

impl Named {
    unsafe fn press_labels(&self) -> impl Iterator<Item = *mut Node> {
        self.labels.iter().filter(|&label| (*label).handlers & HANDLER_PRESS != 0)
    }
}

/// The ids that an `aria-labelledby`, an `aria-errormessage` or a `for` names. Empty in a page without them.
#[derive(Default)]
pub(crate) struct References {
    by_id: HashMap<Box<str>, Named>,
    /// These are asked for their name and their error again, by the next commit.
    pub(super) asked: NodeSet,
    /// The labels that only got other words: the next commit names their controls again.
    pub(super) relabelled: NodeSet,
    /// Empty outside of [`Self::take_asked`] and its caller. It only keeps its memory, so a later change allocates nothing.
    pub(super) in_order: Vec<(u64, *mut Node)>,
    /// The living nodes that were in one of these lists.
    #[cfg(debug_assertions)]
    ever_listed: HashSet<*mut Node>,
}

unsafe fn referenced_ids<'a>(node: *const Node) -> impl Iterator<Item = &'a str> {
    let a11y: &'a crate::a11y::A11yProps = &(*node).a11y;
    [&a11y.labelled_by, &a11y.error_message].into_iter().flatten().flat_map(|ids| ids.split_whitespace())
}

impl References {
    pub(super) fn is_empty(&self) -> bool {
        self.by_id.is_empty()
    }

    /// Whether someone is to be asked for a new name.
    pub(super) fn waits(&self) -> bool {
        !self.relabelled.is_empty() || !self.asked.is_empty()
    }

    pub(super) unsafe fn add(&mut self, node: *mut Node) {
        for id in referenced_ids(node) {
            self.listed(node);
            self.by_id.entry(id.into()).or_default().by.insert(node);
        }
    }

    pub(super) unsafe fn add_label(&mut self, label: *mut Node) {
        if let Some(id) = label_for(&*label) {
            self.listed(label);
            self.by_id.entry(id.into()).or_default().labels.insert(label);
        }
    }

    /// The labels whose `for` is `id`, in no order. Some can be outside the page.
    pub(crate) fn labels(&self, id: &str) -> impl Iterator<Item = *const Node> {
        self.by_id.get(id).into_iter().flat_map(|named| named.labels.iter().map(<*mut Node>::cast_const))
    }

    fn forget_in(&mut self, id: &str, forget: impl FnOnce(&mut Named)) {
        // Mostly one element has the id, so its entry goes with it: one search, not one to find and one to remove it.
        if let Some((id, mut named)) = self.by_id.remove_entry(id) {
            forget(&mut named);
            if !named.by.is_empty() || !named.labels.is_empty() {
                self.by_id.insert(id, named);
            }
        }
    }

    /// `node` goes for good, or its memory does: nothing here points at it after that. It is called for each such node, and
    /// one that never was in a list pays one check. [`Named::elements`] is not looked at: it has only elements of the page,
    /// and [`Self::ask_inside`] empties it when one leaves. Only a generated box leaves without that.
    #[inline]
    pub(super) unsafe fn forget_node(&mut self, node: *mut Node) {
        if (*node).in_references {
            self.forget(node);
            self.forget_label(node);
            if (*node).is_generated() {
                self.forget_target(node);
            }
        }
    }

    /// Call it before the ids of `node` change.
    pub(super) unsafe fn forget(&mut self, node: *mut Node) {
        // `remove` finds the hash of the node first, also in an empty set.
        if !self.asked.is_empty() {
            self.asked.remove(&node);
        }
        if self.by_id.is_empty() {
            return;
        }
        for id in referenced_ids(node) {
            self.forget_in(id, |named| named.by.remove(node));
        }
    }

    /// Call it before the `for` of `label` changes.
    pub(super) unsafe fn forget_label(&mut self, label: *mut Node) {
        if !self.relabelled.is_empty() {
            self.relabelled.remove(&label);
        }
        if self.by_id.is_empty() {
            return;
        }
        if let Some(id) = label_for(&*label) {
            self.forget_in(id, |named| named.labels.remove(label));
        }
    }

    /// `label` got other words, and nothing else changed.
    pub(super) unsafe fn relabel_later(&mut self, label: *mut Node) {
        self.listed(label);
        self.relabelled.insert(label);
    }

    /// `node` enters one of the lists.
    unsafe fn listed(&mut self, node: *mut Node) {
        (*node).in_references = true;
        #[cfg(debug_assertions)]
        self.ever_listed.insert(node);
    }

    /// For each freed node of a debug build: its flag says whether it ever was in a list, and it is in none now. While the
    /// table is small, as in the tests, all of it is searched. In a large one a node is looked for under its own ids.
    #[cfg(debug_assertions)]
    pub(super) unsafe fn check_freed(&mut self, node: *mut Node) {
        assert_eq!((*node).in_references, self.ever_listed.remove(&node), "the flag of a freed node, and whether a list had it");
        let has = |named: &Named| named.by.iter().chain(named.labels.iter()).chain(named.elements.known().into_iter().flatten().copied()).any(|one| one == node);
        let own = referenced_ids(node).chain(label_for(&*node)).chain((*node).id.as_deref());
        let found = if self.by_id.len() <= 64 { self.by_id.values().any(has) } else { own.filter_map(|id| self.by_id.get(id)).any(has) };
        assert!(!found && !self.asked.contains(&node) && !self.relabelled.contains(&node), "a freed node is still asked for a name");
    }

    /// Who is asked, in an order that is the same in each run: by the number that a node gets when it is made. The set is
    /// in the order of the addresses, which the host must not see. Give the list back to `in_order`, empty.
    pub(super) unsafe fn take_asked(&mut self) -> Vec<(u64, *mut Node)> {
        let mut nodes = std::mem::take(&mut self.in_order);
        nodes.extend(self.asked.drain().map(|node| ((*node).layout_id.into(), node)));
        nodes.sort_unstable_by_key(|&(number, _)| number);
        nodes
    }

    /// The id of `node` is not where it was.
    pub(super) unsafe fn forget_target(&mut self, node: *const Node) {
        if let Some(named) = (*node).id.as_deref().and_then(|id| self.by_id.get_mut(id)) {
            named.elements = Found::Unknown;
        }
    }

    /// The id of `node` comes or goes: asks who points at it.
    pub(super) unsafe fn ask(&mut self, node: *const Node) {
        self.forget_target(node);
        self.ask_for(node);
        self.ask_labels(node);
    }

    /// `node` comes, goes, or can start or stop to be a control. A label with a press handler tells the host of a press
    /// of its own only while it has no control, so each one with a `for` for `node` is asked.
    pub(super) unsafe fn ask_labels(&mut self, node: *const Node) {
        if self.by_id.is_empty() {
            return;
        }
        if let Some(named) = (*node).id.as_deref().and_then(|id| self.by_id.get(id)) {
            self.asked.extend(named.press_labels());
        }
    }

    pub(super) unsafe fn ask_for(&mut self, target: *const Node) {
        if self.by_id.is_empty() {
            return;
        }
        if let Some(named) = (*target).id.as_deref().and_then(|id| self.by_id.get(id)) {
            self.asked.extend(named.by.iter());
        }
    }

    /// The elements of the page with `id`. Searches the page only after one of them can have changed, and then for
    /// all ids of the table together.
    pub(super) unsafe fn elements(&mut self, root: *mut Node, id: &str) -> &[*mut Node] {
        if self.by_id.get(id).is_some_and(|named| named.elements.known().is_none()) {
            #[cfg(test)]
            SEARCHES.set(SEARCHES.get() + 1);
            self.by_id.values_mut().for_each(|named| named.elements = Found::None);
            self.find_elements(root);
        }
        let found = self.by_id.get(id).and_then(|named| named.elements.known()).unwrap_or_default();
        debug_assert_eq!(
            found.first().map_or(std::ptr::null(), |&first| first.cast_const()),
            if self.by_id.contains_key(id) { find_node_by_id(root, id) } else { std::ptr::null() },
            "an element with the id `{id}` came or went unseen"
        );
        found
    }

    /// Asks the elements with `id` that a label can name, and who takes that name from them.
    pub(super) unsafe fn ask_labelable(&mut self, root: *mut Node, id: &str) {
        let mut asked = std::mem::take(&mut self.asked);
        let mut named = false;
        for &node in self.elements(root, id) {
            #[cfg(test)]
            VISITS.set(VISITS.get() + 1);
            if named_by_another(&*node) {
                (*node).in_references = true;
                asked.insert(node);
                named = true;
            }
        }
        if named && let Some(named) = self.by_id.get(id) {
            asked.extend(named.by.iter());
        }
        #[cfg(debug_assertions)]
        {
            let listed: Vec<_> = self.elements(root, id).iter().copied().filter(|node| asked.contains(node)).collect();
            self.ever_listed.extend(listed);
        }
        self.asked = asked;
    }

    unsafe fn find_elements(&mut self, node: *mut Node) {
        if node.is_null() || (*node).removed {
            return;
        }
        #[cfg(test)]
        VISITS.set(VISITS.get() + 1);
        if let Some(named) = (*node).id.as_deref().and_then(|id| self.by_id.get_mut(id)) {
            named.elements.push(node);
            if (*node).is_generated() {
                self.listed(node);
            }
        }
        (*node).children.iter().for_each(|&child| self.find_elements(child));
    }

    /// The first element of the page with `id`, which an element of the table names.
    pub(super) unsafe fn target(&mut self, root: *mut Node, id: &str) -> *const Node {
        self.elements(root, id).first().map_or(std::ptr::null(), |&first| first)
    }

    /// The first element with `id` in the page of `node`. Searches the page only when the table does not know it.
    pub(crate) unsafe fn first(&self, node: *const Node, id: &str) -> *const Node {
        let Some(found) = self.by_id.get(id).and_then(|named| named.elements.known()) else {
            #[cfg(test)]
            SEARCHES.set(SEARCHES.get() + 1);
            return find_node_by_id(root_of(node), id);
        };
        let first = found.first().map_or(std::ptr::null(), |&first| first.cast_const());
        debug_assert_eq!(first, find_node_by_id(root_of(node), id), "an element with the id `{id}` came or went unseen");
        first
    }

    /// All of `node` comes, goes, hides or shows: asks who points at an element in it. `moved`: it comes or goes. One
    /// that hides or shows keeps its place in the page, so what was found for the ids stays right.
    pub(super) unsafe fn ask_inside(&mut self, node: *const Node, moved: bool) {
        if self.by_id.is_empty() || node.is_null() {
            return;
        }
        if let Some(named) = (*node).id.as_deref().and_then(|id| self.by_id.get_mut(id)) {
            if moved {
                named.elements = Found::Unknown;
                self.asked.extend(named.press_labels());
            }
            self.asked.extend(named.by.iter());
        }
        (*node).children.iter().for_each(|&child| self.ask_inside(child, moved));
    }

    /// Marks who is asked, and looks up the elements that each one names: all of them together, for [`Self::first`].
    pub(super) unsafe fn mark_asked(&mut self, root: *mut Node) {
        let mut asked = std::mem::take(&mut self.asked);
        for node in asked.drain() {
            mark_dirty(node, DIRTY_A11Y);
            for id in referenced_ids(node).chain(label_for(&*node)) {
                self.elements(root, id);
            }
        }
        self.asked = asked;
    }
}
