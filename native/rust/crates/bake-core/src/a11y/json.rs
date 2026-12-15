//! JSON serialization for [`AxNodeSnapshot`] (`bake inspect a11y` wire shape).

use std::fmt::Write;

use super::role::TriState;
use super::snapshot::AxNodeSnapshot;
use crate::doc::json_escape;

fn write_num(out: &mut String, v: f64) {
    if v.is_finite() {
        let _ = write!(out, "{v}");
    } else {
        out.push_str("null");
    }
}

fn write_key(out: &mut String, k: &str) {
    out.push(',');
    json_escape(k, out);
    out.push(':');
}

fn tri_state_json(v: TriState) -> &'static str {
    match v {
        TriState::True => "true",
        TriState::False => "false",
        TriState::Mixed => "\"mixed\"",
    }
}

fn write_states_json(snap: &AxNodeSnapshot, out: &mut String) {
    let mut states = String::new();
    for (k, on) in [
        ("focused", snap.focused),
        ("modal", snap.modal),
        ("disabled", snap.disabled),
        ("selected", snap.selected),
        ("busy", snap.busy),
        ("invalid", snap.invalid),
        ("required", snap.required),
    ] {
        if on {
            write_key(&mut states, k);
            states.push_str("true");
        }
    }
    if let Some(c) = snap.checked {
        write_key(&mut states, "checked");
        states.push_str(if snap.checked_mixed {
            "\"mixed\""
        } else if c {
            "true"
        } else {
            "false"
        });
    }
    if let Some(p) = snap.pressed {
        write_key(&mut states, "pressed");
        states.push_str(tri_state_json(p));
    }
    if let Some(e) = snap.expanded {
        write_key(&mut states, "expanded");
        states.push_str(if e { "true" } else { "false" });
    }
    if let Some(h) = &snap.has_popup {
        write_key(&mut states, "hasPopup");
        json_escape(h, &mut states);
    }
    if let Some(live) = match snap.live_region {
        1 => Some("polite"),
        2 => Some("assertive"),
        _ => None,
    } {
        write_key(&mut states, "live");
        json_escape(live, &mut states);
    }
    if !states.is_empty() {
        states.replace_range(0..1, "{");
        states.push('}');
        out.push_str(",\"states\":");
        out.push_str(&states);
    }
}

fn write_range_json(snap: &AxNodeSnapshot, out: &mut String) {
    if snap.range_min.is_none()
        && snap.range_max.is_none()
        && snap.range_now.is_none()
        && snap.value_text.is_empty()
    {
        return;
    }
    let mut range = String::new();
    for (k, v) in [
        ("min", snap.range_min),
        ("max", snap.range_max),
        ("now", snap.range_now),
    ] {
        if let Some(v) = v {
            write_key(&mut range, k);
            write_num(&mut range, v);
        }
    }
    if !snap.value_text.is_empty() {
        write_key(&mut range, "text");
        json_escape(&snap.value_text, &mut range);
    }
    range.replace_range(0..1, "{");
    range.push('}');
    out.push_str(",\"range\":");
    out.push_str(&range);
}

