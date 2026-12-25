//! Which children restyle after their parent's child list changed (`bake_css::Positions`).
//!
//! The parents remember no copy of their children: how many at each end stayed, and who was first and last.

use super::*;
use bake_css::{InvalidationIndex, Reach};

/// One parent since the last style pass.
struct Change {
    /// Children before the first and after the last change.
    before: usize,
    after: usize,
    /// Only compared. The node can be gone.
    first: *const Node,
    last: *const Node,
    /// COUNT ONLY, never to land and never timed: how often this parent changed, and who noted it last.
    noted: usize,
    by: &'static std::panic::Location<'static>,
}

/// COUNT ONLY: what no style pass has read when the document goes.
impl Drop for ChildChanges {
    fn drop(&mut self) {
        for change in self.0.values() {
            println!("LEFT noted {} by {}", change.noted, change.by);
        }
    }
}

/// The changed parents. Empties with each style pass and keeps its capacity.
#[derive(Default)]
pub(super) struct ChildChanges(std::collections::HashMap<*mut Node, Change>);

unsafe fn ends(children: &[*mut Node]) -> [*const Node; 2] {
    let sibling = |c: &&*mut Node| (***c).is_sibling();
    [children.iter().find(sibling), children.iter().rev().find(sibling)].map(|c| c.map_or(std::ptr::null(), |&c| c))
}

impl DocCore {
    /// Call before a child comes or goes. `before` and `after`: the other children on each side of it.
    #[track_caller]
    pub(super) unsafe fn note_child_change(&mut self, parent: *mut Node, before: usize, after: usize) {
        // The children of a new parent are new to the style pass too. A removed one can be freed.
        let styled = !(*parent).removed && ((*parent).is_root || (*parent).relational_key.is_some());
        if !styled || !self.css.invalidation().is_some_and(|index| index.reads_child_list) {
            return;
        }
        let by = std::panic::Location::caller();
        let change = self.child_changes.0.entry(parent).or_insert_with(|| {
            let [first, last] = ends(&(*parent).children);
            Change { before, after, first, last, noted: 0, by }
        });
        change.before = change.before.min(before);
        change.after = change.after.min(after);
        change.noted += 1;
        change.by = by;
    }

    /// Call before a node goes to another parent, whose ancestors its subtree can match.
    pub(super) unsafe fn restyle_moved(&mut self, node: *mut Node) {
        if (*node).relational_key.is_some() && self.css.invalidation().is_some_and(|index| index.ancestors) {
            mark_dirty(node, DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT);
        }
    }
}

impl ChildChanges {
    /// Before a node is removed or freed: its address can come back.
    pub(super) fn forget(&mut self, parent: *mut Node) {
        if !self.0.is_empty() {
            self.0.remove(&parent);
        }
    }

    pub(super) fn clear(&mut self) {
        self.0.clear();
    }

    pub(super) unsafe fn mark(&self, parent: *mut Node, index: &InvalidationIndex, marks: &mut Vec<(*mut Node, u16)>) {
        let Some(change) = self.0.get(&parent) else { return };
        let children = &(*parent).children;
        println!("REACHED noted {} children {}", change.noted, children.len());
        let asked = &index.positions;
        let start = change.before;
        let end = children.len() - change.after;
        let [first, last] = ends(children);
        let from = if index.has_siblings || !asked.from_end.is_empty() {
            0
        } else {
            // The child before the change can be the new last one.
            children[..start].iter().rposition(|&c| (*c).is_sibling()).unwrap_or(start)
        };
        let to_the_end = !asked.from_start.is_empty() || !asked.following.is_empty();
        let mut next = true;
        let mut carried = Reach::default();
        for (i, &c) in children.iter().enumerate().skip(from) {
            if i >= end && !next && !to_the_end && carried.siblings == 0 {
                break;
            }
            let n = &*c;
            if !n.is_sibling() {
                continue;
            }
            let is_next = i >= end && std::mem::take(&mut next);
            let mut reach = (carried.siblings > 0).then(|| carried.one_further());
            // A new child restyles anyway, and what follows it asks for itself.
            if n.relational_key.is_some() {
                let css = crate::css_bridge::NodeCssHandle(c);
                let mut ask = |moved: bool, subjects: &bake_css::Subjects| {
                    if moved && let Some(r) = subjects.reach(bake_css::CssElement::tag(&css), n.id.as_deref(), &n.classes) {
                        reach = Some(reach.map_or(r, |old| old.merge(r)));
                    }
                };
                ask(std::ptr::eq(c, first) != std::ptr::eq(c, change.first), &asked.first);
                ask(std::ptr::eq(c, last) != std::ptr::eq(c, change.last), &asked.last);
                ask((start..end).contains(&i) || is_next, &asked.adjacent);
                ask(i >= start, &asked.following);
                ask(i >= start, &asked.from_start);
                ask(i < end, &asked.from_end);
                if i < end && index.has_siblings
                    && index.has_subject(n.kind.css_tag_name(), n.id.as_deref(), &n.classes)
                {
                    let has = Reach { siblings: 0, subtree: index.has_relational };
                    reach = Some(reach.map_or(has, |old| old.merge(has)));
                }
            }
            carried = reach.unwrap_or_default();
            if let Some(reach) = reach {
                marks.push((c, DIRTY_STYLE | if reach.subtree { DIRTY_RESTYLE_SUBTREE } else { 0 }));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;

    #[test]
    fn the_built_in_styles_ask_no_child_for_its_place() {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe {
            doc.load_stylesheet(".x { opacity: 0.5 }");
            doc.commit(400., 800.);
            assert!(!doc.css.invalidation().unwrap().reads_child_list);
            let list = doc.create_baked_node(Tag::View);
            doc.insert_node(doc.root, list, std::ptr::null_mut());
            assert!(doc.child_changes.0.is_empty());
        }
    }
}
