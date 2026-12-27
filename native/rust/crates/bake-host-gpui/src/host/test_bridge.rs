//! Parity5 / headless test helpers: layout JSON dump, container scroll helper, and stateful
//! test actions (`tap`, `focus`, `fill`, `key`).

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::paint_order::passed_scroll;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;
use bake_jsi::JsiValue;

use super::BakeDesktopHost;
use crate::drawn_text::DrawnText;
use crate::text_field::kept_lines;

pub(super) unsafe fn find_live_node(
    node: *mut Node,
    matches: impl Fn(&Node) -> bool + Copy,
) -> *mut Node {
    if node.is_null() || (*node).removed {
        return std::ptr::null_mut();
    }
    if matches(&*node) {
        return node;
    }
    for &c in &(*node).children {
        let hit = find_live_node(c, matches);
        if !hit.is_null() {
            return hit;
        }
    }
    std::ptr::null_mut()
}

fn find_by_id(node: *mut Node, id: &str) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    unsafe {
        if (*node).removed {
            return std::ptr::null_mut();
        }
        if (*node).id.as_deref() == Some(id)
            || (*node)
                .attributes
                .iter()
                .any(|(k, v)| k == "data-testid" && v == id)
        {
            return node;
        }
        for &c in &(*node).children {
            let hit = find_by_id(c, id);
            if !hit.is_null() {
                return hit;
            }
        }
    }
    std::ptr::null_mut()
}

fn subtree_text(node: *mut Node, out: &mut String) {
    if node.is_null() {
        return;
    }
    unsafe {
        if (*node).removed {
            return;
        }
        if let Some(txt) = (*node).text.as_deref() {
            let trimmed = txt.trim();
            if !trimmed.is_empty() {
                if !out.is_empty() && !out.ends_with(' ') {
                    out.push(' ');
                }
                out.push_str(trimmed);
            }
        }
        for &c in &(*node).children {
            subtree_text(c, out);
        }
    }
}

fn find_by_spec(root: *mut Node, spec: &str) -> *mut Node {
    if let Some(needle) = spec.strip_prefix("text:") {
        let mut interactive_hit: *mut Node = std::ptr::null_mut();
        let mut fallback_hit: *mut Node = std::ptr::null_mut();
        fn walk_text(
            node: *mut Node,
            needle: &str,
            interactive_hit: &mut *mut Node,
            fallback_hit: &mut *mut Node,
        ) {
            if node.is_null() {
                return;
            }
            unsafe {
                if (*node).removed || (*node).computed.is_hidden() {
                    return;
                }
                let mut text = String::new();
                subtree_text(node, &mut text);
                let trimmed = text.split_whitespace().collect::<Vec<_>>().join(" ");
                if trimmed == needle {
                    let is_interactive = matches!(
                        (*node).kind,
                        Tag::TextInput | Tag::Switch
                    ) || ((*node).handlers & HANDLER_PRESS) != 0
                        || (*node).attributes.iter().any(|(k, v)| {
                            k == "role"
                                && matches!(
                                    v.as_str(),
                                    "button" | "link" | "tab" | "combobox" | "menuitem" | "option" | "slider"
                                )
                        });
                    if is_interactive && interactive_hit.is_null() {
                        *interactive_hit = node;
                    }
                    *fallback_hit = node;
                }
                for &c in &(*node).children {
                    walk_text(c, needle, interactive_hit, fallback_hit);
                }
            }
        }
        walk_text(root, needle, &mut interactive_hit, &mut fallback_hit);
        return if !interactive_hit.is_null() {
            interactive_hit
        } else {
            fallback_hit
        };
    }
    find_by_id(root, spec)
}

/// Whether a tap on `node` does nothing because it, or an element around it, is disabled.
unsafe fn is_disabled(mut node: *const Node) -> bool {
    while !node.is_null() {
        if (*node).a11y.disabled || (*node).control.as_ref().is_some_and(|c| c.disabled) {
            return true;
        }
        node = (*node).parent;
    }
    false
}

