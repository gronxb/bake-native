//! For every scripted or seeded workload, the C ABI must preserve the direct host's
//! calls, retained views, counters and returned measurements (NativeHostConfig).
//! The direct mock is the reference for dispatch, not for platform rendering.
//! Boundary workloads additionally compare float bits, including NaN payloads.

mod boundaries;

use crate::config::NativeHostConfig;
use crate::mock::MockHostConfig;
use crate::types::{
    ControlKind, ControlPatch, CustomPayload, FocusChange, GradientSpec, HostNodeKind, HttpReq, ListConfig,
    ModuleCall, NodeId, ResolvedA11y, ResolvedImage, ResolvedTextRun, ResolvedTextRuns,
    ResolvedVisual, ShadowSpec, Size, StickyConstraint, TextMeasureReq, Transform2D,
};

struct XorShift64(u64);

impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 {
            0x9e37_79b9_7f4a_7c15
        } else {
            seed
        })
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn next_u32(&mut self) -> u32 {
        self.next_u64() as u32
    }

    fn next_usize(&mut self, bound: usize) -> usize {
        (self.next_u64() as usize) % bound
    }

    fn next_f32(&mut self, min: f32, max: f32) -> f32 {
        let frac = ((self.next_u32() >> 8) as f32) / ((1u32 << 24) as f32);
        min + (max - min) * frac
    }

    fn next_bool(&mut self) -> bool {
        (self.next_u64() & 1) != 0
    }
}

