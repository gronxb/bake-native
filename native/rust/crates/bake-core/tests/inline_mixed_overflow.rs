//! Integration tests for Issue #7:
//! - Part A: CSS 2.2 §9.2.1.1 anonymous inline-run layout in mixed block + inline containers
//! - Part B: `overflow: auto` / `overflow: scroll` block containers with inline children & scroll metrics
//! - Part C: Parent `text-align` / `direction` alignment for `inline-flex` `<button>` and inline boxes

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering};

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::tags::Tag;

unsafe extern "C" fn measure_fixed(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    _font_size: f32,
    _weight: u16,
    _max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
    let w = (s.chars().count() as f32) * 8.0;
    if max_w.is_finite() && max_w > 0.0 && w > max_w {
        let lines = (w / max_w).ceil().max(1.0);
        *out_w = max_w;
        *out_h = lines * 20.0;
    } else {
        *out_w = w;
        *out_h = 20.0;
    }
}

static NEXT_VIEW: AtomicUsize = AtomicUsize::new(1024);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, Ordering::Relaxed) as *mut c_void
}

unsafe fn doc_with(css: &str) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure_fixed),
            create_view: Some(create_view),
            ..Default::default()
        },
        std::ptr::null_mut(),
    );
    doc.load_stylesheet(css);
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn text_el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str, s: &str) -> *mut Node {
    let n = el(doc, parent, tag, class);
    doc.set_text(n, s);
    n
}