fn abs_doc_rect(node: *mut Node) -> (f32, f32, f32, f32) {
    unsafe {
        let f = (*node).applied.frame.unwrap_or_default();
        let (px, py) = passed_scroll(node);
        let mut x = f.x + px;
        let mut y = f.y + py;
        let w = f.w;
        let h = f.h;
        let mut p = (*node).parent;
        while !p.is_null() {
            let pf = (*p).applied.frame.unwrap_or_default();
            let (px, py) = passed_scroll(p);
            let scroll = (*p).shown_scroll();
            x += pf.x + px - scroll.0;
            y += pf.y + py - scroll.1;
            p = (*p).parent;
        }
        (x, y, w, h)
    }
}

/// Adds to each text what the painters recorded: the lines they drew (`drawnLines`), that they drew
/// the core's own lines (`coreLines`), or why they left it out (`notDrawn`). A box with several texts
/// drawn apart gets both counts of each (`drawnTexts`: drawn, laid out by the core). A text without any
/// record gets nothing, and the judge says that its lines were not compared.
#[cfg(any(test, feature = "layout-dump"))]
unsafe fn add_drawn_text(
    nodes: &mut [serde_json::Value],
    drawn_text: &DrawnText,
    core_lines: impl Fn(*mut Node) -> Option<u32>,
) {
    let mut left_out = std::collections::HashMap::new();
    for n in nodes {
        let Some(obj) = n.as_object_mut() else { continue };
        let path = obj.get("path").and_then(|v| v.as_str()).unwrap_or("").to_owned();
        // The dump writes an address as a signed number.
        let ptr = obj.get("node_ptr").and_then(|v| v.as_i64()).unwrap_or(0) as u64 as usize;
        if ptr == 0 {
            continue;
        }
        // What an ancestor's box or opacity hides is hidden with it, unless a layer of its own drew it.
        let why = drawn_text
            .why_left_out(ptr)
            .or_else(|| left_out.get(path.rsplit_once('/')?.0).copied());
        if let Some(why) = why {
            left_out.insert(path, why);
        }
        let laid_out = obj.get("lines").and_then(|v| v.as_u64());
        if laid_out.is_none() {
            // A paragraph of inline boxes only has no count of its own. Its boxes are drawn with it.
            if drawn_text.is_from_core(ptr) {
                obj.insert("coreLines".into(), true.into());
            }
            continue;
        }
        // A box with text of its own is drawn as its text children, such as `::before` and a text run.
        let texts: Vec<usize> = if drawn_text.is_drawn(ptr) {
            vec![ptr]
        } else {
            (&(*(ptr as *const Node)).children).iter().map(|&c| c as usize)
                .filter(|&c| drawn_text.is_drawn(c) || drawn_text.why_left_out(c).is_some()).collect()
        };
        if texts.len() > 1 && texts.iter().any(|&t| drawn_text.is_drawn(t)) {
            let counts = texts.iter().map(|&t| {
                let core = core_lines(t as *mut Node);
                let drawn = if drawn_text.is_from_core(t) { core } else { drawn_text.drawn_lines(t, core.map(u64::from)) };
                serde_json::json!([drawn, core])
            });
            obj.insert("drawnTexts".into(), counts.collect());
            continue;
        }
        let Some(&node) = texts.first() else {
            if let Some(why) = why {
                obj.insert("notDrawn".into(), why.name().into());
            }
            continue;
        };
        if let Some(lines) = drawn_text.drawn_lines(node, laid_out) {
            obj.insert("drawnLines".into(), lines.into());
        }
        if drawn_text.is_from_core(node) {
            obj.insert("coreLines".into(), true.into());
        }
        if let Some(why) = drawn_text.why_left_out(node) {
            obj.insert("notDrawn".into(), why.name().into());
        }
    }
}

