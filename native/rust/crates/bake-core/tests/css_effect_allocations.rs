#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
// Count allocations on this test thread only, excluding setup and cold misses.
struct CountAllocations;
thread_local! {
    static ALLOCATIONS: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
}
#[global_allocator]
static ALLOCATOR: CountAllocations = CountAllocations;

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl std::alloc::GlobalAlloc for CountAllocations {
    unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| {
            if let Some(n) = count.get() {
                count.set(Some(n + 1));
            }
        });
        std::alloc::System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: std::alloc::Layout) {
        std::alloc::System.dealloc(ptr, layout);
    }
}

/// 100 rows with a running shadow and a running filter transition each.
unsafe fn running_effects() -> (Box<support::MockDoc>, Vec<*mut bake_core::node::Node>) {
    let mut d = support::mock_doc();
    d.load_stylesheet(".row{width:50px;height:2px;transition:box-shadow 800ms linear,filter 800ms linear}.on{box-shadow:8px 16px 10px 4px red;filter:blur(8px)}");
    let mut rows = Vec::new();
    for _ in 0..100 {
        let v = d.create_node(Tag::View);
        d.insert_node(d.root, v, std::ptr::null_mut());
        d.set_class_list(v, "row");
        rows.push(v);
    }
    d.commit(390., 844.);
    for &v in &rows {
        d.set_class_list(v, "row on");
    }
    d.commit(390., 844.);
    assert_eq!(d.motion.active_count(), 200);
    (d, rows)
}

#[test]
fn effect_frames_keep_the_same_style_and_allocate_nothing() {
    unsafe {
        let (mut d, rows) = running_effects();
        // The first frame grows the engine's buffer once.
        d.tick_motion_and_flush(0.);
        let address =
            |v: *mut bake_core::node::Node| std::sync::Arc::as_ptr((*v).css_computed.as_ref().unwrap());
        let initial: Vec<_> = rows.iter().copied().map(address).collect();
        // The mock grows each recording buffer once on the first visible
        // shadow. Reserve its extra command before measuring the engine.
        for words in d.host.paint.values_mut() {
            words.reserve(64);
        }
        for frame in 1..40 {
            d.host.calls.clear();
            ALLOCATIONS.set(Some(0));
            assert!(d.tick_motion_and_flush(f64::from(frame) * 20.));
            let count = ALLOCATIONS.replace(None).unwrap();
            assert_eq!(count, 0, "frame {frame} allocated while 200 effects were running");
            assert_eq!(d.motion.active_count(), 200);
            for (&v, &original) in rows.iter().zip(&initial) {
                assert_eq!(address(v), original, "style was replaced on frame {frame}");
                assert!(std::sync::Arc::strong_count((*v).css_computed.as_ref().unwrap()) == 1);
            }
        }
        d.tick_motion_and_flush(800.);
        d.host.calls.clear();
        ALLOCATIONS.set(Some(0));
        for t in 801..10801 {
            assert!(!d.tick_motion_and_flush(f64::from(t)));
        }
        assert_eq!(ALLOCATIONS.replace(None), Some(0));
        assert!(d.host.calls.is_empty());
    }
}

/// Android and the desktop hosts sample first and commit themselves.
#[test]
fn sampling_running_effects_without_a_flush_allocates_nothing() {
    unsafe {
        let (mut d, _rows) = running_effects();
        assert!(d.tick_motion(0.).is_empty());
        for frame in 1..40 {
            ALLOCATIONS.set(Some(0));
            let ended = d.tick_motion(f64::from(frame) * 20.);
            let count = ALLOCATIONS.replace(None).unwrap();
            assert!(ended.is_empty());
            assert_eq!(count, 0, "frame {frame} allocated while 200 effects were running");
        }
    }
}
