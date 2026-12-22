use bake_core::doc::Doc;
use bake_core::tags::Tag;
use bake_host::MockHostConfig;
use std::{hint::black_box, ptr::null_mut, time::Instant};

#[test]
#[ignore = "time one JS window-rect query on a committed tree"]
fn window_rect_at_depth_50() {
    unsafe {
        for scale in [1.0, 2.625, 3.0] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_device_scale(scale);
            doc.load_stylesheet("body { margin: 0 } .level { display: block; width: 95%; height: 300px; padding: 0.5px; }");
            let mut parent = doc.root;
            for _ in 0..50 {
                let node = doc.create_baked_node(Tag::View);
                doc.set_class_list(node, "level");
                doc.insert_node(parent, node, null_mut());
                parent = node;
            }
            doc.commit(390.0, 844.0);
            let read = || black_box(black_box(&doc).measure_in_window(black_box(parent), 16.0, 72.0));
            assert!(read().w > 0.0);
            for _ in 0..10_000 {
                read();
            }
            let mut ns = [0.0; 21];
            for sample in &mut ns {
                let start = Instant::now();
                for _ in 0..20_000 {
                    read();
                }
                *sample = start.elapsed().as_secs_f64() * 1e9 / 20_000.0;
            }
            println!("read498 depth=50 scale={scale} ns/read={ns:?}");
            ns.sort_by(f64::total_cmp);
            println!("read498 depth=50 scale={scale} median_ns={:.2}", ns[10]);
        }
    }
}
