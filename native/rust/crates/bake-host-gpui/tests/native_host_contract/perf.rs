use super::{ALLOCATIONS, ROOT, build_scene};
use bake_core::doc::Doc;
use bake_host::{HostNodeKind, NativeHostConfig, ResolvedVisual, Transform2D};
use bake_host_gpui::native_host::{GpuiNativeHost, GpuiViewId};
use bake_host_gpui::scene::retained::SceneNode;

fn thousand() -> (GpuiNativeHost, GpuiViewId, GpuiViewId, GpuiViewId) {
    let mut host = GpuiNativeHost::new();
    let mut add = |parent, kind, i: usize| {
        let id = host.create_view(kind, 0);
        host.insert_child(parent, id, u32::MAX);
        host.set_frame(id, i as f32 * 0.125, 0.75, 200., 100.);
        host.set_visual(
            id,
            &ResolvedVisual {
                z_index: (i % 5) as i32,
                opacity: 0.95,
                ..Default::default()
            },
        );
        id
    };
    let outside = add(ROOT, HostNodeKind::View, 0);
    for i in 1..989 {
        add(ROOT, HostNodeKind::View, i);
    }
    let branch = add(ROOT, HostNodeKind::ScrollView, 7);
    let mut leaf = branch;
    for i in 0..9 {
        leaf = add(leaf, HostNodeKind::View, i);
    }
    host.set_scroll_to(branch, 3.5, 17., false);
    (host, branch, leaf, outside)
}

fn bits(node: &SceneNode) -> [u32; 20] {
    let m = node.world;
    let t = node.transform.matrix;
    let b = node.bounds;
    [
        m.a,
        m.b,
        m.c,
        m.d,
        m.tx,
        m.ty,
        b.x,
        b.y,
        b.w,
        b.h,
        node.world_opacity,
        t.a,
        t.b,
        t.c,
        t.d,
        t.tx,
        t.ty,
        node.transform.origin_x,
        node.transform.origin_y,
        node.opacity,
    ]
    .map(f32::to_bits)
}

#[test]
fn retained_direct_frames_match_full_dfs_without_allocating() {
    let (mut host, branch, leaf, outside) = thousand();
    let (mut reference, ..) = thousand();
    let initial = build_scene(&host);
    assert_eq!(initial.visited, 1000);
    let ptr = initial.nodes.as_ptr();
    for (step, expected) in [1, 10, 10, 11, 0].into_iter().enumerate() {
        let mutate = |h: &mut GpuiNativeHost| {
            let matrix = Transform2D {
                a: 1.2,
                b: 0.14,
                c: -0.25,
                tx: step as f32,
                ..Default::default()
            };
            if step == 0 || step == 2 {
                h.set_transform_direct(leaf, &matrix, 25., 50.);
                h.set_opacity_direct(leaf, 0.41);
            }
            if step == 2 {
                let parent = h.view(leaf).unwrap().parent.unwrap();
                h.set_opacity_direct(parent, 0.65);
            }
            if step == 3 {
                h.set_opacity_direct(outside, 0.2);
            }
            if (1..=3).contains(&step) {
                h.set_transform_direct(branch, &matrix, 50., 33.);
                h.set_opacity_direct(branch, 0.15 * step as f32);
            }
        };
        let before = ALLOCATIONS.get();
        mutate(&mut host);
        let scene = build_scene(&host);
        let allocations = ALLOCATIONS.get() - before;
        assert_eq!(allocations, 0);
        assert_eq!(scene.visited, expected);
        assert_eq!(scene.nodes.as_ptr(), ptr);
        assert_eq!(scene.nodes.len(), 1000);
        mutate(&mut reference);
        // Re-submit the unchanged root frame to force a fresh DFS.
        reference.set_frame(ROOT, 0., 0., 0., 0.);
        let full = build_scene(&reference);
        assert_eq!(full.visited, 1000);
        for (a, b) in scene.nodes.iter().zip(full.nodes) {
            assert_eq!(a.id, b.id);
            assert_eq!(bits(a), bits(b));
            assert_eq!((a.clip, a.content_clip), (b.clip, b.content_clip));
        }
        println!("retained frame {step}: visited {expected}/1000, allocations {allocations}");
    }
}

