use super::*;

#[test]
fn only_interactive_input_on_a_pending_baked_frame_wakes_hermes() {
    for name in [
        "press", "click", "input", "beforeinput", "change", "keydown", "keyup",
        "submit", "select", "valuechange", "isonchange",
    ] {
        assert_eq!(pre_hermes_input(name, 63, true, false, true), PreHermesInput::QueueAndWake);
        assert_eq!(pre_hermes_input(name, 64, true, false, true), PreHermesInput::Wake);
    }
    for name in ["scroll", "layout", "bind", "pointermove"] {
        assert_eq!(pre_hermes_input(name, 0, true, false, true), PreHermesInput::Ignore);
    }
    for (baked, held, pending) in [(false, false, true), (true, true, true), (true, false, false)] {
        assert_eq!(pre_hermes_input("press", 0, baked, held, pending), PreHermesInput::Ignore);
    }
}

#[test]
fn replay_requires_confirmed_in_place_adoption() {
    assert!(can_replay_pre_hermes(0));
    assert!(!can_replay_pre_hermes(-1));
    assert!(!can_replay_pre_hermes(1));
}

fn test_node(is_root: bool) -> Node {
    Node::new(
        std::ptr::null_mut(),
        Default::default(),
        Tag::View,
        is_root,
        taffy::NodeId::from(0u64),
        1,
        true,
    )
}

#[test]
fn bounding_client_rect_applies_ancestor_rotate_transform() {
    let mut root = test_node(true);
    root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 400.0, h: 800.0 });

    let mut parent = test_node(false);
    parent.parent = &mut root as *mut Node;
    parent.applied.frame = Some(Frame { x: 100.0, y: 200.0, w: 200.0, h: 100.0 });
    // 90deg clockwise rotation around default 50% 50% origin (local (100, 50), root (200, 250))
    parent.computed.has_transform = true;
    parent.computed.transform = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 0.0, ty: 0.0 };

    let mut child = test_node(false);
    child.parent = &mut parent as *mut Node;
    child.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 50.0, h: 20.0 });

    let rect = unsafe { bounding_client_rect(&child as *const Node) };
    assert!((rect.x - 230.0).abs() < 1e-3, "expected x=230, got {}", rect.x);
    assert!((rect.y - 150.0).abs() < 1e-3, "expected y=150, got {}", rect.y);
    assert!((rect.w - 20.0).abs() < 1e-3, "expected w=20, got {}", rect.w);
    assert!((rect.h - 50.0).abs() < 1e-3, "expected h=50, got {}", rect.h);
}

#[test]
fn bounding_client_rect_applies_self_rotate_and_scale_around_origin() {
    let mut root = test_node(true);
    root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 400.0, h: 800.0 });

    let mut child = test_node(false);
    child.parent = &mut root as *mut Node;
    child.applied.frame = Some(Frame { x: 100.0, y: 100.0, w: 80.0, h: 40.0 });
    child.computed.has_transform = true;
    // Scale 2x around center (140, 120) -> 160x80 centered at (140, 120) => x=60, y=80
    child.computed.transform = Transform2D { a: 2.0, b: 0.0, c: 0.0, d: 2.0, tx: 0.0, ty: 0.0 };

    let rect = unsafe { bounding_client_rect(&child as *const Node) };
    assert!((rect.x - 60.0).abs() < 1e-3, "expected x=60, got {}", rect.x);
    assert!((rect.y - 80.0).abs() < 1e-3, "expected y=80, got {}", rect.y);
    assert!((rect.w - 160.0).abs() < 1e-3, "expected w=160, got {}", rect.w);
    assert!((rect.h - 80.0).abs() < 1e-3, "expected h=80, got {}", rect.h);
}

#[test]
fn bounding_client_rect_applies_ancestor_scroll_before_ancestor_rotation() {
    let mut root = test_node(true);
    root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 400.0, h: 800.0 });

    let mut parent = test_node(false);
    parent.parent = &mut root as *mut Node;
    parent.applied.frame = Some(Frame { x: 100.0, y: 200.0, w: 200.0, h: 100.0 });
    (parent.computed.overflow_x, parent.computed.overflow_y) = (2, 2); // auto
    parent.scroll_y = 10.0;
    parent.computed.has_transform = true;
    parent.computed.transform = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 0.0, ty: 0.0 };

    let mut child = test_node(false);
    child.parent = &mut parent as *mut Node;
    child.applied.frame = Some(Frame { x: 0.0, y: 10.0, w: 50.0, h: 20.0 });

    // With scroll_y = 10 and child.y = 10, child is at scrolled local (0, 0) before rotation
    let rect = unsafe { bounding_client_rect(&child as *const Node) };
    assert!((rect.x - 230.0).abs() < 1e-3, "expected x=230, got {}", rect.x);
    assert!((rect.y - 150.0).abs() < 1e-3, "expected y=150, got {}", rect.y);
    assert!((rect.w - 20.0).abs() < 1e-3, "expected w=20, got {}", rect.w);
    assert!((rect.h - 50.0).abs() < 1e-3, "expected h=50, got {}", rect.h);
}

