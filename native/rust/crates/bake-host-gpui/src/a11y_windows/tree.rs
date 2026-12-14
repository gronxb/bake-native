//! Platform-independent UIA flattened tree representation, sibling navigation, hit-testing,
//! structure diffing, and property-change diffing.

use std::collections::HashMap;

use bake_core::style::Frame;

use super::mapping::{is_meaningful_uia_node, uia_expand_collapse_state, uia_toggle_state};
use crate::a11y::DesktopA11yNode;

#[derive(Debug, Clone)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) struct FlatUiaNode {
    pub node: DesktopA11yNode,
    pub parent_key: Option<u64>,
    pub child_keys: Vec<u64>,
}

#[derive(Debug, Clone, Default)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) struct FlattenedUiaTree {
    pub roots: Vec<u64>,
    pub nodes: HashMap<u64, FlatUiaNode>,
    pub focused_key: Option<u64>,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
impl FlattenedUiaTree {
    pub fn from_root(root: &DesktopA11yNode) -> Self {
        let mut out = Self::default();
        fn collect(
            node: &DesktopA11yNode,
            parent_key: Option<u64>,
            out: &mut FlattenedUiaTree,
        ) -> Vec<u64> {
            if !is_meaningful_uia_node(node) {
                let mut promoted = Vec::new();
                for c in &node.children {
                    promoted.extend(collect(c, parent_key, out));
                }
                return promoted;
            }
            if node.focused {
                out.focused_key = Some(node.node_key);
            }
            let mut child_keys = Vec::new();
            for c in &node.children {
                child_keys.extend(collect(c, Some(node.node_key), out));
            }
            let mut stripped = node.clone();
            stripped.children.clear();
            out.nodes.insert(
                node.node_key,
                FlatUiaNode {
                    node: stripped,
                    parent_key,
                    child_keys,
                },
            );
            vec![node.node_key]
        }
        out.roots = collect(root, None, &mut out);
        out
    }

    pub fn sibling_next(&self, key: u64) -> Option<u64> {
        let parent_key = self.nodes.get(&key)?.parent_key;
        let siblings = match parent_key {
            Some(pk) => &self.nodes.get(&pk)?.child_keys,
            None => &self.roots,
        };
        let pos = siblings.iter().position(|&k| k == key)?;
        siblings.get(pos + 1).copied()
    }

    pub fn sibling_prev(&self, key: u64) -> Option<u64> {
        let parent_key = self.nodes.get(&key)?.parent_key;
        let siblings = match parent_key {
            Some(pk) => &self.nodes.get(&pk)?.child_keys,
            None => &self.roots,
        };
        let pos = siblings.iter().position(|&k| k == key)?;
        if pos == 0 {
            None
        } else {
            siblings.get(pos - 1).copied()
        }
    }

