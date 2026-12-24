//! Where the layers of the window are in the accessibility tree. An open modal, and every layer
//! above it, is drawn over the whole window, from the window's top. The page starts lower, below the
//! title bar. The tree gives every frame from the page's top.

use bake_core::overlay::OverlayStack;

use super::{DesktopA11yNode, node_key_of};

/// The key of each open layer, and whether it is a layer of the window.
pub fn layer_places(overlays: &OverlayStack) -> Vec<(u64, bool)> {
    let entries = &overlays.entries;
    let first = entries.iter().position(|e| e.is_modal).unwrap_or(entries.len());
    entries.iter().enumerate().map(|(i, e)| (node_key_of(e.node as usize), i >= first)).collect()
}

/// Moves the layers of the window up by `page_top`, the height of what is above the page. A node
/// belongs to the nearest layer around it, so it moves once, however many layers are around that one.
/// `layers`: see [`layer_places`].
pub fn place_window_layers(tree: &mut DesktopA11yNode, layers: &[(u64, bool)], page_top: f32) {
    move_nodes(tree, layers, page_top, false);
}

fn move_nodes(node: &mut DesktopA11yNode, layers: &[(u64, bool)], page_top: f32, in_window: bool) {
    let layer = layers.iter().find(|(key, _)| *key == node.node_key);
    let in_window = layer.map_or(in_window, |&(_, of_window)| of_window);
    if in_window {
        node.frame.y -= page_top;
    }
    for child in &mut node.children {
        move_nodes(child, layers, page_top, in_window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(node_key: u64, children: Vec<DesktopA11yNode>) -> DesktopA11yNode {
        let mut node = DesktopA11yNode { node_key, children, ..Default::default() };
        node.frame.y = 100.0;
        node
    }

    fn tops(tree: &DesktopA11yNode) -> Vec<(u64, f32)> {
        let mut out = vec![(tree.node_key, tree.frame.y)];
        tree.children.iter().for_each(|c| out.extend(tops(c)));
        out
    }

    #[test]
    fn each_node_moves_with_the_nearest_layer_and_only_once() {
        // The page 1 with the button 2, the overlay 3 below the modals, and three layers in each
        // other, 5, 7 and 9, with a button in each. Layer 11 is inside a modal, but of the page.
        let innermost = node(9, vec![node(10, vec![])]);
        let middle = node(7, vec![node(8, vec![]), innermost]);
        let outer = node(5, vec![node(6, vec![]), middle, node(11, vec![node(12, vec![])])]);
        let mut tree = node(1, vec![node(2, vec![]), node(3, vec![node(4, vec![])]), outer]);
        let layers = [(3, false), (11, false), (5, true), (7, true), (9, true)];
        place_window_layers(&mut tree, &layers, 34.0);
        let of_window = [5, 6, 7, 8, 9, 10];
        for (key, top) in tops(&tree) {
            assert_eq!(top, if of_window.contains(&key) { 66.0 } else { 100.0 }, "node {key}");
        }
    }

    #[test]
    fn nothing_moves_without_a_layer_of_the_window() {
        let mut tree = node(1, vec![node(2, vec![node(3, vec![])])]);
        for layers in [&[][..], &[(2, false)]] {
            place_window_layers(&mut tree, layers, 34.0);
            assert_eq!(tops(&tree), [(1, 100.0), (2, 100.0), (3, 100.0)]);
        }
    }
}