/// `font`: the families that drew each text, in the order of their first use. A text that was not drawn
/// has none, and one that was drawn without a record says so: the comparison refuses it.
///
/// # Safety
/// `nodes` must be a dump of a live document, with its addresses.
#[cfg(any(test, feature = "layout-dump"))]
unsafe fn add_drawn_fonts(nodes: &mut [serde_json::Value], drawn_text: &DrawnText) {
    for n in nodes {
        let Some(obj) = n.as_object_mut() else { continue };
        let is = |key: &str| obj.get(key).and_then(|v| v.as_str()).unwrap_or("");
        let ptr = obj.get("node_ptr").and_then(|v| v.as_i64()).unwrap_or(0) as u64 as usize;
        if is("role") != "text" || is("text").is_empty() || ptr == 0 {
            continue;
        }
        let node = ptr as *const Node;
        let mut texts = vec![ptr];
        texts.extend((&(*node).children).iter().map(|&c| c as usize));
        // An inline box is drawn with the paragraph around it: it has the paragraph's faces.
        let mut up = (*node).parent.cast_const();
        while !texts.iter().any(|&t| drawn_text.is_drawn(t)) && !up.is_null() && (*up).kind == Tag::Text {
            texts = vec![up as usize];
            up = (*up).parent.cast_const();
        }
        if !texts.iter().any(|&t| drawn_text.is_drawn(t)) {
            continue;
        }
        let mut names: Vec<&str> = Vec::new();
        for name in texts.iter().filter_map(|&t| drawn_text.drawn_fonts(t)).flatten() {
            if !names.contains(&name.as_str()) {
                names.push(name);
            }
        }
        let font = if names.is_empty() { "not recorded".to_owned() } else { names.join(", ") };
        obj.insert("font".into(), font.into());
    }
}

impl BakeDesktopHost {
    pub fn layout_dump_json(&self) -> String {
        self.layout_dump_json_with(&DrawnText::default())
    }

