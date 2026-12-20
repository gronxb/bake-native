use crate::doc::Doc;
use bake_host::MockHostConfig;
use crate::tags::Tag;

/// A stylesheet that arrives after the tree is styled brings new selectors: a later class
/// change on an element those selectors test from another position still restyles what
/// they reach (`.open .x`), however deep the element is.
#[test]
fn a_later_stylesheet_s_relational_selectors_see_later_changes() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet("* { margin: 0; padding: 0; } .x { width: 10px; height: 10px; }");
        let mk = |doc: &mut Doc<MockHostConfig>, class: &str| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            n
        };
        let wrap = mk(&mut doc, "wrap");
        let parent = mk(&mut doc, "open");
        let child = mk(&mut doc, "x");
        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(wrap, parent, std::ptr::null_mut());
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        doc.commit(390.0, 400.0);
        assert_eq!((*child).applied.frame.unwrap().w, 10.0);

        doc.load_stylesheet(".open .x { width: 50px; }");
        doc.commit(390.0, 400.0);
        assert_eq!((*child).applied.frame.unwrap().w, 50.0);

        doc.set_class_list(parent, "");
        doc.commit(390.0, 400.0);
        assert_eq!((*child).applied.frame.unwrap().w, 10.0, "`.open .x` no longer matches");
    }
}

unsafe fn one_box(doc: &mut Doc<MockHostConfig>, class: &str) -> *mut crate::node::Node {
    let n = doc.create_node(Tag::View);
    doc.set_class_list(n, class);
    doc.insert_node(doc.root, n, std::ptr::null_mut());
    n
}

unsafe fn size(doc: &mut Doc<MockHostConfig>, n: *mut crate::node::Node) -> (f32, f32) {
    doc.commit(390.0, 400.0);
    let f = (*n).applied.frame.unwrap();
    (f.w, f.h)
}

/// A keyed stylesheet is replaced where it stands: the sheets after it still win, and the
/// live nodes take the new rules on the next commit. Re-appended, `a` would win with 30px.
#[test]
fn set_stylesheet_replaces_a_keyed_sheet_in_its_cascade_position() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("a", ".x { width: 10px; height: 10px; }");
        doc.set_stylesheet("b", ".x { width: 20px; }");
        let x = one_box(&mut doc, "x");
        assert_eq!(size(&mut doc, x), (20.0, 10.0));

        doc.set_stylesheet("a", ".x { width: 30px; height: 5px; }");
        assert_eq!(size(&mut doc, x), (20.0, 5.0), "`b` still comes after `a`");

        doc.set_stylesheet("b", ".x { width: 40px; }");
        assert_eq!(size(&mut doc, x), (40.0, 5.0));
    }
}

/// Empty text removes a keyed stylesheet and its rules; with the last one gone the nodes
/// are back on the direct style path, as if no stylesheet had been loaded.
#[test]
fn set_stylesheet_with_empty_text_removes_the_sheet() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("a", ".x { width: 30px; height: 5px; }");
        doc.set_stylesheet("b", ".x { width: 20px; }");
        let x = one_box(&mut doc, "x");
        assert_eq!(size(&mut doc, x), (20.0, 5.0));

        doc.set_stylesheet("b", "  \n ");
        assert_eq!(size(&mut doc, x), (30.0, 5.0), "`a` alone");

        doc.set_stylesheet("a", "");
        let mut never_styled = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let y = one_box(&mut never_styled, "x");
        assert_eq!(size(&mut doc, x), size(&mut never_styled, y));
        assert!((*x).css_computed.is_none(), "no stylesheet styles the node");
    }
}

/// Keyed and unkeyed stylesheets share one cascade order: an unkeyed sheet loaded after a
/// keyed one keeps winning when the keyed one is replaced.
#[test]
fn keyed_and_unkeyed_stylesheets_keep_their_order() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(".x { width: 10px; height: 10px; }");
        doc.set_stylesheet("app.css", ".x { width: 20px; height: 20px; }");
        doc.load_stylesheet(".x { height: 7px; }");
        let x = one_box(&mut doc, "x");
        assert_eq!(size(&mut doc, x), (20.0, 7.0));

        doc.set_stylesheet("app.css", ".x { width: 25px; height: 25px; }");
        assert_eq!(size(&mut doc, x), (25.0, 7.0));

        doc.set_stylesheet("app.css", "");
        assert_eq!(size(&mut doc, x), (10.0, 7.0));
    }
}

