//! List reports describe the viewport, even when all slots were bound before the first commit.
use super::*;
use bake_core::style_keys::{
    BAKE_LIST_FLAG_VISIBLE_ITEMS, HANDLER_LIST_BIND_ONLY, HANDLER_SCROLL, StyleKey,
};
use bake_core::tags::Tag;

fn boot(flags: u32) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var list = __bn.create({list});
        __bn.attr(list, 'style', 'flex-shrink: 0; width: 200px; height: 150px');
        __bn.style(list, {height}, 50, 0);
        function flags(n) {{ __bn.style(list, {options}, n, 0); __bn.commit(); }}
        function count(n) {{ __bn.style(list, {rows}, n, 0); __bn.commit(); }}
        __bn.style(list, {options}, {flags}, 0);
        __bn.style(list, {rows}, 10, 0);
        for (var i = 0; i < 10; i++) {{
            var row = __bn.create({view});
            __bn.attr(row, 'style', 'width: 200px; height: 50px; flex-shrink: 0');
            __bn.insert(list, row, null);
        }}
        __bn.insert(__bn.root(), list, null);
        __bn.handlers(list, {mask});
        __bnDispatch = function (key, type, n, extra) {{
            if (type === 'scroll') console.log('unexpected scroll');
            if (type !== 'visibleitemschange') return 0;
            console.log(JSON.stringify(extra.indices));
            extra.indices.length = 0;
            __bn.commit();
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
        list = Tag::List as u32,
        mask = HANDLER_SCROLL | HANDLER_LIST_BIND_ONLY,
        height = StyleKey::ListItemHeight as u32,
        options = StyleKey::ListFlags as u32,
        rows = StyleKey::ListItemCount as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "visible.js")
        .unwrap();
    host
}

fn settle(host: &mut BakeDesktopHost, js: &str) -> Vec<String> {
    host.runtime
        .as_ref()
        .unwrap()
        .eval_bundle(js.as_bytes(), "change.js")
        .unwrap();
    for _ in 0..3 {
        host.flush_rafs();
        host.build_scene(400., 600., 1.);
    }
    host.logs().iter().map(|(_, line)| line.clone()).collect()
}

#[test]
fn initial_wheel_programmatic_and_data_changes_report_only_new_sets() {
    let mut host = boot(BAKE_LIST_FLAG_VISIBLE_ITEMS);
    assert_eq!(settle(&mut host, ""), ["[0,1,2]"]);
    assert!(host.handle_scroll(80., 80., 0., 10.));
    assert!(host.handle_scroll(80., 80., 0., 10.));
    assert_eq!(settle(&mut host, ""), ["[0,1,2]", "[0,1,2,3]"]);
    assert_eq!(
        settle(&mut host, "__bn.scrollTo(list, 0, 100, false)"),
        ["[0,1,2]", "[0,1,2,3]", "[2,3,4]"]
    );
    assert_eq!(
        settle(&mut host, "count(0)"),
        ["[0,1,2]", "[0,1,2,3]", "[2,3,4]", "[]"]
    );
}

#[test]
fn subscribing_again_reports_the_current_set() {
    let mut host = boot(0);
    assert!(settle(&mut host, "").is_empty());
    let subscribe = format!("flags({BAKE_LIST_FLAG_VISIBLE_ITEMS})");
    assert_eq!(settle(&mut host, &subscribe), ["[0,1,2]"]);
    assert_eq!(settle(&mut host, "flags(0)"), ["[0,1,2]"]);
    assert_eq!(settle(&mut host, &subscribe), ["[0,1,2]", "[0,1,2]"]);
}

#[test]
fn subscription_waits_for_a_viewport_and_observer_scroll_settles_once() {
    let mut host = boot(0);
    let subscribe = format!(
        "__bn.attr(list, 'style', 'width:200px;height:0px;flex-shrink:0');
         var notify = __bnDispatch;
         __bnDispatch = function (key, type, n, extra) {{
            if (type === 'visibleitemschange' && extra.indices[0] === 0) {{
                __bn.scrollTo(list, 0, 150, false);
            }}
            return notify(key, type, n, extra);
         }};
         flags({BAKE_LIST_FLAG_VISIBLE_ITEMS});"
    );
    assert!(settle(&mut host, &subscribe).is_empty());
    let show = "__bn.attr(list, 'style', 'width:200px;height:100px;flex-shrink:0'); __bn.commit();";
    assert_eq!(settle(&mut host, show), ["[0,1]", "[3,4]"]);
}