#[test]
fn bounding_client_rect_modal_ignores_ancestor_rotation_and_scroll() {
    let mut root = test_node(true);
    root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 400.0, h: 800.0 });
    root.scroll_y = 120.0;

    let mut parent = test_node(false);
    parent.parent = &mut root as *mut Node;
    parent.applied.frame = Some(Frame { x: 50.0, y: 100.0, w: 200.0, h: 100.0 });
    (parent.computed.overflow_x, parent.computed.overflow_y) = (2, 2); // auto
    parent.scroll_y = 40.0;
    parent.computed.has_transform = true;
    parent.computed.transform = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 0.0, ty: 0.0 };

    // Top-layer modal stored relative to DOM parent (`offset_in_parent` subtracts the offset of the parent).
    let mut modal = test_node(false);
    modal.parent = &mut parent as *mut Node;
    modal.element_state = ElementState::MODAL;
    modal.applied.frame = Some(Frame { x: -50.0, y: -100.0, w: 400.0, h: 800.0 });

    let mut inside = test_node(false);
    inside.parent = &mut modal as *mut Node;
    inside.applied.frame = Some(Frame { x: 20.0, y: 60.0, w: 100.0, h: 40.0 });

    let modal_rect = unsafe { bounding_client_rect(&modal as *const Node) };
    assert!((modal_rect.x - 0.0).abs() < 1e-3, "modal x={}", modal_rect.x);
    assert!((modal_rect.y - 0.0).abs() < 1e-3, "modal y={}", modal_rect.y);
    assert!((modal_rect.w - 400.0).abs() < 1e-3, "modal w={}", modal_rect.w);
    assert!((modal_rect.h - 800.0).abs() < 1e-3, "modal h={}", modal_rect.h);

    let inside_rect = unsafe { bounding_client_rect(&inside as *const Node) };
    assert!((inside_rect.x - 20.0).abs() < 1e-3, "inside x={}", inside_rect.x);
    assert!((inside_rect.y - 60.0).abs() < 1e-3, "inside y={}", inside_rect.y);
    assert!((inside_rect.w - 100.0).abs() < 1e-3, "inside w={}", inside_rect.w);
    assert!((inside_rect.h - 40.0).abs() < 1e-3, "inside h={}", inside_rect.h);
}

#[test]
fn hit_test_prefers_overflowing_child_over_earlier_sibling_and_honors_clip_and_pointer_events() {
    let mut root = test_node(true);
    root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 300.0, h: 300.0 });

    let mut sibling_behind = test_node(false);
    sibling_behind.parent = &mut root as *mut Node;
    sibling_behind.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 80.0 });

    let mut parent_box = test_node(false);
    parent_box.parent = &mut root as *mut Node;
    parent_box.applied.frame = Some(Frame { x: 0.0, y: 100.0, w: 100.0, h: 40.0 });

    let mut overflowing_child = test_node(false);
    overflowing_child.parent = &mut parent_box as *mut Node;
    overflowing_child.applied.frame = Some(Frame { x: 0.0, y: -80.0, w: 120.0, h: 50.0 });

    parent_box.children.push(&mut overflowing_child as *mut Node);
    root.children.push(&mut sibling_behind as *mut Node);
    root.children.push(&mut parent_box as *mut Node);

    let overlays = OverlayStack::default();
    let root_ptr = &mut root as *mut Node;
    let sibling_ptr = &mut sibling_behind as *mut Node;
    let child_ptr = &mut overflowing_child as *mut Node;

    // Overflowing child (overflow: visible) wins over sibling behind
    assert_eq!(unsafe { hit_test(root_ptr, &overlays, 50.0, 45.0) }, child_ptr);
    // Point outside overflowing child hits sibling behind
    assert_eq!(unsafe { hit_test(root_ptr, &overlays, 160.0, 45.0) }, sibling_ptr);

    // pointer-events: none on parent still lets pointer-events: auto overflowing child win
    parent_box.computed.inherited.pointer_events = 1;
    assert_eq!(unsafe { hit_test(root_ptr, &overlays, 50.0, 45.0) }, child_ptr);

    // pointer-events: none on overflowing child passes through to sibling behind
    overflowing_child.computed.inherited.pointer_events = 1;
    assert_eq!(unsafe { hit_test(root_ptr, &overlays, 50.0, 45.0) }, sibling_ptr);
    overflowing_child.computed.inherited.pointer_events = 0;
    parent_box.computed.inherited.pointer_events = 0;

    // overflow: hidden on parent clips the overflowing child so sibling behind wins
    parent_box.computed.overflow_x = 1;
    parent_box.computed.overflow_y = 1;
    assert_eq!(unsafe { hit_test(root_ptr, &overlays, 50.0, 45.0) }, sibling_ptr);
}

