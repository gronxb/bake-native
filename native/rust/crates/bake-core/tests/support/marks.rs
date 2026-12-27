//! A mark has to reach the root: the walks of a commit go down only where a node has `DIRTY_SUBTREE`, and `mark_dirty` stops
//! at the first one that has it.
use bake_core::node::{DIRTY_SUBTREE, Node};

/// The marked nodes that no walk reaches after a commit, by their tag and the place among their siblings.
///
/// # Safety
/// `root` must be the root of a live document.
pub unsafe fn unreachable_marks(root: *const Node) -> Vec<String> {
    let mut found = Vec::new();
    let mut left = vec![(root, String::from("root"))];
    while let Some((node, path)) = left.pop() {
        let around = unsafe { (*node).dirty };
        for (i, &child) in unsafe { &(*node).children }.iter().enumerate() {
            let child = child.cast_const();
            let (tag, marks) = unsafe { ((*child).kind, (*child).dirty) };
            let path = format!("{path} > {i} {tag:?}");
            if marks != 0 && around & DIRTY_SUBTREE == 0 {
                found.push(format!("{path}: {marks:#x} in {around:#x}"));
            }
            left.push((child, path));
        }
    }
    found
}