#[test]
fn retained_full_rebuild_reuses_buffers_and_invalidates_slots() {
    let (mut host, branch, leaf, outside) = thousand();
    let ptr = build_scene(&host).nodes.as_ptr();
    for step in 0..4 {
        host.set_opacity_direct(leaf, 0.5);
        match step {
            0 => host.set_scroll_to(branch, 10., 20., false),
            1 => host.set_visual(
                outside,
                &ResolvedVisual {
                    overflow_clip: true,
                    ..Default::default()
                },
            ),
            2 => host.set_frame(outside, 2., 4., 8., 9.),
            _ => host.insert_child(outside, leaf, 0),
        }
        let before = ALLOCATIONS.get();
        let scene = build_scene(&host);
        assert_eq!(ALLOCATIONS.get(), before);
        assert_eq!(scene.visited, 1000);
        assert_eq!(scene.nodes.as_ptr(), ptr);
    }
    let scene = build_scene(&host);
    let find = |id| scene.nodes.iter().find(|n| n.id == id).unwrap();
    assert_eq!(find(branch).scroll, (10., 20.));
    assert_eq!(find(leaf).clip, Some(find(outside).bounds));
    host.release_view(leaf);
    assert_eq!(build_scene(&host).visited, 999);
    let reused = host.create_view(HostNodeKind::View, 0);
    assert_eq!(reused, leaf);
    assert_eq!(build_scene(&host).visited, 999);
    host.set_opacity_direct(reused, 0.25);
    assert_eq!(build_scene(&host).visited, 0);
    host.insert_child(ROOT, reused, 0);
    assert_eq!(build_scene(&host).visited, 1000);
    host.set_opacity_direct(reused, 0.75);
    assert_eq!(build_scene(&host).visited, 1);
}

#[test]
fn long_list_measurement_hits_borrow_text_and_styled_families() {
    use bake_host::{HostCall, MockHostConfig};
    use bake_services::{MeasuredSize, text_cache::TextMeasureKeyRef};
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let labels: Vec<_> = (0..1000)
        .map(|i| format!("row {i}: {}", "variable width paragraph ".repeat(16)))
        .collect();
    let families = ["Inter".to_owned(), "sans-serif".to_owned()];
    let mut styled_calls = 0;
    let mut warm_allocations = 0;
    for pass in 0..10 {
        let before = ALLOCATIONS.get();
        for text in &labels {
            // SAFETY: the document owns a live mock host and the label outlives this request.
            let (width, height) = unsafe { doc.measure_text_raw(text, 14., 400, 2, 240.) };
            let key =
                TextMeasureKeyRef::new(text.as_str(), "", 14., 400, false, 2, 240., 0., 0., 1.)
                    .with_style(1, 0, 1, &families);
            let size = doc.core.text_cache.get_or_measure_ref(key, || {
                styled_calls += 1;
                MeasuredSize { width, height }
            });
            assert_eq!(size, MeasuredSize { width, height });
        }
        if pass > 0 {
            warm_allocations += ALLOCATIONS.get() - before;
        }
    }
    let calls = doc
        .host
        .calls
        .iter()
        .filter(|c| matches!(c, HostCall::MeasureText { .. }))
        .count();
    let stats = doc.core.text_cache.stats();
    assert_eq!((calls, styled_calls), (1000, 1000));
    assert_eq!(
        (stats.hits, stats.misses, stats.evictions),
        (18000, 2000, 0)
    );
    assert_eq!(warm_allocations, 0);
    println!(
        "text: {stats:?}, 90% hits, {calls} plain calls, {styled_calls} styled calls, {warm_allocations} warm allocations"
    );
}
