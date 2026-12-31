//! Integration tests for CSS `height` transitions (`transition: height ...` and `transition: all ...`).
mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::style::Dim;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use std::ffi::c_void;

#[derive(Default)]
struct State {
    motion_ends: Vec<(usize, bool, String, f64)>,
}

unsafe extern "C" fn on_motion_end(
    ctx: *mut c_void,
    node: *mut bake_core::node::Node,
    is_animation: u8,
    name: *const u8,
    name_len: usize,
    elapsed_ms: f64,
) {
    let st = unsafe { &mut *ctx.cast::<State>() };
    let prop = unsafe {
        let slice = std::slice::from_raw_parts(name, name_len);
        std::str::from_utf8(slice).unwrap_or("").to_owned()
    };
    st.motion_ends
        .push((node as usize, is_animation != 0, prop, elapsed_ms));
}

unsafe fn new_doc(state: &mut State) -> Box<Doc> {
    let mut doc = mock_doc();
    unsafe {
        let hooks = doc.hooks_mut();
        hooks.ctx = std::ptr::from_mut(state).cast();
        hooks.on_motion_end = Some(on_motion_end);
    }
    doc
}

fn frame(doc: &Doc, view: usize) -> bake_host::Frame {
    doc.host.views[&bake_host::MockViewId(view)].frame.unwrap()
}

