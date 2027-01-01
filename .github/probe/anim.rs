//! What the page scrolls over, beside Chromium 159.0.8154.6 in a window of 280 x 160. Only iOS scrolls a page sideways.
#![allow(unsafe_op_in_unsafe_fn, unused_imports)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (f32, f32) = (280., 160.);

unsafe fn page(css: &str, kids: &[&str]) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    for kid in kids {
        let mut parent = doc.root;
        for style in kid.split(" > ") {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(parent, node, null_mut());
            parent = node;
        }
    }
    doc
}

/// How far the page scrolls after each way to move a box without a layout. One axis alone counts, and an absolute box counts in
/// spite of what cuts around it. An animation counts when it is over, also when it ends where it stands or another state
/// takes its place in the middle. The numbers are of Chromium.
#[test]
fn each_way_to_move_a_box_without_a_layout_moves_the_end_of_the_page() {
    const BOX: &str = "width: 50px; height: 50px; flex-shrink: 0";
    const CUT: &str = "width: 100px; height: 50px; overflow: hidden; flex-shrink: 0 > position: absolute; width: 50px; height: 50px";
    const MOVED: &str = "transform: translateY(400px)";
    const TRANSITION: &str = "transform: translateY(400px); transition: transform 100ms linear";
    /// What comes 50 ms after the first state.
    enum Then {
        Stays,
        State(&'static str),
        Removed,
    }
    use Then::{Removed, Stays, State};
    let mut wrong = vec![];
    for (kid, first, then, right, down) in [
        (BOX, "transform: translateX(400px)", Stays, 170., 0.),
        (BOX, MOVED, Stays, 0., 290.),
        (CUT, MOVED, Stays, 0., 290.),
        (BOX, "animation: stay 100ms linear forwards", Stays, 0., 290.),
        (BOX, "animation: stay 100ms linear", Stays, 0., 0.),
        (BOX, "animation: down 100ms linear forwards", Stays, 0., 290.),
        (BOX, "animation: down 100ms linear", Stays, 0., 0.),
        (BOX, "animation: back 100ms linear forwards", Stays, 0., 0.),
        (BOX, "animation: stay 100ms linear forwards", State(""), 0., 0.),
        (BOX, "animation: down 100ms linear forwards", State(""), 0., 0.),
        (BOX, "animation: stay 100ms linear forwards", State(MOVED), 0., 290.),
        (BOX, "animation: down 100ms linear forwards", State(MOVED), 0., 290.),
        (BOX, "transform: translateY(400px); animation: stay 100ms linear", State("transform: translateY(400px); animation: none"), 0., 290.),
        (BOX, TRANSITION, Stays, 0., 290.),
        (BOX, TRANSITION, State("transition: transform 100ms linear"), 0., 0.),
        (BOX, TRANSITION, State("transform: translateY(400px); transition: transform 50ms linear"), 0., 290.),
        (BOX, "animation: stay 100ms linear forwards", State("display: none"), 0., 0.),
        (BOX, "animation: stay 100ms linear forwards", Removed, 0., 0.),
    ] {
        unsafe {
            let (second, needs_layout) = match then {
                State(style) => (style, style == "display: none"),
                Stays => ("", false),
                Removed => ("", true),
            };
            let mut doc = page(
                &format!(
                    "body {{ margin: 0 }} @keyframes stay {{ from, to {{ {MOVED} }} }} @keyframes down {{ to {{ {MOVED} }} }}
                     @keyframes back {{ 50% {{ {MOVED} }} }}
                     .state {{ transform: translateX(0) }} .state:hover {{ {first} }} .state:active {{ {second} }}"
                ),
                &[kid],
            );
            let root = doc.root;
            let mut node = (&(*root).children)[0];
            if kid == CUT {
                node = (&(*node).children)[0];
            }
            doc.set_class_list(node, "state");
            doc.commit(WINDOW.0, WINDOW.1);
            let runs = doc.layout_runs;
            doc.input.set_hover(node);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50.] {
                doc.tick_motion_and_flush(now);
            }
            match then {
                Stays => {}
                State(_) => {
                    doc.input.set_hover(null_mut());
                    doc.input.set_active(node);
                }
                Removed => {
                    doc.input.set_hover(null_mut());
                    doc.remove_node(root, node);
                }
            }
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [50., 100., 150., 200.] {
                doc.tick_motion_and_flush(now);
            }
            let host = doc.host.page_heights.last().map_or(0., |height| (height - WINDOW.1).max(0.));
            doc.scroll_to(root, 999., 999., false);
            let got = ((*root).scroll_x, (*root).scroll_y, host);
            if got != (right, down, down) || (doc.layout_runs != runs) != needs_layout {
                wrong.push(format!("{kid}, {first}, then {second}: {got:?}, not {right}, {down}, {} layouts", doc.layout_runs - runs));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Two animations end in the same frame: one box falls back, and the other stays. Chromium scrolls by 240.
#[test]
fn two_animations_that_end_in_one_frame_move_the_end_of_the_page() {
    for (first, second, down) in [("low", "stay forwards", 340.), ("stay", "low forwards", 240.), ("stay forwards", "low", 290.)] {
        unsafe {
            let mut doc = page(
                &format!(
                    "body {{ margin: 0 }} @keyframes stay {{ from, to {{ transform: translateY(400px) }} }}
                     @keyframes low {{ from, to {{ transform: translateY(300px) }} }} .state {{ transform: translateX(0) }}
                     .state:hover {{ animation: {first} 100ms linear }} .state:active {{ animation: {second} 100ms linear }}"
                ),
                &["width: 50px; height: 50px; flex-shrink: 0"; 2],
            );
            let root = doc.root;
            let [one, other] = [0, 1].map(|i| (&(*root).children)[i]);
            doc.set_class_list(one, "state");
            doc.set_class_list(other, "state");
            doc.commit(WINDOW.0, WINDOW.1);
            doc.input.set_hover(one);
            doc.input.set_active(other);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50., 100., 150.] {
                doc.tick_motion_and_flush(now);
            }
            doc.scroll_to(root, 0., 999., false);
            assert_eq!((*root).scroll_y, down, "{first}, {second}");
        }
    }
}

/// A box with a text in it is drawn lower, higher or larger without a layout, and then other numbers of lines end inside the
/// window. The page ends with the text, in the middle of an animation, in its last frame and after it. Lines that end where
/// the last ones did run no layout.
#[test]
fn a_longer_text_in_a_moved_box_moves_the_end_of_the_page() {
    // What the state does, and how low and how large it draws the text in the end. `low`: where it is without the state.
    let mut wrong = vec![];
    for (low, state, top, scale) in [
        (0., "transform: translateY(100px)", 100., 1.),
        (0., "transform: translateY(150px)", 150., 1.),
        (0., "transform: scale(3)", 0., 3.),
        (0., "animation: stay 100ms linear forwards", 100., 1.),
        (0., "animation: down 100ms linear forwards", 100., 1.),
        (0., "animation: down 100ms linear", 0., 1.),
        (100., "animation: up 100ms linear forwards", 0., 1.),
        (100., "animation: up 100ms linear", 100., 1.),
        (100., "transform: translateY(0)", 0., 1.),
    ] {
        // Lines of 20 px: 50 ms after the state came, in the last frame, and after it.
        for lines in [[1, 1, 1], [1, 1, 5], [1, 5, 5], [5, 5, 5], [1, 5, 1], [5, 1, 1], [1, 3, 9], [9, 3, 4]] {
            unsafe {
                let css = format!(
                    "html, body, #root {{ height: 100%; margin: 0 }} @keyframes stay {{ from, to {{ transform: translateY(100px) }} }}
                     @keyframes down {{ from {{ transform: translateY(0) }} to {{ transform: translateY(100px) }} }}
                     @keyframes up {{ from {{ transform: translateY(100px) }} to {{ transform: translateY(0) }} }}
                     .state {{ transform: translateY({low}px); transform-origin: 0 0 }} .state:hover {{ {state} }}"
                );
                let mut doc = page(&css, &["flex-shrink: 0"]);
                let around = (&(*doc.root).children)[0];
                doc.set_class_list(around, "state");
                let text = doc.create_node(Tag::Text);
                doc.set_attr(text, "style", Some("font-size: 16px; line-height: 20px; width: 100px; height: 20px; flex-shrink: 0"));
                doc.insert_node(around, text, null_mut());
                let letters = |letter: &str, lines: usize| format!("{letter}en letter").repeat(lines);
                doc.set_text(text, "ten letter");
                doc.commit(WINDOW.0, WINDOW.1);
                doc.set_text(text, &letters("t", 2));
                doc.commit(WINDOW.0, WINDOW.1);
                doc.input.set_hover(around);
                doc.commit(WINDOW.0, WINDOW.1);
                doc.tick_motion_and_flush(0.);
                doc.tick_motion_and_flush(50.);
                doc.set_text(text, &letters("T", lines[0]));
                doc.commit(WINDOW.0, WINDOW.1);
                doc.set_text(text, &letters("t", lines[1]));
                let mut ends = vec![];
                for (now, lines) in [(100., lines[1]), (200., lines[2])] {
                    doc.tick_motion_and_flush(now);
                    doc.set_text(text, &letters("T", lines));
                    doc.commit(WINDOW.0, WINDOW.1);
                    let told = doc.host.page_heights.last().map_or(WINDOW.1, |height| height.max(WINDOW.1));
                    ends.push((told, WINDOW.1.max(top + scale * 20. * lines as f32)));
                }
                let runs = doc.layout_runs;
                doc.set_text(text, &letters("t", lines[2]));
                doc.commit(WINDOW.0, WINDOW.1);
                let again = doc.layout_runs - runs;
                if ends.iter().any(|(told, want)| told != want) || again != 0 {
                    wrong.push(format!("{low}, {state}, {lines:?} lines: the host has and should have {ends:?}, {again} layouts for the same lines"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

