//! Which node a mouse click goes to (UI Events, `click`): the nearest common ancestor of the
//! pressed and the released node. Distance and time play no part. A node that leaves its place in
//! the document during the press takes the click with it, as in browsers.

/// The mouse press of a document, by node id. `None` is a press or a release over no node, or
/// over one that has left its place since.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Press {
    #[default]
    Idle,
    Down(Option<u64>),
    Up { pressed: Option<u64>, released: Option<u64> },
}

impl Press {
    /// A button went down over `node`. A second button takes over the press of the first.
    pub fn down(&mut self, node: Option<u64>) {
        *self = Self::Down(node);
    }

    /// The primary button was released over `node`. Only the first release of a press counts.
    pub fn up(&mut self, node: Option<u64>) {
        if let Self::Down(pressed) = *self {
            *self = Self::Up { pressed, released: node };
        }
    }

    /// The press can no longer make a click: another button was released.
    pub fn end(&mut self) {
        *self = Self::Down(None);
    }

    /// The node being pressed.
    pub fn pressed(&self) -> Option<u64> {
        match *self {
            Self::Down(node) | Self::Up { pressed: node, .. } => node,
            Self::Idle => None,
        }
    }

    /// `node` left its place in the document.
    pub fn forget(&mut self, node: u64) {
        match self {
            Self::Down(n) if *n == Some(node) => *n = None,
            Self::Up { pressed, released } => {
                for n in [pressed, released] {
                    if *n == Some(node) {
                        *n = None;
                    }
                }
            }
            _ => {}
        }
    }
}

/// The nearest node that is `a` or an ancestor of it, and `b` or an ancestor of it.
pub fn common_ancestor<N: Copy + PartialEq>(a: N, b: N, parent: impl Fn(N) -> Option<N>) -> Option<N> {
    let parent = &parent;
    let up = |node: N| std::iter::successors(Some(node), move |&n| parent(n));
    up(a).find(|&n| up(b).any(|m| m == n))
}

#[cfg(test)]
mod tests {
    use super::*;

    // 1 > (2 > (3, 4), 5) and a second tree, 9.
    fn parent(node: u64) -> Option<u64> {
        match node {
            3 | 4 => Some(2),
            2 | 5 => Some(1),
            _ => None,
        }
    }

    #[test]
    fn the_common_ancestor_is_the_nearest_and_can_be_one_of_the_two() {
        for (a, b, expected) in [
            (3, 3, Some(3)),
            (3, 4, Some(2)),
            (3, 2, Some(2)),
            (2, 3, Some(2)),
            (3, 5, Some(1)),
            (5, 4, Some(1)),
            (3, 9, None),
        ] {
            assert_eq!(common_ancestor(a, b, parent), expected, "{a} and {b}");
        }
    }

    #[test]
    fn a_press_keeps_its_two_ends_until_the_next_one() {
        let mut press = Press::default();
        press.up(Some(3));
        assert_eq!(press, Press::Idle, "a release without a press");
        press.down(Some(3));
        assert_eq!(press.pressed(), Some(3));
        press.up(Some(4));
        press.up(Some(5));
        assert_eq!(press, Press::Up { pressed: Some(3), released: Some(4) });
        press.down(None);
        assert_eq!(press, Press::Down(None));
    }

    #[test]
    fn a_second_button_takes_the_press_over_and_its_release_ends_it() {
        let mut press = Press::default();
        press.down(Some(3));
        press.down(Some(5));
        assert_eq!(press.pressed(), Some(5));
        press.end();
        press.up(Some(3));
        assert_eq!(press, Press::Up { pressed: None, released: Some(3) });
    }

    #[test]
    fn a_node_that_left_its_place_is_forgotten_at_either_end() {
        let mut press = Press::Down(Some(3));
        press.forget(4);
        assert_eq!(press, Press::Down(Some(3)));
        press.forget(3);
        assert_eq!(press, Press::Down(None));
        let mut press = Press::Up { pressed: Some(3), released: Some(4) };
        press.forget(4);
        assert_eq!(press, Press::Up { pressed: Some(3), released: None });
        press.forget(3);
        assert_eq!(press, Press::Up { pressed: None, released: None });
    }
}
