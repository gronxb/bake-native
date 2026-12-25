const crate = 'native/rust/crates/bake-core';

export default {
  title: 'the core row of #1297',
  sides: {
    main: '7c69509a987ac8d90cf1c8e23f4c7b1666e22644', // main before #1297
    pr1297: '0e44b44061c5e6809537ee1b85f24e53c30aa381', // the same with #1297 and nothing else
  },
  decides: ['plain-1000', 'first-1000', 'odd-1000'],
  elseCounted: ['first-1000', 'odd-1000'], // so that both are counted on both sides, see rules.md
  countNote: 'siblings looked at and searches for a place',
  countExpected: { 'first-1000': 1_000_000, 'odd-1000': 1_000_000 }, // on main, by the code
  // For the programs that count, never for the timed ones. The three functions stand in both sides with the same first line.
  countPatch: {
    [`${crate}/src/css_bridge/element.rs`]: [
      [
        'impl CssElement for NodeCssHandle {',
        `static STEPS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
impl NodeCssHandle {
    /// COUNT ONLY, never to land.
    pub(crate) fn step() {
        STEPS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }
    pub fn steps() -> u64 {
        STEPS.load(std::sync::atomic::Ordering::Relaxed)
    }
}

impl CssElement for NodeCssHandle {`,
      ],
      ['fn previous_sibling(&self) -> Option<Self> {', 'fn previous_sibling(&self) -> Option<Self> { NodeCssHandle::step();'],
      ['fn next_sibling(&self) -> Option<Self> {', 'fn next_sibling(&self) -> Option<Self> { NodeCssHandle::step();'],
    ],
    [`${crate}/src/node.rs`]: [
      ['pub(crate) fn is_sibling(&self) -> bool {', 'pub(crate) fn is_sibling(&self) -> bool { crate::css_bridge::NodeCssHandle::step();'],
    ],
    [`${crate}/tests/core_row/pages.rs`]: [
      ['const STEPS: fn() -> u64 = || 0;', 'const STEPS: fn() -> u64 = bake_core::css_bridge::NodeCssHandle::steps;'],
    ],
  },
};
