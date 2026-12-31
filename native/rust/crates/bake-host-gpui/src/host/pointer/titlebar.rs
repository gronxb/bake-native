//! Hit-test the overlay using the same painted nodes as an ordinary press.
use super::{AxRole, BakeDesktopHost, HANDLER_POINTER, HANDLER_PRESS, effective_role};
use bake_core::style_keys::{HANDLER_BUTTON, HANDLER_PRESS_STATE, HANDLER_WHEEL};
use bake_core::tags::{
    VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_SVG, VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};

impl BakeDesktopHost {
    pub(crate) fn can_drag_titlebar(&self, x: f32, y: f32) -> bool {
        if !self.titlebar_overlay
            || !(0.0..crate::window::TITLEBAR_HEIGHT).contains(&y)
            || !(0.0..self.doc.viewport_w).contains(&x)
            || self.doc.has_modal()
            || self.sheet_hit(x, y).is_some()
        {
            return false;
        }

        // SAFETY: the document owns the hit and its ancestors for this read-only walk.
        // Only decorative content may start a drag. A label inside a button, for
        // example, must leave its entire press sequence to the enclosing button.
        unsafe {
            let mut hit = self.doc.hit_test(x, y);
            while let Some(node) = hit.as_ref() {
                if !matches!(
                    node.effective_view_kind(),
                    VIEW_KIND_VIEW
                        | VIEW_KIND_TEXT
                        | VIEW_KIND_IMAGE
                        | VIEW_KIND_SVG
                        | VIEW_KIND_HEADER
                ) || node.handlers
                    & (HANDLER_PRESS
                        | HANDLER_POINTER
                        | HANDLER_BUTTON
                        | HANDLER_PRESS_STATE
                        | HANDLER_WHEEL)
                    != 0
                    || node.tab_index.is_some()
                    || node.control.is_some()
                    || matches!(
                        effective_role(hit),
                        AxRole::Button | AxRole::Link | AxRole::Tab | AxRole::MenuItem
                    )
                {
                    return false;
                }
                hit = node.parent;
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::tags::Tag;

    #[test]
    fn titlebar_drag_only_claims_the_visible_overlay_strip() {
        let mut host = BakeDesktopHost::new(400., 200., 1.);
        assert!(!host.can_drag_titlebar(100., 10.));
        host.titlebar_overlay = true;
        assert!(host.can_drag_titlebar(0., 0.));
        assert!(host.can_drag_titlebar(100., 33.99));
        assert!(!host.can_drag_titlebar(100., 34.));
        assert!(!host.can_drag_titlebar(100., -1.));
        assert!(!host.can_drag_titlebar(400., 1.));
    }

    #[test]
    fn titlebar_yields_to_modal_content_and_backdrop() {
        let mut host = BakeDesktopHost::new(600., 200., 1.);
        host.titlebar_overlay = true;
        let js = format!(
            "var dialog = __bn.create({}); __bn.insert(__bn.root(), dialog, null);
             __bn.commit(); __bn.showModal(dialog); __bn.commit();",
            Tag::Modal as u32
        );
        host.boot_hermes_and_eval(js.as_bytes(), "titlebar_modal.js")
            .unwrap();
        host.build_scene(600., 200., 1.);
        assert!(host.doc.has_modal());
        assert!(!host.can_drag_titlebar(200., 10.));
    }

    #[test]
    fn titlebar_keeps_nested_buttons_inputs_and_scroll_regions_interactive() {
        let mut host = BakeDesktopHost::new(600., 200., 1.);
        host.titlebar_overlay = true;
        host.load_stylesheet(".row { display: flex; flex-direction: row; width: 600px; height: 34px } .item { width: 60px; height: 34px }");
        let js = format!(
            r#"
            var row = __bn.create({view});
            __bn.className(row, "row");
            __bn.insert(__bn.root(), row, null);
            function add(parent, tag) {{
                var item = __bn.create(tag);
                __bn.className(item, "item");
                __bn.insert(parent, item, null);
                return item;
            }}
            var button = add(row, {view});
            __bn.handlers(button, {press});
            add(button, {view});
            add(row, {input});
            add(row, {scroll});
            __bn.handlers(add(row, {view}), {pointer});
            add(row, {view});
            __bn.commit();
            "#,
            view = Tag::View as u32,
            input = Tag::TextInput as u32,
            scroll = Tag::ScrollView as u32,
            press = HANDLER_PRESS,
            pointer = HANDLER_POINTER,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "titlebar.js")
            .unwrap();
        host.build_scene(600., 200., 1.);
        for x in [30., 90., 150., 210.] {
            assert!(!host.can_drag_titlebar(x, 16.), "x={x}");
        }
        assert!(host.can_drag_titlebar(270., 16.));
    }
}
