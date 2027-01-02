//! Writes the place of each box of each first screen in FRAMES, in three windows, to OUT.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{baked::load_baked, events::bounding_client_rect, node::Node};
use std::fmt::Write;

unsafe fn walk(node: *mut Node, path: &str, out: &mut String) {
    let rect = bounding_client_rect(node);
    let n = &*node;
    let text: String = n.text.as_deref().unwrap_or("").chars().take(16).filter(|c| !c.is_control()).collect();
    writeln!(out, "{path}\t{:?} {:?} {} {text}\t{} {} {} {}", n.kind, n.classes.join("."), n.get_attr("data-testid").unwrap_or(""), rect.x, rect.y, rect.w, rect.h).unwrap();
    for (i, &child) in n.children.iter().enumerate() {
        walk(child, &format!("{path}/{i}"), out);
    }
}

#[test]
fn frames() {
    let (dir, to) = (std::env::var("FRAMES").unwrap(), std::env::var("OUT").unwrap());
    let mut names: Vec<_> = std::fs::read_dir(dir).unwrap().map(|entry| entry.unwrap().path()).collect();
    names.sort();
    let (mut out, mut loaded) = (String::new(), 0);
    for path in names {
        let bytes = std::fs::read(&path).unwrap();
        for (w, h) in [(390., 844.), (744., 1133.), (1280., 800.)] {
            let name = format!("{}@{w}", path.file_stem().unwrap().to_str().unwrap());
            unsafe {
                let mut doc = support::mock_doc();
                match load_baked(&mut doc, &bytes, None) {
                    Ok(_) => loaded += 1,
                    Err(error) => {
                        println!("NOT LOADED {name} {error:?}");
                        continue;
                    }
                }
                doc.commit(w, h);
                writeln!(out, "# {name} page {}", doc.host.page_heights.last().copied().unwrap_or(0.)).unwrap();
                walk(doc.root, "", &mut out);
            }
        }
    }
    println!("LOADED {loaded} boxes {}", out.lines().count() - loaded);
    std::fs::write(to, out).unwrap();
}