    /// The layout dump with what the painters drew in the last frame.
    pub fn layout_dump_json_with(&self, drawn_text: &DrawnText) -> String {
        let raw = unsafe { self.doc.layout_dump_json() };
        let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return raw;
        };
        if let Some(nodes) = val.get_mut("nodes").and_then(|v| v.as_array_mut()) {
            #[cfg(any(test, feature = "layout-dump"))]
            unsafe {
                add_drawn_text(nodes, drawn_text, |text| self.doc.text_lines(text));
                add_drawn_fonts(nodes, drawn_text);
            }
            #[cfg(not(any(test, feature = "layout-dump")))]
            let _ = drawn_text;
            for n in nodes.iter_mut() {
                if let Some(obj) = n.as_object_mut() {
                    // Fields break lines themselves, at line feeds only. A field with one line has no break, and
                    // neither have the bullets of a secure value.
                    let part = |key: &str| obj.get("field").and_then(|f| f.get(key)).and_then(|v| v.as_str());
                    let shown = part("text").filter(|text| !text.is_empty());
                    let drawn = shown.map(|text| {
                        let ptr = obj.get("node_ptr").and_then(|v| v.as_i64()).unwrap_or(0) as u64 as usize;
                        let control = unsafe { (ptr as *const Node).as_ref() }.and_then(|n| n.control.as_ref());
                        let multiline = control.is_some_and(|c| c.multiline);
                        let bullets = part("shows") == Some("value") && control.is_some_and(|c| c.secure);
                        kept_lines(text, multiline, bullets).map_or(1, |lines| lines.len())
                    });
                    if let Some(drawn) = drawn {
                        obj.insert("drawnLines".into(), drawn.into());
                    }
                    obj.remove("node_ptr");
                    obj.remove("text_node_ptr");
                }
            }
        }
        if let Some(obj) = val.as_object_mut() {
            obj.insert(
                "source".into(),
                serde_json::Value::String(
                    if cfg!(target_os = "macos") { "mac" } else { "windows" }.into(),
                ),
            );
        }
        val.to_string()
    }

    pub fn scroll_container_for_test(
        &mut self,
        test_id: Option<&str>,
        x: f32,
        y: f32,
    ) -> Option<(f32, f32)> {
        let target = match test_id {
            None | Some("root") => self.doc.root,
            Some(id) => find_by_id(self.doc.root, id),
        };
        if target.is_null() {
            return None;
        }
        let id = unsafe { u64::from((*target).layout_id) };
        let (old_x, old_y) = unsafe { ((*target).scroll_x, (*target).scroll_y) };
        unsafe {
            if (*target).is_root {
                self.set_live_scroll(target, x, y);
            } else {
                self.doc.scroll_to(target, x, y, false);
            }
        }
        self.commit_current();
        let target = self.live_node(id)?;
        let offset = unsafe { ((*target).scroll_x, (*target).scroll_y) };
        if target == self.doc.root {
            if offset.1 != old_y {
                self.notify_page_scroll(offset.1);
            }
        } else if offset.0 != old_x || offset.1 != old_y {
            if let Some(rt) = &self.runtime {
                let payload = JsiValue::Object(vec![
                    ("x".to_owned(), JsiValue::Number(offset.0 as f64)),
                    ("y".to_owned(), JsiValue::Number(offset.1 as f64)),
                ]);
                rt.dispatch_event(target, "scroll", offset.1 as f64, Some(&payload));
            }
            self.commit_current();
        }
        Some(offset)
    }

    /// Whether the page has the target of a test action (a `data-testid` or `text:<label>`).
    pub fn has_test_target(&self, spec: &str) -> bool {
        !find_by_spec(self.doc.root, spec).is_null()
    }

    /// Run a stateful parity5 test action (`tap`, `focus`, `fill`, `key`) after hydration.
    pub fn run_test_action(
        &mut self,
        kind: &str,
        target: Option<&str>,
        value: Option<&str>,
    ) -> Result<(), String> {
        match kind {
            "tap" => {
                let spec = target.ok_or_else(|| "tap action missing target".to_owned())?;
                let node = find_by_spec(self.doc.root, spec);
                if node.is_null() {
                    return Err(format!("tap: no element matching {spec}"));
                }
                if unsafe { is_disabled(node) } {
                    return Err(format!("tap: {spec} is disabled"));
                }
                let id = unsafe { u64::from((*node).layout_id) };
                let vh = self.doc.viewport_h.max(1.0);
                let (mut x, mut y, w, h) = abs_doc_rect(node);
                if y + h > vh || y < 0.0 {
                    let desired = (y - vh * 0.4).max(0.0);
                    let root = self.doc.root;
                    unsafe { self.set_live_scroll(root, (*root).scroll_x, desired) };
                    self.commit_current();
                    let Some(node) = self.live_node(id) else { return Ok(()) };
                    let rect = abs_doc_rect(node);
                    x = rect.0;
                    y = rect.1;
                }
                let cx = x + (w * 0.5).max(1.0);
                let cy = y + (h * 0.5).max(1.0);
                self.handle_pointer_down(cx, cy);
                self.handle_pointer_up(cx, cy);
                let handled = self.handle_click(cx, cy);
                if !handled {
                    let Some(mut cur) = self.live_node(id) else { return Ok(()) };
                    while !cur.is_null() {
                        let mask = unsafe { (*cur).handlers };
                        if (mask & HANDLER_PRESS) != 0 {
                            if let Some(rt) = &self.runtime {
                                rt.dispatch_event(cur, "press", 0.0, None);
                                self.commit_current();
                                break;
                            }
                        }
                        cur = unsafe { (*cur).parent };
                    }
                }
                Ok(())
            }
            "focus" => {
                let spec = target.ok_or_else(|| "focus action missing target".to_owned())?;
                let node = find_by_spec(self.doc.root, spec);
                if node.is_null() {
                    return Err(format!("focus: no element matching {spec}"));
                }
                self.set_focus_with_events(node, false);
                self.commit_current();
                Ok(())
            }
            "fill" => {
                let spec = target.ok_or_else(|| "fill action missing target".to_owned())?;
                let node = find_by_spec(self.doc.root, spec);
                if node.is_null() {
                    return Err(format!("fill: no element matching {spec}"));
                }
                let id = unsafe { u64::from((*node).layout_id) };
                self.set_focus_with_events(node, false);
                let Some(node) = self.live_node(id) else { return Ok(()) };
                self.commit_text_mutation(node, value.unwrap_or("").to_owned(), true);
                self.commit_current();
                Ok(())
            }
            "key" => {
                let key = value.or(target).ok_or_else(|| "key action missing key".to_owned())?;
                self.handle_key_down(key, false);
                self.commit_current();
                Ok(())
            }
            other => Err(format!("unsupported parity5 action {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drawn_text::{DrawnFonts, NotDrawn};

    unsafe extern "C" fn measure_nothing(
        _: *mut std::ffi::c_void, _: *const u8, _: usize, _: f32, _: u16, _: u8, _: f32, w: *mut f32, h: *mut f32,
    ) {
        unsafe { (*w, *h) = (0., 0.) };
    }

    #[test]
    fn the_layout_dump_keeps_the_error_of_a_failed_line_count() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet("body { margin: 0 } .none { display: block }");
        unsafe {
            // A font without height.
            (host.doc.styled_measure, host.doc.styled_font_metrics) = (None, None);
            let hooks = host.doc.hooks_mut();
            hooks.font_metrics = None;
            hooks.measure_text = Some(measure_nothing);
            let root = host.doc.root;
            let text = host.doc.create_node(Tag::Text);
            host.doc.set_class_list(text, "none");
            host.doc.set_text(text, "aa");
            host.doc.insert_node(root, text, std::ptr::null_mut());
        }
        host.commit_current();
        let dump: serde_json::Value = serde_json::from_str(&host.layout_dump_json()).unwrap();
        let node = &dump["nodes"][0];
        assert_eq!(node["linesError"], "no line height", "{dump}");
        assert!(node.get("lines").is_none(), "{dump}");
    }

    /// A host with one `tag.class` per entry under the root, each with the given texts in it.
    fn host_with(css: &str, boxes: &[(Tag, &str, &[&str])]) -> (BakeDesktopHost, Vec<*mut Node>) {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(css);
        let nodes = boxes.iter().map(|&(tag, class, texts)| unsafe {
            let root = host.doc.root;
            let node = host.doc.create_node(tag);
            host.doc.set_class_list(node, class);
            for text in texts {
                let run = host.doc.create_node(Tag::Text);
                host.doc.set_text(run, text);
                host.doc.insert_node(node, run, std::ptr::null_mut());
            }
            host.doc.insert_node(root, node, std::ptr::null_mut());
            node
        }).collect();
        host.commit_current();
        (host, nodes)
    }

    fn dumped(host: &BakeDesktopHost, drawn: &DrawnText) -> serde_json::Value {
        serde_json::from_str(&host.layout_dump_json_with(drawn)).unwrap()
    }

    #[test]
    fn the_layout_dump_reports_the_lines_the_painters_drew() {
        let boxes: [(Tag, &str, &[&str]); 3] = [(Tag::View, "a", &["aa"]), (Tag::View, "a", &["bb"]), (Tag::View, "a", &["cc"])];
        let (host, nodes) = host_with("body { margin: 0 } .a { width: 200px }", &boxes);
        let text = |i: usize| unsafe { (&(*nodes[i]).children)[0] as usize };
        let mut drawn = DrawnText::default();
        drawn.lines(text(0), 1);
        drawn.lines(text(0), 2);
        drawn.from_core(text(1));
        let dump = dumped(&host, &drawn);
        let node = |path: &str| dump["nodes"].as_array().unwrap().iter().find(|n| n["path"] == path).unwrap();
        assert_eq!(node("0/0")["lines"], 1, "{dump}");
        assert_eq!(node("0/0")["drawnLines"], 2, "{dump}");
        assert_eq!(node("1/0")["coreLines"], true, "{dump}");
        assert!(node("1/0").get("drawnLines").is_none(), "{dump}");
        // No painter said anything about the last one, and the dump does not make it up.
        for key in ["drawnLines", "coreLines", "notDrawn"] {
            assert!(node("2/0").get(key).is_none(), "{dump}");
        }
    }

    #[test]
    fn the_layout_dump_says_why_the_scene_left_a_text_out() {
        let boxes: [(Tag, &str, &[&str]); 3] =
            [(Tag::View, "clip", &[]), (Tag::View, "clear", &["bb"]), (Tag::View, "seen", &["cc"])];
        let css = "body { margin: 0 } .clip { height: 20px; overflow: hidden } .clear { opacity: 0 } \
                   .below { margin-top: 50px; height: 20px; flex-shrink: 0; overflow: hidden }";
        let (mut host, nodes) = host_with(css, &boxes);
        unsafe {
            let below = host.doc.create_node(Tag::View);
            host.doc.set_class_list(below, "below");
            let run = host.doc.create_node(Tag::Text);
            host.doc.set_text(run, "aa");
            host.doc.insert_node(below, run, std::ptr::null_mut());
            host.doc.insert_node(nodes[0], below, std::ptr::null_mut());
        }
        host.commit_current();
        let scene = host.build_scene(320.0, 480.0, 1.0);
        let dump = dumped(&host, &scene.left_out);
        let why = |path: &str| {
            let nodes = dump["nodes"].as_array().unwrap();
            nodes.iter().find(|n| n["path"] == path).unwrap().get("notDrawn").cloned()
        };
        assert_eq!(why("0/0/0"), Some("clipped".into()), "{dump}");
        assert_eq!(why("1/0"), Some("transparent".into()), "{dump}");
        assert_eq!(why("2/0"), None, "{dump}");
    }

    #[test]
    fn the_layout_dump_names_the_faces_that_drew_and_not_the_default_font() {
        let boxes: [(Tag, &str, &[&str]); 5] = [
            (Tag::View, "a", &["aa"]),
            (Tag::View, "a", &["bb"]),
            (Tag::View, "a", &["cc"]),
            (Tag::View, "a", &["dd"]),
            (Tag::Text, "a", &["ee", "ff"]),
        ];
        let (mut host, nodes) = host_with("body { margin: 0 } .a { width: 200px }", &boxes);
        host.set_default_font_family(Some("Wanted".into()));
        let text = |i: usize| unsafe { (&(*nodes[i]).children)[0] as usize };
        let mut drawn = DrawnText::default();
        let drew = |drawn: &mut DrawnText, node, names: &[&str]| {
            drawn.lines(node, 1);
            drawn.fonts(node, &DrawnFonts::from_painter(|out| out.extend(names.iter().map(|&n| n.to_owned()))));
        };
        drew(&mut drawn, text(0), &["Helvetica"]);
        drew(&mut drawn, text(1), &["Wanted", "Apple SD Gothic Neo"]);
        drew(&mut drawn, text(2), &[]);
        drew(&mut drawn, nodes[4] as usize, &["Geist"]);
        let dump = dumped(&host, &drawn);
        let font = |path: &str| {
            let nodes = dump["nodes"].as_array().unwrap();
            nodes.iter().find(|n| n["path"] == path).unwrap().get("font").cloned()
        };
        assert_eq!(font("0/0"), Some("Helvetica".into()), "{dump}");
        assert_eq!(font("1/0"), Some("Wanted, Apple SD Gothic Neo".into()), "{dump}");
        assert_eq!(font("2/0"), Some("not recorded".into()), "{dump}");
        assert_eq!(font("3/0"), None, "nothing drew it: {dump}");
        assert_eq!((font("4/0"), font("4/1")), (Some("Geist".into()), Some("Geist".into())), "{dump}");
    }

    /// Inline boxes are drawn with their paragraph, which has no text and so no count of its own.
    #[test]
    fn the_layout_dump_says_that_a_paragraph_of_inline_boxes_is_drawn_from_the_core() {
        let boxes: [(Tag, &str, &[&str]); 1] = [(Tag::Text, "p", &["aa", "bb"])];
        let (host, nodes) = host_with("body { margin: 0 } .p { width: 200px }", &boxes);
        let mut drawn = DrawnText::default();
        drawn.from_core(nodes[0] as usize);
        let dump = dumped(&host, &drawn);
        let paragraph = &dump["nodes"][0];
        assert!(paragraph["lines"].is_null(), "{dump}");
        assert_eq!(paragraph["coreLines"], true, "{dump}");
    }

    #[test]
    fn the_layout_dump_reports_each_text_of_a_box_with_several() {
        let css = "body { margin: 0 } .a { width: 200px; flex-direction: row } .a::before { content: \"1. \" }";
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(css);
        let texts = unsafe {
            let root = host.doc.root;
            let node = host.doc.create_node(Tag::View);
            host.doc.set_class_list(node, "a");
            let run = host.doc.create_node(Tag::Text);
            host.doc.set_attr(run, "data-bake-text", Some(""));
            host.doc.set_text(run, "First");
            host.doc.insert_node(node, run, std::ptr::null_mut());
            host.doc.insert_node(root, node, std::ptr::null_mut());
            host.commit_current();
            (&(*node).children).iter().map(|&c| c as usize).collect::<Vec<_>>()
        };
        assert_eq!(texts.len(), 2);
        let counts = |record: &dyn Fn(&mut DrawnText)| {
            let mut drawn = DrawnText::default();
            record(&mut drawn);
            dumped(&host, &drawn)["nodes"][0]["drawnTexts"].clone()
        };
        let one_wrong = counts(&|d| {
            d.lines(texts[0], 1);
            d.lines(texts[1], 2);
        });
        assert_eq!(one_wrong, serde_json::json!([[1, 1], [2, 1]]));
        // A text that one painter left out has no count, and the judge does not take it for compared.
        let one_missing = counts(&|d| {
            d.lines(texts[0], 1);
            d.left_out(texts[1], NotDrawn::Clipped);
        });
        assert_eq!(one_missing, serde_json::json!([[1, 1], [null, 1]]));
    }

    #[test]
    fn a_field_that_a_layer_drew_is_not_left_out_with_the_page_under_it() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        let (page, field) = unsafe {
            let root = host.doc.root;
            let page = host.doc.create_node(Tag::View);
            let field = host.doc.create_node(Tag::TextInput);
            host.doc.set_attr(field, "placeholder", Some("hint"));
            host.doc.insert_node(page, field, std::ptr::null_mut());
            host.doc.insert_node(root, page, std::ptr::null_mut());
            (page as usize, field as usize)
        };
        host.commit_current();
        let mut drawn = DrawnText::default();
        drawn.left_out(page, NotDrawn::Clipped);
        assert_eq!(dumped(&host, &drawn)["nodes"][1]["notDrawn"], "clipped");
        drawn.lines(field, 1);
        let dump = dumped(&host, &drawn);
        assert!(dump["nodes"][1].get("notDrawn").is_none(), "{dump}");
        assert_eq!(dump["nodes"][1]["drawnLines"], 1, "{dump}");
    }

    #[test]
    fn the_layout_dump_reports_the_lines_a_text_field_draws() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(".f { width: 300px; height: 90px }");
        let cases = [
            ("a\nb\n", "", false, Some(3)),
            ("one", "", false, Some(1)),
            ("", "hint", false, Some(1)),
            ("", "a\nb", false, Some(2)),
            ("a\nb", "", true, Some(1)),
            ("", "a\nb", true, Some(2)),
            ("", "", false, None),
        ];
        for (value, placeholder, secure, _) in cases {
            unsafe {
                let root = host.doc.root;
                let field = host.doc.create_node(Tag::TextInput);
                host.doc.set_class_list(field, "f");
                host.doc.set_attr(field, "multiline", Some("true"));
                host.doc.set_attr(field, "securetextentry", secure.then_some("true"));
                host.doc.set_attr(field, "value", Some(value));
                host.doc.set_attr(field, "placeholder", Some(placeholder));
                host.doc.insert_node(root, field, std::ptr::null_mut());
            }
        }
        host.commit_current();
        let dump: serde_json::Value = serde_json::from_str(&host.layout_dump_json()).unwrap();
        for (i, (.., drawn)) in cases.into_iter().enumerate() {
            let node = &dump["nodes"][i];
            assert_eq!(node.get("drawnLines").and_then(|v| v.as_u64()), drawn, "{node}");
        }
    }
}
