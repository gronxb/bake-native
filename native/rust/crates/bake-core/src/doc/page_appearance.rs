use super::*;
use crate::page_appearance::{covers_page, Surface};
use bake_css::ColorScheme;

/// How many boxes inside each other may stand between a page and the one that paints it.
const MAX_WRAPPERS: u8 = 3;

impl DocCore {
    /// The host shows `page` on a screen of its own, for as long as the node lives: it no longer
    /// answers for the page it was pushed over.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn set_on_own_screen(&mut self, page: *mut Node) {
        if !page.is_null() {
            (*page).on_own_screen = true;
        }
    }

    /// Whether text over the top of `page` stands on a dark page ([`crate::page_appearance`]):
    /// over the header's own `header_argb` (0: it has none), else over `page` with what is behind
    /// and inside it. Null stands for the document root.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn page_is_dark(&self, page: *const Node, header_argb: u32) -> bool {
        let (surface, scheme) = self.page_surface(page);
        // Where nothing is painted the canvas shows, and its color is known.
        let surface = match surface {
            Surface::Clear => Surface::Color(self.canvas_argb()),
            painted => painted,
        };
        Surface::of(header_argb, false).over(surface).is_dark(scheme)
    }

    /// The opaque color the app paints behind `page` (ARGB, null: the document root): the page's
    /// own, else the root's, html's or body's. 0 when it paints none: [`Self::canvas_argb`] shows.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn page_background_argb(&self, page: *const Node) -> u32 {
        match self.page_surface(page).0 {
            Surface::Color(argb) => argb,
            _ if self.root_bg_argb() != 0 => self.canvas_argb(),
            _ => 0,
        }
    }

    unsafe fn page_surface(&self, page: *const Node) -> (Surface, ColorScheme) {
        let page: *const Node = if page.is_null() { self.root } else { page };
        let (mut surface, mut scheme) = self.surface_of_ancestors_and(page);
        if !page.is_null() {
            let size = if (*page).is_root {
                (self.viewport_w, self.viewport_h)
            } else {
                let frame = self.layout.frame((*page).layout_id);
                (frame.w, frame.h)
            };
            if let Some(inner) = self.inner_surface(page, 0.0, size, scheme, MAX_WRAPPERS) {
                surface = inner.0.over(surface);
                scheme = inner.1;
            }
        }
        (surface, scheme)
    }

    /// The root over body and html. Their colors count as painted: mixed with the canvas.
    unsafe fn document_surface(&self) -> (Surface, ColorScheme) {
        let (image_behind, scheme) = self.css.page_image_and_scheme();
        let root = self.root;
        let scheme = if root.is_null() { scheme } else { node_scheme(root).unwrap_or(scheme) };
        let covered = self.root_own_argb() >> 24 == 0xff;
        let surface = if (!root.is_null() && has_image(root)) || (image_behind && !covered) {
            Surface::Unknown
        } else if self.root_bg_argb() == 0 {
            Surface::Clear
        } else {
            Surface::Color(self.canvas_argb())
        };
        (surface, scheme)
    }

    /// `node` over its ancestors and the document.
    unsafe fn surface_of_ancestors_and(&self, node: *const Node) -> (Surface, ColorScheme) {
        if node.is_null() || (*node).is_root {
            return self.document_surface();
        }
        let (behind, scheme) = self.surface_of_ancestors_and((*node).parent);
        (node_surface(node).over(behind), node_scheme(node).unwrap_or(scheme))
    }

    /// The surface and scheme of the boxes in `parent` that fill the page: an app often paints its
    /// page on a wrapper. Of siblings the first that paints wins (a later one is another page of a
    /// stack), and a box inside it wins over it. None: no box fills the page.
    unsafe fn inner_surface(
        &self,
        parent: *const Node,
        top: f32,
        size: (f32, f32),
        scheme: ColorScheme,
        depth: u8,
    ) -> Option<(Surface, ColorScheme)> {
        if depth == 0 {
            return None;
        }
        let mut clear = None;
        for &child in &(*parent).children {
            if child.is_null()
                || (*child).removed
                || (*child).on_own_screen
                || (*child).computed.is_hidden()
                || self.overlays.is_open(child)
            {
                continue;
            }
            let frame = self.layout.frame((*child).layout_id);
            let top = top + frame.y;
            if !covers_page(top, (frame.w, frame.h), size) {
                continue;
            }
            let own = node_surface(child);
            let scheme = node_scheme(child).unwrap_or(scheme);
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

unsafe fn node_surface(node: *const Node) -> Surface {
    Surface::of((*node).computed.background_color, has_image(node))
}

unsafe fn has_image(node: *const Node) -> bool {
    let css_image = (*node).css_computed.as_ref().is_some_and(|css| css.bg.background_image.is_some());
    (*node).kind == Tag::Image || css_image || (*node).computed.gradient.is_active()
}

unsafe fn node_scheme(node: *const Node) -> Option<ColorScheme> {
    (*node).css_computed.as_ref().map(|css| css.color_scheme)
}