unsafe fn text_run(doc: &mut Doc, parent: *mut Node, s: &str) -> *mut Node {
    let n = doc.create_node(Tag::Text);
    doc.set_attr(n, "data-bake-text", Some("1"));
    doc.set_text(n, s);
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn rect_in(n: *mut Node, ancestor: *mut Node) -> [f32; 4] {
    let f = (*n).applied.frame.expect("node frame");
    let (mut x, mut y) = (f.x, f.y);
    let mut p = (*n).parent;
    while p != ancestor {
        let pf = (*p).applied.frame.expect("ancestor frame");
        x += pf.x;
        y += pf.y;
        p = (*p).parent;
    }
    [x, y, f.w, f.h]
}

/// Part A: Block container with block siblings before, between, and after consecutive inline
/// runs (`#text`, `<span>`, `inline-block`, `inline-flex` `<button>`, `<img>`, `<svg>`).
#[test]
fn mixed_block_and_inline_siblings_lay_out_inline_runs_horizontally() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .container { display: block; width: 320px; padding: 8px; box-sizing: border-box; }
             .blk { display: block; height: 24px; }
             .ib { display: inline-block; width: 40px; height: 20px; }
             .btn { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border: 0; }
             .pic { display: inline; }",
        );
        let root = doc.root;
        let container = el(&mut doc, root, Tag::Div, "container");

        // Leading inline run BEFORE first block sibling
        let pre1 = text_el(&mut doc, container, Tag::Span, "", "PreA");
        let pre2 = text_el(&mut doc, container, Tag::Span, "", "PreB");

        // First block sibling
        let b1 = el(&mut doc, container, Tag::Div, "blk");

        // Sandwiched inline run: #text + <span> + inline-block + inline-flex <button> + inline <img>
        let mid_txt = text_run(&mut doc, container, "Hi ");
        let mid_span = text_el(&mut doc, container, Tag::Span, "", "Tag");
        let mid_ib = el(&mut doc, container, Tag::Span, "ib");
        let mid_btn = text_el(&mut doc, container, Tag::Button, "btn", "Go");
        let mid_img = el(&mut doc, container, Tag::Img, "pic");
        doc.set_attr(mid_img, "width", Some("16"));
        doc.set_attr(mid_img, "height", Some("16"));

        // Second block sibling
        let b2 = el(&mut doc, container, Tag::Div, "blk");

        // Trailing inline run AFTER second block sibling
        let post1 = text_el(&mut doc, container, Tag::Span, "", "End1");
        let post2 = text_el(&mut doc, container, Tag::Button, "btn", "Act");

        doc.commit(390.0, 844.0);

        // Leading inline run sits at y=8, left-to-right
        let r_pre1 = rect_in(pre1, container);
        let r_pre2 = rect_in(pre2, container);
        assert!((r_pre1[0] - 8.0).abs() < 0.5, "pre1 x={r_pre1:?}");
        assert!((r_pre1[1] - 8.0).abs() < 0.5, "pre1 y={r_pre1:?}");
        assert!(r_pre2[0] > r_pre1[0], "pre2 right of pre1: {r_pre1:?} vs {r_pre2:?}");
        assert!((r_pre2[1] - r_pre1[1]).abs() < 2.0, "pre1/pre2 same line: {r_pre1:?} {r_pre2:?}");

        // First block sits below leading inline run
        let r_b1 = rect_in(b1, container);
        assert!(r_b1[1] >= r_pre1[1] + r_pre1[3] - 0.5, "b1 below leading run: {r_b1:?}");

        // Sandwiched inline run sits on one row below b1 and above b2
        let r_txt = rect_in(mid_txt, container);
        let r_span = rect_in(mid_span, container);
        let r_ib = rect_in(mid_ib, container);
        let r_btn = rect_in(mid_btn, container);
        let r_img = rect_in(mid_img, container);
        assert!((r_txt[0] - 8.0).abs() < 0.5, "mid_txt starts at padding-left=8: {r_txt:?}");
        assert!(r_txt[1] >= r_b1[1] + r_b1[3] - 0.5, "mid run below b1: b1={r_b1:?} txt={r_txt:?}");
        assert!(
            r_span[0] > r_txt[0]
                && r_ib[0] > r_span[0]
                && r_btn[0] > r_ib[0]
                && r_img[0] > r_btn[0],
            "sandwiched inline siblings must flow left-to-right: txt={r_txt:?} span={r_span:?} ib={r_ib:?} btn={r_btn:?} img={r_img:?}"
        );
        let row_y = r_btn[1];
        for (label, r) in [
            ("txt", r_txt),
            ("span", r_span),
            ("ib", r_ib),
            ("img", r_img),
        ] {
            assert!(
                (r[1] - row_y).abs() <= 8.0,
                "{label} must share the same row as button: {label}={r:?} btn={r_btn:?}"
            );
        }

        // Second block sits below the sandwiched inline run
        let r_b2 = rect_in(b2, container);
        assert!(r_b2[1] >= r_btn[1] + r_btn[3] - 0.5, "b2 below sandwiched run: btn={r_btn:?} b2={r_b2:?}");

        // Trailing inline run sits below b2 on one row
        let r_post1 = rect_in(post1, container);
        let r_post2 = rect_in(post2, container);
        assert!(r_post1[1] >= r_b2[1] + r_b2[3] - 0.5, "post1 below b2: b2={r_b2:?} post1={r_post1:?}");
        assert!(r_post2[0] > r_post1[0], "post2 right of post1: {r_post1:?} {r_post2:?}");
        assert!((r_post2[1] - r_post1[1]).abs() <= 4.0, "post1/post2 same row: {r_post1:?} {r_post2:?}");

        // Zero View Flattening: every real DOM child still has a distinct host view and real DOM parent
        for &child in &[pre1, pre2, b1, mid_txt, mid_span, mid_ib, mid_btn, mid_img, b2, post1, post2] {
            assert!(!(*child).view.is_null(), "every real child must keep its 1:1 host view");
            assert_eq!((*child).parent, container, "real DOM parent must stay unchanged");
        }
    }
}

/// Part A: Out-of-flow `position: absolute` between inline siblings must not split the inline run,
/// and collapsible whitespace-only text between block siblings must not create a phantom gap.
#[test]
fn out_of_flow_does_not_split_inline_run_and_inter_block_ws_collapses() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .box { position: relative; display: block; width: 300px; }
             .blk { display: block; height: 20px; }
             .abs { position: absolute; top: 4px; right: 6px; width: 14px; height: 14px; }",
        );
        let root = doc.root;
        let bx = el(&mut doc, root, Tag::Div, "box");
        let b1 = el(&mut doc, bx, Tag::Div, "blk");
        let _ws = text_run(&mut doc, bx, "   \n  ");
        let b2 = el(&mut doc, bx, Tag::Div, "blk");
        let s1 = text_el(&mut doc, bx, Tag::Span, "", "Left");
        let abs = el(&mut doc, bx, Tag::Div, "abs");
        let s2 = text_el(&mut doc, bx, Tag::Span, "", "Right");

        doc.commit(390.0, 844.0);

        let r_b1 = rect_in(b1, bx);
        let r_b2 = rect_in(b2, bx);
        assert!(
            (r_b2[1] - (r_b1[1] + r_b1[3])).abs() < 0.5,
            "whitespace-only text between blocks must not create a gap: b1={r_b1:?} b2={r_b2:?}"
        );

        let r_s1 = rect_in(s1, bx);
        let r_s2 = rect_in(s2, bx);
        let r_abs = rect_in(abs, bx);
        assert!(r_s2[0] > r_s1[0] && (r_s2[1] - r_s1[1]).abs() < 2.0, "OOF must not split inline run: s1={r_s1:?} s2={r_s2:?}");
        assert!((r_abs[0] - (300.0 - 14.0 - 6.0)).abs() < 0.5 && (r_abs[1] - 4.0).abs() < 0.5, "abs rect={r_abs:?}");
    }
}