fn run_scripted_sequence<H: NativeHostConfig>(
    host: &mut H,
    root: H::View,
) -> (Vec<H::View>, Vec<Size>) {
    let mut views = vec![root];
    let mut measured = Vec::new();

    for raw in 0..HostNodeKind::COUNT {
        let kind = HostNodeKind::from_u8(raw as u8).expect("valid kind");
        let v = host.create_view(kind, (raw as u32) * 7);
        host.insert_child(root, v, raw as u32);
        views.push(v);
    }

    let primary = views[1];
    host.set_frame(primary, 12.5, 24.0, 320.0, 180.0);

    let visual = ResolvedVisual {
        bg_argb: 0xff1e_293b,
        radius: [8.0, 12.0, 16.0, 4.0],
        border_curve: 1,
        border_width: 2.0,
        border_widths: [1.0, 2.0, 1.5, 0.5],
        border_argb: 0xff38_bdf8,
        border_colors: [0xff38_bdf8, 0xff81_8cf8, 0xffc0_84fc, 0xfff4_72b6],
        border_style: 2,
        opacity: 0.92,
        shadow: ShadowSpec {
            color_argb: 0x6600_0000,
            offset_x: 0.0,
            offset_y: 4.0,
            radius: 10.0,
            opacity: 0.4,
            elevation: 6.0,
        },
        gradient: GradientSpec {
            angle_deg: 135.0,
            stop_count: 2,
            colors: [0xff0f_172a, 0xff33_4155, 0, 0],
            stops: [0.0, 1.0, 0.0, 0.0],
        },
        overflow_clip: true,
        z_index: 5,
        filter_blur: 1.5,
        backdrop_blur: 8.0,
        background_clip: 1,
    };
    host.set_visual(primary, &visual);

    let tr = Transform2D::compose(10.0, -5.0, 1.25, 0.9, 0.25, 0.05, 0.0);
    host.set_transform(primary, &tr, 50.0, 50.0);
    host.set_transform_direct(primary, &Transform2D::IDENTITY, 0.0, 100.0);
    host.set_opacity_direct(primary, 0.5);

    let (text_a, text_b, family) = ("Hello BakeNative", " — World!", "Inter");
    let runs_buf = [
        ResolvedTextRun::from_str(text_a, family, 0xffff_ffff, 16.0, 600, 0, 1, 0.25, 22.0),
        ResolvedTextRun::from_str(text_b, family, 0xff38_bdf8, 14.0, 400, 1, 0, 0.0, 20.0),
    ];
    let runs = ResolvedTextRuns::from_slice(&runs_buf, 2, 1, 1, 0, 0, [2.0, 4.0, 2.0, 4.0]);
    host.set_text(views[2], &runs);
    assert!(host.set_text_insets(views[2], [2.5, 4.25, 1.5, -0.25], false));
    host.set_text(views[2], &ResolvedTextRuns::default());

    let img_src = "https://cdn.example.invalid/hero.png";
    let img = ResolvedImage::from_str(img_src, 2, 0.5, 0.0, 0.25, 4.0, [1.0; 4]);
    host.set_image(views[3], &img);

    let (val, ph) = ("search query", "Type here...");
    let patch = ControlPatch {
        kind: ControlKind::TextInput,
        value_ptr: val.as_ptr(),
        value_len: val.len(),
        placeholder_ptr: ph.as_ptr(),
        placeholder_len: ph.len(),
        placeholder_argb: 0xff94_a3b8,
        multiline: 1,
        numeric_value: 42.5,
        min: 0.0,
        max: 100.0,
        step: 0.5,
        ..ControlPatch::default()
    };
    host.set_control(views[6], &patch);

    let svg_src = "<svg viewBox=\"0 0 10 10\"/>";
    let floats = [1.0f32, 2.5, 4.25, -3.0];
    let custom = CustomPayload {
        custom_type_id: 99,
        utf8_ptr: svg_src.as_ptr(),
        utf8_len: svg_src.len(),
        floats_ptr: floats.as_ptr(),
        floats_len: floats.len(),
        accent_argb: 0xff22_c55e,
    };
    host.set_custom(views[11], &custom);

    let sticky = StickyConstraint {
        edge_mask: 1,
        inset_top: 12.0,
        flow_y: 80.0,
        flow_w: 320.0,
        flow_h: 44.0,
        limit_w: 320.0,
        limit_h: 600.0,
        ..StickyConstraint::default()
    };
    host.set_sticky(primary, Some(&sticky));
    host.set_sticky(primary, None);

    host.set_scroll_to(views[4], 0.0, 240.0, true);
    host.set_scroll_to(views[4], 10.0, 0.0, false);
    host.set_scroll_range(views[4], 12.5, 480.25);

    let list_cfg = ListConfig {
        item_count: 1_000,
        item_height: 56.0,
        horizontal: 0,
        flags: 0x3,
        column_gap: 8.0,
        row_gap: 12.0,
    };
    host.set_list_config(views[5], &list_cfg);
    host.list_scroll_to(views[5], 560.0, true);
    for scroller in [views[4], views[5]] {
        host.set_refresh_color(scroller, 0xffdc_2626);
        host.set_on_refresh(scroller, true);
        host.set_refreshing(scroller, true);
        host.set_refreshing(scroller, false);
        host.set_on_refresh(scroller, false);
    }
    host.set_handlers(primary, NodeId::from_bits(42), 0b1011_0101);

    let (label, a11y_val, test_id, hint) =
        ("Submit", "Ready", "submit-btn", "Double tap to submit");
    let a11y = ResolvedA11y {
        role: 3,
        heading_level: 2,
        flags: 0x15,
        label_ptr: label.as_ptr(),
        label_len: label.len(),
        value_ptr: a11y_val.as_ptr(),
        value_len: a11y_val.len(),
        test_id_ptr: test_id.as_ptr(),
        test_id_len: test_id.len(),
        hint_ptr: hint.as_ptr(),
        hint_len: hint.len(),
    };
    host.set_a11y(primary, &a11y);
    host.set_focus(views[6], FocusChange::Focus);
    host.set_focus(views[6], FocusChange::ShowKeyboard);
    host.set_focus(views[6], FocusChange::FocusWithoutKeyboard);
    host.set_focus(views[6], FocusChange::Blur);

    let measure_req = TextMeasureReq {
        text_ptr: text_a.as_ptr(),
        text_len: text_a.len(),
        font_family_ptr: family.as_ptr(),
        font_family_len: family.len(),
        font_size: 16.0,
        weight: 700,
        italic: 1,
        max_lines: 3,
        max_width: 120.0,
        letter_spacing: 0.5,
        line_height: 22.0,
    };
    measured.push(host.measure_text(&measure_req));
    host.request_frame();

    let (method, url, headers, body) = (
        "POST",
        "https://api.example.invalid/v1/items",
        "{\"content-type\":\"application/json\"}",
        b"{\"ok\":true}",
    );
    let http = HttpReq {
        request_id: 77,
        method_ptr: method.as_ptr(),
        method_len: method.len(),
        url_ptr: url.as_ptr(),
        url_len: url.len(),
        headers_json_ptr: headers.as_ptr(),
        headers_json_len: headers.len(),
        body_ptr: body.as_ptr(),
        body_len: body.len(),
        timeout_ms: 5_000,
        allow_http: 1,
    };
    host.start_http(&http);

    let (module, mod_method, args) = ("Haptics", "impact", "[\"light\"]");
    let call = ModuleCall {
        call_id: 88,
        module_ptr: module.as_ptr(),
        module_len: module.len(),
        method_ptr: mod_method.as_ptr(),
        method_len: mod_method.len(),
        args_json_ptr: args.as_ptr(),
        args_json_len: args.len(),
    };
    host.invoke_module(&call);

    host.remove_child(root, views[14]);
    host.release_view(views[14]);
    views.pop();
    host.on_commit_end();

    (views, measured)
}

