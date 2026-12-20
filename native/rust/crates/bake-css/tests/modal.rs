//! `:modal` pseudo-class, Chromium `dialog:modal` / `dialog:modal::backdrop` UA styles,
//! and author full-screen modal overrides.

mod support;
use std::borrow::Cow;

use bake_css::*;

#[derive(Clone)]
struct ModalEl {
    tag: String,
    classes: Vec<String>,
    attrs: Vec<(String, String)>,
    state: ElementState,
}

impl ModalEl {
    fn new(tag: &str) -> Self {
        Self {
            tag: tag.to_owned(),
            classes: Vec::new(),
            attrs: Vec::new(),
            state: ElementState::NONE,
        }
    }
    fn class(mut self, c: &str) -> Self {
        self.classes.push(c.to_owned());
        self
    }
    fn attr(mut self, k: &str, v: &str) -> Self {
        self.attrs.push((k.to_owned(), v.to_owned()));
        self
    }
    fn state(mut self, s: ElementState) -> Self {
        self.state = s;
        self
    }
}

impl CssElement for ModalEl {
    fn tag(&self) -> &str {
        &self.tag
    }
    fn id(&self) -> Option<&str> {
        None
    }
    fn classes(&self) -> &[String] {
        &self.classes
    }
    fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
        self.attrs
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| Cow::Borrowed(v.as_str()))
    }
    fn parent(&self) -> Option<Self> {
        None
    }
    fn previous_sibling(&self) -> Option<Self> {
        None
    }
    fn next_sibling(&self) -> Option<Self> {
        None
    }
    fn first_child(&self) -> Option<Self> {
        None
    }
    fn state(&self) -> ElementState {
        self.state
    }
}

#[test]
fn modal_pseudo_matches_only_when_modal_state_set() {
    let sheet = StyleSheet::new("div { color: red } div:modal { color: blue }");
    let resolver = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[&sheet], MediaEnvironment::new(ColorScheme::Light, 390.0, 844.0));

    let plain = ModalEl::new("div");
    let popover = ModalEl::new("div").state(ElementState::POPOVER_OPEN);
    let modal = ModalEl::new("div").state(ElementState::MODAL);

    let s_plain = resolver.resolve::<_, &str>(&plain, None, None);
    let s_pop = resolver.resolve::<_, &str>(&popover, None, None);
    let s_modal = resolver.resolve::<_, &str>(&modal, None, None);

    assert_eq!(s_plain.color, Rgba::rgb(1.0, 0.0, 0.0));
    assert_eq!(s_pop.color, Rgba::rgb(1.0, 0.0, 0.0));
    assert_eq!(s_modal.color, Rgba::rgb(0.0, 0.0, 1.0));
}

#[test]
fn dialog_modal_ua_styles_and_backdrop_match_chromium() {
    let sheet = StyleSheet::new("");
    let env = MediaEnvironment::new(ColorScheme::Light, 390.0, 844.0);
    let resolver = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[&sheet], env);

    // Closed <dialog> (no [open], not :modal) -> display: none
    let closed = ModalEl::new("dialog");
    assert_eq!(resolver.resolve::<_, &str>(&closed, None, None).display, CssDisplay::None);

    // Non-modal <dialog open> -> display: block, static positioning (sheet)
    let sheet_dlg = ModalEl::new("dialog").attr("open", "");
    let s_sheet = resolver.resolve::<_, &str>(&sheet_dlg, None, None);
    assert_eq!(s_sheet.display, CssDisplay::Block);
    assert_eq!(s_sheet.position, CssPosition::Static);
    assert!(resolver.resolve_pseudo(&sheet_dlg, PseudoElement::Backdrop, &s_sheet).is_none());

    // Modal <dialog> (even without [open]) -> dialog:modal UA rule wins with display: block
    let modal_dlg = ModalEl::new("dialog").state(ElementState::MODAL);
    let s_modal = resolver.resolve::<_, &str>(&modal_dlg, None, None);
    assert_eq!(s_modal.display, CssDisplay::Block);
    assert_eq!(s_modal.position, CssPosition::Fixed);
    assert_eq!(s_modal.top, Length::Px(0.0));
    assert_eq!(s_modal.right, Length::Px(0.0));
    assert_eq!(s_modal.bottom, Length::Px(0.0));
    assert_eq!(s_modal.left, Length::Px(0.0));
    assert_eq!(s_modal.margin.top, Length::Auto);
    assert_eq!(s_modal.margin.right, Length::Auto);
    assert_eq!(s_modal.margin.bottom, Length::Auto);
    assert_eq!(s_modal.margin.left, Length::Auto);
    assert_eq!(s_modal.overflow_x, CssOverflow::Auto);
    assert_eq!(s_modal.overflow_y, CssOverflow::Auto);
    assert_eq!(s_modal.declared.get("width").map(String::as_str), Some("fit-content"));
    assert_eq!(s_modal.declared.get("height").map(String::as_str), Some("fit-content"));
    // calc(100% - 6px - 2em) at 16px font-size => calc(100% - 38px)
    assert_eq!(s_modal.max_width, Length::Calc { px: -38.0, percent: 100.0 });
    assert_eq!(s_modal.max_height, Length::Calc { px: -38.0, percent: 100.0 });

    // dialog:modal::backdrop -> rgba(0, 0, 0, 0.1)
    let backdrop = resolver
        .resolve_pseudo(&modal_dlg, PseudoElement::Backdrop, &s_modal)
        .expect("dialog:modal::backdrop should resolve");
    let bg = backdrop.background_color.expect("backdrop background_color");
    assert!(bg.is_close(&Rgba::new(0.0, 0.0, 0.0, 0.1), 0.005), "got {bg:?}");
}

#[test]
fn author_fullscreen_modal_overrides_ua_styles() {
    let sheet = StyleSheet::new(
        r#"
        .full:modal {
            width: 100vw;
            height: 100dvh;
            max-width: none;
            max-height: none;
            margin: 0;
        }
        .full:modal::backdrop {
            background-color: rgba(10, 20, 30, 0.5);
        }
        "#,
    );
    let env = MediaEnvironment::new(ColorScheme::Light, 390.0, 844.0);
    let resolver = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[&sheet], env);

    let full = ModalEl::new("dialog").class("full").state(ElementState::MODAL);
    let s = resolver.resolve::<_, &str>(&full, None, None);
    assert_eq!(s.display, CssDisplay::Block);
    assert_eq!(s.position, CssPosition::Fixed);
    assert_eq!(s.width, Length::Px(390.0));
    assert_eq!(s.height, Length::Px(844.0));
    assert_eq!(s.max_width, Length::None);
    assert_eq!(s.max_height, Length::None);
    assert_eq!(s.margin.top, Length::Px(0.0));
    assert_eq!(s.margin.left, Length::Px(0.0));

    let backdrop = resolver
        .resolve_pseudo(&full, PseudoElement::Backdrop, &s)
        .expect("author backdrop");
    let bg = backdrop.background_color.expect("author backdrop bg");
    assert!(bg.is_close(&Rgba::from_u8(10.0, 20.0, 30.0, 0.5), 0.01), "got {bg:?}");
}