/// Part B: `overflow: auto` and `overflow: scroll` block containers lay out inline / `inline-block` /
/// `inline-flex` children horizontally on one line, wrap when wider than container under normal
/// `white-space`, and overflow horizontally into `scrollWidth` under `white-space: nowrap`.
#[test]
fn overflow_auto_and_scroll_containers_lay_out_inline_children_and_compute_scroll_width() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .ov-auto { display: block; width: 240px; overflow: auto; }
             .ov-scroll { display: block; width: 150px; overflow: scroll; }
             .ov-nowrap { display: block; width: 150px; overflow-x: auto; white-space: nowrap; }
             .ib { display: inline-block; width: 80px; height: 20px; }
             .btn { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border: 0; }",
        );
        let root = doc.root;

        // 1. overflow: auto with span + inline-block + inline-flex button -> single horizontal line
        let auto_box = el(&mut doc, root, Tag::Div, "ov-auto");
        let a_span = text_el(&mut doc, auto_box, Tag::Span, "", "Label");
        let a_ib = el(&mut doc, auto_box, Tag::Span, "ib");
        let a_btn = text_el(&mut doc, auto_box, Tag::Button, "btn", "Run");

        // 2. overflow: scroll with 3x 80px inline-blocks in 150px width -> wraps onto 3 rows
        let wrap_box = el(&mut doc, root, Tag::Div, "ov-scroll");
        let w1 = el(&mut doc, wrap_box, Tag::Span, "ib");
        let w2 = el(&mut doc, wrap_box, Tag::Span, "ib");
        let w3 = el(&mut doc, wrap_box, Tag::Span, "ib");

        // 3. overflow-x: auto + white-space: nowrap with 3x 80px inline-blocks in 150px -> one row, scrollWidth >= 240
        let nowrap_box = el(&mut doc, root, Tag::Div, "ov-nowrap");
        let nw1 = el(&mut doc, nowrap_box, Tag::Span, "ib");
        let nw2 = el(&mut doc, nowrap_box, Tag::Span, "ib");
        let nw3 = el(&mut doc, nowrap_box, Tag::Span, "ib");

        doc.commit(390.0, 844.0);

        // 1. overflow: auto single row
        let ra_span = rect_in(a_span, auto_box);
        let ra_ib = rect_in(a_ib, auto_box);
        let ra_btn = rect_in(a_btn, auto_box);
        assert!(
            ra_ib[0] > ra_span[0] && ra_btn[0] > ra_ib[0],
            "overflow:auto inline siblings must flow horizontally: span={ra_span:?} ib={ra_ib:?} btn={ra_btn:?}"
        );
        assert!(
            (ra_ib[1] - ra_span[1]).abs() <= 4.0 && (ra_btn[1] - ra_span[1]).abs() <= 4.0,
            "overflow:auto inline siblings must share one line: span={ra_span:?} ib={ra_ib:?} btn={ra_btn:?}"
        );

        // 2. overflow: scroll wrapping (each 80px box does not shrink; 80+80=160 > 150 so wraps)
        let rw1 = rect_in(w1, wrap_box);
        let rw2 = rect_in(w2, wrap_box);
        let rw3 = rect_in(w3, wrap_box);
        assert!((rw1[2] - 80.0).abs() < 0.5 && (rw2[2] - 80.0).abs() < 0.5, "inline-blocks must not flex-shrink");
        assert!(rw2[1] >= rw1[1] + 19.5 && rw3[1] >= rw2[1] + 19.5, "80px items in 150px box must wrap: {rw1:?} {rw2:?} {rw3:?}");

        // 3. overflow-x: auto + white-space: nowrap stays on 1 line and contributes to scrollWidth
        let rnw1 = rect_in(nw1, nowrap_box);
        let rnw2 = rect_in(nw2, nowrap_box);
        let rnw3 = rect_in(nw3, nowrap_box);
        assert!((rnw1[0] - 0.0).abs() < 0.5 && (rnw2[0] - 80.0).abs() < 0.5 && (rnw3[0] - 160.0).abs() < 0.5, "nowrap items must stay on one line at 0/80/160: {rnw1:?} {rnw2:?} {rnw3:?}");
        assert!((rnw1[1] - rnw2[1]).abs() < 0.5 && (rnw2[1] - rnw3[1]).abs() < 0.5);
        let ((scroll_w, _scroll_h), (range_x, _)) = doc.node_scroll_metrics(nowrap_box);
        assert!(scroll_w >= 239.5 && range_x >= 89.5, "nowrap overflow must contribute to scrollWidth>=240: scroll_w={scroll_w} range_x={range_x}");
    }
}

