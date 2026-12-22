use super::*;

#[test]
fn gpui_resize_binds_distant_rows_in_the_first_scene() {
    let mut host = BakeDesktopHost::new(320.0, 300.0, 1.0);
    let js = format!(
        r#"
        var list = __bn.create({list}), labels = [];
        __bn.style(list, {w}, 300, 0);
        __bn.style(list, {h}, 200, 0);
        __bn.style(list, {count}, 100, 0);
        __bn.style(list, {extent}, 50, 0);
        __bn.handlers(list, {handlers});
        for (var i = 0; i < 8; ++i) {{
            var slot = __bn.create({view}), label = __bn.create({text});
            __bn.style(slot, {w}, 300, 0);
            __bn.style(slot, {h}, 50, 0);
            __bn.text(label, "Row " + i);
            labels.push(label);
            __bn.insert(slot, label, null);
            __bn.insert(list, slot, null);
        }}
        globalThis.__bnDispatch = function(key, type, payload) {{
            if (type !== "bind") return false;
            __bn.text(labels[Math.floor(payload / 16777216)], "Row " + (payload % 16777216));
            return true;
        }};
        __bn.insert(__bn.root(), list, null);
        __bn.commit();
        globalThis.__bnHostEvent = function(name) {{
            if (name === "resize") __bn.scrollTo(list, 0, 4000, false);
        }};
        "#,
        list = Tag::List as u32,
        view = Tag::View as u32,
        text = Tag::Text as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
        count = StyleKey::ListItemCount as u32,
        extent = StyleKey::ListItemHeight as u32,
        handlers = HANDLER_SCROLL,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "resize_list.js").expect("eval");
    let first = host.build_scene(320.0, 300.0, 1.0);
    assert!(first.records.iter().any(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "Row 0")));
    let scene = host.build_scene(320.0, 300.0, 1.5);
    for row in ["Row 80", "Row 81", "Row 82", "Row 83"] {
        assert!(scene.records.iter().any(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == row)), "{row}");
    }
}

#[test]
fn gpui_resize_applies_an_uncommitted_mutation_in_the_first_scene() {
    let mut host = BakeDesktopHost::new(320.0, 300.0, 1.0);
    let js = format!(
        r#"
        var box = __bn.create({view});
        __bn.style(box, {w}, 32, 0);
        __bn.style(box, {h}, 20, 0);
        __bn.insert(__bn.root(), box, null);
        __bn.commit();
        globalThis.__bnHostEvent = function(name) {{
            if (name === "resize") __bn.style(box, {w}, 96, 0);
        }};
        "#,
        view = Tag::View as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "resize_style.js").expect("eval");
    host.build_scene(320.0, 300.0, 1.0);
    let child = unsafe { (&(*host.document().root).children)[0] };
    assert_eq!(unsafe { (*child).applied.frame.unwrap().w }, 32.0);
    host.build_scene(320.0, 200.0, 1.0);
    assert_eq!(unsafe { (*child).applied.frame.unwrap().w }, 96.0);
}

// Guard against paying for a second commit when resize does not dirty the tree.
#[test]
fn gpui_resize_commits_once_without_a_mutating_handler() {
    for handler in ["__bn.commit();", r#"globalThis.__bnHostEvent = function() { __bn.rect(__bn.root()); };"#] {
        let mut host = BakeDesktopHost::new(320.0, 300.0, 1.0);
        host.set_viewport(320.0, 300.0, 1.0);
        assert_eq!(host.document().host.commit_count(), 0);
        host.boot_hermes_and_eval(handler.as_bytes(), "resize_read.js").expect("eval");
        host.build_scene(320.0, 300.0, 1.0);
        for (height, scale) in [(200.0, 1.0), (200.0, 1.5)] {
            let before = host.document().host.commit_count();
            host.build_scene(320.0, height, scale);
            assert_eq!(host.document().host.commit_count(), before + 1);
        }
    }
}