#[test]
fn css_class_height_transition_interpolates_frame_and_sibling_and_fires_transitionend() {
    let mut state = State::default();
    let mut doc = unsafe { new_doc(&mut state) };
    unsafe {
        doc.load_stylesheet(
            ".col { display: flex; flex-direction: column; width: 300px; }
             .panel { width: 300px; height: 40px; transition: height 200ms linear; }
             .panel.open { height: 160px; }
             .after { width: 300px; height: 20px; }",
        );

        let col = doc.create_node(Tag::View);
        doc.set_class_list(col, "col");
        let panel = doc.create_node(Tag::View);
        doc.set_class_list(panel, "panel");
        let after = doc.create_node(Tag::View);
        doc.set_class_list(after, "after");

        doc.insert_node(col, panel, std::ptr::null_mut());
        doc.insert_node(col, after, std::ptr::null_mut());
        doc.insert_node(doc.root, col, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let panel_view = (*panel).view as usize;
        let after_view = (*after).view as usize;
        assert!(doc.motion.is_empty(), "initial mount must not start a height transition");
        assert!((frame(&doc, panel_view).h - 40.0).abs() < 0.1);
        assert!((frame(&doc, after_view).y - 40.0).abs() < 0.1);

        // Toggle .open: height 40px -> 160px over 200ms linear
        doc.set_class_list(panel, "panel open");
        doc.commit(390.0, 844.0);

        // Frame 0 must be held at start height (40px) with active motion queued
        assert!(
            !doc.motion.is_empty(),
            "height transition must register active motion on commit"
        );
        assert_eq!(
            (*panel).computed.height,
            Dim::Point(40.0),
            "Frame 0 must hold starting height without flashing target height"
        );
        assert!((frame(&doc, panel_view).h - 40.0).abs() < 0.1);
        assert!((frame(&doc, after_view).y - 40.0).abs() < 0.1);

        // t=0ms binds start_ms
        doc.tick_motion_and_flush(1000.0);
        assert!((frame(&doc, panel_view).h - 40.0).abs() < 0.1);
        assert!(state.motion_ends.is_empty());

        // t=50ms (25%): 40 + 0.25 * 120 = 70px
        doc.tick_motion_and_flush(1050.0);
        assert!(
            (frame(&doc, panel_view).h - 70.0).abs() < 0.5,
            "expected 70px at 25%, got {}",
            frame(&doc, panel_view).h
        );
        assert!(
            (frame(&doc, after_view).y - 70.0).abs() < 0.5,
            "sibling below must shift to y=70px at 25%, got {}",
            frame(&doc, after_view).y
        );

        // t=100ms (50%): 100px
        doc.tick_motion_and_flush(1100.0);
        assert!(
            (frame(&doc, panel_view).h - 100.0).abs() < 0.5,
            "expected 100px at 50%, got {}",
            frame(&doc, panel_view).h
        );
        assert!((frame(&doc, after_view).y - 100.0).abs() < 0.5);

        // t=150ms (75%): 130px
        doc.tick_motion_and_flush(1150.0);
        assert!(
            (frame(&doc, panel_view).h - 130.0).abs() < 0.5,
            "expected 130px at 75%, got {}",
            frame(&doc, panel_view).h
        );
        assert!((frame(&doc, after_view).y - 130.0).abs() < 0.5);
        assert!(state.motion_ends.is_empty());

        // t=200ms (100%): 160px + on_motion_end("height")
        doc.tick_motion_and_flush(1200.0);
        assert!(
            (frame(&doc, panel_view).h - 160.0).abs() < 0.1,
            "expected 160px at completion, got {}",
            frame(&doc, panel_view).h
        );
        assert!((frame(&doc, after_view).y - 160.0).abs() < 0.1);
        assert!(doc.motion.is_empty(), "motion must finish at duration");
        assert_eq!(
            state.motion_ends,
            vec![(panel as usize, false, "height".to_owned(), 200.0)]
        );
    }
}

#[test]
fn inline_style_height_transition_works_with_and_without_stylesheet() {
    let mut state = State::default();
    let mut doc = unsafe { new_doc(&mut state) };
    unsafe {
        // Zero stylesheets loaded on Doc: inline `style` attr carries `transition` and numeric StyleKey::Height
        let box_node = doc.create_node(Tag::View);
        doc.set_attr(box_node, "style", Some("transition: height 200ms linear;"));
        doc.set_style(box_node, StyleKey::Width, 200.0, UNIT_POINT);
        doc.set_style(box_node, StyleKey::Height, 0.0, UNIT_POINT);
        doc.insert_node(doc.root, box_node, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let view = (*box_node).view as usize;
        assert!((frame(&doc, view).h - 0.0).abs() < 0.1);
        assert!(doc.motion.is_empty());

        doc.set_style(box_node, StyleKey::Height, 120.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_empty());
        assert!((frame(&doc, view).h - 0.0).abs() < 0.1);

        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(100.0);
        assert!(
            (frame(&doc, view).h - 60.0).abs() < 0.5,
            "inline style height 0->120 at 50% must be 60px, got {}",
            frame(&doc, view).h
        );

        doc.tick_motion_and_flush(200.0);
        assert!((frame(&doc, view).h - 120.0).abs() < 0.1);
        assert!(doc.motion.is_empty());
        assert_eq!(state.motion_ends.len(), 1);
        assert_eq!(state.motion_ends[0].2, "height");
    }
}

#[test]
fn height_transition_retargeting_mid_flight_reverses_from_current_height() {
    let mut state = State::default();
    let mut doc = unsafe { new_doc(&mut state) };
    unsafe {
        doc.load_stylesheet(
            ".panel { width: 200px; height: 0px; transition: height 200ms linear; }
             .panel.open { height: 120px; }
             .panel.accent { border-width: 2px; }",
        );

        let panel = doc.create_node(Tag::View);
        doc.set_class_list(panel, "panel");
        doc.insert_node(doc.root, panel, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let view = (*panel).view as usize;
        assert!((frame(&doc, view).h - 0.0).abs() < 0.1);

        // Open 0px -> 120px
        doc.set_class_list(panel, "panel open");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(100.0); // halfway: 60px
        assert!((frame(&doc, view).h - 60.0).abs() < 0.5);

        // Unrelated restyle mid-flight must NOT cancel or reset the running transition
        doc.set_class_list(panel, "panel open accent");
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_empty());
        assert!(((*panel).applied.frame.unwrap().h - 60.0).abs() < 0.5);

        // Reverse back to 0px while currently at 60px
        doc.set_class_list(panel, "panel");
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_empty());
        assert!(
            (frame(&doc, view).h - 60.0).abs() < 0.5,
            "reversal Frame 0 must hold current interpolated 60px, got {}",
            frame(&doc, view).h
        );

        // Chromium 159.0.8154.6 shortens a halfway reversal to 100ms (CSS Transitions §3.1).
        doc.tick_motion_and_flush(500.0);
        doc.tick_motion_and_flush(550.0);
        assert!(
            (frame(&doc, view).h - 30.0).abs() < 0.5,
            "reversal midpoint 60->0 must be 30px, got {}",
            frame(&doc, view).h
        );

        assert!(state.motion_ends.is_empty());
        doc.tick_motion_and_flush(600.0);
        assert!((frame(&doc, view).h - 0.0).abs() < 0.1);
        assert_eq!(state.motion_ends[0].3, 100.0);
        doc.tick_motion_and_flush(700.0);
        assert!((frame(&doc, view).h - 0.0).abs() < 0.1);
        assert!(doc.motion.is_empty());
        assert_eq!(state.motion_ends.len(), 1);
        assert_eq!(state.motion_ends[0].2, "height");
    }
}

#[test]
fn height_transition_supports_percent_and_mixed_px_percent() {
    let mut state = State::default();
    let mut doc = unsafe { new_doc(&mut state) };
    unsafe {
        doc.load_stylesheet(
            ".parent { display:block; width: 200px; height: 200px; }
             .parent.tall { height: 400px; }
             .pct { width: 100px; height: 25%; transition: height 200ms linear; }
             .pct.expanded { height: 75%; }
             .mix { width: 100px; height: 40px; transition: height 200ms linear; }
             .mix.half { height: 50%; }",
        );

        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "parent");
        let pct = doc.create_node(Tag::View);
        doc.set_class_list(pct, "pct");
        let mix = doc.create_node(Tag::View);
        doc.set_class_list(mix, "mix");
        doc.insert_node(parent, pct, std::ptr::null_mut());
        doc.insert_node(parent, mix, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let pct_view = (*pct).view as usize;
        let mix_view = (*mix).view as usize;
        assert!((frame(&doc, pct_view).h - 50.0).abs() < 0.1);
        assert!((frame(&doc, mix_view).h - 40.0).abs() < 0.1);

        // 25% -> 75% (50px -> 150px) and 40px -> 50% (40px -> 100px)
        doc.set_class_list(pct, "pct expanded");
        doc.set_class_list(mix, "mix half");
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_empty());

        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(100.0);
        assert!(
            (frame(&doc, pct_view).h - 100.0).abs() < 0.5,
            "25% -> 75% of 200px at 50% must be 100px, got {}",
            frame(&doc, pct_view).h
        );
        assert!(
            (frame(&doc, mix_view).h - 70.0).abs() < 0.5,
            "40px -> 50% (100px) at 50% must be 70px, got {}",
            frame(&doc, mix_view).h
        );

        doc.tick_motion_and_flush(200.0);
        assert!((frame(&doc, pct_view).h - 150.0).abs() < 0.1);
        assert!((frame(&doc, mix_view).h - 100.0).abs() < 0.1);
        assert_eq!((*pct).computed.height, Dim::Percent(75.0));
        assert_eq!((*mix).computed.height, Dim::Percent(50.0));
        assert!(doc.motion.is_empty());

        // Resizing parent to 400px after completion must still resolve 75% -> 300px and 50% -> 200px
        doc.set_class_list(parent, "parent tall");
        doc.commit(390.0, 844.0);
        assert!((frame(&doc, pct_view).h - 300.0).abs() < 0.1);
        assert!((frame(&doc, mix_view).h - 200.0).abs() < 0.1);
    }
}