/// Part C: `inline-flex` `<button>` aligns to PARENT's `text-align` (left by default, center under
/// `text-align: center`, right under `text-align: right`), NEVER centered by `<button>`'s own UA
/// `text-align: center` — both solo after a block sibling, in a multi-item inline run, and inside
/// an `overflow: auto` container.
#[test]
fn inline_flex_button_aligns_by_parent_text_align_and_rtl() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .box { display: block; width: 300px; padding-left: 12px; padding-right: 12px; box-sizing: border-box; }
             .center { text-align: center; }
             .right { text-align: right; }
             .rtl { direction: rtl; }
             .rtl-left { direction: rtl; text-align: left; }
             .ov { overflow: auto; }
             .blk { display: block; height: 16px; }
             .btn { display: inline-flex; align-items: center; width: 60px; height: 24px; border: 0; padding: 0; }",
        );
        let root = doc.root;

        // 1. Default (left) mixed block with solo inline-flex button after block sibling -> x == padding_left (12)
        let left_solo = el(&mut doc, root, Tag::Div, "box");
        let _ = el(&mut doc, left_solo, Tag::Div, "blk");
        let btn_left_solo = text_el(&mut doc, left_solo, Tag::Button, "btn", "Go");

        // 2. Default (left) overflow: auto with solo inline-flex button -> x == 12
        let left_ov = el(&mut doc, root, Tag::Div, "box ov");
        let btn_left_ov = text_el(&mut doc, left_ov, Tag::Button, "btn", "Go");

        // 3. text-align: center mixed block -> x == 12 + (276 - 60) / 2 == 120
        let center_box = el(&mut doc, root, Tag::Div, "box center");
        let _ = el(&mut doc, center_box, Tag::Div, "blk");
        let btn_center = text_el(&mut doc, center_box, Tag::Button, "btn", "Go");

        // 4. text-align: right mixed block -> x == 300 - 12 - 60 == 228
        let right_box = el(&mut doc, root, Tag::Div, "box right");
        let _ = el(&mut doc, right_box, Tag::Div, "blk");
        let btn_right = text_el(&mut doc, right_box, Tag::Button, "btn", "Go");

        // 5. RTL default (start = physical right) with mixed inline run: first item at physical right
        let rtl_box = el(&mut doc, root, Tag::Div, "box rtl");
        let _ = el(&mut doc, rtl_box, Tag::Div, "blk");
        let rtl_s1 = text_el(&mut doc, rtl_box, Tag::Span, "", "AA"); // 16px
        let rtl_btn = text_el(&mut doc, rtl_box, Tag::Button, "btn", "Go"); // 60px

        // 6. RTL with explicit physical text-align: left -> aligns to physical left (x == 12)
        let rtl_left_box = el(&mut doc, root, Tag::Div, "box rtl-left");
        let _ = el(&mut doc, rtl_left_box, Tag::Div, "blk");
        let btn_rtl_left = text_el(&mut doc, rtl_left_box, Tag::Button, "btn", "Go");

        doc.commit(390.0, 844.0);

        let r_ls = rect_in(btn_left_solo, left_solo);
        assert!((r_ls[0] - 12.0).abs() < 0.5, "default left mixed block button must align at x=12, got {r_ls:?}");

        let r_lo = rect_in(btn_left_ov, left_ov);
        assert!((r_lo[0] - 12.0).abs() < 0.5, "default left overflow:auto button must align at x=12, got {r_lo:?}");

        let r_c = rect_in(btn_center, center_box);
        assert!((r_c[0] - 120.0).abs() < 0.5, "text-align:center button must center at x=120, got {r_c:?}");

        let r_r = rect_in(btn_right, right_box);
        assert!((r_r[0] - 228.0).abs() < 0.5, "text-align:right button must align right at x=228, got {r_r:?}");

        let r_rs1 = rect_in(rtl_s1, rtl_box);
        let r_rbtn = rect_in(rtl_btn, rtl_box);
        assert!(
            r_rs1[0] > r_rbtn[0] && (r_rs1[0] + r_rs1[2] - 288.0).abs() < 0.5,
            "RTL mixed inline run must start at physical right (288px) and flow right-to-left: s1={r_rs1:?} btn={r_rbtn:?}"
        );
        assert!((r_rs1[1] - r_rbtn[1]).abs() <= 4.0, "RTL inline run shares one row: s1={r_rs1:?} btn={r_rbtn:?}");

        let r_rl = rect_in(btn_rtl_left, rtl_left_box);
        assert!((r_rl[0] - 12.0).abs() < 0.5, "RTL + text-align:left button must align to physical left x=12, got {r_rl:?}");

        // Dynamic parent text-align change updates inline-flex button even though button keeps UA text-align: center
        doc.set_class_list(left_solo, "box center");
        doc.commit(390.0, 844.0);
        let r_ls_after = rect_in(btn_left_solo, left_solo);
        assert!((r_ls_after[0] - 120.0).abs() < 0.5, "dynamic parent text-align:center must move button to x=120, got {r_ls_after:?}");
    }
}

