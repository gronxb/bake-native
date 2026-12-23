//! Chromium 159.0.8154.6, getAnimations() with currentTime 0/400/800,
//! getComputedStyle() and transitionend propertyName captured on each toggle.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use support::{MockDoc, mock_doc};

unsafe fn panel(base: &str, on: &str, property: &str) -> (Box<MockDoc>, *mut Node) {
    let mut d = mock_doc();
    d.load_stylesheet(&format!(".box{{width:40px;height:40px;color:black;{base};transition:{property} 800ms linear}}.on{{{on}}}"));
    let n = d.create_node(Tag::View);
    d.insert_node(d.root, n, std::ptr::null_mut());
    d.set_class_list(n, "box");
    d.commit(100., 100.);
    (d, n)
}

unsafe fn toggle(d: &mut MockDoc, n: *mut Node, class: &str) {
    d.set_class_list(n, class);
    d.commit(100., 100.);
}

unsafe fn events(d: &mut MockDoc, t: f64) -> Vec<String> {
    d.tick_motion(t)
        .into_iter()
        .map(|c| {
            assert_eq!(c.elapsed_ms, 800.);
            c.name
        })
        .collect()
}

#[test]
fn border_color_does_not_fade_a_focus_ring() {
    unsafe {
        let (mut d, n) = panel(
            "border-color:blue",
            "box-shadow:0 0 0 4px red",
            "border-color",
        );
        toggle(&mut d, n, "box on");
        assert_eq!((*n).computed.border_color_top, 0xffff0000);
        assert_eq!(d.motion.active_count(), 0);
        assert!(events(&mut d, 0.).is_empty());
        assert!(events(&mut d, 800.).is_empty());
        toggle(&mut d, n, "box");
        assert_eq!((*n).computed.border_color_top, 0xff0000ff);
        assert!(d.motion.is_empty());
    }
}

unsafe fn check_ring(bordered: bool) {
    let (mut d, n) = panel(
        if bordered {
            "border:2px solid blue"
        } else {
            "border-color:blue"
        },
        "box-shadow:0 0 0 4px red",
        "all",
    );
    for (start, class, widths) in [(0., "box on", [0., 2., 4.]), (800., "box", [4., 2., 0.])] {
        toggle(&mut d, n, class);
        assert_eq!(d.motion.active_count(), 1);
        for (i, w) in widths.into_iter().enumerate() {
            let ends = events(&mut d, start + i as f64 * 400.);
            if i == 2 {
                assert_eq!(ends, ["box-shadow"])
            } else {
                assert!(ends.is_empty())
            }
            let c = (*n).computed;
            let red = if i == 1 { 0x80ff0000 } else { 0xffff0000 };
            if bordered {
                assert_eq!((c.border_width_top, c.border_color_top), (2., 0xff0000ff));
                assert_eq!(c.ring_width, w);
                if w > 0. {
                    assert_eq!(c.ring_color, red)
                }
            } else {
                assert_eq!(c.border_is_ring, w > 0.);
                assert_eq!(c.border_width_top, w);
                assert_eq!(c.border_color_top, if w > 0. { red } else { 0xff0000ff });
            }
        }
    }
    toggle(&mut d, n, "box extra");
    assert!(d.motion.is_empty());
}

#[test]
fn ring_without_border() {
    unsafe { check_ring(false) }
}
#[test]
fn ring_with_border() {
    unsafe { check_ring(true) }
}

#[test]
fn ring_exit_restores_border_before_next_restyle() {
    unsafe {
        let (mut d, n) = panel(
            "border-color:blue",
            "box-shadow:0 0 0 4px red",
            "box-shadow",
        );
        toggle(&mut d, n, "box on");
        events(&mut d, 0.);
        events(&mut d, 800.);
        toggle(&mut d, n, "box");
        events(&mut d, 800.);
        events(&mut d, 1600.);
        let c = (*n).computed;
        assert_eq!(
            [
                c.border_color_top,
                c.border_color_right,
                c.border_color_bottom,
                c.border_color_left
            ],
            [0xff0000ff; 4]
        );
        toggle(&mut d, n, "box extra");
        assert!(d.motion.is_empty());
    }
}

unsafe fn current_color(prop: &str) {
    let (mut d, n) = panel(
        "border:2px solid currentcolor",
        "color:rgb(200,100,40)",
        prop,
    );
    toggle(&mut d, n, "box on");
    let runs = prop != "border-color";
    assert_eq!(d.motion.active_count(), u32::from(runs));
    for (t, color) in [(0., 0xff000000), (400., 0xff643214), (800., 0xffc86428)] {
        let ends = events(&mut d, t);
        if t == 800. && runs {
            assert_eq!(ends, ["color"])
        } else {
            assert!(ends.is_empty())
        }
        let c = (*n).computed;
        assert_eq!(
            [
                c.inherited.color,
                c.border_color_top,
                c.border_color_right,
                c.border_color_bottom,
                c.border_color_left
            ],
            [if runs { color } else { 0xffc86428 }; 5]
        );
    }
}
#[test]
fn currentcolor_color() {
    unsafe { current_color("color") }
}
#[test]
fn currentcolor_border_color() {
    unsafe { current_color("border-color") }
}
#[test]
fn currentcolor_all() {
    unsafe { current_color("all") }
}

#[test]
fn detaching_one_rows_animation_does_not_change_another_rows_channels() {
    unsafe {
        let mut d = mock_doc();
        d.load_stylesheet(
            "@keyframes fade { to { opacity: .2 } } @keyframes spin { to { rotate: 90deg } }
        .fade { animation: fade 800ms linear both } .spin { animation: spin 800ms linear both }
        .both { animation: fade 800ms linear both, spin 800ms linear both }",
        );
        let mut rows = [
            d.create_node(Tag::View),
            d.create_node(Tag::View),
            d.create_node(Tag::View),
        ];
        rows.sort_unstable();
        for (&row, class) in rows.iter().rev().zip(["fade", "both", "spin"]) {
            d.set_class_list(row, class);
            d.insert_node(d.root, row, std::ptr::null_mut());
        }
        d.commit(100., 100.);
        d.tick_motion_and_flush(0.);
        assert_eq!(d.motion.active_count(), 4);
        toggle(&mut d, rows[1], "fade");
        d.tick_motion_and_flush(400.);
        assert_eq!(d.motion.active_count(), 3);
        assert_eq!((*rows[0]).computed.opacity, 1.);
        assert!(((*rows[0]).computed.transform.a - 0.5f32.sqrt()).abs() < 1e-4);
        for row in &rows[1..] {
            assert!(((**row).computed.opacity - 0.6).abs() < 1e-4);
            assert!((**row).computed.transform.is_identity());
        }
    }
}
