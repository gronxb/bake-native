#![allow(unsafe_op_in_unsafe_fn)]
// Chromium 159.0.8154.6. Flush the base style, toggle .on, pause getAnimations(),
// set currentTime in ms and read getComputedStyle (individual transforms before composition).
mod support;
use bake_core::{node::Node, tags::Tag};
use support::{MockDoc, mock_doc};

unsafe fn example(css: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let node = doc.create_node(Tag::View);
    doc.insert_node(doc.root, node, std::ptr::null_mut());
    doc.set_class_list(node, "box");
    doc.commit(320., 480.);
    doc.set_class_list(node, "box on");
    doc.commit(320., 480.);
    (doc, node)
}

fn close(actual: f32, expected: f32) {
    assert!((actual - expected).abs() < 0.0001, "{actual} != {expected}");
}

#[test]
fn chromium_independent_fade_and_transform() {
    unsafe {
        let (mut d, n) = example(
            "@keyframes fade{to{opacity:0.3}} .box{width:60px;height:60px;background-color:#3182f6;transition:transform 800ms linear}.on{transform:translateX(180px);animation:fade 800ms linear both}",
        );
        close((*n).computed.transform.tx, 0.);
        for (t, x, o) in [
            (0., 0., 1.),
            (200., 45., 0.825),
            (400., 90., 0.65),
            (600., 135., 0.475),
            (800., 180., 0.3),
        ] {
            d.tick_motion_and_flush(t);
            close((*n).computed.transform.tx, x);
            close((*n).computed.opacity, o);
        }
    }
}

#[test]
fn chromium_reversal() {
    unsafe {
        let (mut d, n) = example(".box{opacity:0;transition:opacity 800ms linear}.on{opacity:1}");
        d.tick_motion(0.);
        d.tick_motion(400.);
        close((*n).computed.opacity, 0.5);
        d.set_class_list(n, "box");
        d.commit(320., 480.);
        d.tick_motion(400.);
        d.tick_motion(600.);
        close((*n).computed.opacity, 0.25);
        let done = d.tick_motion(800.);
        close((*n).computed.opacity, 0.);
        assert_eq!(done[0].elapsed_ms, 400.);
    }
}

#[test]
fn adding_translate_preserves_the_running_transform_and_its_reversal() {
    unsafe {
        let (mut d, n) = example(
            ".box{transition:transform 800ms linear,translate 800ms linear,opacity 800ms linear;opacity:0}.on{transform:translateX(80px);opacity:1}.add{translate:0px 80px}",
        );
        d.tick_motion_and_flush(0.);
        d.tick_motion_and_flush(400.);
        close((*n).computed.transform.tx, 40.);
        d.set_class_list(n, "box on add");
        d.commit(320., 480.);
        close((*n).computed.transform.tx, 40.);
        close((*n).computed.transform.ty, 0.);
        d.tick_motion_and_flush(400.);
        d.tick_motion_and_flush(600.);
        close((*n).computed.transform.tx, 60.);
        close((*n).computed.transform.ty, 20.);
        d.set_class_list(n, "box add");
        d.commit(320., 480.);
        d.tick_motion_and_flush(600.);
        d.tick_motion_and_flush(900.);
        close((*n).computed.transform.tx, 30.);
        close((*n).computed.transform.ty, 50.);
        close((*n).computed.opacity, 0.375);
        assert!(d.tick_motion(1199.).is_empty());
        let mut done = d.tick_motion(1200.);
        done.sort_by(|a, b| a.name.cmp(&b.name));
        let events: Vec<_> = done
            .iter()
            .map(|c| (c.name.as_str(), c.elapsed_ms))
            .collect();
        assert_eq!(
            events,
            [("opacity", 600.), ("transform", 600.), ("translate", 800.)]
        );
        close((*n).computed.transform.tx, 0.);
        close((*n).computed.transform.ty, 80.);
        assert!(d.motion.is_empty());
    }
}

