//! What assistive technology reaches while a layer traps the focus: the same layers as the focus
//! ([`OverlayStack::reachable`]). The page and every other layer are left out.

use std::collections::HashSet;

use super::AxNodeSnapshot;
use crate::node::Node;
use crate::overlay::OverlayStack;

pub(crate) fn node_key(node: *const Node) -> u64 {
    (node as usize as u64) & 0x0000_FFFF_FFFF_FFFF
}

/// Leaves only the reachable layers in the tree of the document, right below its root.
pub(crate) fn keep_reachable(root: &mut AxNodeSnapshot, overlays: &OverlayStack) {
    let Some(reachable) = overlays.reachable() else { return };
    let layers: Vec<(u64, bool)> = overlays.entries.iter()
        .map(|e| (node_key(e.node), reachable.iter().any(|r| r.node == e.node)))
        .collect();
    let page = std::mem::take(&mut root.children);
    keep(page, false, &layers, &mut root.children);
}

/// Moves what is reachable from `nodes` to `out`. A node belongs to the nearest layer around it.
fn keep(nodes: Vec<AxNodeSnapshot>, inside: bool, layers: &[(u64, bool)], out: &mut Vec<AxNodeSnapshot>) {
    for mut node in nodes {
        let inside = layers.iter().find(|l| l.0 == node.node_key).map_or(inside, |l| l.1);
        let below = std::mem::take(&mut node.children);
        if inside {
            keep(below, true, layers, &mut node.children);
            out.push(node);
        } else {
            keep(below, false, layers, out);
        }
    }
}

/// The keys of the live regions that [`keep_reachable`] leaves out. Empty when nothing is covered.
pub(crate) unsafe fn covered_live_regions(root: *const Node, overlays: &OverlayStack) -> HashSet<u64> {
    unsafe fn walk(node: *const Node, inside: bool, overlays: &OverlayStack, out: &mut HashSet<u64>) {
        let inside = if overlays.is_open(node) { overlays.is_reachable(node) } else { inside };
        if !inside && (*node).a11y.live_region != 0 {
            out.insert(node_key(node));
        }
        for &child in &(*node).children {
            walk(child, inside, overlays, out);
        }
    }
    let mut out = HashSet::new();
    if !root.is_null() && overlays.reachable().is_some() {
        walk(root, false, overlays, &mut out);
    }
    out
}
