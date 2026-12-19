use super::*;
use super::computed_style::format_num;

fn format_argb_hex(argb: u32) -> String {
    let a = (argb >> 24) & 0xFF;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    format!("#{r:02x}{g:02x}{b:02x}{a:02x}")
}

fn layout_dump_tag_and_role(node: &Node) -> (&'static str, &'static str) {
    match node.kind {
        Tag::View | Tag::Pressable | Tag::ScrollView | Tag::SafeAreaView => ("bake-container", "box"),
        // A List is a plain <div> on the web (packages/react/src/list.js), not a View's div.bake-view.
        Tag::List => ("div", "box"),
        Tag::Text => ("bake-text", "text"),
        Tag::Image => ("img", "image"),
        Tag::Img => ("img", "image"),
        Tag::Svg => ("svg", "svg"),
        Tag::Video => ("video", "nativeView"),
        Tag::Canvas => ("canvas", "nativeView"),
        Tag::TextInput => ("input", "input"),
        Tag::Textarea => ("textarea", "input"),
        Tag::Input => {
            let ty = node.get_attr("type").unwrap_or("text");
            if matches!(
                ty,
                "checkbox" | "radio" | "range" | "switch" | "toggle" | "date" | "time" | "datetime-local" | "color"
            ) {
                ("input", "control")
            } else {
                ("input", "input")
            }
        }
        Tag::Switch => ("input", "control"),
        Tag::ActivityIndicator | Tag::Select | Tag::Progress | Tag::Meter => {
            (
                crate::tags::TAG_NAMES_C[node.kind as usize]
                    .to_str()
                    .unwrap_or("div"),
                "control",
            )
        }
        Tag::Button => ("button", "styledButton"),
        Tag::NativeHeader => ("bake-header", "header"),
        Tag::NativeTabBar => ("bake-tabbar", "header"),
        Tag::SwiftUi => ("swiftui-host", "swiftUI"),
        Tag::Modal | Tag::Dialog => ("dialog", "sheet"),
        Tag::Custom => ("bake-custom", "nativeView"),
        Tag::Chart => ("bake-chart", "nativeView"),
        Tag::Portal => ("div", "box"),
        other => {
            let has_element_child = node.children.iter().any(|&c| {
                !c.is_null() && unsafe { !(*c).removed && !(*c).is_generated() && !is_text_run(&*c) }
            });
            let has_text_run = node.children.iter().any(|&c| {
                !c.is_null()
                    && unsafe {
                        !(*c).removed
                            && !(*c).is_generated()
                            && is_text_run(&*c)
                            && (*c).text.as_deref().is_some_and(|s| !s.is_empty())
                    }
            });
            let role = if !has_element_child && (node.text.is_some() || has_text_run) {
                "text"
            } else {
                "box"
            };
            (
                crate::tags::TAG_NAMES_C[other as usize]
                    .to_str()
                    .unwrap_or("div"),
                role,
            )
        }
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Deterministic parity5 layout dump JSON matching `tests/e2e/parity5/compare.mjs`.
    /// How many lines `n`'s own text takes at border-box width `w`: the host's text measure at the
    /// content-box width, in units of one line of the same font (not the box height, which
    /// padding, a fixed height or centering make taller than its text).
    unsafe fn text_line_count(&self, n: &Node, raw: &str, w: f32, h_box: f32) -> Option<u32> {
        if raw.is_empty() {
            return None;
        }
        let transformed = apply_text_transform(raw, n.computed.inherited.text_transform);
        let text = flex_trimmed_text(n, transformed.as_ref());
        if text.is_empty() {
            return None;
        }
        let insets = self.layout.content_insets(n.layout_id);
        let content_w = w - insets[1] - insets[3];
        let content_h = h_box - insets[0] - insets[2];
        let max_lines = if n.computed.inherited.white_space == 1 { 1 } else { n.computed.number_of_lines };
        let fs = n.computed.inherited.font_size;
        let weight = n.computed.inherited.font_weight;
        let italic = n.computed.inherited.font_style != 0;
        let families = super::text_measure::node_font_families(n);
        let one = self
            .host.callbacks()
            .query_node_font_metrics(self.styled_font_metrics, n)
            .map(|m| m.normal_line_height)
            .unwrap_or_else(|| self.measure_text_readonly("Ag", fs, weight, 1, f32::INFINITY).1);
        if one <= 0.0 || content_w <= 0.0 {
            return None;
        }
        // Match Chromium `lines()` in web.ts: when vertical overflow clips the box and even the
        // first line's midpoint lies at or below `box.bottom` (e.g. `.sr-only` 1x1px), 0 lines draw.
        if n.computed.overflow_y != 0 && content_h <= one * 0.5 {
            return Some(0);
        }
        let ws = n.computed.inherited.white_space;
        let (text, trailing_breaks) = super::text_breaks::strip_trailing_hard_breaks_for_ws(text, ws);
        if text.is_empty() && trailing_breaks > 0 {
            let lines = if max_lines > 0 {
                trailing_breaks.min(max_lines as usize)
            } else {
                trailing_breaks
            };
            return Some(lines as u32);
        }
        let letter_spacing = n.computed.inherited.letter_spacing;
        let extra_w = if letter_spacing.abs() > 0.001 {
            (text.chars().count() as f32) * letter_spacing
        } else {
            0.0
        };
        let eff_max_w = if ws == 1 {
            f32::INFINITY
        } else if extra_w < 0.0 {
            content_w - extra_w
        } else {
            content_w
        };
        let fvn = crate::text_extras::inherited_font_variant_numeric(n as *const Node);
        let measure_with = |s: &str, mw: f32| -> (f32, f32) {
            if let Some(sm) = self.styled_measure {
                if !families.is_empty() || fvn != 0 || n.computed.inherited.word_break != 0 {
                    if let Some(pair) = sm(
                        self.host.callbacks().ctx,
                        families,
                        s,
                        fs,
                        weight,
                        italic,
                        max_lines,
                        mw,
                        n.computed.inherited.word_break,
                        fvn,
                    ) {
                        return pair;
                    }
                }
            }
            self.measure_text_readonly(s, fs, weight, max_lines, mw)
        };
        let (out_w, mut h) = measure_with(text, eff_max_w);
        if eff_max_w.is_finite() && extra_w > 0.0 && out_w > 0.0 && out_w + extra_w > eff_max_w {
            let scaled_w = (eff_max_w * (out_w / (out_w + extra_w))).max(1.0);
            let (_, wrap_h) = measure_with(text, scaled_w);
            h = wrap_h.max(h);
        }
        let mut lines = (h / one).round().max(1.0) as u32;
        if trailing_breaks > 1 {
            lines = lines.saturating_add((trailing_breaks - 1) as u32);
            if max_lines > 0 {
                lines = lines.min(u32::from(max_lines));
            }
        }
        Some(lines)
    }

    pub unsafe fn layout_dump_json(&self) -> String {
        use std::fmt::Write;
        let mut out = String::with_capacity(4096);
        let (vp_w, vp_h) = self.layout_state.measured_size(self.viewport_w, self.viewport_h);
        let mut doc_w = vp_w;
        let mut doc_h = vp_h;
        let mut nodes_buf = String::with_capacity(4096);
        let mut first = true;

        unsafe fn walk(
            doc: &Doc<impl NativeHostConfig>,
            children: &[*mut Node],
            origin: (f32, f32),
            accumulated_scroll: (f32, f32),
            path: &str,
            emit_anon_text: bool,
            ancestor_transformed: bool,
            // The ancestors' transforms, mapping untransformed page coordinates to where they paint.
            acc: Transform2D,
            doc_w: &mut f32,
            doc_h: &mut f32,
            first: &mut bool,
            out: &mut String,
        ) {
            let mut idx = 0usize;
            let mut anon_idx = 0usize;
            for &ptr in children {
                if ptr.is_null() {
                    continue;
                }
                let n = &*ptr;
                if n.removed || n.is_generated() {
                    continue;
                }
                let anon_text = is_text_run(n);
                // A text run (a string child, `data-bake-text`) is a DOM text node on the web: no
                // element index of its own. Inside a container with element children (e.g. a flex
                // or grid item with mixed text + child spans), emit it as `{path}/#{anon_idx}` so
                // parity5 textAA matches `ownText` without shifting element sibling indices.
                let p = if anon_text {
                    if !emit_anon_text
                        || n.computed.display == DISPLAY_NONE
                        || n.text.as_deref().unwrap_or("").trim().is_empty()
                    {
                        continue;
                    }
                    let ap = if path.is_empty() {
                        format!("#{anon_idx}")
                    } else {
                        format!("{path}/#{anon_idx}")
                    };
                    anon_idx += 1;
                    ap
                } else {
                    let ep = if path.is_empty() {
                        format!("{idx}")
                    } else {
                        format!("{path}/{idx}")
                    };
                    idx += 1;
                    ep
                };

                if n.computed.display == DISPLAY_NONE || crate::node::is_list_slot_unbound(ptr) {
                    continue;
                }
                let f = n.applied.snapped_frame.or(n.applied.frame).unwrap_or(Frame {
                    x: 0.0,
                    y: 0.0,
                    w: 0.0,
                    h: 0.0,
                });
                let (lx, ly) = crate::node::list_slot_offset(ptr);
                // Sticky follows the nearest scrollport. A viewport-fixed view cancels all
                // ancestor scroll, including the page scroll, and carries its children with it.
                let fixed = n.applied.sticky.is_some_and(|sc| sc.edge_mask & 16 != 0);
                let (dx, dy) = if fixed { accumulated_scroll } else { crate::events::sticky_offset_for_node(ptr) };
                let child_base = (origin.0 + f.x + lx + dx, origin.1 + f.y + ly + dy);
                let (x, y) = child_base;
                // As getBoundingClientRect: the box where its own and its ancestors' transforms
                // paint it (the bounds of its transformed corners).
                let popover = doc.overlays.is_open(ptr) && !doc.overlays.is_modal(ptr);
                let acc = if popover { Transform2D::IDENTITY } else { acc };
                let own_tf = n.direct_transform.is_some() || n.computed.has_transform;
                let tf = n.direct_transform.unwrap_or(n.computed.transform);
                let m = if own_tf && !tf.is_identity() {
                    let (opx, opy) = n.computed.transform_origin_pct(f.w, f.h);
                    let (px, py) = (x + f.w * opx / 100.0, y + f.h * opy / 100.0);
                    let at = |tx: f32, ty: f32| Transform2D { tx, ty, ..Transform2D::IDENTITY };
                    Transform2D::multiply(
                        acc,
                        Transform2D::multiply(at(px, py), Transform2D::multiply(tf, at(-px, -py))),
                    )
                } else {
                    acc
                };
                let (x, y, w, h) = if m.is_identity() {
                    (x, y, f.w, f.h)
                } else {
                    let pts = [(x, y), (x + f.w, y), (x, y + f.h), (x + f.w, y + f.h)]
                        .map(|(px, py)| (m.a * px + m.c * py + m.tx, m.b * px + m.d * py + m.ty));
                    let (x0, x1) = pts.iter().fold((f32::MAX, f32::MIN), |(lo, hi), p| (lo.min(p.0), hi.max(p.0)));
                    let (y0, y1) = pts.iter().fold((f32::MAX, f32::MIN), |(lo, hi), p| (lo.min(p.1), hi.max(p.1)));
                    (x0, y0, x1 - x0, y1 - y0)
                };
                if x + w > *doc_w {
                    *doc_w = x + w;
                }
                if y + h > *doc_h {
                    *doc_h = y + h;
                }
                let (tag, role) = if anon_text {
                    ("#text", "text")
                } else {
                    layout_dump_tag_and_role(n)
                };
                let is_leaf_role = matches!(
                    role,
                    "text" | "styledButton" | "button" | "svg" | "input" | "flow"
                        | "swiftUI" | "control" | "sheet" | "header" | "nativeView"
                );
                // As the web dump: an element with element children has no text of its own; a
                // `<Text>` (a span on the web) is an element, so it is never folded into its parent.
                let has_elements = n.children.iter().any(|&c| !c.is_null() && !(*c).removed && !(*c).is_generated() && !is_text_run(&*c));
                let fold_children = is_leaf_role && role != "text";
                let has_tf = (ancestor_transformed && !popover)
                    || n.direct_transform.is_some_and(|t| !t.is_identity())
                    || (n.computed.has_transform && !n.computed.transform.is_identity());
                let r3 = |v: f32| ((v as f64) * 1000.0).round() / 1000.0;
                if !*first {
                    out.push(',');
                }
                *first = false;
                out.push_str("{\"path\":");
                json_escape(&p, out);
                out.push_str(",\"tag\":");
                json_escape(tag, out);
                out.push_str(",\"role\":");
                json_escape(role, out);
                let _ = write!(
                    out,
                    ",\"rect\":[{},{},{},{}]",
                    r3(x),
                    r3(y),
                    r3(w),
                    r3(h)
                );
                let mut text_node_ptr: usize = ptr as usize;
                let owned_txt: String;
                let owned_raw_lines: String;
                let raw_own = n.text.as_deref().unwrap_or("");
                let txt_raw = raw_own.trim();
                let (txt, raw_for_lines) = if has_elements && !fold_children {
                    ("", "")
                } else if !txt_raw.is_empty() {
                    (txt_raw, raw_own)
                } else if !n.children.is_empty() {
                    // The node's text runs (or, for a folded control, its children's text) in order.
                    let mut buf = String::new();
                    for &c in &n.children {
                        if !c.is_null() && !(*c).removed && (*c).kind == Tag::Text {
                            if let Some(ct) = (*c).text.as_deref() {
                                if !ct.is_empty() && text_node_ptr == ptr as usize {
                                    text_node_ptr = c as usize;
                                }
                                buf.push_str(ct);
                            }
                        }
                    }
                    owned_txt = buf.trim().to_owned();
                    owned_raw_lines = buf;
                    (owned_txt.as_str(), owned_raw_lines.as_str())
                } else {
                    ("", "")
                };
                out.push_str(",\"text\":");
                json_escape(txt, out);
                let _ = write!(
                    out,
                    ",\"host_id\":{},\"node_ptr\":{},\"text_node_ptr\":{},\"color\":",
                    dump_ptr(n.view as usize), dump_ptr(ptr as usize), dump_ptr(text_node_ptr)
                );
                json_escape(&format_argb_hex(n.computed.inherited.color), out);
                out.push_str(",\"background\":");
                json_escape(&format_argb_hex(n.computed.background_color), out);
                let _ = write!(
                    out,
                    ",\"fontSize\":{},\"fontWeight\":{},\"lineHeight\":",
                    r3(n.computed.inherited.font_size),
                    n.computed.inherited.font_weight
                );
                if n.computed.inherited.line_height > 0.0 {
                    let lh = format!("{}px", format_num(n.computed.inherited.line_height));
                    json_escape(&lh, out);
                } else {
                    out.push_str("\"normal\"");
                }
                if matches!(role, "text" | "styledButton" | "button") && !txt.is_empty() {
                    if n.inline_line_count > 0 {
                        let _ = write!(out, ",\"lines\":{}", n.inline_line_count);
                    } else {
                        let (lw, lh) = n.applied.frame.map_or((f.w, f.h), |lf| (lf.w, lf.h));
                        if let Some(lines) = doc.text_line_count(n, raw_for_lines, lw, lh) {
                            let _ = write!(out, ",\"lines\":{lines}");
                        }
                    }
                }
                if has_tf {
                    out.push_str(",\"transformed\":true");
                }
                out.push_str(",\"onScreen\":true,\"inWindow\":true}");

                if !anon_text && !n.children.is_empty() && !fold_children {
                    walk(
                        doc,
                        &n.children,
                        (child_base.0 - n.scroll_x, child_base.1 - n.scroll_y),
                        (accumulated_scroll.0 - dx + n.scroll_x, accumulated_scroll.1 - dy + n.scroll_y),
                        &p,
                        has_elements && !is_leaf_role,
                        has_tf,
                        m,
                        doc_w,
                        doc_h,
                        first,
                        out,
                    );
                }
            }
        }

        if !self.root.is_null() {
            let root = &*self.root;
            // Report document coordinates, like getBoundingClientRect() + window.scroll.
            walk(
                self,
                &root.children,
                (0.0, 0.0),
                (root.scroll_x, root.scroll_y),
                "",
                false,
                false,
                Transform2D::IDENTITY,
                &mut doc_w,
                &mut doc_h,
                &mut first,
                &mut nodes_buf,
            );
        }

        let r3 = |v: f32| ((v as f64) * 1000.0).round() / 1000.0;
        let _ = write!(
            out,
            "{{\"viewport\":[{},{}],\"scale\":{},\"scheme\":{},\"document\":[{},{}],\"nodes\":[{}]}}",
            r3(vp_w),
            r3(vp_h),
            r3(self.dpr),
            if self.dark_mode { "\"dark\"" } else { "\"light\"" },
            r3(doc_w),
            r3(doc_h),
            nodes_buf
        );
        out
    }
}
