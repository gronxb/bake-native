const crate = 'native/rust/crates/bake-core';
const step = '.inspect(|_| step())';

export default {
  title: 'the core row of #1176 and #1177',
  sides: {
    main: '99f3771b9af16c2cfb6a013ed5c940d4a919a118',
    pr1176: 'f8c91f5495de024e4909f225676f3ef290aaf650',
    pr1177: 'b38d14876b8cebae311e1082679ac8f5e581d298',
  },
  decides: ['rows-1000', 'rows-100'],
  elseCounted: ['rows-100'], // when it alone needs too many rounds, see rules.md
  countNote: 'without the pass of #1176 over the changed children, by the code some hundred reads',
  countExpected: { 'rows-100': 176_650 }, // on main, by the code. Another number is said, and the row goes on
  // For the programs that count, never for the timed ones: each child that the search for a sibling reads is one step.
  countPatch: {
    [`${crate}/src/css_bridge/element.rs`]: [
      [
        'impl CssElement for NodeCssHandle {',
        `static STEPS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn step() {
    STEPS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}
impl NodeCssHandle {
    /// COUNT ONLY, never to land.
    pub fn steps() -> u64 {
        STEPS.load(std::sync::atomic::Ordering::Relaxed)
    }
}

impl CssElement for NodeCssHandle {`,
      ],
      ['(*self.0).children.iter()', `(*self.0).children.iter()${step}`],
      ['kids.iter()', `kids.iter()${step}`, 2],
      ['kids[..pos].iter().rev()', `kids[..pos].iter().rev()${step}`],
      ['kids[pos + 1..].iter()', `kids[pos + 1..].iter()${step}`],
    ],
    [`${crate}/tests/core_row/pages.rs`]: [
      ['const STEPS: fn() -> u64 = || 0;', 'const STEPS: fn() -> u64 = bake_core::css_bridge::NodeCssHandle::steps;'],
    ],
  },
};
