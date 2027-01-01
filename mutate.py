import sys
r=sys.argv[1]+'/native/rust/crates/'
def ed(f,subs):
    s=open(r+f).read()
    for a,b in subs:
        assert s.count(a)==1,(f,a,s.count(a)); s=s.replace(a,b)
    open(r+f,'w').write(s)
ed('bake-core/src/css_bridge/engine.rs',[
("let html_says = (html.overflow_x, html.overflow_y) != (CssOverflow::Visible, CssOverflow::Visible);","let html_says = if crate::mu(1) { html.overflow_y != CssOverflow::Visible && html.overflow_x == html.overflow_y } else if crate::mu(2) { true } else { (html.overflow_x, html.overflow_y) != (CssOverflow::Visible, CssOverflow::Visible) };"),
("let has_box = html_says ||","let has_box = crate::mu(3) || html_says ||")])
ed('bake-core/src/doc.rs',[
("if !wraps && self.layout.page_on_window() {","if !crate::mu(4) && (!wraps || crate::mu(5)) && self.layout.page_on_window() {"),
("if wraps { f32::INFINITY } else { self.layout.page_reach(from) }","if wraps && !crate::mu(6) { f32::INFINITY } else { self.layout.page_reach(from) }"),
("== POSITION_ABSOLUTE { absolute } else { in_flow };","== POSITION_ABSOLUTE && !crate::mu(7) { absolute } else { in_flow };")])
ed('bake-core/src/doc/page_style.rs',[
("to_window.overflow_x == 1 && !matches!(to_window.display, DISPLAY_CONTENTS | DISPLAY_NONE);","to_window.overflow_x == 1 && (crate::mu(8) || !matches!(to_window.display, DISPLAY_CONTENTS | DISPLAY_NONE));"),
("|page| page.holds_sideways) || self.layout.page_ends_sideways()","|page| page.holds_sideways && !crate::mu(9)) || !crate::mu(10) && self.layout.page_ends_sideways()")])
ed('bake-core/src/layout/page_root.rs',[
("!css.fx.filter.is_empty() || css.declared","!crate::mu(11) && !css.fx.filter.is_empty() || !crate::mu(12) && css.declared"),
("if kept == 1 && said == CssOverflow::Clip {","if !crate::mu(13) && (kept == 1 || crate::mu(14)) && said == CssOverflow::Clip {"),
("|= i > 0 && has_filter(css);","|= (i > 0 || crate::mu(15)) && (i < 2 || !crate::mu(16)) && has_filter(css);"),
("page.cuts = (body && styles[1].overflow_x == 1, body && styles[1].overflow_y == 1);","page.cuts = ((body || crate::mu(17)) && styles[1].overflow_x == 1, (body || crate::mu(18)) && styles[1].overflow_y == 1);"),
("            (from, before) = (self.placed_from(page, i), i);","            if crate::mu(19) { break; }\n            (from, before) = (if crate::mu(20) { PlacedFrom::Flow } else { self.placed_from(page, i) }, i);"),
("            (_, true) => 0.,","            (_, true) if !crate::mu(21) => 0.,"),
("let top = self.around_page_box(page, 1).1 + f64::from(body.location.y);\n                self.grid.exact(","let top = if crate::mu(22) { f64::from(body.location.y) } else { self.around_page_box(page, 1).1 + f64::from(body.location.y) };\n                if crate::mu(23) { return (top + f64::from(body.size.height)) as f32; }\n                self.grid.exact("),
("            on_window || in_body && page.cuts.0","            !crate::mu(24) && on_window || (in_body || crate::mu(25)) && if crate::mu(26) { page.cuts.1 } else { page.cuts.0 }"),
])
ed('bake-abi/src/native_host_query.rs',[("| u8::from((*doc).page_ends_sideways()) << 1","| if bake_core::mu(27) { 0 } else { u8::from((*doc).page_ends_sideways()) << if bake_core::mu(28) { 0 } else { 1 } }")])
open(r+'bake-core/src/lib.rs','a').write('\n#[doc(hidden)]\npub fn mu(n: u32) -> bool {\n    static M: std::sync::OnceLock<u32> = std::sync::OnceLock::new();\n    *M.get_or_init(|| std::env::var("MUT").ok().and_then(|m| m.parse().ok()).unwrap_or(0)) == n\n}\n')
