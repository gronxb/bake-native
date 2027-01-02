//! Lays out one chain of boxes: KIND DEPTH STACK (bytes) from the environment. A stack that is too small ends the process.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;

#[test]
fn chain() {
    let env = |name: &str| std::env::var(name).unwrap();
    let (kind, depth, stack) = (env("KIND"), env("DEPTH").parse::<usize>().unwrap(), env("STACK").parse::<usize>().unwrap());
    let own = match kind.as_str() {
        "block-own" => "display: block; height: 50px",
        "block" => "display: block",
        "flex" => "",
        "grid" => "display: grid",
        "grid-fr" => "display: grid; grid-template-columns: 1fr",
        // No box is measured here: the boxes are in each other only while they get their final place.
        "grid-fixed" => "display: grid; grid-template-columns: 40px; grid-template-rows: 40px; width: 40px; height: 40px",
        "ratio" => "width: 90%; aspect-ratio: 2; min-height: 60px; flex-shrink: 0",
        "placed" => "display: block; position: absolute; height: 50px",
        _ => panic!("{kind}"),
    };
    let run = move || unsafe {
        let mut doc = support::mock_doc();
        let mut at = doc.root;
        for level in 0..=depth {
            let node = doc.create_node(Tag::View);
            let style = if level == 0 { "position: absolute" } else if level == depth { "margin-top: 20px; height: 10px; width: 20px" } else { own };
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(at, node, null_mut());
            at = node;
        }
        doc.commit(280., 160.);
        println!("LAID OUT {kind} {depth}");
        std::process::exit(0);
    };
    std::thread::Builder::new().stack_size(stack).spawn(run).unwrap().join().unwrap();
}
