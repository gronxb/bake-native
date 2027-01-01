
/// Review probe: calls of JavaScript into the core, and of the core to the host, for one read and for a read of all.
#[test]
fn rv_calls() {
    for count in [1, 500, 1000, 2000] {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let env = JsiEnvC::default();
        let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
        let geometry = include_str!("../../../../../packages/core/src/signal/geometry.js").replace("export function", "function");
        eval(&rt, &format!("{geometry}\nglobalThis.readerOf = createGeometryReader; globalThis.COUNT = {count};"));
        eval(&rt, r#"
            var b = __bn, calls = 0, counted = {}, root = { id: 0, handle: b.root(), parent: null }, nodes = new Map([[0, root]]), byKey = new Map();
            Object.keys(b).forEach(function (name) { counted[name] = typeof b[name] !== "function" ? b[name] : function () { calls++; return b[name].apply(b, arguments); }; });
            function add(id, up) { var h = b.create(1); b.insert(up.handle, h); var r = { id: id, handle: h, parent: up }; nodes.set(id, r); byKey.set(b.key(h), r); return r; }
            var p = add(1, root); b.attr(p.handle, "style", "position:relative;width:300px");
            for (var i = 0; i < COUNT; i++) b.text(add(i + 2, p).handle, "ab ");
            b.commit();
            var reader = readerOf({ bn: counted, nodes: nodes, byKey: byKey, rootRec: root });
        "#);
        let before = now(&raw mut *doc).host.calls.len();
        eval(&rt, "for (var i = 0; i < COUNT; i++) reader.readElementGeometry(i + 2); if (calls !== COUNT) throw Error('calls ' + calls + ' for ' + COUNT);");
        println!("CALLS spans {count}: JavaScript to the core {count}, core to the host {}", now(&raw mut *doc).host.calls.len() - before);
    }
}

/// Review probe: each page of the author's table on its own, so that one wrong page hides no other.
#[test]
fn rv_kinds() {
    let run = |what: &str, window: bool, page: &str, boxes: &str| {
        let got = std::panic::catch_unwind(|| read_offset_boxes(window, page, boxes));
        let text = got.err().map(|e| e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default());
        println!("KIND {what} window {window}: {}", text.as_ref().map_or("pass".to_string(), |t| format!("FAIL {}", t.replace("\\n", " ; ").replace('\n', " ; ").chars().take(1500).collect::<String>())));
    };
    for window in [true, false] {
        run("boxes", window, "", OFFSET_BOXES);
        run("page", window, OFFSET_PAGE, OFFSET_BOXES_IN_PAGE);
        run("held", window, "", OFFSET_HELD);
        run("heldPage", window, OFFSET_HELD_PAGE, OFFSET_HELD_IN_PAGE);
        for (i, (page, boxes)) in OFFSET_ALONE.iter().enumerate() { run(&format!("alone{i}"), window, page, boxes); }
        for (i, (page, places)) in OFFSET_TEXTS_IN_PAGES.iter().enumerate() { run(&format!("texts{i}"), window, page, &boxes_at(TEXTS_IN_PAGES, places)); }
        for (i, ([html, body, root], places)) in OFFSET_PAGES.iter().enumerate() {
            let root = if *root == "display:contents" { root.to_string() } else { format!("border:4px solid red;padding:1px;margin:2px 0 0 5px;{root}") };
            let page = format!("html{{{html}}} body{{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;{body}}} #root{{{root}}}");
            let boxes = BOXES_IN_PAGES.iter().zip(places.split(", ")).map(|((what, size), place)| { let (at, parent) = place.rsplit_once(' ').unwrap(); format!("{what} | {at} {size} {parent}") });
            run(&format!("{i}"), window, &page, &boxes.collect::<Vec<_>>().join("\n"));
        }
    }
}
