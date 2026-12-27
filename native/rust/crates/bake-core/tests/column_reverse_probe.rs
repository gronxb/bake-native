//! Probe, red on purpose: where a `column-reverse` scroll box starts. Chromium 159.0.8154.6, from the top edge of the box.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn a_column_reverse_box_starts_at_its_lower_end() {
    unsafe {
        let mut doc = mock_doc();
        let scroll = doc.create_node(Tag::ScrollView);
        doc.set_attr(scroll, "style", Some("overflow:scroll;flex-direction:column-reverse;width:200px;height:100px;flex-shrink:0"));
        doc.insert_node(doc.root, scroll, null_mut());
        let lines = [0; 3].map(|_| {
            let line = doc.create_node(Tag::View);
            doc.set_attr(line, "style", Some("height:80px;flex-shrink:0"));
            doc.insert_node(scroll, line, null_mut());
            line
        });
        doc.commit(400., 300.);
        let (range, offset) = (doc.node_scroll_metrics(scroll).1.1, (*scroll).scroll_y);
        let start = lines.map(|line| doc.node_rect(line).y);
        let mut reached = Vec::new();
        for y in [0., 140.] {
            doc.set_scroll_offset(scroll, 0., y);
            reached.push(lines.map(|line| doc.node_rect(line).y));
        }
        println!("range {range}, offset {offset}, start {start:?}, at 0 and 140 {reached:?}");
        assert_eq!((range, start), (140., [20., -60., -140.]));
        assert_eq!(reached, [[160., 80., 0.], [20., -60., -140.]], "the range reaches every line, the start is its lower end");
    }
}
