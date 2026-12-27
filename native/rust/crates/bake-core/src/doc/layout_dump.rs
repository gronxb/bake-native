use super::*;
use super::computed_style::format_num;
use super::line_count::LineCount;

fn format_argb_hex(argb: u32) -> String {
    let a = (argb >> 24) & 0xFF;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    format!("#{r:02x}{g:02x}{b:02x}{a:02x}")
}

fn layout_dump_tag_and_role(node: &Node) -> (&'static str, &'static str) {
    use crate::custom_view::*;
    match node.kind {
        Tag::Root | Tag::View | Tag::ScrollView => ("bake-container", "box"),
        Tag::List => ("div", "box"),
        Tag::Text => ("bake-text", "text"),
        Tag::Image => ("img", "image"),
        Tag::Svg => ("svg", "svg"),
        Tag::TextInput => match node.effective_view_kind() {
            VIEW_KIND_CONTROL => ("input", "control"),
            VIEW_KIND_TEXTAREA => ("textarea", "input"),
            _ => ("input", "input"),
        },
        Tag::Switch | Tag::Slider => ("input", "control"),
        Tag::ActivityIndicator => ("ActivityIndicator", "control"),
        Tag::Modal => ("bake-modal", "box"),
        Tag::WebView => ("bake-webview", "nativeView"),
        Tag::Custom => match node.custom_type_id() {
            CUSTOM_TYPE_VIDEO => ("video", "nativeView"),
            CUSTOM_TYPE_CANVAS => ("canvas", "nativeView"),
            CUSTOM_TYPE_HEADER => ("bake-header", "header"),
            CUSTOM_TYPE_TABBAR => ("bake-tabbar", "header"),
            CUSTOM_TYPE_SWIFTUI => ("swiftui-host", "swiftUI"),
            CUSTOM_TYPE_CHART => ("bake-chart", "nativeView"),
            CUSTOM_TYPE_CHECKBOX..=CUSTOM_TYPE_COLOR => ("input", "control"),
            _ => ("bake-custom", "nativeView"),
        },
    }
}

