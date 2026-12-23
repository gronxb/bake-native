use super::page_look::Signal;
use super::*;
use crate::page_appearance::{covers_page, named_scheme, Surface};
use bake_css::ColorScheme;

/// How many boxes inside each other may stand between a page and the one that paints it.
const MAX_WRAPPERS: u8 = 3;

/// The answer of [`DocCore::page_look`].
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PageLook {
    pub page_is_dark: bool,
    pub bar_is_dark: bool,
    /// The opaque colour the app paints behind the page (ARGB): its own, else the document's. 0: it
    /// paints none, and [`DocCore::canvas_argb`] shows.
    pub page_argb: u32,
    pub canvas_argb: u32,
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
        let canvas_argb = self.canvas_argb();
        let page_argb = match surface {
            Surface::Color(argb) => argb,
            _ if self.root_bg_argb() != 0 => canvas_argb,
            _ => 0,
        };
        // Where nothing is painted the canvas shows, and its colour is known.
        let surface = surface.over(Surface::Color(canvas_argb));
        PageLook {
            page_is_dark: surface.is_dark(scheme, self.dark_mode),
            bar_is_dark: Surface::of(bar_argb, false).over(surface).is_dark(scheme, self.dark_mode),
            page_argb,
            canvas_argb,
        }
    }

    /// The root over body and html. Their colours count as painted: mixed with the canvas.
    unsafe fn document_surface(&self) -> (Surface, Option<ColorScheme>) {
        let (image_behind, scheme) = self.css.page_image_and_scheme();
        let root = self.root;
        if root.is_null() {
            return (if image_behind { Surface::Unknown } else { Surface::Clear }, scheme);
        }
        page_look::mark(root, page_look::READ);
        let covered = self.root_own_argb() >> 24 == 0xff;
        let surface = if has_image(root) || (image_behind && !covered) {
            Surface::Unknown
        } else if self.root_bg_argb() == 0 {
            Surface::Clear
        } else {
            Surface::Color(self.canvas_argb())
        };
        (surface, node_scheme(root, scheme))
    }

    /// `node` over the boxes around it and the document.
    unsafe fn surface_with_ancestors(&self, node: *const Node) -> (Surface, Option<ColorScheme>) {
        if node.is_null() || (*node).is_root {
            return self.document_surface();
        }
        page_look::mark(node, page_look::READ);
        let (behind, scheme) = self.surface_with_ancestors((*node).parent);
        (node_surface(node).over(behind), node_scheme(node, scheme))
    }

    /// The surface and scheme of the boxes in `parent` that fill the page: an app often paints its
    /// page on a wrapper. Of siblings the first that paints wins (a later one is another page of a
    /// stack), and a box inside it wins over it. None: no box fills the page.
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
            let own = node_surface(child);
            let scheme = node_scheme(child, scheme);
            let (inner, scheme) =
                self.inner_surface(child, top, size, scheme, depth - 1).unwrap_or((Surface::Clear, scheme));
            let seen = (inner.over(own), scheme);
            if seen.0 != Surface::Clear {
                return Some(seen);
            }
            clear.get_or_insert(seen);
        }
        clear
    }
}

pub(super) unsafe fn node_surface(node: *const Node) -> Surface {
    Surface::of((*node).computed.background_color, has_image(node))
}

unsafe fn has_image(node: *const Node) -> bool {
    let css_image = (*node).css_computed.as_ref().is_some_and(|css| css.bg.background_image.is_some());
    (*node).kind == Tag::Image || css_image || (*node).computed.gradient.is_active()
}

pub(super) unsafe fn node_scheme(node: *const Node, inherited: Option<ColorScheme>) -> Option<ColorScheme> {
    match (*node).css_computed.as_deref() {
        Some(css) => named_scheme(css, inherited),
        None => inherited,
    }
}