fn reverse_full_turn(extra: &str) {
    unsafe {
        let (mut d, n) = example(&format!(
            ".box{{transition:transform 800ms linear,translate 800ms linear,opacity 800ms linear;opacity:0}}.on{{transform:rotate(360deg);opacity:1}}.add{{{extra}}}",
        ));
        d.tick_motion_and_flush(0.);
        d.tick_motion_and_flush(400.);
        d.set_class_list(n, "box on add");
        d.commit(320., 480.);
        d.tick_motion_and_flush(400.);
        d.tick_motion_and_flush(600.);
        close((*n).computed.transform.b, -1.);
        d.set_class_list(n, "box add");
        d.commit(320., 480.);
        d.tick_motion_and_flush(600.);
        d.tick_motion_and_flush(900.);
        // Chromium walks back from 270° to 0° through 135°, not through -45°.
        let m = (*n).computed.transform;
        close(m.a, -std::f32::consts::FRAC_1_SQRT_2);
        close(m.b, std::f32::consts::FRAC_1_SQRT_2);
        assert!(d.tick_motion(1199.).is_empty());
        let done = d.tick_motion(1200.);
        assert!(
            done.iter()
                .any(|c| c.name == "transform" && c.elapsed_ms == 600.)
        );
        assert!(d.motion.is_empty());
    }
}

#[test]
fn full_turn_reversal_preserves_rotation() {
    reverse_full_turn("");
}

#[test]
fn full_turn_reversal_preserves_rotation_with_translate() {
    reverse_full_turn("translate:0px 80px");
}

fn reverse_mixed_list(scale: f32, extra: &str) {
    unsafe {
        let (mut d, n) = example(&format!(
            ".box{{transition:transform 800ms linear,translate 800ms linear,opacity 800ms linear;transform:rotate(0deg) scale({scale});opacity:0}}.on{{transform:rotate(360deg) translateX(20px);opacity:1}}.add{{{extra}}}",
        ));
        d.tick_motion_and_flush(0.);
        d.tick_motion_and_flush(400.);
        d.set_class_list(n, "box on add");
        d.commit(320., 480.);
        d.tick_motion_and_flush(400.);
        let m = (*n).computed.transform;
        close(m.a, -(scale + 1.) / 2.);
        close(m.b, 0.);
        close(m.tx, -10.);
        d.tick_motion_and_flush(600.);
        let m = (*n).computed.transform;
        close(m.a, 0.);
        close(m.b, -(scale + 3.) / 4.);
        close(m.tx, 0.);
        d.set_class_list(n, "box add");
        d.commit(320., 480.);
        d.tick_motion_and_flush(600.);
        d.tick_motion_and_flush(900.);
        let m = (*n).computed.transform;
        let diagonal = std::f32::consts::FRAC_1_SQRT_2;
        let reversed_scale = (5. * scale + 3.) / 8.;
        close(m.a, -reversed_scale * diagonal);
        close(m.b, reversed_scale * diagonal);
        close(m.tx, -7.5 * diagonal);
        assert!(d.tick_motion(1199.).is_empty());
        let done = d.tick_motion(1200.);
        assert!(
            done.iter()
                .any(|c| c.name == "transform" && c.elapsed_ms == 600.)
        );
        assert!(d.motion.is_empty());
    }
}

#[test]
fn mixed_list_preserves_rotation_before_an_identity_scale() {
    reverse_mixed_list(1., "");
}

#[test]
fn mixed_list_preserves_rotation_before_scale() {
    reverse_mixed_list(2., "");
}

#[test]
fn mixed_list_with_translate_preserves_rotation_before_an_identity_scale() {
    reverse_mixed_list(1., "translate:0px 80px");
}

#[test]
fn mixed_list_with_translate_preserves_rotation_before_scale() {
    reverse_mixed_list(2., "translate:0px 80px");
}

#[test]
fn chromium_individual_transforms() {
    unsafe {
        let (mut d, n) = example(
            ".box{transition:translate 800ms linear,scale 800ms linear,rotate 800ms linear}.on{translate:80px 40px;scale:2;rotate:120deg}",
        );
        for (t, x, s, angle) in [
            (0., 0., 1., 0f32),
            (200., 20., 1.25, 30.),
            (400., 40., 1.5, 60.),
            (600., 60., 1.75, 90.),
            (800., 80., 2., 120.),
        ] {
            d.tick_motion_and_flush(t);
            let m = (*n).computed.transform;
            close(m.tx, x);
            close(m.ty, x / 2.);
            close(m.a, s * angle.to_radians().cos());
            close(m.b, s * angle.to_radians().sin());
        }
    }
}

