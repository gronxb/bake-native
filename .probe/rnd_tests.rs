//! Texts with a part that is a block: each place and size is Chromium's (`own-line-cases.txt`).
use super::tests::fixed_measure;
use super::*;
use bake_host::MockHostConfig;

thread_local! {
    pub(super) static PREPARED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    pub(super) static SIZED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    pub(super) static SHAPED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
#[derive(Default)]
pub(super) struct Alive;
/// Builds `aa <b margin-top:8px>bb</b> cc`: `b` is a block, `i` an inline-block, `s` has no `display`.
unsafe fn build(doc: &mut Doc<MockHostConfig>, root: *mut Node, markup: &str, css: &mut String) -> Vec<*mut Node> {
    let (mut open, mut made, mut rest) = (vec![root], Vec::new(), markup);
    while !rest.is_empty() {
        if let Some(tag) = rest.strip_prefix('<') {
            let (tag, after) = tag.split_once('>').unwrap();
            rest = after;
            if tag.starts_with('/') {
                open.pop();
                continue;
            }
            let node = doc.create_node(Tag::Text);
            let class = format!("c{}", css.len());
            let display = match &tag[..1] { "b" => "display: block;", "i" => "display: inline-block;", _ => "" };
            css.push_str(&format!(".{class} {{ box-sizing: content-box; {display} {} }}\n", tag[1..].trim()));
            doc.set_class_list(node, &class);
            doc.insert_node(*open.last().unwrap(), node, std::ptr::null_mut());
            open.push(node);
            made.push(node);
        } else {
            let (text, after) = rest.split_at(rest.find('<').unwrap_or(rest.len()));
            rest = after;
            let node = doc.create_node(Tag::Text);
            doc.set_attr(node, "data-bake-text", Some("1"));
            doc.set_text(node, text);
            doc.insert_node(*open.last().unwrap(), node, std::ptr::null_mut());
        }
    }
    made
}

/// What the core makes of a case, in the words of the file.
unsafe fn measured(markup: &str) -> String {
    let n = |v: f32| ((v * 10.).round() / 10.).to_string();
    let mut all = Vec::new();
    for width in ["width: 320px;", "align-self: flex-start;"] {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        let mut css = format!(".page {{ width: 320px; }} .t {{ {width} font-size: 10px; line-height: 20px; letter-spacing: 1px; }}\n");
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "t");
        let made = build(&mut doc, p, markup, &mut css);
        doc.load_stylesheet(&css);
        let page = doc.create_node(Tag::View);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        doc.insert_node(page, p, std::ptr::null_mut());
        doc.commit(320., 900.);
        let frame = (*p).applied.frame.unwrap();
        if all.is_empty() {
            all.push(n(frame.h));
            let boxes = made.iter().map(|&node| {
                let (mut r, mut up) = ((*node).applied.frame.unwrap_or_default(), (*node).parent);
                while up != p {
                    let f = (*up).applied.frame.unwrap_or_default();
                    (r.x, r.y, up) = (r.x + f.x, r.y + f.y, (*up).parent);
                }
                [r.x, r.y, r.w, r.h].map(n).join(" ")
            });
            all.push(boxes.collect::<Vec<_>>().join(", "));
        } else {
            all.insert(1, n(frame.w));
        }
    }
    all.join(" | ")
}

#[test]
fn random_texts() {
    for (n, line) in include_str!("own-line-cases.txt").lines().filter(|l| !l.starts_with('#')).enumerate() {
        let markup = line.split_once(" | ").unwrap().0;
        println!("R{n} | {}", unsafe { measured(markup) });
    }
}
