use super::page_background::Change;
use super::*;
use crate::page_appearance::{is_dark, opaque, over};

/// The answer of [`DocCore::page_look`].
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PageLook {
    /// Whether text over the page has to be light.
    pub page_is_dark: bool,
    /// The same for text in a bar over the page.
    pub bar_is_dark: bool,
    /// [`DocCore::page_color`]. 0: the page has none.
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
            self.page_box_changed(page, Change::OwnScreen);
        }
    }

    /// Whether text over the top of `page` and text in a bar over it have to be light: over the page's own colour
    /// ([`Self::page_color`]), else over what the host's window paints there, `window_argb` when the host app chose
    /// an opaque colour and the canvas otherwise. The bar's own `bar_argb` lies over that (0: the page shows
    /// through). Null stands for the document root.
    ///
    /// Keep the answer until [`Self::page_background_changes`] changes.
    ///
    /// # Safety
    /// `page` is null or a live node of this document.
    pub unsafe fn page_look(&self, page: *const Node, bar_argb: u32, window_argb: u32) -> PageLook {
        let color = self.page_color(page);
        let behind = color.or(opaque(window_argb)).unwrap_or_else(|| self.css.canvas_color_argb());
        PageLook {
            page_is_dark: is_dark(behind),
            bar_is_dark: is_dark(over(bar_argb, behind)),
            page_argb: color.unwrap_or(0),
        }
    }
}
