use super::{A11yAnnouncement, DesktopA11yNode};
use std::collections::{HashMap, HashSet};

/// Tracks `aria-live` regions across commits and records announcements whenever their text changes.
/// A region that a modal covered comes back silently, whatever its text is then, as in Chromium.
#[derive(Debug, Default)]
pub struct A11yLiveTracker {
    last_text: HashMap<u64, String>,
    /// The regions a modal covered when the tree was last seen.
    covered: HashSet<u64>,
    pub announcements: Vec<A11yAnnouncement>,
}

impl A11yLiveTracker {
    /// Commits only need a second accessibility snapshot for announcements. Check the raw
    /// live flag before computing names, screen bounds or reading order. A previously tracked
    /// region still needs one observation on removal, even when it was covered by a modal.
    pub(crate) fn needs_snapshot(&self, doc: &super::Doc) -> bool {
        unsafe fn any_live(node: *const bake_core::node::Node) -> bool {
            let Some(node) = (unsafe { node.as_ref() }) else { return false };
            node.a11y.live_region != 0 || node.children.iter().any(|&child| unsafe { any_live(child) })
        }
        // The document owns the attached nodes for the duration of this immutable walk.
        !self.last_text.is_empty() || !self.covered.is_empty() || unsafe { any_live(doc.root) }
    }

    /// `covered`: the regions that are not in `tree` because a modal covers them.
    pub fn observe(&mut self, tree: &DesktopA11yNode, covered: HashSet<u64>) {
        let mut live_keys = HashMap::new();
        fn walk(n: &DesktopA11yNode, seen: &mut HashMap<u64, (&'static str, String, String)>) {
            if let Some(politeness) = n.live_region {
                let text = n.aggregate_text();
                seen.insert(n.node_key, (politeness, text, n.test_id.clone()));
            }
            for c in &n.children {
                walk(c, seen);
            }
        }
        walk(tree, &mut live_keys);

        self.last_text.retain(|k, _| live_keys.contains_key(k));
        for (key, (politeness, text, test_id)) in live_keys {
            let changed = match self.last_text.get(&key) {
                Some(prev) => prev != &text,
                None => !self.covered.contains(&key),
            };
            if changed && !text.is_empty() {
                self.announcements.push(A11yAnnouncement {
                    politeness,
                    text: text.clone(),
                    test_id,
                    node_key: key,
                });
                if self.announcements.len() > 128 {
                    self.announcements.remove(0);
                }
            }
            self.last_text.insert(key, text);
        }
        self.covered = covered;
    }
}

#[test]
fn live_region_announces_changes_and_forgets_removed_nodes() {
    let mut tracker = A11yLiveTracker::default();
    let mut node = DesktopA11yNode {
        node_key: 1,
        label: "One".into(),
        live_region: Some("polite"),
        ..Default::default()
    };
    tracker.observe(&node, HashSet::new());
    tracker.observe(&node, HashSet::new());
    assert_eq!(tracker.announcements.len(), 1);
    node.label = "Two".into();
    tracker.observe(&node, HashSet::new());
    assert_eq!(tracker.announcements[1].text, "Two");
    tracker.observe(&DesktopA11yNode::default(), HashSet::new());
    tracker.observe(&node, HashSet::new());
    assert_eq!(tracker.announcements.len(), 3);
}