#[test]
fn transition_all_animates_height_and_delay_and_edge_cases_behave_per_spec() {
    let mut state = State::default();
    let mut doc = unsafe { new_doc(&mut state) };
    unsafe {
        doc.load_stylesheet(
            ".allbox { width: 100px; height: 20px; transition: all 200ms linear 100ms; }
             .allbox.big { height: 100px; }
             .hidden-start { display: none; width: 100px; height: 20px; transition: height 200ms linear; }
             .hidden-start.shown { display: block; height: 120px; }
             .auto-box { width: 100px; height: auto; transition: height 200ms linear; }
             .auto-box.fixed { height: 120px; }
             .override-zero { width: 100px; height: 20px; transition: all 200ms linear, height 0s; }
             .override-zero.big { height: 120px; }
             .override-all-zero { width: 100px; height: 20px; transition: height 200ms linear, all 0s; }
             .override-all-zero.big { height: 120px; }",
        );

        let allbox = doc.create_node(Tag::View);
        doc.set_class_list(allbox, "allbox");
        let hidden = doc.create_node(Tag::View);
        doc.set_class_list(hidden, "hidden-start");
        let autobox = doc.create_node(Tag::View);
        doc.set_class_list(autobox, "auto-box");
        let override_zero = doc.create_node(Tag::View);
        doc.set_class_list(override_zero, "override-zero");
        let override_all_zero = doc.create_node(Tag::View);
        doc.set_class_list(override_all_zero, "override-all-zero");

        doc.insert_node(doc.root, allbox, std::ptr::null_mut());
        doc.insert_node(doc.root, hidden, std::ptr::null_mut());
        doc.insert_node(doc.root, autobox, std::ptr::null_mut());
        doc.insert_node(doc.root, override_zero, std::ptr::null_mut());
        doc.insert_node(doc.root, override_all_zero, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // 1. display: none -> block must NOT start a transition
        doc.set_class_list(hidden, "hidden-start shown");
        doc.commit(390.0, 844.0);
        assert!(
            doc.motion.is_empty(),
            "display: none -> block must not start a height transition"
        );
        assert_eq!((*hidden).computed.height, Dim::Point(120.0));

        // 2. height: auto -> 120px must NOT start a transition (no NaN, clean discrete change)
        doc.set_class_list(autobox, "auto-box fixed");
        doc.commit(390.0, 844.0);
        assert!(
            doc.motion.is_empty(),
            "height: auto -> 120px must fall back discretely without starting a transition"
        );
        assert_eq!((*autobox).computed.height, Dim::Point(120.0));

        // 2b. height: 120px -> auto must NOT start a transition
        doc.set_class_list(autobox, "auto-box");
        doc.commit(390.0, 844.0);
        assert!(doc.motion.is_empty());
        assert_eq!((*autobox).computed.height, Dim::Auto);

        // 3. `transition: all 200ms linear, height 0s` and `transition: height 200ms linear, all 0s`
        // must NOT transition height.
        doc.set_class_list(override_zero, "override-zero big");
        doc.set_class_list(override_all_zero, "override-all-zero big");
        doc.commit(390.0, 844.0);
        assert!(
            doc.motion.is_empty(),
            "later `height 0s` / `all 0s` must override earlier height transition"
        );
        assert_eq!((*override_zero).computed.height, Dim::Point(120.0));
        assert_eq!((*override_all_zero).computed.height, Dim::Point(120.0));

        // 4. `transition: all 200ms linear 100ms` delays 100ms then animates 20px -> 100px
        let all_view = (*allbox).view as usize;
        doc.set_class_list(allbox, "allbox big");
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_empty());

        doc.tick_motion_and_flush(1000.0); // start_ms = 1000
        doc.tick_motion_and_flush(1050.0); // still inside 100ms delay
        assert!(
            (frame(&doc, all_view).h - 20.0).abs() < 0.1,
            "height must hold at 20px during transition-delay, got {}",
            frame(&doc, all_view).h
        );

        doc.tick_motion_and_flush(1200.0); // 100ms after delay => 50% => 60px
        assert!(
            (frame(&doc, all_view).h - 60.0).abs() < 0.5,
            "expected 60px halfway after delay, got {}",
            frame(&doc, all_view).h
        );

        doc.tick_motion_and_flush(1300.0); // complete
        assert!((frame(&doc, all_view).h - 100.0).abs() < 0.1);
        assert!(doc.motion.is_empty());
        assert_eq!(
            state.motion_ends,
            vec![(allbox as usize, false, "height".to_owned(), 200.0)]
        );
    }
}