fn run_prng_step<H: NativeHostConfig>(
    host: &mut H,
    live: &mut Vec<H::View>,
    measured: &mut Vec<Size>,
    rng: &mut XorShift64,
    step: usize,
) {
    const WORDS: [&str; 5] = ["alpha", "beta-gamma", "", "BakeNative", "unicode-★-ok"];
    const FAMILIES: [&str; 4] = ["System", "Inter", "JetBrains Mono", ""];
    const URLS: [&str; 3] = ["https://a.test/1.png", "asset://icon.webp", ""];

    let op = rng.next_usize(25);
    let view = live[rng.next_usize(live.len())];
    match op {
        0 => {
            let kind = HostNodeKind::from_u8((rng.next_u32() as usize % HostNodeKind::COUNT) as u8)
                .expect("valid kind");
            live.push(host.create_view(kind, rng.next_u32() % 16));
        }
        1 if live.len() > 2 => {
            let idx = 1 + rng.next_usize(live.len() - 1);
            let v = live.swap_remove(idx);
            host.release_view(v);
        }
        2 if live.len() > 1 => {
            let parent = live[rng.next_usize(live.len())];
            let child = live[1 + rng.next_usize(live.len() - 1)];
            if parent != child {
                host.insert_child(parent, child, rng.next_u32() % 8);
            }
        }
        3 if live.len() > 1 => {
            let parent = live[rng.next_usize(live.len())];
            let child = live[1 + rng.next_usize(live.len() - 1)];
            host.remove_child(parent, child);
        }
        4 => host.set_frame(
            view,
            rng.next_f32(-20.0, 400.0),
            rng.next_f32(-20.0, 800.0),
            rng.next_f32(0.0, 500.0),
            rng.next_f32(0.0, 500.0),
        ),
        5 => {
            let visual = ResolvedVisual {
                bg_argb: rng.next_u32(),
                radius: [rng.next_f32(0.0, 24.0); 4],
                border_curve: (rng.next_u32() % 2) as u8,
                border_width: rng.next_f32(0.0, 4.0),
                border_widths: [1.0; 4],
                border_argb: rng.next_u32(),
                border_colors: [rng.next_u32(); 4],
                border_style: (rng.next_u32() % 4) as u8,
                opacity: rng.next_f32(0.0, 1.0),
                overflow_clip: rng.next_bool(),
                z_index: (rng.next_u32() % 20) as i32 - 10,
                filter_blur: rng.next_f32(0.0, 12.0),
                backdrop_blur: rng.next_f32(0.0, 12.0),
                background_clip: (rng.next_u32() % 2) as u8,
                ..ResolvedVisual::default()
            };
            host.set_visual(view, &visual);
        }
        6 => {
            let t = Transform2D::compose(
                rng.next_f32(-50.0, 50.0),
                rng.next_f32(-50.0, 50.0),
                rng.next_f32(0.5, 2.0),
                rng.next_f32(0.5, 2.0),
                rng.next_f32(-3.0, 3.0),
                0.0,
                0.0,
            );
            host.set_transform(view, &t, rng.next_f32(0.0, 100.0), rng.next_f32(0.0, 100.0));
        }
        7 => {
            let s = WORDS[rng.next_usize(WORDS.len())];
            let fam = FAMILIES[rng.next_usize(FAMILIES.len())];
            let r = [ResolvedTextRun::from_str(
                s,
                fam,
                rng.next_u32(),
                rng.next_f32(10.0, 32.0),
                (100 * (1 + (rng.next_u32() % 9))) as u16,
                u8::from(rng.next_bool()),
                (rng.next_u32() % 4) as u8,
                rng.next_f32(-1.0, 3.0),
                rng.next_f32(0.0, 40.0),
            )
            .with_synthesis((rng.next_u32() % 4) as u8)];
            let runs = ResolvedTextRuns::from_slice(
                &r,
                (rng.next_u32() % 5) as u8,
                (rng.next_u32() % 4) as u8,
                (rng.next_u32() % 3) as u8,
                (rng.next_u32() % 2) as u8,
                (rng.next_u32() % 4) as u8,
                [0.0, 2.0, 0.0, 2.0],
            )
            .with_unbroken(rng.next_bool());
            host.set_text(view, &runs);
        }
        8 => {
            let src = URLS[rng.next_usize(URLS.len())];
            let img = ResolvedImage::from_str(
                src,
                (rng.next_u32() % 5) as u8,
                rng.next_f32(0.0, 1.0),
                rng.next_f32(-10.0, 10.0),
                rng.next_f32(0.0, 1.0),
                rng.next_f32(-10.0, 10.0),
                [0.0; 4],
            );
            host.set_image(view, &img);
        }
        9 => {
            let kind = ControlKind::from_u8((rng.next_u32() % 6) as u8).expect("valid kind");
            let v_str = WORDS[rng.next_usize(WORDS.len())];
            let p_str = WORDS[rng.next_usize(WORDS.len())];
            let patch = ControlPatch {
                kind,
                value_ptr: v_str.as_ptr(),
                value_len: v_str.len(),
                placeholder_ptr: p_str.as_ptr(),
                placeholder_len: p_str.len(),
                placeholder_argb: rng.next_u32(),
                checked: u8::from(rng.next_bool()),
                disabled: u8::from(rng.next_bool()),
                read_only: u8::from(rng.next_bool()),
                secure: u8::from(rng.next_bool()),
                multiline: u8::from(rng.next_bool()),
                numeric_value: f64::from(rng.next_f32(0.0, 100.0)),
                min: 0.0,
                max: 100.0,
                step: 1.0,
            };
            host.set_control(view, &patch);
        }
        10 => {
            let u = WORDS[rng.next_usize(WORDS.len())];
            let f = [rng.next_f32(-5.0, 5.0), rng.next_f32(-5.0, 5.0)];
            let payload = CustomPayload {
                custom_type_id: rng.next_u32() % 32,
                utf8_ptr: u.as_ptr(),
                utf8_len: u.len(),
                floats_ptr: f.as_ptr(),
                floats_len: if rng.next_bool() { f.len() } else { 0 },
                accent_argb: rng.next_u32(),
            };
            host.set_custom(view, &payload);
        }
        11 => {
            if rng.next_bool() {
                let s = StickyConstraint {
                    edge_mask: 1 << (rng.next_u32() % 5),
                    inset_top: rng.next_f32(0.0, 40.0),
                    flow_y: rng.next_f32(0.0, 200.0),
                    flow_h: 40.0,
                    limit_h: 600.0,
                    ..StickyConstraint::default()
                };
                host.set_sticky(view, Some(&s));
            } else {
                host.set_sticky(view, None);
            }
        }
        12 => host.set_scroll_to(
            view,
            rng.next_f32(0.0, 500.0),
            rng.next_f32(0.0, 2000.0),
            rng.next_bool(),
        ),
        13 => {
            let t = Transform2D::compose(rng.next_f32(-100.0, 100.0), 0.0, 1.0, 1.0, 0.0, 0.0, 0.0);
            host.set_transform_direct(view, &t, 50.0, 50.0);
        }
        14 => host.set_opacity_direct(view, rng.next_f32(0.0, 1.0)),
        15 => {
            let cfg = ListConfig {
                item_count: rng.next_u32() % 5000,
                item_height: rng.next_f32(24.0, 96.0),
                horizontal: u8::from(rng.next_bool()),
                flags: rng.next_u32() & 0xff,
                column_gap: rng.next_f32(0.0, 24.0),
                row_gap: rng.next_f32(0.0, 24.0),
            };
            host.set_list_config(view, &cfg);
        }
        16 => host.list_scroll_to(view, rng.next_f32(0.0, 3000.0), rng.next_bool()),
        17 => host.set_handlers(view, NodeId::from_bits(step as u64 + 1), rng.next_u32()),
        18 => {
            let lbl = WORDS[rng.next_usize(WORDS.len())];
            let tid = WORDS[rng.next_usize(WORDS.len())];
            let a11y = ResolvedA11y {
                role: (rng.next_u32() % 16) as u8,
                heading_level: (rng.next_u32() % 7) as u8,
                flags: rng.next_u32(),
                label_ptr: lbl.as_ptr(),
                label_len: lbl.len(),
                test_id_ptr: tid.as_ptr(),
                test_id_len: tid.len(),
                ..ResolvedA11y::default()
            };
            host.set_a11y(view, &a11y);
        }
        19 => host.set_focus(view, FocusChange::from_u8(rng.next_usize(4) as u8)),
        20 => host.on_commit_end(),
        21 => {
            let text = WORDS[rng.next_usize(WORDS.len())];
            let fam = FAMILIES[rng.next_usize(FAMILIES.len())];
            let req = TextMeasureReq {
                text_ptr: text.as_ptr(),
                text_len: text.len(),
                font_family_ptr: fam.as_ptr(),
                font_family_len: fam.len(),
                font_size: rng.next_f32(10.0, 28.0),
                weight: if rng.next_bool() { 700 } else { 400 },
                italic: u8::from(rng.next_bool()),
                max_lines: (rng.next_u32() % 4) as u8,
                max_width: if rng.next_bool() {
                    rng.next_f32(40.0, 320.0)
                } else {
                    f32::INFINITY
                },
                letter_spacing: rng.next_f32(0.0, 2.0),
                line_height: rng.next_f32(0.0, 36.0),
            };
            measured.push(host.measure_text(&req));
        }
        22 => host.request_frame(),
        23 => {
            let m = if rng.next_bool() { "GET" } else { "POST" };
            let u = URLS[rng.next_usize(URLS.len())];
            let req = HttpReq {
                request_id: step as u64,
                method_ptr: m.as_ptr(),
                method_len: m.len(),
                url_ptr: u.as_ptr(),
                url_len: u.len(),
                headers_json_ptr: "{}".as_ptr(),
                headers_json_len: 2,
                body_ptr: std::ptr::null(),
                body_len: 0,
                timeout_ms: 1000 + (rng.next_u32() % 5000),
                allow_http: u8::from(rng.next_bool()),
            };
            host.start_http(&req);
        }
        _ => {
            let mod_name = WORDS[rng.next_usize(WORDS.len())];
            let call = ModuleCall {
                call_id: step as u64,
                module_ptr: mod_name.as_ptr(),
                module_len: mod_name.len(),
                method_ptr: "run".as_ptr(),
                method_len: 3,
                args_json_ptr: "[]".as_ptr(),
                args_json_len: 2,
            };
            host.invoke_module(&call);
        }
    }
}

