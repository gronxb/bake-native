#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
mod rv_side;
use rv_side::{spec, desktop};
use bake_core::node::Node;
use std::collections::BTreeMap;
include!("rv_common.inc");

#[test]
fn rv_cost() {
    unsafe {
        for shadow in ["", "text-shadow: 0 1px", "text-shadow: 0 1px lime"] { for (place, own) in [("own", true), ("inherited", false)] { for slow in [false, true] {
            let mut doc = mock_doc();
            let t = if slow { "transition: color 200ms linear;" } else { "" };
            doc.load_stylesheet(&format!(".a .t {{ color: red }} .b .t {{ color: blue }} .t {{ {t} {} }} .box {{ {} }}", if own { shadow } else { "" }, if own { "" } else { shadow }));
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, "");
            doc.set_class_list(o, "box a");
            let texts: Vec<_> = (0..10).map(|i| { let n = add(&mut doc, o, Tag::Text, ""); doc.set_class_list(n, "t"); doc.set_text(n, &format!("T{i}")); n }).collect();
            for _ in 0..30 { add(&mut doc, o, Tag::View, "width: 5px; height: 5px"); }
            let mut specs: Vec<String> = vec![String::new(); 10];
            let mut row = |doc: &mut MockDoc, what: &str, visited: u32| {
                let mut calls = BTreeMap::new();
                for c in &doc.host.calls { *calls.entry(format!("{c:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_insert(0) += 1; }
                let now: Vec<_> = texts.iter().map(|&n| spec(&*n)).collect();
                let typography = now.iter().zip(&specs).filter(|(a, b)| a != b).count();
                specs = now;
                println!("COST [{shadow}] {place} slow {slow} {what}: typography {typography}, host calls {}, visited {visited}, layouts {} {calls:?}", doc.host.calls.len(), doc.layout_runs);
                doc.host.calls.clear();
            };
            let s = doc.commit(390., 844.); row(&mut doc, "first", s.nodes_visited);
            doc.set_class_list(o, "box b");
            let s = doc.commit(390., 844.); row(&mut doc, "recolor", s.nodes_visited);
            if slow { for now in [0., 50., 100., 150., 200.] { doc.tick_motion_and_flush(now); row(&mut doc, &format!("frame {now}"), 0); } }
            let s = doc.commit(390., 844.); row(&mut doc, "nothing", s.nodes_visited);
        } } }
        for shadow in ["", "text-shadow: 0 1px", "text-shadow: 0 1px lime"] { for slow in [false, true] {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!(".a .s {{ color: red }} .b .s {{ color: blue }} .s {{ {} }} .box {{ {shadow} }}", if slow { "transition: color 200ms linear" } else { "" }));
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, "");
            doc.set_class_list(o, "box a");
            let pars: Vec<_> = (0..10).map(|i| {
                let p = add(&mut doc, o, Tag::Text, "");
                let t = add(&mut doc, p, Tag::Text, ""); doc.set_text(t, &format!("P{i}"));
                let t = add(&mut doc, p, Tag::Text, ""); doc.set_class_list(t, "s"); doc.set_text(t, &format!("S{i}"));
                p
            }).collect();
            doc.commit(390., 844.);
            let before: Vec<_> = pars.iter().map(|&p| spec(&*p)).collect();
            let row = |doc: &mut MockDoc, what: String| { let now: Vec<_> = pars.iter().map(|&p| spec(&*p)).collect(); println!("COST run only [{shadow}] slow {slow} {what}: typography {}, host calls {}, layouts {}", now.iter().zip(&before).filter(|(a, b)| a != b).count(), doc.host.calls.len(), doc.layout_runs); doc.host.calls.clear(); };
            row(&mut doc, "first".into());
            doc.set_class_list(o, "box b");
            doc.commit(390., 844.); row(&mut doc, "recolor".into());
            if slow { for now in [0., 50., 100., 150., 200.] { doc.tick_motion_and_flush(now); row(&mut doc, format!("frame {now}")); } }
        } }
    }
}
