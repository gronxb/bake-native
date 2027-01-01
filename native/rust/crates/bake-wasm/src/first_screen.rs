//! Whether a baked first screen shows anything before JavaScript runs (`bake build`, rule `first-screen-empty`).
//!
//! It answers "empty" only when nothing in the tree can draw, whatever the device. It knows no sizes and no places:
//! what is covered, cut off or outside of the screen counts as drawn. What it does not know counts too.

use bake_core::custom_view::CUSTOM_TYPE_CANVAS;
use bake_core::node::Node;
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_INPUT,
    VIEW_KIND_MODAL, VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};
use bake_css::{Conditions, SOME_COLOR};

use crate::session::StudioSession;

impl StudioSession {
    /// True when the loaded first screen certainly shows one empty color. It gets the styles that show the most
    /// ([`Conditions::most_visible`]), so the answer holds on every device. It replaces the stylesheet.
    pub fn is_first_screen_empty(&mut self) -> bool {
        // Only the running app knows the value.
        if !self.detected_params.is_empty() {
            return false;
        }
        let conditions = Conditions::new(&self.embedded_css);
        // SAFETY: the document owns its tree, and nothing changes it after the styles.
        unsafe {
            let (css, colors_change) = conditions.most_visible();
            self.doc.replace_stylesheet(&css);
            self.doc.restyle(1.0, 1.0);
            let root = &*self.doc.root;
            let color = root.computed.background_color;
            // Without one in the styles, the page follows the color scheme.
            let certain =
                color >> 24 == 255 && color != SOME_COLOR && !colors_change && !self.doc.page_has_motion();
            !draws(root, Around { changes: false, page: certain.then_some(color) }, &conditions)
        }
    }
}

/// What the boxes around a node do to it.
#[derive(Clone, Copy)]
struct Around {
    /// One of them has a transition, which can show what is hidden now.
    changes: bool,
    /// The color of the page, when it is certain and nothing shows it in another color here.
    page: Option<u32>,
}

/// Whether the node or something in it can draw.
unsafe fn draws(node: *const Node, mut around: Around, conditions: &Conditions) -> bool {
    let n = &*node;
    if n.removed {
        return false;
    }
    let css = n.css_computed.as_deref();
    if n.get_attr("style").is_some_and(|style| conditions.decide(style))
        || css.is_some_and(|css| !css.motion.animations.is_empty())
    {
        return true;
    }
    let style = &n.computed;
    around.changes |= can_change(n);
    if around.changes {
        around.page = None;
    }
    if style.display == DISPLAY_NONE || (style.opacity <= 0.0 && !around.changes) {
        return false;
    }
    // A child can be visible in a hidden box.
    ((style.inherited.visibility != 1 || around.changes) && draws_itself(n, around))
        || n.children.iter().any(|&child| draws(child, around, conditions))
}

unsafe fn draws_itself(n: &Node, Around { changes, page }: Around) -> bool {
    let style = &n.computed;
    let css = n.css_computed.as_deref();
    let shows = |color: u32| is_visible(color) && Some(color) != page;
    let edges = [
        (style.border_width_top, style.border_color_top),
        (style.border_width_right, style.border_color_right),
        (style.border_width_bottom, style.border_color_bottom),
        (style.border_width_left, style.border_color_left),
        (style.ring_width, style.ring_color),
        (style.outline_width, style.outline_color),
    ];
    // The color of the root is the page.
    if (shows(style.background_color) && !n.is_root)
        || edges.iter().any(|&(width, color)| width > 0.0 && shows(color))
        || style.gradient.is_active()
        || style.shadow.is_visible()
        || style.backdrop_blur > 0.0
        || css.is_some_and(|css| css.bg.has_image() || css.fx.box_shadow.iter().any(|shadow| shadow.color.a > 0.0)
            || !css.fx.backdrop_filter.is_empty())
    {
        return true;
    }
    if let Some(text) = n.text.as_deref().filter(|text| !text.is_empty()) {
        // A line also shows under blanks.
        if style.text_decoration != 0
            || (!text.trim().is_empty()
                && (changes
                    || is_visible(style.inherited.color)
                    || css.is_some_and(|css| css.fx.text_shadow.layers().next().is_some())))
        {
            return true;
        }
    }
    let payload = || n.custom.as_ref().and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref())).unwrap_or("");
    match n.effective_view_kind() {
        // The host draws the bar, also without a title.
        VIEW_KIND_HEADER | VIEW_KIND_TABBAR => !payload().contains("\"hidden\":true"),
        VIEW_KIND_SVG => has_shape(payload()),
        // JavaScript draws a canvas.
        VIEW_KIND_CUSTOM => n.custom_type_id() != CUSTOM_TYPE_CANVAS,
        VIEW_KIND_IMAGE | VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA | VIEW_KIND_VIDEO
        | VIEW_KIND_MODAL => true,
        _ => false,
    }
}

