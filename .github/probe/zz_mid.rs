//! How far the page scrolls in the middle of an animation and at its end, after a text got other words in the middle.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
#[test]
fn mid() {
    for (i, line) in include_str!("zz_mid.txt").lines().enumerate() {
        let f: Vec<&str> = line.split(' ').collect();
        let n = |k: usize| f[k].parse::<usize>().unwrap();
        unsafe {
            let mut doc = support::mock_doc();
            doc.load_stylesheet(&format!("body {{ margin: 0 }} @keyframes go {{ from {{ transform: translateY({}px) }} to {{ transform: translateY({}px) }} }} .m {{ transform: translateY({}px); animation: go 100ms linear infinite {} }}", f[1], f[2], f[9], f[3]));
            let root = doc.root;
            let mut add = |up, tag, style: String| { let node = doc.create_node(tag); doc.set_attr(node, "style", Some(&style)); doc.insert_node(up, node, null_mut()); node };
            add(root, Tag::View, format!("height: {}px; flex-shrink: 0", f[0]));
            let m = add(root, Tag::View, "flex-shrink: 0".into());
            let up = if f[8] == "1" { add(m, Tag::View, "flex-shrink: 0".into()) } else { m };
            let text = add(up, Tag::Text, format!("font-size: 16px; line-height: 20px; width: 100px; height: {}px; flex-shrink: 0", f[4]));
            add(root, Tag::View, format!("height: {}px; flex-shrink: 0", f[7]));
            doc.set_class_list(m, "m");
            doc.set_text(text, &vec!["aaaaaaaaa"; n(5)].join(" "));
            doc.commit(280., 160.);
            let mut seen = vec![];
            for t in [0., 25., 50., 75., 99., 125., 150., 175., 199., 250., 350.] {
                doc.tick_motion_and_flush(t);
                if t == 50. {
                    doc.set_text(text, &vec!["aaaaaaaaa"; n(6)].join(" "));
                }
                doc.commit(280., 160.);
                doc.scroll_to(root, 0., 9999., false);
                seen.push((*root).scroll_y.to_string());
                doc.scroll_to(root, 0., 0., false);
            }
            println!("MID {i} {} {}", seen.join(" "), f[10..].join(" "));
        }
    }
}
