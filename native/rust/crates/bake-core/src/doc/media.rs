//! `matchMedia` (CSSOM View, section 4.2): JavaScript asks the evaluator that decides `@media`.

use super::DocCore;
use bake_css::{ColorScheme, MediaEnvironment};

impl DocCore {
    /// `MediaQueryList.media`: the query as CSSOM writes it.
    pub fn media_text(query: &str) -> String {
        bake_css::media_text(query)
    }

    /// Whether the media query list matches now, for the size, the color scheme and the density of this document.
    pub fn media_matches(&self, query: &str) -> bool {
        bake_css::media_matches(query, &self.media_environment())
    }

    /// The styles take a new size at the next commit. A question before that gets the answer for the new size, as in a
    /// browser, where a `resize` listener sees it.
    fn media_environment(&self) -> MediaEnvironment {
        let (mut env, _) = self.css.environment();
        env.viewport_width = f64::from(self.viewport_w);
        env.viewport_height = f64::from(self.viewport_h);
        env.device_pixel_ratio = f64::from(self.dpr);
        env.color_scheme = if self.dark_mode { ColorScheme::Dark } else { ColorScheme::Light };
        env
    }

    /// What the host said last with [`DocCore::set_device_media`].
    pub fn device_media(&self) -> bake_css::DeviceMedia {
        self.css.environment().0.device
    }

    /// `on`: a `MediaQueryList` has a listener. Nothing is noted for JavaScript without one.
    pub fn watch_media(&mut self, on: bool) {
        self.media_watch = on.then(|| self.css.environment().1);
    }

    /// Whether the environment of the styles changed since the last answer, while somebody listens. The host's report
    /// after its commit ([`DocCore::has_layout_report`]) includes this. The runtime takes it and tells JavaScript.
    pub fn take_media_report(&mut self) -> bool {
        let due = self.has_media_report();
        if due {
            self.watch_media(true);
        }
        due
    }

    pub(super) fn has_media_report(&self) -> bool {
        self.media_watch.is_some_and(|seen| seen != self.css.environment().1)
    }
}
