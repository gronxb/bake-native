//! Chromium 159.0.8154.6. Start both effects before a single rAF, assign
//! the same startTime, and read transitionend / animationend from the document.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use support::mock_doc;

unsafe fn completion_order(nested: bool, shorter: bool, transition: bool, animation: bool) {
    let mut d = mock_doc();
    let transition_css = if transition { "filter:blur(4px)" } else { "" };
    let animation_css = if animation {
        "animation:fade 800ms linear both"
    } else {
        ""
    };
    d.load_stylesheet(&format!("@keyframes fade{{to{{opacity:.3}}}} .node{{transition:filter 800ms linear}}.go{{{transition_css};{animation_css}}}.short{{transition-duration:795ms;animation-duration:795ms}}"));
    let mut nodes = [d.create_node(Tag::View), d.create_node(Tag::View)];
    nodes.sort_unstable();
    let [second, first] = nodes;
    assert!(first > second);
    for n in nodes {
        d.set_class_list(n, "node");
    }
    d.insert_node(d.root, first, std::ptr::null_mut());
    d.insert_node(if nested { first } else { d.root }, second, std::ptr::null_mut());
    d.commit(100., 100.);
    d.set_class_list(first, "node go");
    d.set_class_list(second, if shorter { "node go short" } else { "node go" });
    d.commit(100., 100.);
    assert!(d.tick_motion(0.).is_empty());
    assert!(d.tick_motion(790.).is_empty());
    let ends = d.tick_motion(810.);
    let got: Vec<_> = ends
        .iter()
        .map(|e| {
            (
                if e.node == first {
                    1
                } else if e.node == second {
                    2
                } else {
                    0
                },
                e.name.as_str(),
                e.elapsed_ms,
            )
        })
        .collect();
    let mut expected = Vec::new();
    for (runs, name) in [(transition, "filter"), (animation, "fade")] {
        if runs {
            expected.push((1, name, 800.));
            expected.push((2, name, if shorter { 795. } else { 800. }));
        }
    }
    assert_eq!(got, expected);
}
#[test]
fn siblings_transition() {
    unsafe { completion_order(false, false, true, false) }
}
#[test]
fn siblings_animation() {
    unsafe { completion_order(false, false, false, true) }
}
#[test]
fn parent_and_child() {
    unsafe { completion_order(true, false, true, true) }
}
#[test]
fn two_deadlines_in_one_frame() {
    unsafe { completion_order(false, true, true, true) }
}

#[test]
fn transition_names_are_lexical_before_animation_list_order() {
    unsafe {
        let mut d = mock_doc();
        d.load_stylesheet("@keyframes z{to{rotate:40deg}}@keyframes a{to{scale:2}}.node{transition:all 800ms linear;border:1px solid blue;color:blue}.on{border-color:red;transform:translateX(20px);opacity:.5;filter:blur(4px);color:red;box-shadow:0 0 4px red;animation:z 800ms both,a 800ms both}");
        let n = d.create_node(Tag::View);
        d.insert_node(d.root, n, std::ptr::null_mut());
        d.set_class_list(n, "node");
        d.commit(100., 100.);
        d.set_class_list(n, "node on");
        d.commit(100., 100.);
        d.tick_motion(0.);
        let events = d.tick_motion(810.);
        assert_eq!(
            events.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            [
                "border-bottom-color",
                "border-left-color",
                "border-right-color",
                "border-top-color",
                "box-shadow",
                "color",
                "filter",
                "opacity",
                "transform",
                "z",
                "a"
            ]
        );
    }
}