#[test]
fn inline_height_transition_starts_when_added_on_commit_and_cancels_on_removal_or_display_none() {
    let mut state = State::default();
    let mut doc = unsafe { new_doc(&mut state) };
    unsafe {
        // Initial mount without stylesheet or `style` attr (`css_computed == None`)
        let box_node = doc.create_node(Tag::View);
        doc.set_style(box_node, StyleKey::Width, 200.0, UNIT_POINT);
        doc.set_style(box_node, StyleKey::Height, 40.0, UNIT_POINT);
        doc.insert_node(doc.root, box_node, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let view = (*box_node).view as usize;
        assert!((frame(&doc, view).h - 40.0).abs() < 0.1);
        assert!(doc.motion.is_empty());

        // Add `transition: height 200ms linear` AND change height 40 -> 160 in the same commit
        doc.set_attr(box_node, "style", Some("transition: height 200ms linear;"));
        doc.set_style(box_node, StyleKey::Height, 160.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert!(
            !doc.motion.is_empty(),
            "adding transition alongside height change on an already-rendered node must transition"
        );
        assert!((frame(&doc, view).h - 40.0).abs() < 0.1);

        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(100.0);
        assert!((frame(&doc, view).h - 100.0).abs() < 0.5);

        // Removing inline `style` attr mid-flight must cancel the active height transition
        doc.set_attr(box_node, "style", None);
        doc.commit(390.0, 844.0);
        assert!(
            doc.motion.is_empty(),
            "clearing inline transition style must cancel active height transition"
        );
        assert!((frame(&doc, view).h - 160.0).abs() < 0.1);

        // Starting a new transition then hiding with `display: none` must cancel it
        doc.set_attr(box_node, "style", Some("transition: height 200ms linear;"));
        doc.set_style(box_node, StyleKey::Height, 40.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_empty());

        doc.set_attr(box_node, "style", Some("transition: height 200ms linear; display: none;"));
        doc.commit(390.0, 844.0);
        assert!(
            doc.motion.is_empty(),
            "switching to display: none mid-flight must cancel active height transition"
        );
    }
}

/// Android calls the tick and the commit in one native call and reads its views right after. The first tick only
/// starts the clock, each later one sends the new height at once, the last of a run too.
#[test]
fn each_tick_after_the_first_sends_its_height_in_the_same_call() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".box { width: 100px; height: 20px; transition: height 400s linear } .box.open { height: 4020px }");
        let node = doc.create_node(Tag::View);
        doc.set_class_list(node, "box");
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        doc.set_class_list(node, "box open");
        doc.commit(390.0, 844.0);
        let view = (*node).view as usize;
        let still: Vec<u32> = (1..=3000u32)
            .filter(|n| {
                let before = frame(&doc, view).h;
                doc.tick_motion(1000.0 + f64::from(*n) * 100.0);
                doc.commit(390.0, 844.0);
                frame(&doc, view).h == before
            })
            .collect();
        assert_eq!(still, [1], "the ticks that sent no new height");
        assert!((frame(&doc, view).h - 3019.0).abs() < 0.5, "found {}", frame(&doc, view).h);
    }
}
