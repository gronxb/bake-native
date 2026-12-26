//! Probes for the random law with scrolling and rows (#1164), step 1. It prints and proves nothing:
//! `cargo test -p bake-core --features url-ffi --test scroll_probe -- --nocapture --test-threads=1`.
//! "wanted" is Chromium 159.0.8154.6 for the same steps (a frame after each), or the decision that is named.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{ListConfig, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const BOX: &str = "width:200px;height:100px;overflow:scroll;flex-shrink:0";
const TALL: &str = "width:500px;height:400px;flex-shrink:0";
const SHORT: &str = "width:500px;height:180px;flex-shrink:0";

struct Page { doc: Box<MockDoc>, wrap: *mut Node, scroll: *mut Node, content: *mut Node, other: *mut Node }

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

impl Page {
    /// A scroller of 200 x 100 with content of 500 x 400, at (120, 150).
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let wrap = add(&mut doc, root, Tag::View, "");
        let scroll = add(&mut doc, wrap, Tag::ScrollView, BOX);
        let content = add(&mut doc, scroll, Tag::View, TALL);
        let other = add(&mut doc, root, Tag::View, "");
        let mut page = Page { doc, wrap, scroll, content, other };
        page.doc.commit(390., 844.);
        page.doc.scroll_to(page.scroll, 120., 150., false);
        page.doc.commit(390., 844.);
        page
    }

    unsafe fn style(&mut self, node: *mut Node, style: &str) {
        self.doc.set_attr(node, "style", Some(style));
    }

    /// The offset, the largest one, what the host has been told last, and where the content is.
    unsafe fn at(&self) -> String {
        let scroll = &*self.scroll;
        let told = (!scroll.view.is_null())
            .then(|| self.doc.host.views[&MockHostConfig::view_from_raw(scroll.view)].scroll_to);
        let place = self.doc.node_rect(self.content);
        format!(
            "({}, {}) of {:?}, told {told:?}, content at ({}, {})",
            scroll.scroll_x, scroll.scroll_y, self.doc.node_scroll_metrics(self.scroll).1, place.x, place.y
        )
    }
}

type Step = fn(&mut Page);

#[test]
fn the_offset_of_a_scroller() {
    let hide: Step = |p| unsafe { p.style(p.scroll, &format!("{BOX};display:none")) };
    let hide_parent: Step = |p| unsafe { p.style(p.wrap, "display:none") };
    let show_parent: Step = |p| unsafe { p.style(p.wrap, "") };
    let show: Step = |p| unsafe { p.style(p.scroll, BOX) };
    let visible: Step = |p| unsafe { p.style(p.scroll, &BOX.replace("scroll", "visible")) };
    let hidden: Step = |p| unsafe { p.style(p.scroll, &BOX.replace("scroll", "hidden")) };
    let clip: Step = |p| unsafe { p.style(p.scroll, &BOX.replace("scroll", "clip")) };
    let shorter: Step = |p| unsafe { p.style(p.content, SHORT) };
    let longer: Step = |p| unsafe { p.style(p.content, TALL) };
    let to_40: Step = |p| unsafe { p.doc.scroll_to(p.scroll, 0., 40., false); };
    let past: Step = |p| unsafe { p.doc.scroll_to(p.scroll, 0., 9999., false); };
    let overscroll: Step = |p| unsafe { p.doc.set_scroll_offset(p.scroll, 120., 330.) };
    let elsewhere: Step = |p| unsafe { p.doc.insert_node(p.other, p.scroll, null_mut()) };
    let cases: [(&str, &str, &[Step]); 15] = [
        ("moved to another parent", "120, 150 (Audit: a move keeps the state)", &[elsewhere]),
        ("moved, content shorter", "120, 80 (Audit)", &[elsewhere, shorter]),
        ("display none, shown", "120, 150", &[hide, show]),
        ("parent display none, shown", "120, 150", &[hide_parent, show_parent]),
        ("hidden, shorter, shown", "120, 80", &[hide, shorter, show]),
        ("hidden, shorter, longer, shown", "120, 150", &[hide, shorter, longer, show]),
        ("hidden, scrollTo 40, shown", "120, 150: ignored", &[hide, to_40, show]),
        ("overflow visible, scroll", "120, 150", &[visible, show]),
        ("overflow visible, scrollTo 40, scroll", "120, 150: ignored", &[visible, to_40, show]),
        ("overflow hidden, scroll", "120, 150", &[hidden, show]),
        ("overflow clip, scroll", "120, 150", &[clip, show]),
        ("shorter, longer", "120, 80; in one commit 120, 150", &[shorter, longer]),
        ("scrollTo past the end", "0, 300", &[past]),
        ("overscroll, shorter", "stays with the host: 120, 330", &[overscroll, shorter]),
        ("overscroll, longer", "stays with the host: 120, 330", &[overscroll, longer]),
    ];
    for (name, wanted, steps) in cases {
        for each in [true, false] {
            unsafe {
                let mut page = Page::new();
                println!("\n{name}, {}. Wanted: {wanted}", if each { "a commit after each step" } else { "one commit" });
                println!("    before  {}", page.at());
                for step in steps {
                    step(&mut page);
                    if each {
                        page.doc.commit(390., 844.);
                        println!("    then    {}", page.at());
                    }
                }
                if !each {
                    page.doc.commit(390., 844.);
                    println!("    then    {}", page.at());
                }
                page.doc.commit(390., 844.);
                println!("    again   {}", page.at());
            }
        }
    }
}

