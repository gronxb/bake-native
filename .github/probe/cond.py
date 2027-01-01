# cond.py: prints a line each time a condition that the change drops is true.
B='native/rust/crates/bake-core/src/'
def r(p,a,b):
    s=open(B+p).read(); assert s.count(a)==1,(p,a); open(B+p,'w').write(s.replace(a,b))
r('layout/page_root.rs','        page.cuts = (body &&','        if body && x == 2 && y == 1 { println!("COND|69 cuts"); }\n        page.cuts = (body &&')
r('layout/page_root.rs','        match self.page_chain(page, from, page.holder + 1) {\n','        if from == PlacedFrom::Fixed && page.scrolls != (false, false) && self.page_chain(page, from, page.holder + 1) == (true, true) { println!("COND|81 fixed in a fixed body that scrolls"); }\n        match self.page_chain(page, from, page.holder + 1) {\n')
r('doc/page_style.rs','            let f = placed.0;\n','            let f = placed.0;\n            if is_plain && (*c).computed.display == DISPLAY_NONE { println!("COND|37 none, with a size {}", f.w > 0. && f.h > 0.); }\n')
r('doc/page_style.rs','                inside = self.extend_page(&(*c).children, around, ends);\n','                if !has_area { println!("COND|28 no area"); }\n                inside = self.extend_page(&(*c).children, around, ends);\n')
r('doc/commit.rs','            self.animated_transforms.clear();\n','            println!("COND|58 layout, changed {}, animated {}", self.transform_changed, !self.animated_transforms.is_empty());\n            self.animated_transforms.clear();\n')
