use crate::{BakeDesktopHost, DesktopHostHandle, JsiValue, PaintContent, PaintRecord};
use gpui::{AnyElement, InteractiveElement, IntoElement, ParentElement, Styled, div};
use serde_json::Value;

type Render = Box<dyn Fn(&Value, ViewEvents) -> AnyElement>;

/// A GPUI element occupying the box laid out by BakeNative for a named custom view.
pub struct ViewDefinition {
    pub(crate) name: &'static str,
    pub(crate) signature: Option<&'static str>,
    render: Render,
}

impl ViewDefinition {
    pub fn new<E: IntoElement>(
        name: &'static str,
        render: impl Fn(&Value, ViewEvents) -> E + 'static,
    ) -> Self {
        Self {
            name,
            signature: None,
            render: Box::new(move |props, events| render(props, events).into_any_element()),
        }
    }

    /// The signature of the view's spec (`manifest.json` `requires.views`). With it, the host
    /// refuses a bundle built with another version of the spec; without it only the name counts.
    pub fn signature(mut self, signature: &'static str) -> Self {
        self.signature = Some(signature);
        self
    }
}

/// A callback sends an event to this instance only. Detached views and old runtimes ignore it.
#[derive(Clone)]
pub struct ViewEvents {
    host: DesktopHostHandle,
    layout_id: u64,
}

impl ViewEvents {
    pub fn emit(&self, name: &str, detail: impl Into<JsiValue>) {
        self.host
            .emit_view_event(self.layout_id, name, detail.into());
    }
}

impl BakeDesktopHost {
    pub(crate) fn view_element(&self, record: &PaintRecord) -> Option<AnyElement> {
        let PaintContent::Custom {
            layout_id,
            type_id,
            payload,
            ..
        } = &record.content
        else {
            return None;
        };
        let view = self.views().get(type_id)?;
        let props =
            serde_json::from_str(payload).unwrap_or_else(|_| Value::String(payload.clone()));
        let events = ViewEvents {
            host: self.host_handle(),
            layout_id: *layout_id,
        };
        // Scope IDs inside the factory to this mount, even when several instances use the same child IDs.
        Some(
            div()
                .id(("bake-view", *layout_id))
                .size_full()
                .child((view.render)(&props, events))
                .into_any_element(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::{custom_view::custom_view_type_id, style_keys::StyleKey};
    use std::{cell::RefCell, rc::Rc};

    #[test]
    fn rendered_instances_receive_props_and_dispatch_to_live_nodes_only() {
        let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
        let rendered = Rc::new(RefCell::new(Vec::new()));
        let output = rendered.clone();
        host.register_view(ViewDefinition::new("Badge", move |props, events| {
            let text = props["text"].as_str().unwrap().to_owned();
            output.borrow_mut().push((text.clone(), events));
            div().child(text)
        }))
        .unwrap();
        assert!(
            host.register_view(ViewDefinition::new("Badge", |_, _| div()))
                .is_err()
        );
        let js = format!(
            r#"
            const root = __bn.root();
            const badge = __bn.createCustom({});
            __bn.style(badge, {}, 120, 0);
            __bn.style(badge, {}, 40, 0);
            __bn.customPayload(badge, JSON.stringify({{text: 'Initial'}}));
            __bn.insert(root, badge, null);
            globalThis.__bnDispatch = (key, type, payload, detail) => {{
                console.log(type + ':' + detail.text);
                if (detail.text === 'remove') __bn.remove(root, badge);
                else __bn.customPayload(badge, JSON.stringify(detail));
                return true;
            }};
            __bn.commit();
        "#,
            custom_view_type_id("Badge"),
            StyleKey::Width as u32,
            StyleKey::Height as u32
        );
        host.boot_hermes_and_eval(js.as_bytes(), "views.js")
            .unwrap();
        let render = |host: &mut BakeDesktopHost| {
            let scene = host.build_scene(300.0, 200.0, 1.0);
            let _element = scene
                .records
                .iter()
                .find_map(|record| host.view_element(record))
                .unwrap();
            rendered.borrow_mut().pop().unwrap()
        };
        let (text, events) = render(&mut host);
        assert_eq!(text, "Initial");
        let select = |text: &str| {
            events.emit(
                "select",
                JsiValue::Object(vec![("text".into(), JsiValue::String(text.into()))]),
            )
        };
        // Simulate a callback from an older generation of the same layout slot.
        let mut stale = events.clone();
        stale.layout_id ^= 2 << 32;
        stale.emit("wrong-generation", JsiValue::Object(vec![]));
        select("Updated");
        host.drain_host_commands();
        assert_eq!(render(&mut host).0, "Updated");
        select("remove");
        select("stale");
        host.drain_host_commands();
        let logs: Vec<_> = host.logs().iter().map(|(_, line)| line.as_str()).collect();
        assert_eq!(logs, ["select:Updated", "select:remove"]);
    }

    #[test]
    fn a_view_may_be_registered_while_the_bundle_runs() {
        let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
        host.register_view(ViewDefinition::new("Early", |_, _| div())).unwrap();
        let js = format!(
            "globalThis.ask = () => [{}, {}, {}].map((id) => __bn.invokeModule('BakeViews', 'isRegistered', [id])).join();
            globalThis.__bnHostEvent = () => console.log(ask());
            console.log(ask());",
            custom_view_type_id("Early"),
            custom_view_type_id("Late"),
            custom_view_type_id("WebView"),
        );
        host.boot_hermes_and_eval(js.as_bytes(), "views.js").unwrap();
        host.register_view(ViewDefinition::new("Late", |_, _| div())).unwrap();
        assert!(host.register_view(ViewDefinition::new("Late", |_, _| div())).is_err());
        host.host_handle().emit_host_event("ask", JsiValue::Null);
        host.drain_host_commands();
        let logs: Vec<_> = host.logs().iter().map(|(_, line)| line.as_str()).collect();
        assert_eq!(logs, ["true,false,false", "true,true,false"]);
    }
}