fn can_change(n: &Node) -> bool {
    n.css_computed.as_deref().is_some_and(|css| !css.motion.transitions.is_empty())
}

fn is_visible(argb: u32) -> bool {
    argb >> 24 != 0
}

/// Whether the SVG has a shape, also a clear one: the SVG can have styles of its own.
fn has_shape(svg: &str) -> bool {
    const SHAPES: [&str; 11] =
        ["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "use", "image", "foreignObject"];
    // What is in `<defs>` shows only where a `<use>` names it.
    let drawn = svg.split("<defs").enumerate().map(|(i, part)| match part.split_once("</defs>") {
        Some((_, rest)) if i > 0 => rest,
        _ => part,
    });
    drawn.flat_map(|part| part.split('<').skip(1)).any(|part| {
        let name = part.split(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>').next().unwrap_or("");
        SHAPES.contains(&name)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::tags::Tag;

    #[test]
    fn only_an_element_that_draws_is_a_shape() {
        assert!(has_shape("<svg><g><path d=\"M0 0h9\"/></g></svg>"));
        assert!(has_shape("<svg><line x1=\"1\"/></svg>"));
        assert!(!has_shape("<svg width=\"9\"><title>path</title><linearGradient/></svg>"));
        assert!(!has_shape("") && !has_shape("path"));
        assert!(!has_shape("<svg><defs><circle r=\"9\"/></defs></svg>"));
        assert!(has_shape("<svg><defs><circle id=\"a\" r=\"9\"/></defs><use href=\"#a\"/></svg>"));
    }

    /// Each box is in the one before it: the classes `b` and `a`. The last one has the text, when there is one.
    fn screen(css: &str, boxes: &[&str], text: &str) -> StudioSession {
        let mut session = StudioSession::new();
        session.embedded_css = css.to_owned();
        let doc = &mut session.doc;
        unsafe {
            let mut parent = doc.root;
            for (i, style) in boxes.iter().enumerate() {
                let last = i + 1 == boxes.len();
                let node = doc.create_node(if last && !text.is_empty() { Tag::Text } else { Tag::View });
                doc.set_attr(node, "style", Some(style));
                doc.set_class_list(node, if last { "a" } else { "b" });
                if last && !text.is_empty() {
                    doc.set_text(node, text);
                }
                doc.insert_node(parent, node, std::ptr::null_mut());
                parent = node;
            }
        }
        session
    }

    fn empty(css: &str, boxes: &[&str], text: &str) -> bool {
        screen(css, boxes, text).is_first_screen_empty()
    }

    #[test]
    fn what_hides_on_every_device_hides() {
        assert!(empty("", &[], "") && empty("", &[""], "") && empty("", &[""], " \u{a0}"));
        assert!(!empty("", &[""], "Hi") && !empty("", &["", "height: 0"], "Hi"));
        for style in ["display: none", "opacity: 0", "visibility: hidden", "color: transparent"] {
            assert!(empty("", &[style], "Hi") && empty("", &[style, ""], "Hi"), "{style}");
            assert!(empty(&format!(".a {{ {style} }}"), &[""], "Hi"), "{style}");
        }
        assert!(!empty("", &["visibility: hidden", "visibility: visible"], "Hi"));
        assert!(empty("", &["opacity: 0", "opacity: 1"], "Hi"));
    }

    #[test]
    fn whatever_draws_shows_without_a_text() {
        for style in ["background-color: red", "background: linear-gradient(red, blue)", "border: 1px solid red",
            "outline: 1px solid red", "backdrop-filter: invert(1)", "box-shadow: 0 0 9px red", "box-shadow: 0 0 0 2px red"]
        {
            assert!(!empty("", &[style], ""), "{style}");
            assert!(!empty("", &["", style], ""), "{style}");
        }
        for style in ["text-decoration: underline", "text-decoration: line-through", "background-color: red"] {
            assert!(!empty("", &[style], "\u{a0}"), "{style}");
        }
        assert!(!empty("", &["color: transparent; text-shadow: 0 9px 0 red"], "Hi"));
        assert!(!empty("@media (hover) { .a { backdrop-filter: invert(1) } }", &[""], ""));
        assert!(!empty(".a::before { content: 'x' }", &[""], ""));
        assert!(!empty("body { background: linear-gradient(red, blue) }", &[], ""));
        assert!(!empty("@media (hover) { body { background: url(a.png) } }", &[], ""));
        assert!(empty("@media (hover) { body { background: red } }", &[], ""));
        // Also when a rule for something else takes a color away.
        assert!(empty("body { background: red } @media (hover) { body { background: blue } .c { background: none } }", &[""], ""));
    }

    #[test]
    fn a_rule_that_can_hold_shows_and_one_that_can_hide_does_not_hide() {
        let hidden = ".a { display: none; opacity: 0 }";
        for on in ["(min-width: 9999px)", "(hover)", "print and (color)", "(prefers-color-scheme: dark)"] {
            assert!(!empty(&format!("{hidden} @media {on} {{ .a {{ display: flex; opacity: 1 }} }}"), &[""], "Hi"), "{on}");
            assert!(!empty(&format!("@media {on} {{ .a {{ display: none !important }} }}"), &[""], "Hi"), "{on}");
            assert!(empty(&format!("{hidden} @media {on} {{ .a {{ display: flex }} }}"), &[""], "Hi"), "only one of two");
        }
        // Each condition can hold alone.
        let two = "@media (hover) { .a { display: flex } } @media (width > 9px) { .a { display: none } }";
        assert!(!empty(&format!(".a {{ display: none }} {two}"), &[""], "Hi"));
        // A style attribute, a layer and an important rule.
        assert!(!empty("@media (hover) { .a { opacity: 1 !important } }", &["opacity: 0"], "Hi"));
        assert!(!empty("@layer x { .a { opacity: 0 } @media (hover) { .a { opacity: 1 } } }", &[""], "Hi"));
        assert!(!empty(
            "@layer x { @media (hover) { .a { opacity: 1 !important } } } .a { opacity: 0 !important }", &[""], "Hi"));
        assert!(empty("@supports not (-bake-native: true) { .a { opacity: 1 } } .a { opacity: 0 }", &[""], "Hi"));
        assert!(!empty(":root { --o: 0 } @media (hover) { :root { --o: 1 } }", &["opacity: var(--o)"], "Hi"));
        assert!(!empty("", &["color: light-dark(transparent, red)"], "Hi"));
        assert!(!empty(".a { color: transparent } @media (hover) { .a { color: red } }", &[""], "Hi"));
        assert!(!empty(".a { border: 0 solid } @media (hover) { .a { border: 1px solid red } }", &[""], ""));
    }

    #[test]
    fn what_comes_in_later_shows() {
        let css = "@keyframes in { from { opacity: 0 } } .a { opacity: 0; visibility: hidden";
        assert!(empty(&format!("{css} }}"), &[""], "Hi"));
        for more in ["animation: in 1s", "transition: opacity 1s", "transition: all 0s 1s"] {
            assert!(!empty(&format!("{css}; {more} }}"), &[""], "Hi"), "{more}");
        }
        assert!(!empty("", &["opacity: 0; visibility: hidden; transition: opacity 1s", ""], "Hi"), "around it");
        assert!(empty("", &["opacity: 0; transition: opacity 1s", ""], ""), "nothing to show");
        assert!(!empty(&format!("{css} }} @media (hover) {{ .a {{ transition-duration: 1s }} }}"), &[""], "Hi"));
    }

    #[test]
    fn a_box_of_the_page_shows() {
        for css in ["body { border: 1px solid red }", "html { background: #fff } body { background: red }",
            "#root { background: linear-gradient(red, blue) }", "html { outline: 1px solid red }",
            "body { background: #fff } @media (hover) { html { background: red } }"]
        {
            assert!(!empty(css, &[], ""), "{css}");
        }
        for css in ["html { background: #fff } body { background: #fff }", "body { border: 0 solid red }"] {
            assert!(empty(css, &[], ""), "{css}");
        }
    }

    #[test]
    fn a_box_in_the_certain_color_of_the_page_does_not_show() {
        let page = "body { background: #fff }";
        for style in ["background: white", "border: 1px solid #fff", "outline: 2px solid #fff"] {
            assert!(empty(page, &[style], "") && empty(page, &["opacity: 0.5", style], ""), "{style}");
            assert!(!empty("", &[style], ""), "{style} on a page without a color");
            assert!(!empty("body { background: rgb(255 255 255 / 0.5) }", &[style], ""), "{style}");
            assert!(!empty("body { background: light-dark(#fff, #fff) }", &[style], ""), "{style}");
            for change in ["body { background: black }", "body { background: none }", "html { background: #fff }",
                "* { background: none }"]
            {
                assert!(!empty(&format!("{page} @media (hover) {{ {change} }}"), &[style], ""), "{style} {change}");
            }
            for motion in ["transition: all 1s", "animation: in 1s"] {
                let css = format!("@keyframes in {{ to {{ background: red }} }} {page} body {{ {motion} }}");
                assert!(!empty(&css, &[style], "") && empty(&css, &[""], ""), "{style} {motion}");
            }
            assert!(empty(&format!("{page} @media (hover) {{ .b {{ background: none }} }}"), &["", style], ""), "{style}");
            assert!(!empty(page, &["transition: all 1s", style], ""), "{style}");
        }
        assert!(!empty(page, &["background: #fefefe"], "") && !empty(page, &["background: rgb(255 255 255 / 0.5)"], ""));
        assert!(!empty(page, &["box-shadow: 0 0 9px #fff"], "") && !empty(page, &["color: #fff"], "Hi"));
        assert!(empty("body { background: #fff } @media (hover) { .b { background: red } }", &["background: #fff"], ""));
        assert!(!empty("@media (hover) { * { background: red } }", &["background: #fe01fd"], ""));
    }

    /// Numbers that look random and are the same in every run.
    struct Numbers(u32);

    impl Numbers {
        fn below(&mut self, end: usize) -> usize {
            self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (self.0 >> 16) as usize % end
        }

        fn one<'a>(&mut self, of: &[&'a str]) -> &'a str {
            of[self.below(of.len())]
        }
    }

    const DECLARATIONS: [&str; 46] = [
        "display: none", "display: flex", "opacity: 0", "opacity: 1", "opacity: var(--o)", "visibility: hidden",
        "visibility: visible", "visibility: inherit", "color: transparent", "color: red", "color: var(--c)",
        "background: none", "background: #fff", "background: var(--c)", "background-color: transparent",
        "background-color: #fff", "background-color: red", "background-color: currentcolor", "border: none",
        "border: 1px solid #fff", "border: 1px solid red", "border: 0 solid red", "border-width: 1px",
        "border-style: solid", "border-color: #fff", "border-top-color: red", "border-width: calc(100vw - 500px)",
        "outline: none", "outline: 1px solid", "outline-width: 2px", "outline-style: solid", "outline-color: transparent",
        "box-shadow: none", "box-shadow: 0 0 9px red", "text-shadow: 0 0 9px red", "text-shadow: none",
        "text-decoration: underline", "text-decoration: none", "background-image: linear-gradient(red, blue)",
        "background-image: none", "--o: 0", "--o: 1", "--c: transparent", "--c: red", "--c: #fff",
        "color: light-dark(transparent, red)",
    ];

    fn rule(numbers: &mut Numbers) -> String {
        let mut body = String::new();
        for _ in 0..1 + numbers.below(3) {
            body += numbers.one(&DECLARATIONS);
            body += numbers.one(&["; ", "; ", "; ", " !important; "]);
        }
        let selector = numbers.one(&[".a", ".a", ".a", ".b", ".b", ".b .a", ".a::before", ":root", "html", "body", "*"]);
        let condition = numbers.one(&[
            "@media (min-width: 600px)", "@media (max-width: 599px)", "@media (prefers-color-scheme: dark)",
            "@media (orientation: portrait)", "@media (min-width: 600px) and (prefers-color-scheme: dark)", "@media print",
        ]);
        if selector.ends_with("before") {
            body += numbers.one(&["content: 'x'; ", "content: ''; ", "content: none; ", ""]);
        }
        match numbers.below(7) {
            0 | 1 => format!("{selector} {{ {body}}}\n"),
            2 => format!("@layer {} {{ {selector} {{ {body}}} }}\n", numbers.one(&["x", "y"])),
            3 => format!("@layer x {{ {condition} {{ {selector} {{ {body}}} }} }}\n"),
            4 => format!("{selector} {{ {condition} {{ {body}}} }}\n"),
            _ => format!("{condition} {{ {selector} {{ {body}}} }}\n"),
        }
    }

    /// Whatever shows on one of these devices, with the styles as they are, must not be called empty.
    #[test]
    fn a_screen_that_shows_on_some_device_is_never_empty() {
        let (mut numbers, mut shown, mut refused) = (Numbers(1745), 0, 0);
        for _ in 0..2000 {
            let css: String = (0..1 + numbers.below(6)).map(|_| rule(&mut numbers)).collect();
            let styles = [(); 2].map(|()| if numbers.below(2) == 0 { "" } else { numbers.one(&DECLARATIONS) });
            let text = numbers.one(&["Hi", "Hi", "\u{a0}", ""]);
            let mut shows = None;
            for (w, h, dark) in [(390.0, 800.0, false), (390.0, 800.0, true), (900.0, 600.0, false), (900.0, 600.0, true)] {
                let mut session = screen(&css, &styles, text);
                unsafe {
                    session.doc.load_stylesheet(&css);
                    session.doc.set_environment(dark, 1.0, false, "en");
                    session.doc.restyle(w, h);
                    let around = Around { changes: false, page: Some(session.doc.canvas_argb()) };
                    if draws(session.doc.root, around, &Conditions::default()) {
                        shows = Some((w, dark));
                    }
                }
            }
            let empty = screen(&css, &styles, text).is_first_screen_empty();
            assert!(!(empty && shows.is_some()), "{shows:?} {styles:?} {text:?}\n{css}");
            shown += usize::from(shows.is_some());
            refused += usize::from(empty);
        }
        // Both answers must be common, or the test says little.
        assert!(shown > 500 && refused > 200, "{shown} {refused}");
    }
}