/// Dynamic mutations: inserting/removing a block sibling and toggling `overflow: auto` / `visible`
/// transition cleanly between `InlineRole::Paragraph` and mixed anonymous inline runs.
#[test]
fn dynamic_mutations_inserting_removing_block_and_toggling_overflow_auto() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .box { display: block; width: 300px; }
             .ov { overflow: auto; }
             .blk { display: block; height: 24px; }
             .btn { display: inline-flex; align-items: center; width: 50px; height: 24px; border: 0; padding: 0; }",
        );
        let root = doc.root;
        let bx = el(&mut doc, root, Tag::Div, "box");
        let s1 = text_el(&mut doc, bx, Tag::Span, "", "One");
        let s2 = text_el(&mut doc, bx, Tag::Button, "btn", "Two");

        // Start: pure inline paragraph -> s1 & s2 on same row at y=0
        doc.commit(390.0, 844.0);
        let r1 = rect_in(s1, bx);
        let r2 = rect_in(s2, bx);
        assert!(r2[0] > r1[0] && (r2[1] - r1[1]).abs() <= 4.0 && r2[1] < 4.0, "initial paragraph: {r1:?} {r2:?}");

        // Insert a block sibling before s1 -> transitions to mixed block with anonymous inline run below blk
        let blk = doc.create_node(Tag::Div);
        doc.set_class_list(blk, "blk");
        doc.insert_node(bx, blk, s1);
        doc.commit(390.0, 844.0);
        let r1_m = rect_in(s1, bx);
        let r2_m = rect_in(s2, bx);
        assert!(r1_m[1] >= 23.5 && r2_m[1] >= 23.5, "after inserting block, inline run drops below 24px block: {r1_m:?} {r2_m:?}");
        assert!(r2_m[0] > r1_m[0] && (r2_m[1] - r1_m[1]).abs() <= 4.0, "inline run stays horizontal: {r1_m:?} {r2_m:?}");

        // Toggle overflow: auto on the mixed block -> still horizontal below blk!
        doc.set_class_list(bx, "box ov");
        doc.commit(390.0, 844.0);
        let r1_ov = rect_in(s1, bx);
        let r2_ov = rect_in(s2, bx);
        assert!(r2_ov[0] > r1_ov[0] && (r2_ov[1] - r1_ov[1]).abs() <= 4.0 && r1_ov[1] >= 23.5, "mixed + overflow:auto: {r1_ov:?} {r2_ov:?}");

        // Remove the block sibling while overflow: auto is active -> back to pure overflow:auto paragraph at y=0!
        doc.remove_node(bx, blk);
        doc.commit(390.0, 844.0);
        let r1_p = rect_in(s1, bx);
        let r2_p = rect_in(s2, bx);
        assert!(r1_p[1] <= 4.5 && r2_p[1] <= 4.5 && r2_p[0] > r1_p[0], "after removing block under overflow:auto: {r1_p:?} {r2_p:?}");
    }
}