#[test]
fn hit_test_subtree_local_handles_overflowing_and_transformed_children_in_sheet() {
    let mut sheet = test_node(false);
    sheet.kind = Tag::Modal;
    sheet.applied.frame = Some(Frame { x: 999.0, y: 999.0, w: 260.0, h: 200.0 });

    let mut sibling_behind = test_node(false);
    sibling_behind.parent = &mut sheet as *mut Node;
    sibling_behind.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 80.0 });

    let mut parent_box = test_node(false);
    parent_box.parent = &mut sheet as *mut Node;
    parent_box.applied.frame = Some(Frame { x: 0.0, y: 100.0, w: 100.0, h: 40.0 });

    let mut overflowing_child = test_node(false);
    overflowing_child.parent = &mut parent_box as *mut Node;
    overflowing_child.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 100.0, h: 40.0 });
    overflowing_child.computed.has_transform = true;
    overflowing_child.computed.transform = Transform2D { tx: 0.0, ty: -80.0, ..Transform2D::IDENTITY };

    parent_box.children.push(&mut overflowing_child as *mut Node);
    sheet.children.push(&mut sibling_behind as *mut Node);
    sheet.children.push(&mut parent_box as *mut Node);

    let overlays = OverlayStack::default();
    let sheet_ptr = &mut sheet as *mut Node;
    let sibling_ptr = &mut sibling_behind as *mut Node;
    let child_ptr = &mut overflowing_child as *mut Node;

    // Sheet-local (50, 40) lands on translated overflowing child instead of sibling behind
    assert_eq!(unsafe { hit_test_subtree_local(sheet_ptr, 50.0, 40.0, &overlays) }, child_ptr);
    // Clipping parent blocks overflowing child so sibling behind wins
    parent_box.computed.overflow_y = 1;
    assert_eq!(unsafe { hit_test_subtree_local(sheet_ptr, 50.0, 40.0, &overlays) }, sibling_ptr);
}

#[test]
fn hit_test_subtree_local_applies_sheet_root_transform() {
    let mut sheet = test_node(false);
    sheet.kind = Tag::Modal;
    sheet.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 160.0 });
    // Sheet shifted by translate(30px, 20px)
    sheet.computed.has_transform = true;
    sheet.computed.transform = Transform2D { tx: 30.0, ty: 20.0, ..Transform2D::IDENTITY };

    let mut button = test_node(false);
    button.parent = &mut sheet as *mut Node;
    button.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 60.0, h: 40.0 });
    sheet.children.push(&mut button as *mut Node);

    let overlays = OverlayStack::default();
    let sheet_ptr = &mut sheet as *mut Node;
    let button_ptr = &mut button as *mut Node;

    // Untransformed (20, 20) misses the translated sheet & button; translated (60, 50) hits button at local (30, 30)
    assert_eq!(unsafe { hit_test_subtree_local(sheet_ptr, 20.0, 20.0, &overlays) }, std::ptr::null_mut());
    assert_eq!(unsafe { hit_test_subtree_local(sheet_ptr, 60.0, 50.0, &overlays) }, button_ptr);
}

