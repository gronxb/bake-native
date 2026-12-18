//! Integration tests verifying that semi-transparent elements never flash opaque (`opacity: 1.0`)
//! across `display: none` reveals (self or ancestor), initial mounts, opacity transitions,
//! retargets, hide/re-show cycles, and non-`forwards` `@keyframes` completions.

use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style::AppliedVisual;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;

#[derive(Default)]
struct OpacityHost {
    next_id: usize,
    visual_log: Vec<(usize, f32)>,
}

unsafe extern "C" fn create_view(ctx: *mut c_void, _vk: u32) -> *mut c_void {
    let h = unsafe { &mut *(ctx as *mut OpacityHost) };
    h.next_id += 1;
    h.next_id as *mut c_void
}

unsafe extern "C" fn set_visual(ctx: *mut c_void, view: *mut c_void, vis: *const AppliedVisual) {
    let h = unsafe { &mut *(ctx as *mut OpacityHost) };
    if !vis.is_null() {
        h.visual_log.push((view as usize, unsafe { (*vis).opacity }));
    }
}

fn callbacks(host: &mut OpacityHost) -> HostCallbacks {
    HostCallbacks {
        ctx: host as *mut OpacityHost as *mut c_void,
        create_view: Some(create_view),
        set_visual: Some(set_visual),
        ..Default::default()
    }
}

fn opacities_for(host: &OpacityHost, view: *mut c_void) -> Vec<f32> {
    let id = view as usize;
    host.visual_log
        .iter()
        .filter_map(|&(v, op)| (v == id).then_some(op))
        .collect()
}

#[test]
fn display_none_to_semi_transparent_never_starts_opaque_transition() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .panel { display: none; width: 100px; height: 100px; background: #dc2626; transition: opacity 200ms linear; }
            .panel.shown { display: block; opacity: 0.5; }
            "#,
        );
        let panel = doc.create_node(Tag::Div);
        doc.set_class_list(panel, "panel");
        doc.insert_node(doc.root, panel, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert!(panel.as_ref().unwrap().view.is_null(), "display: none allocates no host view");

        doc.set_class_list(panel, "panel shown");
        doc.commit(390.0, 844.0);

        let view = (*panel).view;
        assert!(!view.is_null());
        assert!(doc.motion.is_empty(), "display: none -> visible must not start a CSS transition");
        assert!(((*panel).computed.opacity - 0.5).abs() < 1e-4);
        let ops = opacities_for(&host, view);
        assert_eq!(ops, vec![0.5], "every host set_visual call must be 0.5, never 1.0");
    }
}

#[test]
fn ancestor_display_none_to_visible_semi_transparent_child_never_flashes_opaque() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .wrap { display: none; }
            .wrap.open { display: block; }
            .scrim { width: 100px; height: 100px; background: #000000; transition: opacity 200ms linear; }
            .wrap.open .scrim { opacity: 0.4; }
            "#,
        );
        let wrap = doc.create_node(Tag::Div);
        doc.set_class_list(wrap, "wrap");
        let scrim = doc.create_node(Tag::Div);
        doc.set_class_list(scrim, "scrim");
        doc.insert_node(wrap, scrim, std::ptr::null_mut());
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert!((*scrim).view.is_null());

        doc.set_class_list(wrap, "wrap open");
        doc.commit(390.0, 844.0);

        assert!(doc.motion.is_empty(), "ancestor display: none reveal must not start a transition");
        assert!(((*scrim).computed.opacity - 0.4).abs() < 1e-4);
        let ops = opacities_for(&host, (*scrim).view);
        assert_eq!(ops, vec![0.4], "scrim must paint immediately at 0.4 without a 1.0 frame");
    }
}

#[test]
fn newly_mounted_semi_transparent_element_never_starts_transition_on_mount() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .ghost { width: 80px; height: 80px; background: #dc2626; opacity: 0.5; transition: opacity 250ms linear; }
            "#,
        );
        let ghost = doc.create_node(Tag::Div);
        doc.set_class_list(ghost, "ghost");
        doc.insert_node(doc.root, ghost, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        assert!(doc.motion.is_empty());
        assert!(((*ghost).computed.opacity - 0.5).abs() < 1e-4);
        assert_eq!(opacities_for(&host, (*ghost).view), vec![0.5]);
    }
}