#[test]
fn chromium_border_and_effects() {
    unsafe {
        let (mut d, n) = example(
            ".box{border:1px solid black;transition:all 800ms linear}.on{border-color:rgb(200,100,40);box-shadow:8px 16px 24px 4px black}",
        );
        for (t, color, x) in [
            (0., 0xff000000, 0.),
            (200., 0xff32190a, 2.),
            (400., 0xff643214, 4.),
            (600., 0xff964b1e, 6.),
            (800., 0xffc86428, 8.),
        ] {
            d.tick_motion_and_flush(t);
            let c = (*n).computed;
            assert_eq!(
                [
                    c.border_color_top,
                    c.border_color_right,
                    c.border_color_bottom,
                    c.border_color_left
                ],
                [color; 4]
            );
            close(c.shadow.offset_x, x);
            close(c.shadow.offset_y, 2. * x);
            close(c.shadow.radius, 3. * x);
            close(c.shadow.opacity, x / 8.);
            let fx = &(*n).css_computed.as_deref().unwrap().fx;
            close(fx.box_shadow[0].spread as f32, x / 2.);
            close(fx.box_shadow[0].color.a as f32, x / 8.);
        }
    }
}

#[test]
fn chromium_keyframes_own_only_their_property() {
    unsafe {
        for (animation, x, opacity, transition) in [
            ("fade", 90., 0.55, "transform"),
            ("move", 210., 0.9, "opacity"),
        ] {
            let (mut d, n) = example(&format!(
                "@keyframes fade{{to{{opacity:.3}}}}@keyframes move{{to{{transform:translateX(240px)}}}}.box{{transition:all 800ms linear}}.on{{opacity:.8;transform:translateX(180px);animation:{animation} 800ms linear both}}"
            ));
            d.tick_motion_and_flush(0.);
            d.tick_motion_and_flush(400.);
            close((*n).computed.transform.tx, x);
            close((*n).computed.opacity, opacity);
            d.set_class_list(n, "box on extra");
            d.commit(320., 480.);
            close((*n).computed.transform.tx, x);
            close((*n).computed.opacity, opacity);
            let done = d.tick_motion(800.);
            assert_eq!(done.len(), 2);
            assert!(done.iter().any(|c| !c.is_animation && c.name == transition));
            assert!(done.iter().any(|c| c.is_animation && c.name == animation));
        }
    }
}

#[test]
fn each_longhand_uses_its_own_delay_duration_and_override() {
    unsafe {
        let (mut d, n) = example(
            ".box{border:1px solid black;outline:1px solid black;transition:border-color 800ms linear,border-right-color 0s,outline-color 400ms linear,translate 400ms linear,scale 800ms linear 200ms,transform 800ms linear}.on{border-color:white;outline-color:white;translate:80px;scale:2;transform:translateX(40px)}",
        );
        d.tick_motion(0.);
        let first = d.tick_motion(400.);
        assert_eq!(first.len(), 2);
        let c = (*n).computed;
        close(c.transform.tx, 105.);
        close(c.transform.a, 1.25);
        assert_eq!(c.border_color_right, 0xffffffff);
        assert_eq!(c.border_color_top, 0xff808080);
        assert_eq!(c.outline_color, 0xffffffff);
        d.tick_motion(800.);
        close((*n).computed.transform.tx, 150.);
        d.tick_motion(1000.);
        close((*n).computed.transform.tx, 160.);
        assert!(d.motion.is_empty());
    }
}

#[test]
fn reversal_reuses_the_adjusted_start_for_each_running_property() {
    unsafe {
        let (mut d, n) = example(
            ".box{border:1px solid black;opacity:0;height:20px;background-color:black;transition:all 800ms linear}.on{opacity:1;height:100px;transform:translateX(80px);background-color:white;border-color:white;box-shadow:8px 16px black}",
        );
        d.tick_motion(0.);
        d.tick_motion(400.);
        d.set_class_list(n, "box");
        d.commit(320., 480.);
        d.tick_motion(400.);
        d.tick_motion(600.);
        close((*n).computed.shadow.offset_x, 2.);
        close((*n).computed.transform.tx, 20.);
        d.set_class_list(n, "box on");
        d.commit(320., 480.);
        d.tick_motion(600.);
        assert!(d.tick_motion(1199.).is_empty());
        let done = d.tick_motion(1200.);
        assert_eq!(done.len(), 9, "{done:?}");
        assert!(done.iter().all(|c| c.elapsed_ms == 600.));
        assert!(d.motion.is_empty());
    }
}

