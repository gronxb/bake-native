use super::{A11yAnnouncement, DesktopA11yNode};
use std::collections::HashMap;

/// Tracks `aria-live` regions across commits and records announcements whenever their text changes.
#[derive(Debug, Default)]
pub struct A11yLiveTracker {
    last_text: HashMap<u64, String>,
    pub announcements: Vec<A11yAnnouncement>,
}

impl A11yLiveTracker {
    pub fn observe(&mut self, tree: &DesktopA11yNode) {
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
                None => !text.is_empty(),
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
    tracker.observe(&node);
    tracker.observe(&node);
    assert_eq!(tracker.announcements.len(), 1);
    node.label = "Two".into();
    tracker.observe(&node);
    assert_eq!(tracker.announcements[1].text, "Two");
    tracker.observe(&DesktopA11yNode::default());
    tracker.observe(&node);
    assert_eq!(tracker.announcements.len(), 3);
}
