//! A box with an animation of `transform` or `opacity` is a stacking context from the commit that starts the animation to
//! its end, as if `will-change` named the property (CSS Animations 1 §3). An animated `transform` also holds the box's
//! `position: fixed` children for that time. The table is Chromium's, 159.0.8154.6, measured with these boxes.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn put(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

/// `a` with the animation and its fixed child, and `b` over it.
struct Page {
    doc: Box<MockDoc>,
    around: *mut Node,
    a: *mut Node,
    b: *mut Node,
    fixed: *mut Node,
}

impl Page {
    unsafe fn new(css: &str) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!(
            "body {{ margin:0 }} .a {{ width:100px; height:40px; background:#f00 }} .b {{ width:40px; height:40px; margin-top:-40px; background:#00f }}
             .fixed {{ position:fixed; left:0; top:100px; width:50%; height:10px }} .taller {{ height:12px }} .new {{ background:#0ff }} {css}"
        ));
        let root = doc.root;
        let around = put(&mut doc, root, "");
        let a = put(&mut doc, around, "a");
        let fixed = put(&mut doc, a, "fixed");
        let b = put(&mut doc, around, "b");
        let mut page = Self { doc, around, a, b, fixed };
        page.commit();
        page
    }

    unsafe fn commit(&mut self) {
        self.doc.commit(320., 200.);
    }

    /// Which box the host draws on top, which one a touch finds, and the width of the fixed child.
    unsafe fn shows(&self) -> (char, char, f32) {
        let id = |node: *mut Node| MockViewId((*node).view as usize);
        let children = &self.doc.host.views[&id(self.around)].children;
        let at = |node| children.iter().position(|&c| c == id(node)).unwrap();
        let hit = self.doc.hit_test(20., 20.);
        let name = |is_a| if is_a { 'A' } else { 'B' };
        assert!(hit == self.a || hit == self.b, "SETUP: a touch finds another box");
        (name(at(self.a) > at(self.b)), name(hit == self.a), (*self.fixed).applied.frame.unwrap().w)
    }
}

#[test]
fn an_animated_box_is_a_stacking_context_from_the_first_commit_to_the_end() {
    let mut wrong = Vec::new();
    unsafe {
        for (property, frames) in [
            ("transform", "from { transform:translateX(10px) } to { transform:translateX(0px) }"),
            ("opacity", "from { opacity:0.25 } to { opacity:0.9 }"),
        ] {
            for fill in ["none", "backwards", "forwards", "both"] {
                for delay in [0u16, 200] {
                    // A transform of the style beneath the animation, and a commit in the middle of the animation.
                    for (beneath, middle) in [(false, false), (false, true), (true, false)] {
                        let own = if beneath { "transform:translateX(0px);" } else { "" };
                        let mut page = Page::new(&format!(
                            "@keyframes move {{ {frames} }} .a {{ {own} animation:move 100ms linear {delay}ms {fill} }}"
                        ));
                        let mut check = |page: &Page, when: &str, applies: bool| {
                            let top = if applies || beneath { 'A' } else { 'B' };
                            let holds = beneath || applies && property == "transform";
                            let expected = (top, top, if holds { 50. } else { 160. });
                            let shown = page.shows();
                            if shown != expected {
                                wrong.push(format!(
                                    "{property} {fill} {delay}ms, own transform: {beneath}, commit in the middle: {middle}, {when}: {shown:?}, Chromium {expected:?}"
                                ));
                            }
                        };
                        let start = 1000. + f64::from(delay);
                        check(&page, "first commit", true);
                        page.doc.tick_motion_and_flush(1000.);
                        page.doc.tick_motion_and_flush(1000. + f64::from(delay) / 2.);
                        check(&page, "in the delay", true);
                        page.doc.tick_motion_and_flush(start + 50.);
                        if middle {
                            page.doc.set_class_list(page.fixed, "fixed taller");
                            page.commit();
                        }
                        check(&page, "halfway", true);
                        page.doc.tick_motion_and_flush(start + 150.);
                        let stays = matches!(fill, "forwards" | "both");
                        check(&page, "at the end", stays);
                        page.doc.set_class_list(page.b, "b new");
                        page.commit();
                        check(&page, "after the next commit", stays);
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 240 are wrong: (host, touch, width of the fixed child)\n{}", wrong.len(), wrong.join("\n"));
}