#[test]
fn teardown_cancels_paint_and_transform_channels() {
    unsafe {
        let (mut d, n) = example(
            ".box{transition:all 800ms linear}.on{translate:50%;box-shadow:8px 12px black}",
        );
        assert_eq!(d.motion.active_count(), 2);
        d.remove_node(d.root, n);
        assert!(d.motion.is_empty());
    }
}

#[test]
fn chromium_composes_independent_transform_properties_through_fill() {
    unsafe {
        for (name, samples) in [
            (
                "grow",
                [(0., 1.2), (18., 1.6), (40., 2.), (60., 2.), (80., 2.)],
            ),
            (
                "move",
                [
                    (20., 1.),
                    (62.5, 1.05),
                    (108., 1.1),
                    (122., 1.15),
                    (136., 1.2),
                ],
            ),
        ] {
            let (mut d, n) = example(&format!(
                "@keyframes grow{{to{{scale:2}}}}@keyframes move{{to{{transform:translateX(80px)}}}}.box{{transition:all 800ms linear}}.on{{translate:40px;scale:1.2;transform:translateX(20px);animation:{name} 400ms linear both}}"
            ));
            close((*n).computed.transform.tx, samples[0].0);
            for (i, (x, scale)) in samples.into_iter().enumerate() {
                d.tick_motion_and_flush(i as f64 * 200.);
                close((*n).computed.transform.tx, x);
                close((*n).computed.transform.a, scale);
            }
        }
    }
}

#[test]
fn unsupported_filters_do_not_start_transitions() {
    unsafe {
        for value in ["blur(8px)", "brightness(2) saturate(0)"] {
            let (d, n) = example(&format!(
                ".box{{transition:filter 400ms linear}}.on{{filter:{value}}}"
            ));
            assert!((*n).css_computed.as_deref().unwrap().fx.filter.is_empty());
            assert_eq!((*n).computed.filter_blur, 0.);
            assert!(d.motion.is_empty());
        }
    }
}

#[test]
fn inset_and_outer_shadows_change_discretely() {
    unsafe {
        let (mut d, n) = example(
            ".box{box-shadow:0 2px 4px black;transition:box-shadow 800ms linear}.on{box-shadow:inset 0 2px 4px black}",
        );
        assert!(d.motion.is_empty());
        d.set_class_list(n, "box");
        d.commit(320., 480.);
        assert!(d.motion.is_empty());
    }
}

#[test]
fn delayed_effects_do_not_repaint_unchanged_samples() {
    unsafe {
        let (mut d, n) = example(
            ".box{transition:box-shadow 400ms linear 100ms}.on{box-shadow:8px 12px black,4px 6px red}",
        );
        d.tick_motion_and_flush(0.);
        let calls = d.host.calls.len();
        d.tick_motion_and_flush(50.);
        assert_eq!(d.host.calls.len(), calls);
        d.tick_motion_and_flush(300.);
        let fx = &(*n).css_computed.as_deref().unwrap().fx;
        assert_eq!(fx.box_shadow.len(), 2);
        assert_eq!((fx.box_shadow[0].x, fx.box_shadow[1].x), (4., 2.));
        assert!(d.host.calls.len() > calls);
    }
}

#[test]
fn chromium_reversal_uses_eased_progress_and_scales_negative_delay() {
    unsafe {
        for (timing, at, duration, delay) in [
            ("ease-in", 400., 252.285387, -0.),
            ("linear -200ms", 200., 400., -100.),
        ] {
            let (mut d, n) = example(&format!(
                ".box{{height:0;transition:height 800ms {timing}}}.on{{height:120px}}"
            ));
            d.tick_motion_and_flush(0.);
            d.tick_motion_and_flush(at);
            d.set_class_list(n, "box");
            d.commit(320., 480.);
            let tr = &d.motion.active_heights[0];
            assert!((tr.duration_ms - duration).abs() < 0.01, "{tr:?}");
            assert_eq!(tr.delay_ms, delay);
            if delay < 0. {
                for (t, h) in [(0., 45.), (50., 37.5), (100., 30.), (200., 15.)] {
                    d.tick_motion_and_flush(at + t);
                    close((*n).applied.frame.unwrap().h, h);
                }
            }
        }
    }
}