/// What `CssEngine::set_stylesheet` reports: a change, or nothing to do (the same text
/// again, or removing a key that is not there). The keyed path never dedups by substring:
/// two keys can hold the same text.
#[test]
fn set_stylesheet_reports_whether_the_sheets_changed() {
    let mut css = super::CssEngine::new();
    assert!(!css.set_stylesheet("a", ""), "nothing to remove");
    assert!(css.is_empty());
    assert!(css.set_stylesheet("a", ".x { width: 1px; }"));
    assert!(!css.set_stylesheet("a", "  .x { width: 1px; }\n"), "the same text");
    assert!(css.set_stylesheet("b", ".x { width: 1px; }"), "another key, the same text");
    assert_eq!(css.sheets.len(), 2);
    assert!(css.set_stylesheet("a", ".x { width: 2px; }"));
    assert_eq!(css.sheets[0].key.as_deref(), Some("a"), "replaced in place");
    assert!(css.set_stylesheet("a", ""));
    assert!(css.set_stylesheet("b", ""));
    assert!(css.is_empty());
    // The unkeyed path still skips text that is already loaded.
    assert!(css.add_stylesheet(".y { width: 1px; } .z { width: 2px; }"));
    assert!(!css.add_stylesheet(".z { width: 2px; }"));
}

/// A baked frame embeds `app.css` followed by its scoped rules. With `app.css` loaded under
/// its key first, the frame's sheet adds only the scoped rest, so replacing `app.css`
/// changes its rules everywhere. With a second full copy, the old 10px would still win.
#[test]
fn an_unkeyed_sheet_adds_only_what_a_keyed_sheet_does_not_hold() {
    unsafe {
        let app = ".x { width: 10px; height: 10px; }";
        let scoped = ".scoped { height: 3px; }";
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("app.css", app);
        doc.load_stylesheet(&format!("{app}\n{scoped}"));
        assert_eq!(doc.css.sheets.len(), 2);
        assert_eq!(doc.css.sheets[1].raw, scoped);
        let x = one_box(&mut doc, "x scoped");
        assert_eq!(size(&mut doc, x), (10.0, 3.0));

        doc.set_stylesheet("app.css", ".x { width: 50px; height: 50px; }");
        assert_eq!(size(&mut doc, x), (50.0, 3.0));
        // Exactly the keyed text adds nothing.
        doc.load_stylesheet(".x { width: 50px; height: 50px; }");
        assert_eq!(doc.css.sheets.len(), 2);
    }
}

/// A replaced stylesheet's relational selectors are forgotten with it, and the new one's
/// are seen: `.open .x` replaced by `.on .x`.
#[test]
fn a_replaced_stylesheet_s_relational_selectors_see_later_changes() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("app.css", ".x { width: 10px; height: 10px; } .open .x { width: 50px; }");
        let mk = |doc: &mut Doc<MockHostConfig>, class: &str| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            n
        };
        let wrap = mk(&mut doc, "wrap");
        let parent = mk(&mut doc, "open on");
        let child = mk(&mut doc, "x");
        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(wrap, parent, std::ptr::null_mut());
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        assert_eq!(size(&mut doc, child).0, 50.0);

        doc.set_stylesheet("app.css", ".x { width: 10px; height: 10px; } .on .x { width: 70px; }");
        assert_eq!(size(&mut doc, child).0, 70.0);
        doc.set_class_list(parent, "open");
        assert_eq!(size(&mut doc, child).0, 10.0, "`.on .x` no longer matches");
        doc.set_class_list(parent, "open on");
        assert_eq!(size(&mut doc, child).0, 70.0);
    }
}