impl AxNodeSnapshot {
    /// The tree as JSON, in `bake inspect a11y`'s shape: nested `{role, name, description, value,
    /// testId, level, rect, states, range, children}`, where `name` is the accessible name,
    /// `description` the accessible description (`aria-describedby`), `rect` the frame in the
    /// root's coordinates, and `states` only the states that are set (`checked`, `pressed`,
    /// `expanded` also when false).
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"role\":");
        json_escape(self.role.aria_name(), out);
        for (k, v) in [
            ("name", &self.label),
            ("description", &self.hint),
            ("value", &self.value),
            ("testId", &self.test_id),
        ] {
            if !v.is_empty() {
                write_key(out, k);
                json_escape(v, out);
            }
        }
        if self.heading_level > 0 {
            let _ = write!(out, ",\"level\":{}", self.heading_level);
        }
        out.push_str(",\"rect\":[");
        for (i, v) in [self.frame.x, self.frame.y, self.frame.w, self.frame.h]
            .into_iter()
            .enumerate()
        {
            if i > 0 {
                out.push(',');
            }
            // f32 as written (47.92, not 47.91999816894531); a frame is always finite.
            let _ = write!(out, "{}", if v.is_finite() { v } else { 0.0 });
        }
        out.push(']');
        write_states_json(self, out);
        write_range_json(self, out);
        // The element's own text is a static text child, as in Chromium's tree, unless it is the
        // element's name already (a text node, a button named by its content).
        let own_text = !self.text.is_empty() && self.text != self.label;
        if own_text || !self.children.is_empty() {
            out.push_str(",\"children\":[");
            if own_text {
                out.push_str("{\"role\":\"text\",\"name\":");
                json_escape(&self.text, out);
                let _ = write!(
                    out,
                    ",\"rect\":[{},{},{},{}]}}",
                    self.frame.x, self.frame.y, self.frame.w, self.frame.h
                );
            }
            for (i, c) in self.children.iter().enumerate() {
                if own_text || i > 0 {
                    out.push(',');
                }
                c.write_json(out);
            }
            out.push(']');
        }
        out.push('}');
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::a11y::AxRole;
    use crate::style::Frame;

    fn empty_snapshot(role: AxRole) -> AxNodeSnapshot {
        AxNodeSnapshot {
            node_key: 1,
            role,
            label: String::new(),
            value: String::new(),
            value_text: String::new(),
            hint: String::new(),
            test_id: String::new(),
            text: String::new(),
            frame: Frame {
                x: 1.0,
                y: 2.0,
                w: 30.0,
                h: 40.0,
            },
            disabled: false,
            focused: false,
            focusable: false,
            selected: false,
            modal: false,
            busy: false,
            invalid: false,
            required: false,
            has_popup: None,
            checked: None,
            checked_mixed: false,
            pressed: None,
            expanded: None,
            heading_level: 0,
            live_region: 0,
            range_min: None,
            range_max: None,
            range_now: None,
            children: Vec::new(),
        }
    }

    #[test]
    fn write_json_minimal_omits_empty_fields_and_handles_non_finite_rect() {
        let mut snap = empty_snapshot(AxRole::Generic);
        snap.frame.x = f32::NAN;
        let mut out = String::new();
        snap.write_json(&mut out);
        assert_eq!(out, r#"{"role":"generic","rect":[0,2,30,40]}"#);
    }

    #[test]
    fn write_json_serializes_states_range_and_own_text_child() {
        let mut snap = empty_snapshot(AxRole::Slider);
        snap.label = "Volume".into();
        snap.hint = "Adjust audio".into();
        snap.test_id = "vol".into();
        snap.text = "50%".into();
        snap.focused = true;
        snap.checked = Some(true);
        snap.checked_mixed = true;
        snap.pressed = Some(TriState::False);
        snap.expanded = Some(true);
        snap.has_popup = Some("listbox".into());
        snap.live_region = 1;
        snap.range_min = Some(0.0);
        snap.range_max = Some(100.0);
        snap.range_now = Some(f64::INFINITY);
        snap.value_text = "half".into();

        let mut out = String::new();
        snap.write_json(&mut out);
        assert!(out.contains(r#""role":"slider","name":"Volume","description":"Adjust audio","testId":"vol""#));
        assert!(out.contains(r#""states":{"focused":true,"checked":"mixed","pressed":false,"expanded":true,"hasPopup":"listbox","live":"polite"}"#));
        assert!(out.contains(r#""range":{"min":0,"max":100,"now":null,"text":"half"}"#));
        assert!(out.contains(r#""children":[{"role":"text","name":"50%","rect":[1,2,30,40]}]"#));
    }

    #[test]
    fn write_json_suppresses_duplicate_static_text_when_equal_to_label() {
        let mut snap = empty_snapshot(AxRole::Button);
        snap.label = "Save".into();
        snap.text = "Save".into();
        let mut out = String::new();
        snap.write_json(&mut out);
        assert!(!out.contains("\"children\""));
    }
}
