#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering};

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style::AppliedVisual;
use bake_core::tags::Tag;

static NEXT_VIEW: AtomicUsize = AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, Ordering::Relaxed) as *mut c_void
}

thread_local! {
    static CONTROL_VALUES: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    static VISUAL_OPACITIES: RefCell<Vec<(usize, f32)>> = const { RefCell::new(Vec::new()) };
}

unsafe extern "C" fn record_control(
    _ctx: *mut c_void,
    _view: *mut c_void,
    _kind: u8,
    utf8: *const u8,
    len: usize,
    _checked: u8,
    _disabled: u8,
    _numeric: f64,
) {
    let value = if len == 0 || utf8.is_null() {
        String::new()
    } else {
        String::from_utf8_lossy(std::slice::from_raw_parts(utf8, len)).into_owned()
    };
    CONTROL_VALUES.with(|v| v.borrow_mut().push(value));
}

unsafe extern "C" fn record_visual(_ctx: *mut c_void, view: *mut c_void, vis: *const AppliedVisual) {
    VISUAL_OPACITIES.with(|v| v.borrow_mut().push((view as usize, (*vis).opacity)));
}

#[test]
fn forwards_fade_out_animation_retains_zero_opacity_across_restyle_and_relayout() {
    VISUAL_OPACITIES.with(|v| v.borrow_mut().clear());
    let mut doc = Doc::new(
        HostCallbacks {
            create_view: Some(create_view),
            set_visual: Some(record_visual),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            r#"
        @keyframes fadeOut {
            from { opacity: 1; }
            to { opacity: 0; }
        }
        .box { width: 100px; height: 40px; opacity: 1; }
        .gone { animation: fadeOut 200ms linear forwards; }
        .wider { width: 180px; }
        "#,
        );
        let root = doc.root;
        let node = doc.create_node(Tag::Div);
        doc.set_attr(node, "class", Some("box gone"));
        doc.insert_node(root, node, std::ptr::null_mut());
        doc.commit(320.0, 640.0);

        // Advance animation past completion (0ms -> 250ms).
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(250.0);
        doc.commit(320.0, 640.0);
        assert!(
            (*node).computed.opacity.abs() < 1e-4,
            "expected opacity 0 after forwards fade-out, got {}",
            (*node).computed.opacity
        );

        // Trigger a relayout/restyle on the same node (keeping `.gone` attached).
        doc.set_attr(node, "class", Some("box gone wider"));
        doc.commit(320.0, 640.0);
        assert!(
            (*node).computed.opacity.abs() < 1e-4,
            "forwards fade-out must stay at opacity 0 after relayout, got {}",
            (*node).computed.opacity
        );

        // Removing the animation class restores the static CSS opacity (1.0).
        doc.set_attr(node, "class", Some("box wider"));
        doc.commit(320.0, 640.0);
        assert!(
            ((*node).computed.opacity - 1.0).abs() < 1e-4,
            "removing animation class should restore opacity 1, got {}",
            (*node).computed.opacity
        );
    }
}

#[test]
fn setting_same_control_value_still_flushes_set_control_to_host() {
    CONTROL_VALUES.with(|v| v.borrow_mut().clear());
    let mut doc = Doc::new(
        HostCallbacks {
            create_view: Some(create_view),
            set_control: Some(record_control),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );

    unsafe {
        let root = doc.root;
        let input = doc.create_node(Tag::Input);
        doc.set_attr(input, "value", Some("100"));
        doc.insert_node(root, input, std::ptr::null_mut());
        doc.commit(320.0, 640.0);

        CONTROL_VALUES.with(|v| assert_eq!(*v.borrow(), vec!["100".to_string()]));

        // Simulate controlled input clamping: native view diverged to "1009", JS restores "100".
        doc.set_attr(input, "value", Some("100"));
        doc.commit(320.0, 640.0);

        CONTROL_VALUES.with(|v| {
            assert_eq!(
                *v.borrow(),
                vec!["100".to_string(), "100".to_string()],
                "re-setting the same value must still call host.set_control to snap native input back"
            );
        });
    }
}

#[test]
fn pre_line_hard_newlines_measure_multi_line_height() {
    let mut doc = Doc::new(
        HostCallbacks {
            create_view: Some(create_view),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            r#"
        .t { font-size: 16px; line-height: 20px; white-space: pre-line; width: 300px; }
        "#,
        );
        let root = doc.root;
        let single = doc.create_node(Tag::P);
        doc.set_attr(single, "class", Some("t"));
        doc.set_text(single, "Hello");
        doc.insert_node(root, single, std::ptr::null_mut());

        let two = doc.create_node(Tag::P);
        doc.set_attr(two, "class", Some("t"));
        doc.set_text(two, "Hello\nWorld");
        doc.insert_node(root, two, std::ptr::null_mut());

        let cr = doc.create_node(Tag::P);
        doc.set_attr(cr, "class", Some("t"));
        doc.set_text(cr, "Hello\rWorld");
        doc.insert_node(root, cr, std::ptr::null_mut());

        doc.commit(320.0, 640.0);
        let h1 = (*single).applied.frame.unwrap().h;
        let h2 = (*two).applied.frame.unwrap().h;
        let hcr = (*cr).applied.frame.unwrap().h;
        assert!((h1 - 20.0).abs() < 0.5, "expected 1-line height 20, got {h1}");
        assert!((h2 - 40.0).abs() < 0.5, "expected 2-line height 40, got {h2}");
        assert!((hcr - 40.0).abs() < 0.5, "expected 2-line height 40 for standalone CR, got {hcr}");
    }
}

#[test]
fn forwards_transform_animation_sets_has_transform_survives_percent_base_and_clears_on_fill_none() {
    let mut doc = Doc::new(
        HostCallbacks {
            create_view: Some(create_view),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            r#"
        @keyframes slideOut {
            from { transform: translateX(0px); }
            to { transform: translateX(48px); }
        }
        .card { width: 100px; height: 40px; transform: translateX(10%); }
        .slide { animation: slideOut 100ms linear forwards; }
        .slide-none { animation: slideOut 100ms linear none; }
        .wider { width: 200px; }
        "#,
        );
        let root = doc.root;
        let node = doc.create_node(Tag::Div);
        doc.set_attr(node, "class", Some("card slide"));
        doc.insert_node(root, node, std::ptr::null_mut());
        doc.commit(320.0, 640.0);

        // Advance animation past completion.
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(150.0);
        doc.commit(320.0, 640.0);
        assert!((*node).computed.has_transform, "forwards transform must mark has_transform");
        assert!(
            ((*node).computed.transform.tx - 48.0).abs() < 0.5,
            "expected tx=48 after forwards animation, got {}",
            (*node).computed.transform.tx
        );

        // Relayout with a wider box must NOT let the base `translateX(10%)` clobber the forwards fill.
        doc.set_attr(node, "class", Some("card slide wider"));
        doc.commit(320.0, 640.0);
        assert!((*node).computed.has_transform, "has_transform must stay true across relayout");
        assert!(
            ((*node).computed.transform.tx - 48.0).abs() < 0.5,
            "base percent transform must not clobber forwards transform fill, got {}",
            (*node).computed.transform.tx
        );

        // Switching the same animation's fill-mode to `none` clears the retained fill and restores `10%` of 200px = 20px.
        doc.set_attr(node, "class", Some("card slide-none wider"));
        doc.commit(320.0, 640.0);
        assert!(
            ((*node).computed.transform.tx - 20.0).abs() < 0.5,
            "switching fill-mode to none should restore base transform (20px), got {}",
            (*node).computed.transform.tx
        );
    }
}
