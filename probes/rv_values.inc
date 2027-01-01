/// RV_RUNS=1: text stands in the tree as the renderers put it, a raw run without a style of its own.
fn raw_runs() -> bool { std::env::var("RV_RUNS").is_ok_and(|v| v == "1") }
unsafe fn raw(doc: &mut MockDoc, parent: *mut Node, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    if raw_runs() { doc.set_attr(node, "data-bake-text", Some("")); }
    doc.set_text(node, text);
    doc.insert_node(parent, node, null_mut());
    node
}
unsafe fn show(doc: &MockDoc, name: &str, n: *mut Node) {
    let s = spec(&*n);
    for (text, color) in runs(doc, n) {
        println!("VALUE {name} | {text} color {color:08x} | phone {} | desktop {} | spec {s}", hex(&phone(&s, color)), hex(&desktop_of(doc, n, color, &text)));
    }
}

#[test]
fn rv_values() {
    unsafe {
        let kid = |name: String, css: &str, outer: &str, inner: &str, dark: bool| {
            let mut doc = mock_doc();
            doc.dark_mode = dark;
            doc.load_stylesheet(css);
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, outer);
            let t = if raw_runs() { let b = add(&mut doc, o, Tag::View, inner); raw(&mut doc, b, "T") } else { let t = add(&mut doc, o, Tag::Text, inner); doc.set_text(t, "T"); t };
            doc.commit(390., 844.);
            show(&doc, &name, t);
        };
        for s in ["0 60px", "0 60px currentColor", "0 60px lime", "0 60px, 0 120px lime", "0 60px lime, 0 120px", "0 60px color-mix(in srgb, currentColor 50%, transparent)", "0 60px color-mix(in oklab, currentColor 30%, transparent 30%)", "0 60px color-mix(in srgb, currentColor 50%, blue)", "0 60px color-mix(in srgb, currentColor 50%, lime)", "0 60px light-dark(currentColor, lime)", "0 60px transparent", "0 60px rgb(from currentColor r g b / 0.5)", "0 60px rgb(from currentColor g r b)", "none", "0 60px var(--c)", "0 60px var(--none,)", "0 60px color-mix(in srgb, currentColor, currentColor)", "0 60px color-mix(in srgb, transparent, currentColor)", "0 60px color-mix(in srgb, currentColor 0%, transparent)"] {
            kid(format!("KID {s}"), "", &format!("color:red;--c:currentColor;text-shadow:{s}"), "color:blue", false);
            kid(format!("SAME {s}"), "", &format!("color:red;--c:currentColor;text-shadow:{s}"), "", false);
        }
        for s in ["0 60px", "0 60px color-mix(in srgb, currentColor 50%, transparent)"] { for c in ["rgba(0,0,255,0.3)", "rgba(0,0,255,0.5)", "color(srgb 0 0 1 / 0.25)", "color(display-p3 0 0 1 / 0.7)", "oklch(0.7 0.2 150)", "transparent", "rgb(0 0 255 / 0.301)", "color-mix(in srgb, red, blue)"] {
            kid(format!("ALPHA {s} on {c}"), "", &format!("color:red;text-shadow:{s}"), &format!("color:{c}"), false);
            kid(format!("SAMEALPHA {s} on {c}"), "", &format!("color:{c};text-shadow:{s}"), "", false);
        } }
        for i in ["inherit", "unset", "initial", "revert", "none", "0 60px"] { kid(format!("KEYWORD {i}"), "", "color:red;text-shadow:0 60px", &format!("color:blue;text-shadow:{i}"), false); }
        kid("OPACITY".into(), "", "color:red;text-shadow:0 60px", "color:blue;opacity:.5", false);
        for (o, i) in [("light", "dark"), ("dark", "light")] { for s in ["0 60px light-dark(currentColor, lime)", "0 60px light-dark(lime, currentColor)", "0 60px", "0 60px CanvasText"] {
            kid(format!("SCHEME {o} > {i} {s}"), "", &format!("color-scheme:{o};color:red;text-shadow:{s}"), &format!("color-scheme:{i};color:blue"), false);
        } }
        for dark in [false, true] { kid(format!("MODE dark {dark}"), "html { color-scheme: light dark }", "color:red;text-shadow:0 60px light-dark(currentColor, lime)", "color:light-dark(blue, yellow)", dark); }
        // A paragraph with a piece of another color.
        for (name, outer, p, span) in [
            ("SPAN outer red+shadow, p blue, span red", "color:red;text-shadow:0 60px", "color:blue", "color:red"),
            ("SPAN p red+shadow, span blue", "", "color:red;text-shadow:0 60px", "color:blue"),
            ("SPAN card, muted p, strong span", "color:#224488;text-shadow:0 60px", "color:#999999", "color:#224488"),
            ("SPAN lime shadow", "color:red;text-shadow:0 60px lime", "color:blue", "color:red"),
        ] {
            let mut doc = mock_doc();
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, outer);
            let par = add(&mut doc, o, Tag::Text, p);
            for (label, style) in [("P", ""), ("S", span)] { let s = add(&mut doc, par, Tag::Text, style); if raw_runs() { raw(&mut doc, s, label); } else { doc.set_text(s, label); } }
            doc.commit(390., 844.);
            show(&doc, name, par);
        }
        // Pieces. A third style is a run inside the run.
        for shadow in ["0 60px", "0 60px, 0 120px lime", "0 60px lime, 0 120px", "0 60px color-mix(in srgb, currentColor 50%, transparent)", "0 60px color-mix(in srgb, currentColor 50%, lime)", "0 60px lime"] {
            for (name, p, span, inner) in [
                ("run in a run", "color:blue", "color:yellow", "color:red"), ("run in a run, inner inherits", "color:blue", "color:red", ""),
                ("half run", "color:blue", "color:rgba(255,0,0,.5)", ""), ("transparent run", "color:blue", "color:transparent", ""),
                ("half paragraph, full run", "color:rgba(0,0,255,.5)", "color:red", ""), ("transparent paragraph, red run", "color:transparent", "color:red", ""),
                ("faded run", "color:blue", "color:red;opacity:.5", ""), ("plain run", "color:blue", "", ""),
            ] {
                let mut doc = mock_doc();
                let root = doc.root;
                let o = add(&mut doc, root, Tag::View, &format!("color:red;text-shadow:{shadow}"));
                let par = add(&mut doc, o, Tag::Text, p);
                raw(&mut doc, par, "P");
                let s = add(&mut doc, par, Tag::Text, span);
                raw(&mut doc, s, "S");
                if inner.is_empty() { raw(&mut doc, s, "I"); } else { let t = add(&mut doc, s, Tag::Text, inner); if raw_runs() { raw(&mut doc, t, "I"); } else { doc.set_text(t, "I"); } }
                doc.commit(390., 844.);
                show(&doc, &format!("PIECE {shadow} | {name}"), par);
            }
        }
        // Only the color of the run moves or changes.
        for slow in [true, false] {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!(".a {{ color: red }} .b {{ color: blue }} .s {{ {} }}", if slow { "transition: color 200ms linear" } else { "" }));
            let root = doc.root;
            let par = add(&mut doc, root, Tag::Text, "color:lime;text-shadow:0 60px");
            raw(&mut doc, par, "P");
            let s = add(&mut doc, par, Tag::Text, ""); if raw_runs() { raw(&mut doc, s, "S"); } else { doc.set_text(s, "S"); }
            doc.set_class_list(s, "s a");
            doc.commit(390., 844.);
            let records = (*par).paint_records;
            clear(&mut doc);
            doc.set_class_list(s, "s b");
            doc.commit(390., 844.);
            println!("RUNONLY slow {slow} after the change: host calls {}, paint records {} -> {}", calls(&doc), records, (*par).paint_records);
            show(&doc, &format!("RUNONLY slow {slow} changed"), par);
            if slow { for now in [0., 100., 200., 300.] { clear(&mut doc); doc.tick_motion_and_flush(now); println!("RUNONLY frame {now}: host calls {}", calls(&doc)); show(&doc, &format!("RUNONLY frame {now}"), par); } }
        }
        // Half way.
        for (name, outer, inner, to) in [("HALF own", "color:red;text-shadow:0 60px", "color:red;transition:color 200ms linear", "color:blue;transition:color 200ms linear"), ("HALF outer", "color:red;text-shadow:0 60px;transition:color 200ms linear", "", "color:blue;text-shadow:0 60px;transition:color 200ms linear")] {
            let mut doc = mock_doc();
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, outer);
            let t = add(&mut doc, o, Tag::Text, inner);
            doc.set_text(t, "T");
            doc.commit(390., 844.);
            doc.set_attr(if inner.is_empty() { o } else { t }, "style", Some(to));
            doc.commit(390., 844.);
            doc.tick_motion_and_flush(0.);
            for now in [0., 100., 200., 300.] { doc.tick_motion_and_flush(now); show(&doc, &format!("{name} {now}"), t); }
        }
    }
}
