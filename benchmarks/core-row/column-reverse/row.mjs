const crate = 'native/rust/crates/bake-core';
const counted = (at) => `crate::bench_count::REACHED[${at}].fetch_add(1, std::sync::atomic::Ordering::Relaxed);`;
const before = (line, at) => [line, `${counted(at)}\n${line}`];
const pages = ['frames-1000', 'rtl-1000', 'boxes-300', 'scrolls'];

export default {
  title: 'the core row of the scroll boxes that start at their lower end',
  sides: {
    main: 'ae57282f930fd8de33713a1da5cee102a2196c4e', // the commit of main that is merged into the other side
    reversed: '1fe4fcff9309277635ba755b3d02263b90516fac',
    planted: '133573a3950cc89b2a17f70edf329bb6f2a6aa30', // reversed with a loop of a known cost, never to land: it has to be ABOVE on each page
  },
  // The calibration builds and starts these two only, never `reversed`.
  loop: {
    sides: { main: 'ae57282f930fd8de33713a1da5cee102a2196c4e', loop: 'd4e9304178f6d8a92d9d0cb95f517207dd269d7d' },
    // The loop stands at three places: a placed box, a new limit, one of 100 reads. These pages set its length there.
    places: [['frames-1000', 'rtl-1000'], ['boxes-300'], ['scrolls']],
    probes: [
      [30, 0, 0],
      [0, 100, 40],
    ],
  },
  calibrated: undefined, // the line that the calibration prints. Without it nothing timed starts
  rulesSha256: undefined, // of rules.md, set together with `calibrated`
  decides: pages,
  limitPercent: 1, // agreed with the audit, see rules.md
  // All pages are here so that each one is counted. Then no page is left to decide in their place: only the time answers.
  elseCounted: pages,
  // A condition of its own: with more than main on one page the row ends before the first time.
  noMore: ['bytes', 'allocations', 'host-calls'],
  countNote: 'how often a change reaches the measured code',
  // For the programs that count, never for the timed ones. The lines stand on all three sides.
  countPatch: {
    [`${crate}/src/lib.rs`]: [
      [
        'pub mod doc;\n',
        `pub mod doc;
/// COUNT ONLY, never to land: placed boxes, new limits of a scroll box, reads of an offset.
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
    [`${crate}/src/doc/host_apply.rs`]: [before('            let mut offset = offset_in_parent(', 0)],
    [`${crate}/src/doc/scroll_limit.rs`]: [before('        let from = ((*node).scroll_x, (*node).scroll_y);\n', 1)],
    [`${crate}/src/doc/scroll_wish.rs`]: [before('        // The way up last: most elements', 2)],
    [`${crate}/tests/core_row/pages.rs`]: [
      [
        'const REACHED: fn() -> [u64; 3] = || [0; 3];',
        'const REACHED: fn() -> [u64; 3] = bake_core::bench_count::reached;',
      ],
      [
        'const ALLOCATED: fn() -> [u64; 2] = || [0; 2];',
        `const ALLOCATED: fn() -> [u64; 2] = || [0, 1].map(|at| TAKEN[at].load(std::sync::atomic::Ordering::Relaxed));
static TAKEN: [std::sync::atomic::AtomicU64; 2] = [const { std::sync::atomic::AtomicU64::new(0) }; 2];
struct Counts;
#[global_allocator]
static COUNTS: Counts = Counts;
// SAFETY: every call goes to System unchanged. Without a realloc of its own, one counts as an alloc of the new size.
unsafe impl std::alloc::GlobalAlloc for Counts {
    unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
        TAKEN[0].fetch_add(layout.size() as u64, std::sync::atomic::Ordering::Relaxed);
        TAKEN[1].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::alloc::GlobalAlloc::alloc(&std::alloc::System, layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: std::alloc::Layout) {
        std::alloc::GlobalAlloc::dealloc(&std::alloc::System, ptr, layout)
    }
}`,
      ],
    ],
  },
};