#[test]
fn shadcn_card_ring_grid_and_leading_snug_parity() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let css = r#"
            :root { --text-sm: .875rem; --text-sm--line-height: calc(1.25 / .875); --text-base: 1rem; --text-base--line-height: calc(1.5 / 1); --leading-snug: 1.375; }
            * { box-sizing: border-box; border: 0 solid; margin: 0; padding: 0; }
            .card { display: flex; flex-direction: column; padding-top: 16px; padding-bottom: 16px; font-size: var(--text-sm); line-height: var(--text-sm--line-height); box-shadow: 0 0 0 1px rgba(0,0,0,0.1); }
            .header { display: grid; grid-auto-rows: min-content; align-items: start; gap: 4px; padding-left: 16px; padding-right: 16px; }
            .text-base { font-size: var(--text-base); line-height: var(--tw-leading, var(--text-base--line-height)); }
            .leading-snug { --tw-leading: var(--leading-snug); line-height: var(--leading-snug); }
        "#;
        doc.load_stylesheet(css);

        let card = doc.create_node(Tag::View);
        doc.set_class_list(card, "card");
        let header = doc.create_node(Tag::View);
        doc.set_class_list(header, "header");
        let title = doc.create_node(Tag::View);
        doc.set_class_list(title, "text-base leading-snug");
        let txt = doc.create_node(Tag::Text);
        doc.set_attr(txt, "data-bake-text", Some("1"));
        doc.set_text(txt, "Notifications");

        doc.insert_node(title, txt, std::ptr::null_mut());
        doc.insert_node(header, title, std::ptr::null_mut());
        doc.insert_node(card, header, std::ptr::null_mut());
        doc.insert_node(doc.root, card, std::ptr::null_mut());

        doc.commit(342.0, 400.0);

        let hf = (*header).applied.frame.unwrap();
        let tf = (*title).applied.frame.unwrap();
        let txtf = (*txt).applied.frame.unwrap();
        eprintln!(
            "header={hf:?} title={tf:?} txt={txtf:?} title_fs={} title_lh={} txt_fs={} txt_lh={}",
            (*title).computed.inherited.font_size,
            (*title).computed.inherited.line_height,
            (*txt).computed.inherited.font_size,
            (*txt).computed.inherited.line_height,
        );
        // 1. ring-1 must NOT inset header by 1px
        assert_eq!(hf.x, 0.0, "ring-1 must not inset layout x");
        assert_eq!(hf.w, 342.0, "ring-1 must not shrink layout width");
        // 2. grid auto column must stretch to full container content width (342 - 32 = 310)
        assert_eq!(tf.w, 310.0, "grid auto column must stretch to 310px");
        // 3. text-base + leading-snug must resolve to 16 * 1.375 = 22px
        assert_eq!(tf.h, 22.0, "text-base leading-snug height must be 22px");
    }
}

#[test]
fn real_shadcn_css_card_title_height() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../tests/e2e/.out/parity5/variants/react-shadcn/dist/windows/app.css"
    );
    let Ok(css) = std::fs::read_to_string(path) else { return };
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(&css);
        let card = doc.create_node(Tag::View);
        doc.set_attr(card, "data-slot", Some("card"));
        doc.set_attr(card, "data-size", Some("default"));
        doc.set_class_list(card, "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]");
        let header = doc.create_node(Tag::View);
        doc.set_attr(header, "data-slot", Some("card-header"));
        doc.set_class_list(header, "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)");
        let title = doc.create_node(Tag::View);
        doc.set_attr(title, "data-slot", Some("card-title"));
        doc.set_class_list(
            title,
            "font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm",
        );
        let txt = doc.create_node(Tag::Text);
        doc.set_attr(txt, "data-bake-text", Some("1"));
        doc.set_text(txt, "Notifications");
        doc.insert_node(title, txt, std::ptr::null_mut());
        doc.insert_node(header, title, std::ptr::null_mut());
        doc.insert_node(card, header, std::ptr::null_mut());
        doc.insert_node(doc.root, card, std::ptr::null_mut());
        doc.commit(342.0, 400.0);
        let hf = (*header).applied.frame.unwrap();
        let tf = (*title).applied.frame.unwrap();
        let txtf = (*txt).applied.frame.unwrap();
        eprintln!(
            "REAL header={hf:?} title={tf:?} txt={txtf:?} title_fs={} title_lh={} txt_fs={} txt_lh={}",
            (*title).computed.inherited.font_size,
            (*title).computed.inherited.line_height,
            (*txt).computed.inherited.font_size,
            (*txt).computed.inherited.line_height,
        );
        assert_eq!(hf.x, 0.0);
        assert_eq!(tf.w, 310.0);
        assert_eq!(tf.h, 22.0);
    }
}

