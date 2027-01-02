//! Small lists of elements for the table of names. Nearly every id has one element and one label, and for one nothing is
//! allocated.
use crate::node::Node;
use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::hash::{BuildHasherDefault, Hasher};

/// The hash of an address. It spreads what the addresses of elements have in common, their lowest bits, over all bits. No
/// app chooses an address, so there is no secret in it.
#[derive(Default)]
pub(crate) struct AddressHasher(u64);

impl Hasher for AddressHasher {
    fn write(&mut self, bytes: &[u8]) {
        bytes.iter().for_each(|&byte| self.write_usize(byte.into()));
    }
    fn write_usize(&mut self, address: usize) {
        // A product is best mixed in its highest bits, and a table starts with the lowest ones.
        self.0 = (self.0 ^ address as u64).wrapping_mul(0xf135_7aea_2e62_a9c5).rotate_left(26);
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

/// Different elements in the order in which they came. One that goes leaves its place to the last one. So the order is the
/// same in each run of an app, which the order of a table of addresses is not, and the host hears of names in it.
#[derive(Default)]
pub(crate) struct NodeSet {
    places: HashMap<*mut Node, usize, BuildHasherDefault<AddressHasher>>,
    nodes: Vec<*mut Node>,
}

impl NodeSet {
    pub(crate) fn insert(&mut self, node: *mut Node) {
        if let Entry::Vacant(place) = self.places.entry(node) {
            place.insert(self.nodes.len());
            self.nodes.push(node);
        }
    }

    pub(crate) fn remove(&mut self, node: *mut Node) {
        if let Some(place) = self.places.remove(&node) {
            self.nodes.swap_remove(place);
            if let Some(moved) = self.nodes.get(place) {
                self.places.insert(*moved, place);
            }
        }
    }

    pub(crate) fn contains(&self, node: *mut Node) -> bool {
        self.places.contains_key(&node)
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = *mut Node> {
        self.nodes.iter().copied()
    }

    /// Empties the set and keeps its memory.
    pub(crate) fn drain(&mut self) -> std::vec::Drain<'_, *mut Node> {
        self.places.clear();
        self.nodes.drain(..)
    }
}

impl Extend<*mut Node> for NodeSet {
    fn extend<I: IntoIterator<Item = *mut Node>>(&mut self, nodes: I) {
        nodes.into_iter().for_each(|node| self.insert(node));
    }
}

/// Different elements, in the order of a [`NodeSet`].
#[derive(Default)]
pub(super) enum Nodes {
    #[default]
    None,
    One(*mut Node),
    Many(Box<NodeSet>),
}

impl Nodes {
    pub(super) fn insert(&mut self, node: *mut Node) {
        match self {
            Self::None => *self = Self::One(node),
            Self::One(one) if *one == node => {}
            Self::One(one) => {
                let mut nodes = Box::<NodeSet>::default();
                nodes.extend([*one, node]);
                *self = Self::Many(nodes);
            }
            Self::Many(nodes) => nodes.insert(node),
        }
    }

    pub(super) fn remove(&mut self, node: *mut Node) {
        match self {
            Self::One(one) if *one == node => *self = Self::None,
            Self::Many(nodes) => nodes.remove(node),
            _ => {}
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        match self {
            Self::None => true,
            Self::One(_) => false,
            Self::Many(nodes) => nodes.is_empty(),
        }
    }

    pub(super) fn iter(&self) -> impl Iterator<Item = *mut Node> {
        let (one, many) = match self {
            Self::None => (None, None),
            Self::One(one) => (Some(*one), None),
            Self::Many(nodes) => (None, Some(nodes)),
        };
        one.into_iter().chain(many.into_iter().flat_map(|nodes| nodes.iter()))
    }
}

/// The elements with an id, in the order of the page.
#[derive(Default)]
pub(super) enum Found {
    /// Nobody looked for them since one came, went or moved.
    #[default]
    Unknown,
    None,
    One(*mut Node),
    Many(Vec<*mut Node>),
}

impl Found {
    pub(super) fn push(&mut self, node: *mut Node) {
        match self {
            Self::Unknown | Self::None => *self = Self::One(node),
            Self::One(one) => *self = Self::Many(vec![*one, node]),
            Self::Many(nodes) => nodes.push(node),
        }
    }

    pub(super) fn known(&self) -> Option<&[*mut Node]> {
        match self {
            Self::Unknown => None,
            Self::None => Some(&[]),
            Self::One(one) => Some(std::slice::from_ref(one)),
            Self::Many(nodes) => Some(nodes),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::hash::BuildHasher;

    fn node(at: usize) -> *mut Node {
        std::ptr::without_provenance_mut(at * 2864)
    }

    fn sorted(nodes: &Nodes) -> Vec<usize> {
        let mut all: Vec<usize> = nodes.iter().map(<*mut Node>::addr).collect();
        all.sort_unstable();
        all
    }

    /// One comes, a second one, and both go, in each order. Each is asked for twice, and a stranger goes in between.
    #[test]
    fn a_list_of_one_grows_and_shrinks() {
        for [first, second] in [[1, 2], [2, 1]] {
            let mut nodes = Nodes::default();
            assert!(nodes.is_empty() && sorted(&nodes).is_empty());
            for _ in 0..2 {
                nodes.insert(node(1));
                nodes.remove(node(3));
                assert_eq!((sorted(&nodes), nodes.is_empty()), (vec![node(1).addr()], false));
            }
            for _ in 0..2 {
                nodes.insert(node(2));
                nodes.remove(node(3));
                assert_eq!((sorted(&nodes), nodes.is_empty()), (vec![node(1).addr(), node(2).addr()], false));
            }
            for _ in 0..2 {
                nodes.remove(node(first));
                assert_eq!((sorted(&nodes), nodes.is_empty()), (vec![node(second).addr()], false));
            }
            nodes.remove(node(second));
            assert!(nodes.is_empty() && sorted(&nodes).is_empty());
            nodes.insert(node(3));
            assert_eq!(sorted(&nodes), [node(3).addr()]);
        }
    }

    /// Random steps against a plain list: what is in the set, and its order.
    #[test]
    fn a_set_keeps_the_order_in_which_its_elements_came() {
        let (mut set, mut list, mut dice) = (NodeSet::default(), Vec::new(), 7_u32);
        for step in 0..20_000 {
            dice = dice.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let one = node((dice >> 16) as usize % 50 + 1);
            let place = list.iter().position(|&other| other == one);
            assert_eq!(set.contains(one), place.is_some());
            match (dice >> 8 & 3, place) {
                (0, _) => {
                    set.remove(one);
                    if let Some(place) = place {
                        list.swap_remove(place);
                    }
                }
                (1, _) if step % 300 == 0 => assert!(set.drain().eq(list.drain(..))),
                (_, None) => {
                    set.insert(one);
                    list.push(one);
                }
                _ => set.insert(one),
            }
            assert!(set.iter().eq(list.iter().copied()) && set.is_empty() == list.is_empty(), "step {step}");
        }
    }

    #[test]
    fn found_elements_keep_their_order() {
        let mut found = Found::default();
        assert_eq!(found.known(), None);
        found = Found::None;
        assert_eq!(found.known(), Some(&[][..]));
        for (at, want) in [(2, vec![node(2)]), (1, vec![node(2), node(1)]), (3, vec![node(2), node(1), node(3)])] {
            found.push(node(at));
            assert_eq!(found.known(), Some(&want[..]));
        }
    }

    /// A table starts at the lowest bits of a hash, so many elements with the same ones would be a long search. Addresses
    /// of elements share their lowest bits.
    #[test]
    fn addresses_in_a_row_do_not_meet_in_a_table() {
        let build = BuildHasherDefault::<AddressHasher>::default();
        for start in [0, 0x6000_0123_0000_u64 as usize] {
            for step in [8, 16, 64, 160, 2048, 2864, 4096, 1 << 18] {
                let mut places = vec![0; 4096];
                for at in 1..=4096_usize {
                    let node = std::ptr::without_provenance_mut::<Node>(start + at * step);
                    places[build.hash_one(node) as usize & 4095] += 1;
                }
                assert!(places.iter().all(|&nodes| nodes <= 8), "{step}: {:?} in one place", places.iter().max());
            }
        }
    }
}