impl DocCore {
    /// Deterministic parity5 layout dump JSON matching `tests/e2e/parity5/compare.ts`. Capture only:
    /// a commit or a draw never calls it. Two fields that only this dump reads are the exception: an
    /// ordinary layout keeps `ParagraphState::nested` and `Atom::lines`.
    pub unsafe fn layout_dump_json(&self) -> String {
        use std::fmt::Write;
        let mut out = String::with_capacity(4096);
        let (vp_w, vp_h) = self.layout_state.measured_size(self.viewport_w, self.viewport_h);
        let mut doc_w = vp_w;
        let mut doc_h = vp_h;
        let mut nodes_buf = String::with_capacity(4096);
        let mut first = true;

        unsafe fn walk(
            doc: &DocCore,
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
                let (px, py) = crate::paint_order::passed_scroll(ptr);
                let origin = (origin.0 + px, origin.1 + py);
                let accumulated_scroll = (accumulated_scroll.0 - px, accumulated_scroll.1 - py);
                // The host's snapped frame is only for painting.
                let f = n.applied.frame.unwrap_or_default();
                let (lx, ly) = crate::node::list_slot_offset(ptr);
                // Sticky follows the nearest scrollport. A viewport-fixed view cancels all
                // ancestor scroll, including the page scroll, and carries its children with it.
                let fixed = n.applied.sticky.is_some_and(|sc| sc.edge_mask & 16 != 0);
                let (dx, dy) = if fixed { accumulated_scroll } else { crate::events::sticky_offset_for_node(ptr) };
                let child_base = (origin.0 + f.x + lx + dx, origin.1 + f.y + ly + dy);
                let (x, y) = child_base;
                // As getBoundingClientRect: the box where its own and its ancestors' transforms
                // paint it (the bounds of its transformed corners).
                let top_layer = doc.overlays.is_open(ptr);
                let acc = if top_layer { Transform2D::IDENTITY } else { acc };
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
                let (tag, mut role) = if anon_text {
                    ("#text", "text")
                } else {
                    layout_dump_tag_and_role(n)
                };
                let has_elements = n.children.iter().any(|&c| !c.is_null() && !(*c).removed && !(*c).is_generated() && !is_text_run(&*c));
                if n.kind == Tag::View && !has_elements && (n.text.is_some() || n.children.iter().any(|&c| {
                    !c.is_null() && !(*c).removed && !(*c).is_generated() && (*c).text.as_deref().is_some_and(|t| !t.is_empty())
                })) {
                    role = "text";
                }
                let is_leaf_role = matches!(
                    role,
                    "text" | "styledButton" | "button" | "svg" | "input" | "flow"
                        | "swiftUI" | "control" | "header" | "nativeView"
                );
                // As the web dump: an element with element children has no text of its own; a
                // `<Text>` (a span on the web) is an element, so it is never folded into its parent.
                let fold_children = is_leaf_role && role != "text";
                // A custom native view can hold elements of the app: each has a node of its own below the
                // view's, which stays as it is.
                let holds_elements = tag == "bake-custom" && has_elements;
                // CSS Flexbox §4: text directly in a flex or grid container is an item of its own, not
                // text of the container. An element without element children keeps its one text.
                let splits_text = n.kind == Tag::Text
                    && has_elements
                    && matches!(n.computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID);
                let has_tf = (ancestor_transformed && !top_layer)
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
                write_json_rect(out, Frame { x, y, w, h });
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
                        if !c.is_null() && !(*c).removed && !(*c).is_generated() && (*c).kind == Tag::Text {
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
                out.push_str(",\"paints\":[");
                for (i, kind) in doc.dump_paints(n).into_iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    json_escape(kind, out);
                }
                out.push(']');
                if let Some((width, offset)) = doc.dump_outline(n) {
                    let _ = write!(out, ",\"outline\":[{},{}]", r3(width as f32), r3(offset as f32));
                }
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
                let field = super::line_count::shown_field(n);
                if let Some((shows, shown)) = field {
                    let _ = write!(out, ",\"field\":{{\"shows\":\"{shows}\",\"text\":");
                    json_escape(shown, out);
                    out.push('}');
                    if let Some(argb) = crate::text_extras::placeholder_color_argb(ptr) {
                        out.push_str(",\"placeholderColor\":");
                        json_escape(&format_argb_hex(argb), out);
                    }
                }
                let count = match field {
                    Some((_, shown)) => doc.field_line_count(n, shown, f.w),
                    None if splits_text => LineCount::NotText,
                    None => doc.line_count(ptr, if role == "text" { raw_for_lines } else { "" }, f.w, f.h),
                };
                match count {
                    LineCount::Lines(lines) => {
                        let _ = write!(out, ",\"lines\":{lines}");
                    }
                    LineCount::NotText => out.push_str(",\"lines\":null"),
                    LineCount::NoLine => out.push_str(",\"lines\":null,\"noLine\":true"),
                    // Never a guess and never silent: the comparison stops at this node.
                    LineCount::Failed(why) => {
                        out.push_str(",\"linesError\":");
                        json_escape(why, out);
                    }
                }
                if has_tf {
                    out.push_str(",\"transformed\":true");
                }
                if tag == "bake-container" {
                    let clips = n.computed.overflow_x != 0 || n.computed.overflow_y != 0;
                    let opacity = r3(n.direct_opacity.unwrap_or(n.computed.opacity));
                    let _ = write!(out, ",\"clips\":{clips},\"opacity\":{opacity}");
                }
                out.push_str(",\"onScreen\":true,\"inWindow\":true}");

                if !anon_text && !n.children.is_empty() && (!fold_children || holds_elements) {
                    let scroll = n.shown_scroll();
                    walk(
                        doc,
                        &n.children,
                        (child_base.0 - scroll.0, child_base.1 - scroll.1),
                        (accumulated_scroll.0 - dx + scroll.0, accumulated_scroll.1 - dy + scroll.1),
                        &p,
                        has_elements && (!is_leaf_role || holds_elements || splits_text),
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

        let _ = write!(
            out,
            "{{\"viewport\":[{},{}],\"scale\":{},\"scheme\":{},\"document\":[{},{}],\"nodes\":[{}]}}",
            f64::from(vp_w),
            f64::from(vp_h),
            f64::from(self.dpr),
            if self.dark_mode { "\"dark\"" } else { "\"light\"" },
            f64::from(doc_w),
            f64::from(doc_h),
            nodes_buf
        );
        out
    }
}