/// CSS anchor positioning (Chromium values): a fixed box with `top: anchor(bottom)` /
/// `left: anchor(left)` sits under its anchor's laid-out box, `calc(anchor() + px)` adds,
/// `bottom: anchor(top)` measures from the viewport's bottom, it follows the anchor when its
/// scroll container scrolls, and an unknown anchor name keeps the fallback.
#[test]
fn anchor_insets_resolve_against_the_laid_out_anchor() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            r#"
            * { box-sizing: border-box; margin: 0; padding: 0; }
            .scroller { position: absolute; left: 0; top: 0; width: 390px; height: 400px; overflow: scroll; }
            .spacer { height: 100px; }
            .anchor { margin-left: 40px; width: 120px; height: 30px; anchor-name: --a; }
            .below { position: fixed; position-anchor: --a; top: anchor(bottom, 1px); left: anchor(left, 2px); width: 60px; height: 20px; }
            .gap { position: fixed; top: calc(anchor(--a bottom) + 4px); left: anchor(--a right); width: 10px; height: 10px; }
            .above { position: fixed; bottom: anchor(--a top); left: anchor(--a center, 0px); width: 10px; height: 10px; }
            .lost { position: fixed; top: anchor(--nope bottom, 7px); left: 3px; width: 10px; height: 10px; }
            "#,
        );
        let mk = |doc: &mut Doc<MockHostConfig>, class: &str| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            n
        };
        let scroller = mk(&mut doc, "scroller");
        doc.insert_node(doc.root, scroller, std::ptr::null_mut());
        let spacer = mk(&mut doc, "spacer");
        doc.insert_node(scroller, spacer, std::ptr::null_mut());
        let anchor = mk(&mut doc, "anchor");
        doc.insert_node(scroller, anchor, std::ptr::null_mut());
        let tall = mk(&mut doc, "spacer");
        doc.insert_node(scroller, tall, std::ptr::null_mut());
        let mut boxes = Vec::new();
        for class in ["below", "gap", "above", "lost"] {
            let b = mk(&mut doc, class);
            doc.insert_node(doc.root, b, std::ptr::null_mut());
            boxes.push(b);
        }
        doc.commit(390.0, 844.0);
        let at = |n: *mut crate::node::Node| {
            let f = (*n).applied.frame.unwrap();
            (f.x, f.y)
        };
        // The anchor's box: x 40..160, y 100..130.
        assert_eq!(at(boxes[0]), (40.0, 130.0), "top: anchor(bottom), left: anchor(left)");
        assert_eq!(
            at(boxes[1]),
            (160.0, 134.0),
            "calc(anchor(bottom) + 4px), left: anchor(right)"
        );
        assert_eq!(at(boxes[2]), (100.0, 90.0), "bottom: anchor(top) from the viewport bottom");
        assert_eq!(at(boxes[3]), (3.0, 7.0), "no anchor named --nope: the fallback");

        doc.set_scroll_offset(scroller, 0.0, 60.0);
        doc.commit(390.0, 844.0);
        assert_eq!(at(boxes[0]), (40.0, 70.0), "follows the anchor as its container scrolls");
    }
}

/// `anchor-size()` takes the anchor's laid-out width / height, and `position-try-fallbacks:
/// flip-block` puts a box above its anchor when it would overflow below (Chromium values),
/// but keeps the base placement when it fits.
#[test]
fn anchor_size_and_flip_block_follow_chromium() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            r#"
            * { box-sizing: border-box; margin: 0; padding: 0; }
            .low { position: absolute; left: 20px; top: 780px; width: 150px; height: 40px; anchor-name: --low; }
            .high { position: absolute; left: 20px; top: 100px; width: 150px; height: 40px; anchor-name: --high; }
            .menu { position: fixed; top: calc(anchor(bottom) + 4px); left: anchor(left); width: anchor-size(width); height: 120px; position-try-fallbacks: flip-block; }
            .m-low { position-anchor: --low; }
            .m-high { position-anchor: --high; }
            "#,
        );
        let mk = |doc: &mut Doc<MockHostConfig>, class: &str| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(doc.root, n, std::ptr::null_mut());
            n
        };
        mk(&mut doc, "low");
        mk(&mut doc, "high");
        let below = mk(&mut doc, "menu m-high");
        let flipped = mk(&mut doc, "menu m-low");
        doc.commit(390.0, 844.0);
        let f = |n: *mut crate::node::Node| {
            let f = (*n).applied.frame.unwrap();
            (f.x, f.y, f.w, f.h)
        };
        assert_eq!(
            f(below),
            (20.0, 144.0, 150.0, 120.0),
            "room below: base placement, anchor-size(width)"
        );
        // flip-block: `bottom: calc(anchor(top) + 4px)`, so its bottom edge is 4px above 780.
        assert_eq!(
            f(flipped),
            (20.0, 780.0 - 4.0 - 120.0, 150.0, 120.0),
            "no room below: flipped above"
        );
    }
}