#[test]
fn a_click_goes_to_the_nearest_common_ancestor_of_the_press_and_the_release() {
    // root > [button > [x, y], other]
    let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::new(), bake_host::MockHostConfig::ROOT_ID);
    let root = doc.root;
    let [button, x, y, other] = [(); 4].map(|_| unsafe { doc.create_node(Tag::View) });
    unsafe {
        let null = std::ptr::null_mut();
        for (node, parent) in [(button, root), (x, button), (y, button), (other, root)] {
            doc.insert_node(parent, node, null);
        }
        let id = |node: *mut Node| node.as_ref().map(|n| u64::from(n.layout_id));
        for (pressed, released, target) in [
            (x, x, x), (x, y, button), (x, button, button), (button, y, button),
            (x, other, root), (other, x, root), (x, null, null), (null, x, null),
        ] {
            assert_eq!(doc.click_target(id(pressed), id(released)), target);
        }
        // The pressed node leaves the tree, and its parent does not inherit the press.
        doc.input.press.down(id(x));
        doc.remove_node(button, x);
        doc.input.press.up(id(y));
        assert_eq!(doc.input.press, crate::press::Press::Up { pressed: None, released: id(y) });
        assert!(doc.click_target(None, id(y)).is_null());
    }
}

// Count entries into hit_test_local, including the root and rejected boxes. Sorting and
// enumerating siblings are separate costs. The two walks use the same geometry and clips.
thread_local! {
    static VISITS: std::cell::Cell<Option<(bool, usize)>> = const { std::cell::Cell::new(None) };
}

pub(super) fn count_hit_visit() -> bool {
    let Some((sorted, count)) = VISITS.get() else { return false };
    VISITS.set(Some((sorted, count + 1)));
    sorted
}

// Front to back, with the first-hit exit of fa7729922.
pub(super) unsafe fn sorted_hit(
    node: *mut Node,
    overlays: &OverlayStack,
    self_matches: bool,
    test_child: impl Fn(*mut Node) -> *mut Node,
) -> *mut Node {
    for child in paint_children(node, overlays).into_iter().rev() {
        if overlays.is_open(child) { continue; }
        if self_matches && (*child).computed.z_index < 0
            && !crate::paint_order::establishes_stacking_context(node, overlays)
        {
            return node;
        }
        let hit = test_child(child);
        if !hit.is_null() { return hit; }
    }
    if self_matches { node } else { std::ptr::null_mut() }
}

#[test]
fn how_many_boxes_a_pointer_hit_visits() {
    fn compare(root: &mut Node, name: &str, x: f32, y: f32, expected: *mut Node) {
        let overlays = OverlayStack::default();
        let counts = [true, false].map(|sorted| {
            VISITS.set(Some((sorted, 0)));
            let hit = unsafe { hit_test(root, &overlays, x, y) };
            let (_, visits) = VISITS.take().unwrap();
            assert_eq!(hit, expected, "{name} at ({x}, {y}), sorted={sorted}");
            visits
        });
        println!("hit visits {name} ({x},{y}) sorted={} current={}", counts[0], counts[1]);
    }

    // 100 rows, each holding 19 tiles. An unclipped row can have overflowing descendants.
    // Keep the arena fixed in memory for all measurements.
    let mut root = test_node(true);
    root.applied.frame = Some(Frame { x: 0., y: 0., w: 380., h: 2000. });
    let mut nodes: Vec<_> = (0..2000).map(|_| test_node(false)).collect();
    for (i, group) in nodes.chunks_exact_mut(20).enumerate() {
        let (row, tiles) = group.split_first_mut().unwrap();
        row.parent = &mut root;
        row.applied.frame = Some(Frame { x: 0., y: 20. * i as f32, w: 380., h: 20. });
        root.children.push(row);
        for (j, tile) in tiles.iter_mut().enumerate() {
            tile.parent = row;
            tile.applied.frame = Some(Frame { x: 20. * j as f32, y: 0., w: 20., h: 20. });
            row.children.push(tile);
        }
    }
    for (name, clip) in [("page", 0), ("clipped rows", 1)] {
        for row in nodes.iter_mut().step_by(20) {
            row.computed.overflow_y = clip;
        }
        for (i, j) in [(0, 0), (50, 9), (99, 18)] {
            compare(&mut root, name, 20. * j as f32 + 10., 20. * i as f32 + 10., &mut nodes[20 * i + j + 1]);
        }
    }

    root.children.clear();
    let mut layers: Vec<_> = (0..200).map(|_| test_node(false)).collect();
    for layer in &mut layers {
        layer.parent = &mut root;
        layer.applied.frame = root.applied.frame;
        root.children.push(layer);
    }
    compare(&mut root, "layers in tree order", 190., 1000., &mut layers[199]);
    for (i, layer) in layers.iter_mut().enumerate() {
        layer.computed.z_index = 200 - i as i32;
    }
    compare(&mut root, "layers in reverse z order", 190., 1000., &mut layers[0]);
}