    /// Deepest node whose bounding box contains `(x, y)` in logical CSS pixels.
    pub fn hit_test(&self, x: f32, y: f32) -> Option<u64> {
        fn hit_frame(f: Frame, x: f32, y: f32) -> bool {
            f.w > 0.0 && f.h > 0.0 && x >= f.x && y >= f.y && x <= f.x + f.w && y <= f.y + f.h
        }
        fn walk(tree: &FlattenedUiaTree, key: u64, x: f32, y: f32) -> Option<u64> {
            let entry = tree.nodes.get(&key)?;
            // Search children in reverse paint order so top-most overlays win.
            for &ck in entry.child_keys.iter().rev() {
                if let Some(hit) = walk(tree, ck, x, y) {
                    return Some(hit);
                }
            }
            if hit_frame(entry.node.frame, x, y) {
                Some(key)
            } else {
                None
            }
        }
        for &rk in self.roots.iter().rev() {
            if let Some(hit) = walk(self, rk, x, y) {
                return Some(hit);
            }
        }
        None
    }
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) enum UiaPropertyChange {
    Value { old: String, new: String },
    ToggleState { old: i32, new: i32 },
    ExpandCollapseState { old: i32, new: i32 },
    IsSelected { old: bool, new: bool },
    RangeValue { old: f64, new: f64 },
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn has_structure_changed(prev: &FlattenedUiaTree, next: &FlattenedUiaTree) -> bool {
    prev.roots != next.roots
        || prev.nodes.len() != next.nodes.len()
        || next.nodes.iter().any(|(k, v)| {
            prev.nodes
                .get(k)
                .is_none_or(|p| p.child_keys != v.child_keys || p.parent_key != v.parent_key)
        })
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn diff_property_changes(
    prev: &FlattenedUiaTree,
    next: &FlattenedUiaTree,
) -> Vec<(u64, UiaPropertyChange)> {
    let mut evs = Vec::new();
    for (&key, cur) in &next.nodes {
        let Some(prev_entry) = prev.nodes.get(&key) else {
            continue;
        };
        if prev_entry.node.value != cur.node.value {
            evs.push((
                key,
                UiaPropertyChange::Value {
                    old: prev_entry.node.value.clone(),
                    new: cur.node.value.clone(),
                },
            ));
        }
        let pt = uia_toggle_state(&prev_entry.node);
        let ct = uia_toggle_state(&cur.node);
        if pt != ct {
            evs.push((key, UiaPropertyChange::ToggleState { old: pt, new: ct }));
        }
        if prev_entry.node.expanded != cur.node.expanded {
            evs.push((
                key,
                UiaPropertyChange::ExpandCollapseState {
                    old: uia_expand_collapse_state(&prev_entry.node),
                    new: uia_expand_collapse_state(&cur.node),
                },
            ));
        }
        if prev_entry.node.selected != cur.node.selected {
            evs.push((
                key,
                UiaPropertyChange::IsSelected {
                    old: prev_entry.node.selected,
                    new: cur.node.selected,
                },
            ));
        }
        if prev_entry.node.range_now != cur.node.range_now {
            if let (Some(old_v), Some(new_v)) = (prev_entry.node.range_now, cur.node.range_now) {
                evs.push((
                    key,
                    UiaPropertyChange::RangeValue {
                        old: old_v,
                        new: new_v,
                    },
                ));
            }
        }
    }
    evs
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::a11y_windows::mapping::test_node;

    #[test]
    fn flattened_tree_elides_anonymous_generics_and_hit_tests_deepest_overlay() {
        let mut root = test_node(1, "generic");
        let mut wrapper = test_node(2, "generic");
        let mut btn = test_node(3, "button");
        btn.label = "Save".into();
        btn.frame = Frame {
            x: 10.0,
            y: 20.0,
            w: 80.0,
            h: 32.0,
        };
        let mut dialog_btn = test_node(4, "button");
        dialog_btn.label = "Confirm".into();
        dialog_btn.focused = true;
        dialog_btn.frame = Frame {
            x: 20.0,
            y: 25.0,
            w: 60.0,
            h: 24.0,
        };
        wrapper.children.push(btn);
        root.children.push(wrapper);
        root.children.push(dialog_btn);

        let flat = FlattenedUiaTree::from_root(&root);
        assert_eq!(flat.roots, vec![3, 4]);
        assert!(!flat.nodes.contains_key(&1));
        assert!(!flat.nodes.contains_key(&2));
        assert_eq!(flat.focused_key, Some(4));
        assert_eq!(flat.sibling_next(3), Some(4));
        assert_eq!(flat.sibling_prev(4), Some(3));
        assert_eq!(flat.sibling_prev(3), None);
        assert_eq!(flat.hit_test(30.0, 30.0), Some(4));
        assert_eq!(flat.hit_test(12.0, 22.0), Some(3));
        assert_eq!(flat.hit_test(200.0, 200.0), None);
    }

    #[test]
    fn structure_and_property_diffing_detect_all_uia_changes() {
        let mut root1 = test_node(1, "main");
        let mut cb = test_node(2, "checkbox");
        cb.checked = Some(false);
        let mut slider = test_node(3, "slider");
        slider.range_now = Some(2.0);
        let mut input = test_node(4, "textbox");
        input.value = "a".into();
        root1.children = vec![cb, slider, input];

        let mut root2 = root1.clone();
        root2.children[0].checked = Some(true);
        root2.children[1].range_now = Some(5.0);
        root2.children[2].value = "ab".into();

        let flat1 = FlattenedUiaTree::from_root(&root1);
        let flat2 = FlattenedUiaTree::from_root(&root2);
        assert!(!has_structure_changed(&flat1, &flat2));

        let changes = diff_property_changes(&flat1, &flat2);
        assert!(changes.contains(&(2, UiaPropertyChange::ToggleState { old: 0, new: 1 })));
        assert!(changes.contains(&(3, UiaPropertyChange::RangeValue { old: 2.0, new: 5.0 })));
        assert!(changes.contains(&(
            4,
            UiaPropertyChange::Value {
                old: "a".into(),
                new: "ab".into()
            }
        )));

        root2.children.push(test_node(5, "button"));
        let flat3 = FlattenedUiaTree::from_root(&root2);
        assert!(has_structure_changed(&flat2, &flat3));
    }
}
