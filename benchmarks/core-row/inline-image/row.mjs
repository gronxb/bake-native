const crate = 'native/rust/crates/bake-core';
const counted = (at) => `crate::bench_count::REACHED[${at}].fetch_add(1, std::sync::atomic::Ordering::Relaxed);`;
const after = (line, at) => [line, `${line}\n    ${counted(at)}`];

export default {
  title: 'the core row of the images in running text',
  sides: {
    main: 'a89eb4abaa288629b5c1a1c1e705c784f8421b30', // the commit of main that is merged into the other side
    images: '5197ecb7d82b39e3b080d460487c6b44ff6da55b',
    planted: 'd176a686725dd24aadf38864529c9e70530e3239', // images with a small known cost, never to land: it has to be ABOVE on each page
  },
  decides: ['span-300', 'pill-300', 'words-300', 'images-1000'],
  limitPercent: 1, // agreed with the audit, see rules.md
  // All pages are here so that each one is counted. Then no page is left to decide in their place: only the time answers.
  elseCounted: ['span-300', 'pill-300', 'words-300', 'images-1000'],
  countNote: 'how often a change reaches the measured code',
  // For the programs that count, never for the timed ones. The lines stand on all three sides.
  countPatch: {
    [`${crate}/src/lib.rs`]: [
      [
        'pub mod doc;\n',
        `pub mod doc;
/// COUNT ONLY, never to land: layouts of a paragraph, preparations of one, painted views.
pub mod bench_count {
    use std::sync::atomic::AtomicU64;
    pub static REACHED: [AtomicU64; 3] = [AtomicU64::new(0), AtomicU64::new(0), AtomicU64::new(0)];
    pub fn reached() -> [u64; 3] {
        [0, 1, 2].map(|at| REACHED[at].load(std::sync::atomic::Ordering::Relaxed))
    }
}
`,
      ],
    ],
    [`${crate}/src/doc/inline_text.rs`]: [
      after('    let old = (*ptr).paragraph.as_ref().unwrap();', 0),
      after('    let block = style(root, metrics.dpr);', 1),
    ],
    [`${crate}/src/doc/paint.rs`]: [after('    let paints = paints_background(node);', 2)],
    [`${crate}/tests/core_row/pages.rs`]: [
      ['const REACHED: fn() -> [u64; 3] = || [0; 3];', 'const REACHED: fn() -> [u64; 3] = bake_core::bench_count::reached;'],
    ],
  },
};