/// A change to an element restyles the elements whose selectors test it in another position
/// (Chromium's invalidation): `.open .x` when the parent's class changes, `.group:focus-within
/// .x` when focus enters it, and `.card:has(.on)` / `.row:has(> .on) .label` when a child
/// gains a class.
#[test]
fn relational_selectors_restyle_the_elements_they_reach() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            r#"
            .x { width: 10px; height: 10px; }
            .open .x { width: 20px; }
            .group:focus-within .x { height: 30px; }
            .card { width: 100px; height: 40px; }
            .card:has(.on) { width: 200px; }
            .row:has(> .on) .label { width: 50px; }
            .label { width: 5px; height: 5px; }
            "#,
        );
        let mk = |doc: &mut Doc<MockHostConfig>, parent: *mut crate::node::Node, class: &str| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let root = doc.root;
        let outer = mk(&mut doc, root, "group");
        let x = mk(&mut doc, outer, "x");
        let card = mk(&mut doc, root, "card row");
        let child = mk(&mut doc, card, "");
        let label = mk(&mut doc, card, "label");
        doc.commit(390.0, 844.0);
        let size = |n: *mut crate::node::Node| {
            let f = (*n).applied.frame.unwrap();
            (f.w, f.h)
        };
        assert_eq!(size(x), (10.0, 10.0));
        assert_eq!(size(card).0, 100.0);

        doc.set_class_list(outer, "group open");
        doc.commit(390.0, 844.0);
        assert_eq!(size(x), (20.0, 10.0), ".open .x after the parent's class changed");

        doc.input.set_focus(x, false);
        doc.commit(390.0, 844.0);
        assert_eq!(size(x), (20.0, 30.0), ".group:focus-within .x after focus entered");

        doc.set_class_list(child, "on");
        doc.commit(390.0, 844.0);
        assert_eq!(size(card).0, 200.0, ".card:has(.on) after a child gained the class");
        assert_eq!(size(label), (50.0, 5.0), ".row:has(> .on) .label");

        doc.set_class_list(child, "");
        doc.commit(390.0, 844.0);
        assert_eq!(size(card).0, 100.0, "and back when it lost it");
        assert_eq!(size(label), (5.0, 5.0));
    }
}

/// Intrinsic sizing keywords (Chromium values): a block with `width: fit-content` shrinks to
/// its content (50px box + 2 * 10px padding = 70), `width: max-content` / `min-content` take the
/// content's width, `height: fit-content` in a stretching flex row stays at its content.
#[test]
fn intrinsic_size_keywords_match_chromium() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            r#"
            * { box-sizing: border-box; margin: 0; padding: 0; }
            .wrap { display: block; width: 300px; }
            .fit { width: fit-content; padding: 0 10px; }
            .maxw { width: max-content; }
            .minw { width: min-content; }
            .row { display: flex; height: 200px; }
            .fith { height: fit-content; }
            .box { width: 50px; height: 20px; }
            "#,
        );
        let mk = |doc: &mut Doc<MockHostConfig>, class: &str| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            n
        };
        let wrap = mk(&mut doc, "wrap");
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        let mut probes = Vec::new();
        for class in ["fit", "maxw", "minw"] {
            let p = mk(&mut doc, class);
            let b = mk(&mut doc, "box");
            doc.insert_node(p, b, std::ptr::null_mut());
            doc.insert_node(wrap, p, std::ptr::null_mut());
            probes.push(p);
        }
        let row = mk(&mut doc, "row");
        let fith = mk(&mut doc, "fith");
        let b = mk(&mut doc, "box");
        doc.insert_node(fith, b, std::ptr::null_mut());
        doc.insert_node(row, fith, std::ptr::null_mut());
        doc.insert_node(wrap, row, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let w = |n: *mut crate::node::Node| (*n).applied.frame.unwrap();
        assert_eq!(w(probes[0]).w, 70.0, "width: fit-content");
        assert_eq!(w(probes[1]).w, 50.0, "width: max-content");
        assert_eq!(w(probes[2]).w, 50.0, "width: min-content");
        assert_eq!(w(fith).h, 20.0, "height: fit-content in a stretching row");
    }
}