/// Regression (1): Mixed block container that is the parent of an open modal under
/// `set_modal_viewport` must keep anonymous inline-run `y` offsets intact when `commit()`
/// re-attaches the modal before `apply_tree()`.
#[test]
fn mixed_block_modal_parent_preserves_inline_run_offset_under_modal_viewport() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .box { display: block; width: 320px; padding: 8px; box-sizing: border-box; }
             .blk { display: block; height: 40px; }
             .btn { display: inline-flex; align-items: center; width: 60px; height: 24px; border: 0; padding: 0; }
             .full-modal { position: fixed; inset: 0; margin: 0; border: 0; padding: 0; width: 390px; height: 1200px; max-width: none; max-height: none; }",
        );
        let doc_ptr: *mut Doc = &mut *doc;
        let root = doc.root;
        let bx = el(&mut doc, root, Tag::Div, "box");
        let _blk = el(&mut doc, bx, Tag::Div, "blk");
        let s1 = text_el(&mut doc, bx, Tag::Span, "", "Alpha");
        let btn = text_el(&mut doc, bx, Tag::Button, "btn", "Beta");
        let dlg = el(&mut doc, bx, Tag::Dialog, "full-modal");

        bake_core::ffi::bake_doc_set_modal_viewport(doc_ptr, 390.0, 844.0, 0.0, 0.0, 0.0, 0.0);
        doc.show_modal(dlg);
        doc.commit(390.0, 700.0);

        let r_s1 = rect_in(s1, bx);
        let r_btn = rect_in(btn, bx);
        assert!(
            r_s1[1] >= 48.0 - 0.5 && r_btn[1] >= 48.0 - 0.5,
            "inline run inside modal parent must keep y>=48 (8px pad + 40px block), not teleport to y=0: s1={r_s1:?} btn={r_btn:?}"
        );
        assert!(
            r_btn[0] > r_s1[0] && (r_btn[1] - r_s1[1]).abs() <= 4.5,
            "inline run must stay horizontal: s1={r_s1:?} btn={r_btn:?}"
        );
        let mf = doc.node_rect(dlg);
        assert!(
            (mf.x - 0.0).abs() < 0.5
                && (mf.y - 0.0).abs() < 0.5
                && (mf.w - 390.0).abs() < 0.5
                && (mf.h - 1200.0).abs() < 0.5,
            "open modal must still lay out against modal viewport (390x1200), got {mf:?}"
        );
        let content_h_1 = doc.content_height();
        assert!(
            content_h_1 < 800.0,
            "commit #1 page content_height must not be polluted by detached 1200px modal: {content_h_1}"
        );

        // Second commit after mutating inline text must keep inline run at y>=48 AND must NOT
        // re-attach the detached 1200px modal into the page tree.
        doc.set_text(s1, "Gamma");
        doc.commit(390.0, 700.0);
        let r_s1_2 = rect_in(s1, bx);
        let r_btn_2 = rect_in(btn, bx);
        assert!(
            r_s1_2[1] >= 48.0 - 0.5 && r_btn_2[1] >= 48.0 - 0.5 && r_btn_2[0] > r_s1_2[0],
            "subsequent commit with open modal must keep inline run at y>=48: s1={r_s1_2:?} btn={r_btn_2:?}"
        );
        let content_h_2 = doc.content_height();
        assert!(
            content_h_2 < 800.0,
            "commit #2 page content_height must not be polluted by detached 1200px modal: {content_h_2}"
        );
    }
}

