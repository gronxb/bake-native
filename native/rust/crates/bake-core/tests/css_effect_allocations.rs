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

#[test]
fn effect_frames_keep_the_same_style_and_allocation_count() {
    unsafe {
        let mut d = support::mock_doc();
        d.load_stylesheet(".row{width:50px;height:2px;outline:1px solid black;transition:box-shadow 800ms linear,outline-color 800ms linear}.on{box-shadow:8px 16px 10px 4px red;outline-color:white}");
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
        d.tick_motion_and_flush(0.);
        let address = |v: *mut bake_core::node::Node| {
            std::sync::Arc::as_ptr((*v).css_computed.as_ref().unwrap())
        };
        let initial: Vec<_> = rows.iter().copied().map(address).collect();
        // The mock grows each recording buffer once on the first visible
        // shadow. Reserve its extra command before measuring the engine.
        for words in d.host.paint.values_mut() {
            words.reserve(64);
        }
        let mut baseline = None;
        for frame in 1..40 {
            d.host.calls.clear();
            ALLOCATIONS.set(Some(0));
            d.tick_motion_and_flush(f64::from(frame) * 20.);
            let count = ALLOCATIONS.replace(None).unwrap();
            assert_eq!(count, *baseline.get_or_insert(count), "frame {frame}");
            if frame == 20 {
                for &v in &rows {
                    assert_eq!((*v).computed.shadow.offset_x, 4.);
                    assert_eq!((*v).computed.outline_color, 0xff808080);
                }
            }
            for (&v, &original) in rows.iter().zip(&initial) {
                assert_eq!(address(v), original, "style was replaced on frame {frame}");
                assert!(std::sync::Arc::strong_count((*v).css_computed.as_ref().unwrap()) == 1);
            }
        }
        assert_eq!(
            baseline,
            Some(2),
            "one active-node vector and one touched-node vector"
        );
        eprintln!(
            "100 shadow and outline rows: {} allocations per frame",
            baseline.unwrap()
        );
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
