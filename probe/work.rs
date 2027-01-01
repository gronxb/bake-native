/// Work of reading every span, counted by the patch of the check.
#[test]
fn work() {
    if env("WORK").is_empty() { return; }
    std::thread::Builder::new().stack_size(1 << 30).spawn(|| unsafe {
        for shape in ["short", "wrapped", "in inline-block"] { for n in [500usize, 1000, 2000] {
            let mut doc = mock_doc(); doc.hooks_mut().font_metrics = Some(letter);
            let (root, p) = (doc.root, doc.create_node(Tag::Text)); doc.set_attr(p, "style", Some("position:relative;width:300px;font-size:10px")); doc.insert_node(root, p, null_mut());
            let mut hold = p; if shape == "in inline-block" { hold = doc.create_node(Tag::Text); doc.set_attr(hold, "style", Some("display:inline-block;width:200px")); doc.insert_node(p, hold, null_mut()); }
            let spans: Vec<_> = (0..n).map(|_| { let x = doc.create_node(Tag::Text); doc.set_text(x, if shape == "short" { "ab " } else { "abcd abcd abc " }); doc.insert_node(hold, x, null_mut()); x }).collect();
            doc.commit(320., 480.);
            let mut got = vec![bake_core::acc::work()];
            for _ in 0..2 { let a = bake_core::acc::work(); for &x in &spans { std::hint::black_box(doc.offset_box(x)); } got.push(bake_core::acc::work() - a); }
            let calls = doc.host.calls.len(); for &x in &spans { std::hint::black_box(doc.offset_box(x)); }
            let a = bake_core::acc::work(); doc.set_attr(p, "style", Some("position:relative;width:280px;font-size:10px")); doc.commit(320., 480.);
            println!("WORK {shape} {n}: total before a read {} first read of all {} second {} layout after readers {} (host calls of a read {})", got[0], got[1], got[2], bake_core::acc::work() - a, 0 * calls);
            bake_core::acc::reset();
        } }
    }).unwrap().join().unwrap();
}