/// Regression (2): Removing a `Direct` block sibling and an omitted collapsible whitespace
/// sibling from a container with active `block_runs` cleans up cleanly with no stale ids.
#[test]
fn removing_direct_block_and_omitted_whitespace_siblings_from_active_block_runs() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .box { display: block; width: 300px; }
             .blk { display: block; height: 20px; }
             .btn { display: inline-flex; width: 50px; height: 20px; border: 0; padding: 0; }",
        );
        let root = doc.root;
        let bx = el(&mut doc, root, Tag::Div, "box");
        let b1 = el(&mut doc, bx, Tag::Div, "blk");
        let ws = text_run(&mut doc, bx, "   \n  ");
        let b2 = el(&mut doc, bx, Tag::Div, "blk");
        let s1 = text_el(&mut doc, bx, Tag::Span, "", "One");
        let s2 = text_el(&mut doc, bx, Tag::Button, "btn", "Two");

        doc.commit(390.0, 844.0);
        assert!((rect_in(b2, bx)[1] - 20.0).abs() < 0.5);
        assert!((rect_in(s1, bx)[1] - 40.0).abs() < 0.5);

        // Remove both the omitted whitespace sibling and the direct block sibling b1.
        doc.remove_node(bx, ws);
        doc.remove_node(bx, b1);
        doc.commit(390.0, 844.0);
        assert!((rect_in(b2, bx)[1] - 0.0).abs() < 0.5, "b2 shifts to y=0: {:?}", rect_in(b2, bx));
        let r_s1 = rect_in(s1, bx);
        let r_s2 = rect_in(s2, bx);
        assert!(
            (r_s1[1] - 20.0).abs() < 0.5 && r_s2[0] > r_s1[0] && (r_s2[1] - r_s1[1]).abs() < 2.0,
            "inline run shifts to y=20 and stays horizontal: s1={r_s1:?} s2={r_s2:?}"
        );

        // Remove remaining direct block b2 -> unwraps cleanly to pure paragraph at y=0.
        doc.remove_node(bx, b2);
        doc.commit(390.0, 844.0);
        let r_s1_end = rect_in(s1, bx);
        let r_s2_end = rect_in(s2, bx);
        assert!(
            r_s1_end[1] <= 0.5 && r_s2_end[0] > r_s1_end[0] && (r_s2_end[1] - r_s1_end[1]).abs() < 2.0,
            "after removing final block, inline siblings sit at y=0: s1={r_s1_end:?} s2={r_s2_end:?}"
        );
    }
}

/// Regression (3): Dynamically mutating a `#text` node between blocks from non-empty text to
/// collapsible whitespace zeroes out its `applied.frame` to `(0, 0, 0, 0)` (no stale frame).
#[test]
fn mutating_inter_block_text_to_whitespace_collapses_its_frame_to_zero() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .box { display: block; width: 300px; }
             .blk { display: block; height: 20px; }",
        );
        let root = doc.root;
        let bx = el(&mut doc, root, Tag::Div, "box");
        let b1 = el(&mut doc, bx, Tag::Div, "blk");
        let mid = text_run(&mut doc, bx, "Hello");
        let b2 = el(&mut doc, bx, Tag::Div, "blk");

        doc.commit(390.0, 844.0);
        let r_mid_1 = rect_in(mid, bx);
        let r_b2_1 = rect_in(b2, bx);
        assert!(r_mid_1[2] > 0.0 && r_mid_1[3] >= 19.5, "initial text has non-zero box: {r_mid_1:?}");
        assert!((r_b2_1[1] - 40.0).abs() < 0.5, "b2 below Hello: {r_b2_1:?}");

        // Mutate text to collapsible whitespace -> omitted, frame collapses to (0, 0, 0, 0) and b2 rises to y=20.
        doc.set_text(mid, "   ");
        doc.commit(390.0, 844.0);
        let r_mid_2 = rect_in(mid, bx);
        let r_b2_2 = rect_in(b2, bx);
        assert_eq!(r_mid_2, [0.0, 0.0, 0.0, 0.0], "omitted whitespace frame must collapse to zero");
        assert!(
            (r_b2_2[1] - (rect_in(b1, bx)[1] + 20.0)).abs() < 0.5,
            "b2 must close the gap when inter-block text becomes whitespace: {r_b2_2:?}"
        );

        // Mutate back to real text -> restored cleanly.
        doc.set_text(mid, "Back");
        doc.commit(390.0, 844.0);
        let r_mid_3 = rect_in(mid, bx);
        let r_b2_3 = rect_in(b2, bx);
        assert!(r_mid_3[2] > 0.0 && r_mid_3[3] >= 19.5 && (r_mid_3[1] - 20.0).abs() < 0.5, "restored text: {r_mid_3:?}");
        assert!((r_b2_3[1] - 40.0).abs() < 0.5, "b2 below restored text: {r_b2_3:?}");
    }
}

