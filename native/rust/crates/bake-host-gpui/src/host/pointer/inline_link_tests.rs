//! A secondary click on a link inside a paragraph, on each line the link has.
use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;

use crate::host::BakeDesktopHost;

// "See " and the first word of the link are on the first line, its second word is on the second.
const PLAIN: (f32, f32) = (5.0, 10.0);
const FIRST_LINE: (f32, f32) = (60.0, 10.0);
const SECOND_LINE: (f32, f32) = (20.0, 30.0);

fn paragraph() -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet("body { margin: 0 } .p { width: 140px; font-size: 16px; line-height: 20px }");
    let js = format!(
        r#"
        function text(parent, value) {{
            var n = __bn.create({text});
            if (value) __bn.text(n, value);
            __bn.insert(parent, n, null);
            return n;
        }}
        var p = text(__bn.root());
        __bn.className(p, "p");
        text(p, "See ");
        var link = text(p, "alphabet betabetabeta");
        __bn.handlers(link, {handlers});
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            var on = key === __bn.key(link) ? "link" : "other";
            console.log("ev=" + type + ":" + (extra && extra.button) + "@" + on);
            return 1;
        }};
        __bn.commit();
        "#,
        text = Tag::Text as u32,
        handlers = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "inline_link.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host
}

/// What the page hears of a secondary click at `point`.
fn secondary_click(host: &mut BakeDesktopHost, point: (f32, f32)) -> Vec<String> {
    let seen = host.logs().len();
    host.handle_secondary_button(point.0, point.1, true);
    host.handle_secondary_button(point.0, point.1, false);
    host.logs()[seen..].iter().filter_map(|(_, m)| m.strip_prefix("ev=")).map(str::to_owned).collect()
}

#[test]
fn a_secondary_click_reaches_a_link_on_each_of_its_lines() {
    let mut host = paragraph();
    // SAFETY: the host owns the paragraph and its two children, and nothing changes them here.
    let link = unsafe { (&*(&(*host.doc.root).children)[0]).children[1] };
    let frame = unsafe { (*link).applied.frame }.expect("the link has a place");
    assert!(frame.h > 20.0, "the link is on two lines: {frame:?}");

    let heard = ["pointerdown:2@link", "pointerup:2@link"];
    assert_eq!(secondary_click(&mut host, FIRST_LINE), heard);
    assert_eq!(secondary_click(&mut host, SECOND_LINE), heard);
    assert!(secondary_click(&mut host, PLAIN).is_empty(), "the text before the link is not the link");
}
