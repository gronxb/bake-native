//! Pure CSS Cascade Level 5 layer tree and Selectors Level 4 tuple specificity.
//!
//! - [`Specificity`]: exact lexicographical `(a, b, c)` tuple without fixed-width packing overflow.
//! - [`LayerTree`]: records `@layer` statement/block declarations across one or more stylesheets in
//!   first-seen order and assigns post-order cascade ranks (nested sublayers before their parent
//!   layer's direct rules; unlayered rules at [`UNLAYERED`]).

use std::collections::HashMap;
use std::ops::AddAssign;

use crate::text;

/// Selectors Level 4 specificity `(ids, classes/attrs/pseudos, types/pseudo-elements)`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Specificity(pub u32, pub u32, pub u32);

impl Specificity {
    pub const ZERO: Specificity = Specificity(0, 0, 0);
}

impl AddAssign for Specificity {
    #[inline]
    fn add_assign(&mut self, rhs: Self) {
        self.0 = self.0.saturating_add(rhs.0);
        self.1 = self.1.saturating_add(rhs.1);
        self.2 = self.2.saturating_add(rhs.2);
    }
}

/// Cascade layer rank for unlayered author rules (higher than every named/anonymous layer in
/// normal cascade, lower than every layer in `!important` cascade).
pub const UNLAYERED: u32 = u32::MAX;

/// One segment of a cascade layer path.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) enum LayerSegment {
    Named(String),
    /// Anonymous `@layer { ... }` scoped by `(sheet_index, per_sheet_counter)` so anonymous layers
    /// in different blocks or sheets never merge.
    Anon(usize, usize),
}

pub(crate) type LayerPath = Vec<LayerSegment>;

/// Parses a single dotted layer name (`a.b.c`) into trimmed non-empty segments.
pub(crate) fn parse_layer_name(raw: &str) -> Option<Vec<String>> {
    let trimmed = text::trim(raw);
    if trimmed.is_empty() {
        return None;
    }
    let mut parts = Vec::new();
    for seg in trimmed.split('.') {
        let s = text::trim(seg);
        if s.is_empty() || s.chars().any(char::is_whitespace) {
            return None;
        }
        parts.push(s.to_owned());
    }
    if parts.is_empty() { None } else { Some(parts) }
}

/// Parses a comma-separated `@layer a, b.c, d;` statement prelude into dotted segment lists.
pub(crate) fn parse_layer_statement(prelude: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    for item in text::split_top_level(prelude, b',') {
        if let Some(segs) = parse_layer_name(&item) {
            out.push(segs);
        }
    }
    out
}

#[derive(Default)]
struct LayerNode {
    /// Child layers in first-seen declaration order.
    order: Vec<LayerSegment>,
    children: HashMap<LayerSegment, LayerNode>,
}

/// First-seen cascade layer hierarchy built across stylesheets.
#[derive(Default)]
pub(crate) struct LayerTree {
    root: LayerNode,
}

impl LayerTree {
    /// Registers a full layer path in first-seen order without moving existing layers.
    pub fn declare_path(&mut self, path: &[LayerSegment]) {
        let mut node = &mut self.root;
        for seg in path {
            if !node.children.contains_key(seg) {
                node.order.push(seg.clone());
                node.children.insert(seg.clone(), LayerNode::default());
            }
            node = node.children.get_mut(seg).expect("layer node just inserted");
        }
    }

    /// Assigns dense `0..N` cascade ranks via post-order traversal:
    /// nested sublayers receive lower ranks than their parent layer's own direct rules
    /// (CSS Cascade 5 §6.4.2).
    pub fn ranks(&self) -> HashMap<LayerPath, u32> {
        let mut out = HashMap::new();
        let mut path = Vec::new();
        let mut next = 0u32;
        fn visit(node: &LayerNode, path: &mut LayerPath, next: &mut u32, out: &mut HashMap<LayerPath, u32>) {
            for seg in &node.order {
                path.push(seg.clone());
                let child = &node.children[seg];
                visit(child, path, next, out);
                out.insert(path.clone(), *next);
                *next += 1;
                path.pop();
            }
        }
        visit(&self.root, &mut path, &mut next, &mut out);
        out
    }
}

/// Scopes a sheet-local `LayerPath` with `sheet_index` so anonymous layers from distinct
/// stylesheets remain unique while named layers merge across sheets.
pub(crate) fn scope_path_to_sheet(path: &[LayerSegment], sheet_index: usize) -> LayerPath {
    path.iter()
        .map(|seg| match seg {
            LayerSegment::Named(n) => LayerSegment::Named(n.clone()),
            LayerSegment::Anon(_, id) => LayerSegment::Anon(sheet_index, *id),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(parts: &[&str]) -> LayerPath {
        parts.iter().map(|s| LayerSegment::Named((*s).to_owned())).collect()
    }

    #[test]
    fn specificity_compares_lexicographically_without_packing_overflow() {
        let many_classes = Specificity(0, 2000, 0);
        let one_id = Specificity(1, 0, 0);
        assert!(one_id > many_classes);
        assert!(Specificity(0, 1, 0) > Specificity(0, 0, 5000));

        let mut sum = Specificity(1, 2, 3);
        sum += Specificity(0, 4, 5);
        assert_eq!(sum, Specificity(1, 6, 8));
    }

    #[test]
    fn layer_tree_preserves_first_seen_order_and_ranks_sublayers_before_parent() {
        let mut tree = LayerTree::default();
        tree.declare_path(&named(&["base"]));
        tree.declare_path(&named(&["theme"]));
        tree.declare_path(&named(&["base", "reset"]));
        tree.declare_path(&named(&["base", "tokens"]));
        // Re-declaring `base` later must not move it after `theme`.
        tree.declare_path(&named(&["base"]));

        let ranks = tree.ranks();
        assert_eq!(ranks[&named(&["base", "reset"])], 0);
        assert_eq!(ranks[&named(&["base", "tokens"])], 1);
        assert_eq!(ranks[&named(&["base"])], 2);
        assert_eq!(ranks[&named(&["theme"])], 3);
        assert!(ranks[&named(&["theme"])] < UNLAYERED);
    }

    #[test]
    fn anonymous_layers_never_merge_across_blocks_or_sheets() {
        let mut tree = LayerTree::default();
        let a0 = scope_path_to_sheet(&[LayerSegment::Anon(0, 0)], 0);
        let a1 = scope_path_to_sheet(&[LayerSegment::Anon(0, 1)], 0);
        let b0 = scope_path_to_sheet(&[LayerSegment::Anon(0, 0)], 1);
        tree.declare_path(&a0);
        tree.declare_path(&a1);
        tree.declare_path(&b0);

        let ranks = tree.ranks();
        assert_eq!(ranks[&a0], 0);
        assert_eq!(ranks[&a1], 1);
        assert_eq!(ranks[&b0], 2);
    }
}