/// Regression (4): Dynamic RTL `text-align: start` <-> `left` propagates to descendants, and
/// parent `text-align` changes propagate through `display: contents` to an `inline-flex` `<button>`.
#[test]
fn dynamic_rtl_start_left_and_display_contents_propagate_parent_text_align() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .anc-rtl-start { direction: rtl; text-align: start; }
             .anc-rtl-left { direction: rtl; text-align: left; }
             .inner-blk { display: block; width: 240px; }
             .blk { display: block; height: 16px; }
             .parent-left { display: block; width: 300px; text-align: left; }
             .parent-center { display: block; width: 300px; text-align: center; }
             .parent-right { display: block; width: 300px; text-align: right; }
             .contents { display: contents; }
             .btn { display: inline-flex; width: 60px; height: 24px; border: 0; padding: 0; }",
        );
        let root = doc.root;

        // 4a: Ancestor toggles RTL `text-align: start` <-> `left` -> inherited by nested block child.
        let anc = el(&mut doc, root, Tag::Div, "anc-rtl-start");
        let inner = el(&mut doc, anc, Tag::Div, "inner-blk");
        let _b1 = el(&mut doc, inner, Tag::Div, "blk");
        let rtl_btn = text_el(&mut doc, inner, Tag::Button, "btn", "Go");

        // 4b: Parent toggles `text-align` with a `display: contents` wrapper around `<button>`.
        let parent = el(&mut doc, root, Tag::Div, "parent-left");
        let _b2 = el(&mut doc, parent, Tag::Div, "blk");
        let wrap = el(&mut doc, parent, Tag::Div, "contents");
        let contents_btn = text_el(&mut doc, wrap, Tag::Button, "btn", "Go");

        doc.commit(390.0, 844.0);
        assert!(
            (rect_in(rtl_btn, inner)[0] - 180.0).abs() < 0.5,
            "RTL start aligns right (240 - 60 = 180): {:?}",
            rect_in(rtl_btn, inner)
        );
        assert!(
            (rect_in(contents_btn, parent)[0] - 0.0).abs() < 0.5,
            "initial parent-left through display:contents aligns left (0): {:?}",
            rect_in(contents_btn, parent)
        );

        // Toggle RTL ancestor `start` -> `left` (same numeric code 0, different CssTextAlign!)
        doc.set_class_list(anc, "anc-rtl-left");
        // Toggle parent `left` -> `center` through `display: contents`
        doc.set_class_list(parent, "parent-center");
        doc.commit(390.0, 844.0);
        assert!(
            (rect_in(rtl_btn, inner)[0] - 0.0).abs() < 0.5,
            "dynamic RTL start -> left must propagate to nested block button (x=0): {:?}",
            rect_in(rtl_btn, inner)
        );
        assert!(
            (rect_in(contents_btn, parent)[0] - 120.0).abs() < 0.5,
            "dynamic parent-center must propagate through display:contents to button (x=120): {:?}",
            rect_in(contents_btn, parent)
        );

        // Toggle RTL back to `start` and parent to `right`
        doc.set_class_list(anc, "anc-rtl-start");
        doc.set_class_list(parent, "parent-right");
        doc.commit(390.0, 844.0);
        assert!(
            (rect_in(rtl_btn, inner)[0] - 180.0).abs() < 0.5,
            "dynamic RTL left -> start restores right alignment (x=180): {:?}",
            rect_in(rtl_btn, inner)
        );
        assert!(
            (rect_in(contents_btn, parent)[0] - 240.0).abs() < 0.5,
            "dynamic parent-right through display:contents aligns right (x=240): {:?}",
            rect_in(contents_btn, parent)
        );
    }
}

/// Regression: `display: contents` inside a `display: flex` (row) parent must preserve horizontal
/// flex-row layout (and gap) instead of stacking children vertically like a block box.
#[test]
fn display_contents_inside_flex_row_parent_lays_out_children_horizontally() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .flex-row { display: flex; flex-direction: row; gap: 8px; width: 300px; }
             .contents { display: contents; }
             .item { width: 40px; height: 20px; }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::Div, "flex-row");
        let wrap = el(&mut doc, row, Tag::Div, "contents");
        let a = el(&mut doc, wrap, Tag::Div, "item");
        let b = el(&mut doc, wrap, Tag::Div, "item");

        doc.commit(390.0, 844.0);
        let ra = rect_in(a, row);
        let rb = rect_in(b, row);
        assert!(
            (ra[0] - 0.0).abs() < 0.5 && (rb[0] - 48.0).abs() < 0.5,
            "display:contents children inside flex row (gap: 8px) must sit side-by-side at x=0 and x=48: a={ra:?} b={rb:?}"
        );
        assert!(
            (ra[1] - rb[1]).abs() < 0.5,
            "display:contents children inside flex row must share the same y: a={ra:?} b={rb:?}"
        );
    }
}
