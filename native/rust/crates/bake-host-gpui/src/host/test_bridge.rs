//! Parity5 / headless test helpers: layout JSON dump, container scroll helper, and stateful
//! test actions (`tap`, `focus`, `fill`, `key`).

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;
use bake_jsi::JsiValue;

use super::{BakeDesktopHost, field_lines};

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

fn abs_doc_rect(node: *mut Node) -> (f32, f32, f32, f32) {
    unsafe {
        let f = (*node).applied.frame.unwrap_or_default();
        let mut x = f.x;
        let mut y = f.y;
        let w = f.w;
        let h = f.h;
        let mut p = (*node).parent;
        while !p.is_null() {
            let pf = (*p).applied.frame.unwrap_or_default();
            x += pf.x - (*p).scroll_x;
            y += pf.y - (*p).scroll_y;
            p = (*p).parent;
        }
        (x, y, w, h)
    }
}

impl BakeDesktopHost {
    pub fn layout_dump_json(&self) -> String {
        let raw = unsafe { self.doc.layout_dump_json() };
        let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return raw;
        };
        let font_name = self
            .state
            .default_font_family
            .as_ref()
            .map_or("system-ui", |s| s.as_ref())
            .to_owned();
        if let Some(nodes) = val.get_mut("nodes").and_then(|v| v.as_array_mut()) {
            for n in nodes.iter_mut() {
                if let Some(obj) = n.as_object_mut() {
                    let (is_text_role, has_text) = {
                        let role = obj.get("role").and_then(|v| v.as_str()).unwrap_or("");
                        let txt = obj.get("text").and_then(|v| v.as_str()).unwrap_or("");
                        (
                            role == "text",
                            !txt.is_empty(),
                        )
                    };
                    if has_text && is_text_role {
                        obj.insert("font".into(), serde_json::Value::String(font_name.clone()));
                    }
                    // Fields break lines themselves. An inline paragraph is drawn from the core's lines,
                    // and a plain text is broken again while painting, which keeps no count.
                    let field = obj.get("field");
                    let part = |key: &str| field.and_then(|f| f.get(key)).and_then(|v| v.as_str());
                    let drawn = match (part("shows"), part("text")) {
                        (Some("value"), Some(value)) => Some(field_lines(value).count()),
                        (Some("placeholder"), _) => Some(1),
                        _ => None,
                    };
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
                let id = unsafe { u64::from((*node).layout_id) };
                let vh = self.doc.viewport_h.max(1.0);
                let (mut x, mut y, w, h) = abs_doc_rect(node);
                if y + h > vh || y < 0.0 {
                    let desired = (y - vh * 0.4).max(0.0);
                    unsafe {
                        self.set_live_scroll(self.doc.root, 0.0, desired);
                    }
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

    #[test]
    fn the_layout_dump_keeps_the_error_of_a_failed_line_count() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet("body { margin: 0 } .none { display: block; width: 0 }");
        unsafe {
            let root = host.doc.root;
            let text = host.doc.create_node(Tag::Text);
            host.doc.set_class_list(text, "none");
            host.doc.set_text(text, "aa");
            host.doc.insert_node(root, text, std::ptr::null_mut());
        }
        host.commit_current();
        let dump: serde_json::Value = serde_json::from_str(&host.layout_dump_json()).unwrap();
        let node = &dump["nodes"][0];
        assert_eq!(node["linesError"], "no content width", "{dump}");
        assert!(node.get("lines").is_none(), "{dump}");
    }

    #[test]
    fn the_layout_dump_reports_the_lines_a_text_field_draws() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(".f { width: 300px; height: 90px }");
        let cases = [("a\nb\n", "", Some(3)), ("one", "", Some(1)), ("", "hint", Some(1)), ("", "", None)];
        for (value, placeholder, _) in cases {
            unsafe {
                let root = host.doc.root;
                let field = host.doc.create_node(Tag::TextInput);
                host.doc.set_class_list(field, "f");
                host.doc.set_attr(field, "multiline", Some("true"));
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