#[test]
fn semi_transparent_opacity_transitions_trace_every_host_call_without_opaque_flash() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .box { width: 80px; height: 80px; background: #dc2626; transition: opacity 200ms linear; }
            .a0 { opacity: 0; }
            .a2 { opacity: 0.2; }
            .a5 { opacity: 0.5; }
            .a8 { opacity: 0.8; }
            "#,
        );
        let node = doc.create_node(Tag::Div);
        doc.set_class_list(node, "box a0");
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let view = (*node).view;
        assert_eq!(opacities_for(&host, view), vec![0.0]);

        let cases: &[(&str, f32, f32)] = &[
            ("box a5", 0.0, 0.5),
            ("box a2", 0.5, 0.2),
            ("box a8", 0.2, 0.8),
            ("box a0", 0.8, 0.0),
            ("box a5", 0.0, 0.5),
        ];

        let mut clock = 1000.0;
        for &(cls, from, to) in cases {
            let start_idx = host.visual_log.len();
            doc.set_class_list(node, cls);
            doc.commit(390.0, 844.0);
            assert!(
                ((*node).computed.opacity - from).abs() < 1e-4,
                "frame 0 of {from} -> {to} must hold {from}, got {}",
                (*node).computed.opacity
            );

            for step in 0..=4 {
                doc.tick_motion_and_flush(clock + (step as f64) * 50.0);
            }
            doc.commit(390.0, 844.0);
            assert!(
                ((*node).computed.opacity - to).abs() < 1e-4,
                "settled opacity after {from} -> {to} must be {to}, got {}",
                (*node).computed.opacity
            );

            let lo = from.min(to) - 1e-4;
            let hi = from.max(to) + 1e-4;
            for &(v, op) in &host.visual_log[start_idx..] {
                if v == view as usize {
                    assert!(
                        op >= lo && op <= hi && op < 0.99,
                        "transition {from} -> {to} emitted out-of-range/opaque host opacity {op}"
                    );
                }
            }
            clock += 300.0;
        }
    }
}

#[test]
fn hiding_mid_transition_cancels_and_re_showing_snaps_without_opaque_flash() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .card { width: 80px; height: 80px; background: #dc2626; opacity: 0.2; transition: opacity 200ms linear; }
            .card.mid { opacity: 0.6; }
            .card.hidden { display: none; }
            .card.reappear { opacity: 0.4; }
            "#,
        );
        let card = doc.create_node(Tag::Div);
        doc.set_class_list(card, "card");
        doc.insert_node(doc.root, card, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Start 0.2 -> 0.6 transition and advance halfway to 0.4
        doc.set_class_list(card, "card mid");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1100.0);
        assert!(!doc.motion.is_empty());

        // Hide with display: none -> cancels active transition
        doc.set_class_list(card, "card hidden");
        doc.commit(390.0, 844.0);
        assert!(doc.motion.is_empty(), "display: none must cancel active transition");

        // Re-show at opacity 0.4 -> snaps cleanly with zero 1.0 flash
        let before_reappear = host.visual_log.len();
        doc.set_class_list(card, "card reappear");
        doc.commit(390.0, 844.0);
        assert!(doc.motion.is_empty());
        assert!(((*card).computed.opacity - 0.4).abs() < 1e-4);
        for &(_, op) in &host.visual_log[before_reappear..] {
            assert!(op < 0.99, "reappear must never emit opaque 1.0, got {op}");
        }
    }
}

#[test]
fn non_forwards_keyframes_completion_preserves_inline_semi_transparent_opacity() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            @keyframes fadeIn {
              from { opacity: 0; }
              to { opacity: 0.5; }
            }
            .banner { width: 80px; height: 40px; background: #dc2626; animation: fadeIn 100ms linear 1; }
            "#,
        );
        let banner = doc.create_node(Tag::Div);
        doc.set_class_list(banner, "banner");
        doc.set_style(banner, StyleKey::Opacity, 0.5, UNIT_POINT);
        doc.insert_node(doc.root, banner, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let view = (*banner).view;
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1050.0);
        doc.tick_motion_and_flush(1150.0);

        assert!(
            ((*banner).computed.opacity - 0.5).abs() < 1e-4,
            "non-forwards keyframes end must restore inline opacity 0.5, got {}",
            (*banner).computed.opacity
        );
        for op in opacities_for(&host, view) {
            assert!(
                op <= 0.5 + 1e-4,
                "inline opacity 0.5 element must never flash above 0.5, got {op}"
            );
        }
    }
}

#[test]
fn single_ended_keyframes_interpolates_toward_inline_base_opacity() {
    let mut host = OpacityHost::default();
    let mut doc = Doc::new(callbacks(&mut host), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            @keyframes reveal {
              from { opacity: 0; }
              to { transform: translateX(10px); }
            }
            .chip { width: 60px; height: 30px; background: #dc2626; animation: reveal 100ms linear 1; }
            "#,
        );
        let chip = doc.create_node(Tag::Div);
        doc.set_class_list(chip, "chip");
        doc.set_style(chip, StyleKey::Opacity, 0.5, UNIT_POINT);
        doc.insert_node(doc.root, chip, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        doc.tick_motion_and_flush(1000.0);
        assert!(((*chip).computed.opacity - 0.0).abs() < 1e-4);
        doc.tick_motion_and_flush(1050.0);
        assert!(
            ((*chip).computed.opacity - 0.25).abs() < 0.02,
            "mid-animation toward base opacity 0.5 should be ~0.25, got {}",
            (*chip).computed.opacity
        );
        doc.tick_motion_and_flush(1120.0);
        assert!(((*chip).computed.opacity - 0.5).abs() < 1e-4);
    }
}