#[test]
fn a_sticky_box_after_the_content_got_shorter() {
    unsafe {
        let mut page = Page::new();
        let sticky = add(&mut page.doc, page.content, Tag::View, "position:sticky;top:0;height:10px;width:50px");
        page.doc.commit(390., 844.);
        println!("\nsticky at 150: {:?}. Wanted: at the top edge of the scroller, y 0", page.doc.node_rect(sticky));
        page.style(page.content, SHORT);
        page.doc.commit(390., 844.);
        println!("sticky after the content got shorter: {:?}, {}", page.doc.node_rect(sticky), page.at());
    }
}

#[test]
fn a_list_and_its_slots() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let list = add(&mut doc, root, Tag::List, "width:200px;height:100px");
        doc.set_list_config(list, &ListConfig { item_count: 40, item_height: 40., ..Default::default() });
        let slots: Vec<_> = (0..4).map(|_| add(&mut doc, list, Tag::View, "height:40px")).collect();
        doc.commit(390., 844.);
        let say = |doc: &MockDoc, what: &str| {
            let places: Vec<_> = slots.iter().map(|&slot| (doc.node_rect(slot).y, (*slot).list_slot_row())).collect();
            // The first slot is named by its number, so another row at the same point shows.
            let hit = doc.hit_test(10., 10.);
            let hit = slots.iter().position(|&slot| slot == hit);
            let range = doc.node_scroll_metrics(list);
            println!("{what}: y and row {places:?}, at (10, 10) slot {hit:?}, size and end {range:?}, offset {}", (*list).scroll_y);
        };
        println!();
        say(&doc, "nothing bound, no size reported");
        for (at, &slot) in slots.iter().enumerate() {
            doc.set_list_slot_layout(slot, Some(at as u32), 0., at as f32 * 40.);
        }
        doc.set_list_content_size(list, 200., 1600.);
        say(&doc, "rows 0 to 3 bound");
        doc.set_scroll_offset(list, 0., 160.);
        for (at, &slot) in slots.iter().enumerate() {
            doc.set_list_slot_layout(slot, Some(at as u32 + 4), 0., (at + 4) as f32 * 40.);
        }
        say(&doc, "scrolled, the same slots have rows 4 to 7");
        doc.set_list_slot_row(slots[0], None);
        say(&doc, "slot 0 unbound");
        doc.set_list_slot_layout(slots[0], Some(4), 0., 160.);
        say(&doc, "slot 0 has row 4 again");
        // A row that is measured late: 10 px more for row 4 moves the ones after it.
        doc.set_attr(slots[0], "style", Some("height:50px"));
        doc.commit(390., 844.);
        say(&doc, "row 4 is 50 px, the host has not reported it");
        for (at, &slot) in slots.iter().enumerate().skip(1) {
            doc.set_list_slot_layout(slot, Some(at as u32 + 4), 0., (at + 4) as f32 * 40. + 10.);
        }
        doc.set_list_content_size(list, 200., 1610.);
        say(&doc, "reported");
        doc.set_list_config(list, &ListConfig { item_count: 3, item_height: 40., ..Default::default() });
        doc.commit(390., 844.);
        say(&doc, "3 rows left, the host has not reported it");
        doc.set_list_content_size(list, 200., 120.);
        doc.commit(390., 844.);
        say(&doc, "reported. Wanted: offset at most 20");
    }
}
