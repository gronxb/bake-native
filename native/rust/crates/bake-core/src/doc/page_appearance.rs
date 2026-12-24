use super::page_look::Signal;
use super::*;
use crate::page_appearance::{covers_page, named_scheme, Opacity, Surface};
use bake_css::ColorScheme;

/// How many boxes inside each other may stand between a page and the one that paints it.
const MAX_WRAPPERS: u8 = 3;

/// The answer of [`DocCore::page_look`].
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PageLook {
    pub page_is_dark: bool,
    pub bar_is_dark: bool,
    /// The opaque colour that paints the page (ARGB). 0: none does, or it is not one colour.
    pub page_argb: u32,
}

impl DocCore {
    /// The host shows `page` on a screen of its own, for as long as the node lives: it no longer
    /// answers for the page it was pushed over.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn set_on_own_screen(&mut self, page: *mut Node) {
        if !page.is_null() {
            (*page).on_own_screen = true;
            self.page_look_touched(page, Signal::OwnScreen);
        }
    }

    /// Whether text over the top of `page` and text in a bar over it stand on something dark
    /// ([`crate::page_appearance`]): `page` with what is behind and inside it, and over that the
    /// bar's own `bar_argb` (0: the page shows through). Null stands for the document root.
    ///
    /// Keep the answer until [`Self::page_look_version`] changes.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn page_look(&self, page: *const Node, bar_argb: u32) -> PageLook {
        let page: *const Node = if page.is_null() { self.root } else { page };
        let (mut surface, mut scheme) = self.surface_with_ancestors(page);
        if !page.is_null() {
            page_look::mark(page, page_look::PAGE);
            let size = if (*page).is_root {
                (self.viewport_w, self.viewport_h)
            } else {
                let frame = self.layout.frame((*page).layout_id);
                (frame.w, frame.h)
            };
            self.page_look.searched_page(size);
            if let Some(inner) = self.inner_surface(page, 0.0, size, scheme, MAX_WRAPPERS) {
                surface = inner.0.over(surface);
                scheme = inner.1;
            }
        }
        PageLook {
            page_is_dark: surface.is_dark(scheme, self.dark_mode),
            bar_is_dark: Surface::of(bar_argb, false).over(surface).is_dark(scheme, self.dark_mode),
            page_argb: surface.color(),
        }
    }

    /// `node` over the boxes around it, down to html and body.
    unsafe fn surface_with_ancestors(&self, node: *const Node) -> (Surface, Option<ColorScheme>) {
        if node.is_null() {
            return self.css.page_surface();
        }
        page_look::mark(node, page_look::READ);
        let (behind, scheme) = self.surface_with_ancestors((*node).parent);
        (node_surface(node).over(behind), node_scheme(node, scheme))
    }

    /// The surface and scheme of the boxes in `parent` that fill the page: an app often paints its
    /// page on a wrapper. Of siblings the first that paints wins (a later one is another page of a
    /// stack), and a box inside it wins over it. One at opacity 0 is not there, and one that is
    /// partly transparent has no colour that is known. None: no box fills the page.
    unsafe fn inner_surface(
        &self,
        parent: *const Node,
        top: f32,
        size: (f32, f32),
        scheme: Option<ColorScheme>,
        depth: u8,
    ) -> Option<(Surface, Option<ColorScheme>)> {
        if depth == 0 {
            return None;
        }
        page_look::mark(parent, page_look::CHILDREN);
        let mut clear = None;
        for &child in &(*parent).children {
            if child.is_null() || (*child).removed {
                continue;
            }
            if (*child).on_own_screen || (*child).computed.is_hidden() || self.overlays.is_open(child) {
                page_look::mark(child, page_look::READ);
                continue;
            }
            let frame = self.layout.frame((*child).layout_id);
            let top = top + frame.y;
            if !covers_page(top, (frame.w, frame.h), size) {
                continue;
            }
            page_look::mark(child, page_look::READ);
            let opacity = Opacity::of((*child).computed.opacity);
            if opacity == Opacity::Zero {
                continue;
            }
            let own = node_surface(child);
            let scheme = node_scheme(child, scheme);
            let (inner, scheme) =
                self.inner_surface(child, top, size, scheme, depth - 1).unwrap_or((Surface::Clear, scheme));
            let seen = (inner.over(own).seen_at(opacity), scheme);
            if seen.0 != Surface::Clear {
                return Some(seen);
            }
            clear.get_or_insert(seen);
        }
        clear
    }
}

pub(super) unsafe fn node_surface(node: *const Node) -> Surface {
    let computed = &(*node).computed;
    let css_image = (*node).css_computed.as_ref().is_some_and(|css| css.bg.background_image.is_some());
    let has_image = (*node).kind == Tag::Image || css_image || computed.gradient.is_active();
    // The root holds a copy of html's or body's colour (restyle.rs) without the image over it.
    // `page_surface` already counts both, so here only a colour set on the root itself does.
    let copied = (*node).is_root && (*node).style.get(StyleKey::BackgroundColor).is_none();
    Surface::of(if copied { 0 } else { computed.background_color }, has_image)
}

pub(super) unsafe fn node_scheme(node: *const Node, inherited: Option<ColorScheme>) -> Option<ColorScheme> {
    match (*node).css_computed.as_deref() {
        Some(css) => named_scheme(css, inherited),
        None => inherited,
    }
}
