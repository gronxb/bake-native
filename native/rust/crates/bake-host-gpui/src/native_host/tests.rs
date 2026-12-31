use super::*;

#[test]
fn slot_reuse_detaches_children_and_clears_direct_writes() {
    let mut host = GpuiNativeHost::new();
    let root = GpuiNativeHost::ROOT_ID;
    let panel = host.create_view(HostNodeKind::View, 0);
    let child = host.create_view(HostNodeKind::Image, 0);
    host.insert_child(root, panel, 0);
    host.insert_child(panel, child, 0);
    host.set_opacity_direct(panel, 0.5);
    host.release_view(panel);
    assert!(host.view(root).unwrap().children.is_empty());
    assert_eq!(host.view(child).unwrap().parent, None);
    assert!(host.view(panel).is_none());
    let text = host.create_view(HostNodeKind::Text, 0);
    assert_eq!(panel, text);
    assert_eq!(host.views_created(), 3);
    assert_eq!(host.view(text).unwrap().paint_opacity(), 1.);
    assert_eq!(host.render_state().len(), 4);
}

#[test]
fn resolved_updates_replace_only_the_corresponding_override() {
    let mut host = GpuiNativeHost::new();
    let id = host.create_view(HostNodeKind::View, 0);
    let t = Transform2D {
        tx: 10.,
        ..Default::default()
    };
    host.set_transform_direct(id, &t, 0.2, 0.8);
    host.set_opacity_direct(id, 0.4);
    host.set_transform(id, &Transform2D::IDENTITY, 0., 0.);
    assert_eq!(
        host.view(id).unwrap().paint_transform(),
        GpuiTransform::default()
    );
    assert_eq!(host.view(id).unwrap().paint_opacity(), 0.4);
    host.set_visual(id, &ResolvedVisual::default());
    assert_eq!(host.view(id).unwrap().opacity_direct, None);
}

#[test]
fn desktop_loop_drains_frames_timers_and_owned_requests() {
    let mut host = GpuiNativeHost::new();
    host.request_frame();
    host.timers.set_timeout(5, 2, 42);
    assert!(host.take_frame_request());
    assert!(!host.take_frame_request(), "one frame");
    assert_eq!(host.timers.tick(7)[0].payload, 42);
    let name = String::from("tasks");
    host.invoke_module(&ModuleCall {
        module_ptr: name.as_ptr(),
        module_len: name.len(),
        ..Default::default()
    });
    drop(name);
    host.start_http(&HttpReq {
        request_id: 5,
        ..Default::default()
    });
    let mut requests = host.drain_requests();
    assert!(matches!(requests.next(), Some(DesktopRequest::Module(m)) if m.module == "tasks"));
    assert!(matches!(requests.next(), Some(DesktopRequest::Http(r)) if r.request_id == 5));
    assert!(requests.next().is_none());
}

/// A desktop has no keyboard on the screen, so every way to give the focus is one here, also on a focused field.
#[test]
fn a_focus_without_the_keyboard_is_a_focus() {
    let mut host = GpuiNativeHost::new();
    let field = host.create_view(HostNodeKind::TextInput, 0);
    for change in [FocusChange::Focus, FocusChange::FocusWithoutKeyboard, FocusChange::ShowKeyboard] {
        for _ in 0..2 {
            host.set_focus(field, change);
            assert!(host.view(field).unwrap().focused, "{change:?}");
        }
        host.set_focus(field, FocusChange::Blur);
        assert!(!host.view(field).unwrap().focused);
    }
}
