//! A new trackpad contact may end without moving or move a different scroller.
use super::*;
use gpui::TouchPhase::{Ended, Started};

fn pending() -> BakeDesktopHost {
    let mut host = boot_two(Tag::ScrollView);
    eval(&host, "
        [a, b].forEach(function(view) {
            __bn.attr(view, 'data-bake-snap-interval', '100');
            __bn.attr(view, 'data-bake-scroll-drag', 'true');
        });
        __bnDispatch = function(key, type, n, extra) {
            if (type.indexOf('scroll') >= 0) console.log(names[key] + ' ' + type + ' ' + extra.y);
            return 1;
        };
        __bn.commit()");
    assert!(host.handle_wheel(Started, 100., 100., 0., 130.));
    host.handle_wheel(Ended, 100., 100., 0., 0.);
    host.wheels.last_mut().unwrap().due = f64::INFINITY;
    assert_eq!(frame(&mut host), ["a scroll 130"]);
    host
}

#[test]
fn contact_without_movement_preserves_the_pending_snap() {
    let mut host = pending();
    let before = host.logs().len();
    host.handle_wheel(Started, 100., 100., 0., 0.);
    host.handle_wheel(Ended, 100., 100., 0., 0.);
    assert_eq!(host.logs().len(), before);
    for wheel in &mut host.wheels {
        wheel.due = 0.;
    }
    assert_eq!(frame(&mut host), ["a scroll 100", "a momentumscrollend 100"]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn moving_a_second_view_preserves_both_pending_snaps() {
    let mut host = pending();
    assert!(host.handle_wheel(Started, 100., 250., 0., 170.));
    host.handle_wheel(Ended, 100., 250., 0., 0.);
    assert_eq!(frame(&mut host), ["b scroll 170"]);
    for wheel in &mut host.wheels {
        wheel.due = 0.;
    }
    assert_eq!(frame(&mut host), [
        "a scroll 100", "b scroll 200", "a momentumscrollend 100", "b momentumscrollend 200",
    ]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn a_later_view_does_not_delay_an_earlier_deadline() {
    let mut host = pending();
    assert!(host.handle_wheel(Started, 100., 250., 0., 170.));
    host.handle_wheel(Ended, 100., 250., 0., 0.);
    host.wheels.last_mut().unwrap().due = f64::INFINITY;
    assert_eq!(frame(&mut host), ["b scroll 170"]);
    host.wheels[0].due = 0.;
    assert_eq!(host.ms_until_next_timer(), Some(0.));
    assert_eq!(frame(&mut host), ["a scroll 100", "a momentumscrollend 100"]);
    assert!(host.has_pending_timers_or_rafs());
    host.wheels.last_mut().unwrap().due = 0.;
    assert_eq!(frame(&mut host), ["b scroll 200", "b momentumscrollend 200"]);
    assert!(!host.has_pending_timers_or_rafs());
}

#[test]
fn the_first_movement_after_an_empty_start_replaces_the_pending_stop() {
    let mut host = pending();
    let before = host.logs().len();
    host.handle_wheel(Started, 100., 100., 0., 0.);
    assert!(host.handle_wheel(gpui::TouchPhase::Moved, 100., 100., 0., -95.));
    host.handle_wheel(Ended, 100., 100., 0., 0.);
    host.wheels.last_mut().unwrap().due = 0.;
    frame(&mut host);
    assert_eq!(host.logs()[before..].iter().map(|(_, line)| line.as_str()).collect::<Vec<_>>(), [
        "a scrollbegindrag 130", "a scrollenddrag 35", "a scroll 0", "a momentumscrollend 0",
    ]);
    assert!(!host.has_pending_timers_or_rafs());
}

pub(super) fn observe_paging(host: &BakeDesktopHost) {
    eval(host, "
        __bn.attr(scroll, 'data-bake-paging', 'true');
        __bn.attr(scroll, 'data-bake-scroll-drag', 'true');
        var onRelease = function() {};
        __bnDispatch = function(key, type, n, extra) {
            if (type.indexOf('scroll') >= 0) {
                console.log(type + ' ' + extra.x + ' ' + extra.y);
                if (type === 'scrollenddrag') onRelease();
            }
            return 1;
        };
        __bn.commit()");
}

#[test]
fn programmatic_scroll_from_end_drag_cancels_the_stop() {
    let mut host = boot(Tag::ScrollView, 0);
    observe_paging(&host);
    eval(&host, "onRelease = function() { __bn.scrollTo(scroll, 0, 235, false); __bn.commit(); }");
    assert!(host.handle_wheel(Started, 100., 100., 0., 80.));
    assert_eq!(frame(&mut host), ["scroll 0 80"]);
    let before = host.logs().len();
    host.handle_wheel(Ended, 100., 100., 0., 0.);
    assert_eq!(host.logs()[before].1, "scrollenddrag 0 80");
    host.wheels.last_mut().unwrap().due = 0.;
    assert_eq!(frame(&mut host), ["scroll 0 235"]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn programmatic_scroll_from_final_scroll_cancels_momentum_end() {
    let mut host = boot(Tag::ScrollView, 0);
    observe_paging(&host);
    eval(&host, "var dispatch = __bnDispatch;
        __bnDispatch = function(key, type, n, extra) {
            dispatch(key, type, n, extra);
            if (type === 'scroll' && extra.y === 150) { __bn.scrollTo(scroll, 0, 235, false); __bn.commit(); }
            return 1;
        }");
    assert!(host.handle_wheel(Started, 100., 100., 0., 80.));
    assert_eq!(frame(&mut host), ["scroll 0 80"]);
    host.handle_wheel(Ended, 100., 100., 0., 0.);
    host.wheels.last_mut().unwrap().due = 0.;
    assert_eq!(frame(&mut host), ["scroll 0 150"]);
    assert_eq!(frame(&mut host), ["scroll 0 235"]);
    assert!(frame(&mut host).is_empty());
}

/// A is due first. B's mouse wheel has no explicit lift, so its release
/// handler runs between A's snap and delivery of this frame's scrolls.
fn two_due_views(on_event: &str) -> BakeDesktopHost {
    let mut host = pending();
    assert!(host.handle_scroll(100., 250., 0., 170.));
    host.wheels.last_mut().unwrap().due = f64::INFINITY;
    assert_eq!(frame(&mut host), ["b scroll 170"]);
    eval(&host, &format!("var dispatch = __bnDispatch;
        __bnDispatch = function(key, type, n, extra) {{
            dispatch(key, type, n, extra);
            var name = names[key];
            {on_event}
            return 1;
        }};"));
    for wheel in &mut host.wheels {
        wheel.due = 0.;
    }
    host
}

#[test]
fn cross_view_release_supersedes_a_snap_before_scroll_delivery() {
    let mut host = two_due_views("
        if (name === 'b' && type === 'scrollenddrag') {
            __bn.scrollTo(a, 0, 235, false); __bn.commit();
        }");
    assert_eq!(frame(&mut host), [
        "b scrollenddrag 170", "a scroll 235", "b scroll 200", "b momentumscrollend 200",
    ]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn cross_view_release_at_the_snapped_offset_preserves_completion() {
    let mut host = two_due_views("
        if (name === 'b' && type === 'scrollenddrag') {
            __bn.scrollTo(a, 0, 100, false); __bn.commit();
        }");
    assert_eq!(frame(&mut host), [
        "b scrollenddrag 170", "a scroll 100", "b scroll 200",
        "a momentumscrollend 100", "b momentumscrollend 200",
    ]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn cross_view_completion_can_supersede_the_next_completion() {
    let mut host = two_due_views("
        if (name === 'a' && type === 'momentumscrollend') {
            __bn.scrollTo(b, 0, 235, false); __bn.commit();
        }");
    assert_eq!(frame(&mut host), [
        "b scrollenddrag 170", "a scroll 100", "b scroll 200", "a momentumscrollend 100",
    ]);
    assert_eq!(frame(&mut host), ["b scroll 235"]);
    assert!(frame(&mut host).is_empty());
}