/// `max-width` / `min-width: max-content | min-content` limit the box to its own intrinsic
/// width (Chromium 2026-12 values): shadcn NavigationMenu's `flex-1 max-w-max` root stays at
/// its items (2 * 50 + 10 gap) instead of growing to the row, a block with padding shrinks
/// to its content in either box-sizing, and the limit follows the content when it changes.
#[test]
fn intrinsic_width_limits_match_chromium() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            r#"
            * { box-sizing: border-box; margin: 0; padding: 0; }
            .frow { display: flex; flex-direction: row; width: 300px; }
            .nav { display: flex; flex-direction: row; flex: 1; gap: 10px; max-width: max-content; }
            .wrap { display: block; width: 300px; }
            .mx { max-width: max-content; padding: 0 10px; }
            .cb { box-sizing: content-box; max-width: max-content; padding: 0 10px; }
            .mnw { width: 20px; min-width: max-content; }
            .mn { display: flex; flex-direction: row; flex-wrap: wrap; max-width: min-content; }
            .box { width: 50px; height: 20px; flex-shrink: 0; }
            "#,
        );
        let mk = |doc: &mut Doc<MockHostConfig>, class: &str, parent: *mut crate::node::Node| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let root = doc.root;
        let frow = mk(&mut doc, "frow", root);
        let nav = mk(&mut doc, "nav", frow);
        mk(&mut doc, "box", nav);
        let last = mk(&mut doc, "box", nav);
        let wrap = mk(&mut doc, "wrap", root);
        let mut probes = Vec::new();
        for class in ["mx", "cb", "mnw", "mn"] {
            let p = mk(&mut doc, class, wrap);
            mk(&mut doc, "box", p);
            if class == "mn" {
                mk(&mut doc, "box", p);
            }
            probes.push(p);
        }
        doc.commit(390.0, 844.0);

        let w = |n: *mut crate::node::Node| (*n).applied.frame.unwrap().w;
        assert_eq!(w(nav), 110.0, "flex: 1; max-width: max-content");
        assert_eq!(w(probes[0]), 70.0, "max-width: max-content with padding");
        assert_eq!(w(probes[1]), 70.0, "content-box max-width: max-content");
        assert_eq!(w(probes[2]), 50.0, "min-width: max-content over width: 20px");
        assert_eq!(w(probes[3]), 50.0, "max-width: min-content");

        doc.remove_node(nav, last);
        doc.commit(390.0, 844.0);
        assert_eq!(w(nav), 50.0, "the limit follows the content");
    }
}

/// A baked frame's stylesheet that repeats the keyed `app.css` (bake-native 0.8.0 frames embed
/// it twice: `app.css`, then every sheet the layout preview registered, `app.css` among them)
/// adds none of it: replacing `app.css` (a `bake dev` CSS-only update) still restyles the
/// nodes, and the frame's own rules stay.
#[test]
fn a_baked_sheet_that_repeats_a_keyed_sheet_adds_none_of_its_copies() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let app = ".x { width: 10px; height: 10px; }";
        doc.set_stylesheet("app.css", app);
        doc.load_stylesheet(&format!("{app}\n{app}\n.x {{ height: 7px; }}"));
        let x = one_box(&mut doc, "x");
        assert_eq!(size(&mut doc, x), (10.0, 7.0));

        doc.set_stylesheet("app.css", ".x { width: 30px; height: 30px; }");
        assert_eq!(size(&mut doc, x), (30.0, 7.0), "the new app.css wins; the frame's own rule stays");
        assert_eq!(doc.css.sheets.len(), 2, "app.css and the frame's own rules, no stale copy");
    }
}