fn run_prng_workload<H: NativeHostConfig>(
    host: &mut H,
    root: H::View,
    seed: u64,
    steps: usize,
) -> Vec<Size> {
    let (mut live, mut measured) = run_scripted_sequence(host, root);
    let mut rng = XorShift64::new(seed);
    for step in 0..steps {
        run_prng_step(host, &mut live, &mut measured, &mut rng, step);
    }
    measured
}

#[test]
fn zero_hop_vtable_equivalence_oracle() {
    for &seed in &[1u64, 42, 0xba4e_2026] {
        let mut direct_host = MockHostConfig::new();
        let direct_root = direct_host.root_view();
        let direct_sizes = run_prng_workload(&mut direct_host, direct_root, seed, 400);

        let mut vtable_host = MockHostConfig::new();
        let vtable_root = std::ptr::without_provenance_mut(vtable_host.root_view().0);
        let vtable_sizes =
            vtable_host.with_c_vtable(|vt| run_prng_workload(vt, vtable_root, seed, 400));

        let mut raw_host = MockHostConfig::new();
        // SAFETY: the temporary table is the only access to raw_host until the workload returns.
        let mut raw = unsafe { raw_host.as_c_vtable() };
        let raw_sizes = run_prng_workload(&mut raw, vtable_root, seed, 400);
        assert_eq!(direct_sizes, raw_sizes, "raw measurements for seed {seed}");
        assert_eq!(direct_host, raw_host, "raw dispatch for seed {seed}");

        assert_eq!(
            direct_sizes, vtable_sizes,
            "measure_text mismatch for seed {seed}"
        );
        assert_eq!(
            direct_host.calls, vtable_host.calls,
            "call log mismatch for seed {seed}"
        );
        assert_eq!(
            direct_host.views, vtable_host.views,
            "view state mismatch for seed {seed}"
        );
        assert_eq!(direct_host.views_created, vtable_host.views_created);
        assert_eq!(direct_host.views_released, vtable_host.views_released);
        assert_eq!(direct_host.commit_ends, vtable_host.commit_ends);
        assert_eq!(direct_host.frame_requests, vtable_host.frame_requests);
        assert_eq!(direct_host.direct_gpu_calls, vtable_host.direct_gpu_calls);
        // Neither is one of `calls`.
        assert_eq!((direct_host.refresh_calls.len(), direct_host.refresh_colors.len()), (8, 2));
        assert_eq!(direct_host, vtable_host);
        assert!(!direct_host.calls.is_empty());
        assert!(direct_host.direct_gpu_calls >= 2);
    }
}

/// A table with one of the three calls missing, or two in each other's place, must not pass as the direct host.
#[test]
fn a_wrong_refresh_call_in_the_table_is_seen() {
    let run = |spoil: fn(&mut crate::c_vtable::CHostVTable)| {
        let mut host = MockHostConfig::new();
        let root = std::ptr::without_provenance_mut(host.root_view().0);
        host.with_c_vtable(|table| {
            spoil(table);
            run_scripted_sequence(table, root)
        });
        host
    };
    let mut direct = MockHostConfig::new();
    let root = direct.root_view();
    run_scripted_sequence(&mut direct, root);
    assert_eq!(direct, run(|_| {}), "SETUP: the right table");
    assert_ne!(direct, run(|table| table.set_refresh_color = None));
    assert_ne!(direct, run(|table| table.set_on_refresh = None));
    assert_ne!(direct, run(|table| table.set_refreshing = None));
    assert_ne!(direct, run(|table| std::mem::swap(&mut table.set_on_refresh, &mut table.set_refreshing)));
}
