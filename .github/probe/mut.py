# mut.py <part> <parts>: changes one place of the page's reach at a time and runs the page tests. "check": only looks for the places.
import subprocess,sys
B='native/rust/crates/bake-core/src/'
S,R,L='doc/page_style.rs','layout/page_root.rs','doc/scroll_limit.rs'
M=[
(S,'to_window.overflow_x == 1 &&','to_window.overflow_x == 9 &&'),
(S,'if (html.overflow_x, html.overflow_y) == (0, 0) { body }','if html.overflow_x == 0 { body }'),
(S,'!matches!(to_window.display, DISPLAY_CONTENTS | DISPLAY_NONE)','true'),
(S,'!wraps && self.layout.page_on_window()','false'),
(S,'ends.alone = kinds.map(|from| self.layout.page_holds_none(from));',''),
(S,'ends.spreads = kinds.map(|from| self.layout.page_spreads(from));',''),
(S,'ends.spreads = kinds.map(|from| self.layout.page_spreads(from));','ends.spreads = [true; 3];'),
(S,'let is_below = wraps || held.1.max(boxes.1) > 0.;','let is_below = true;'),
(S,'let is_beside = wraps || right_edge.is_some() || held.0.max(boxes.0) > 0.;','let is_beside = true;'),
(S,'.max(alone_end.0).max(self.layout.html_right())','.max(alone_end.0)'),
(S,'right.max(alone_end.0)','right'),
(S,'down.max(alone_end.1)','down'),
(S,'scrolls_sideways: !self.page_style.as_ref().is_some_and(|page| page.holds_sideways)','scrolls_sideways: true'),
(S,'top: around.top + f.y, ..around','..around'),
(S,'at: place(f.x, f.y), top','at: around.at, top'),
(S,'let has_area = self.wraps_content || f.w > 0. && f.h > 0.;','let has_area = true;'),
(S,'spread > f.w && !is_text','false'),
(S,'((*c).computed.overflow_x, (*c).computed.overflow_y) == (0, 0)\n            };','true\n            };'),
(S,'if holds_absolute { kind } else { around.kinds[1] }','around.kinds[1]'),
(S,'if holds_fixed { kind } else { around.kinds[2] }','around.kinds[2]'),
(S,'down: around.down && !has_area','down: true'),
(S,'let w = if is_text { spread.max(f.w) } else { f.w };','let w = f.w;'),
(S,'(at.c * f.h).max(0.)','0.'),
(S,'(at.a * w).max(0.)','w'),
(S,'if down > 0. && ends','if ends'),
(S,'right > 0., |edge|','true, |edge|'),
(S,'around.at.tx + f.x < edge','true'),
(S,'let mut before = self.layout.page_boxes_start();','let mut before = 0f32;'),
(S,'if self.layout.page_holds_none(PlacedFrom::Absolute) {','if true {'),
(S,'self.first_start(&(*c).children)','0.'),
(R,'page.cuts = (body && (x == 1 || x == 2 && y == 1), body && y == 1);','page.cuts = (body && x == 1, body && y == 1);'),
(R,'page.scrolls = (body && x == 2, body && y == 2);','page.scrolls = (false, false);'),
(R,'|| styles.iter().any(|style| style.position == POSITION_FIXED);',';'),
(R,'in_body |= i == 1;',''),
(R,'(in_body, from == PlacedFrom::Fixed)','(in_body, false)'),
(R,'(true, _) => self.body_cut(page, from == PlacedFrom::Fixed)','(true, _) => self.body_cut(page, false)'),
(R,'let cut = if in_body { self.body_cut(page, true) }','let cut = if in_body { self.body_cut(page, false) }'),
(R,'if on_window || !has_area {','if on_window {'),
(R,'self.grid.css(l.margin.left + l.size.width + l.margin.right)','self.grid.css(l.size.width)'),
(R,'window - (l.margin.left + l.size.width + l.margin.right)','0.'),
(R,'PlacedFrom::Absolute if self.page_box_of(page, from, i).is_none()','PlacedFrom::Absolute'),
(R,'value.contains(\'(\') && bake_css::is_valid_property_value("filter", value)',"value.contains('(')"),
(R,'if kept == 1 && said == CssOverflow::Clip {','if false {'),
(R,'style.overflow().x != taffy::Overflow::Visible','false'),
(R,'(l.border.left + right).max(l.size.width)','right.max(l.size.width)'),
(R,'((l.border.left + left).min(0.),','(0.,'),
(R,'&& l.location.y + l.size.height > 0.;',';'),
(R,'let counts = l.size.width > 0. && l.size.height > 0. &&','let counts ='),
(R,'if !stays => end + own','if !stays => f32::INFINITY'),
(R,'if !stays => end + own','if !stays => end'),
(R,'if own.0 > 0. { cut.0 }','if page.scrolls.0 { cut.0 }'),
(R,'if own.1 > 0. { cut.1 }','if page.scrolls.1 { cut.1 }'),
(R,'if page.scrolls.0 { range.0 } else { 0. }','range.0'),
(R,'if page.scrolls.1 { range.1 } else { 0. }','range.1'),
(R,'page.scrolls != (false, false) => {','false => {'),
(R,'cut.0.min(window.w)','cut.0'),
(R,'cut.1.min(window.h)','cut.1'),
(R,'|| page.scrolls != (false, false) ||','||'),
(S,'on_window && !self.layout.body_scrolls()','on_window'),
(S,'if on_window { down } else','if false { down } else'),
(L,'if self.starts_at_end(node).0 { -sideways } else { sideways }','sideways'),
]
if sys.argv[1]=='check':
    for i,(f,a,_) in enumerate(M):
        n=open(B+f).read().count(a)
        if n!=1: print(i,f,n,a)
    print(len(M)); sys.exit()
run=lambda:subprocess.run('cargo test --locked --no-fail-fast --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --lib --test page_extent --test page_root --test random_screens --test rtl_scroll_box --test scroll_limit'.split(),capture_output=True,text=True)
first=run(); print('M|unchanged code|exit',first.returncode,flush=True)
if first.returncode: print(first.stdout[-4000:]); sys.exit(1)
k,n=int(sys.argv[1]),int(sys.argv[2])
for i,(f,a,b) in enumerate(M):
    if i%n!=k: continue
    old=open(B+f).read(); assert old.count(a)==1,(i,a)
    open(B+f,'w').write(old.replace(a,b))
    r=run()
    o=r.stdout+r.stderr
    what='does not compile' if 'could not compile' in o else 'SURVIVES' if r.returncode==0 else 'caught by '+', '.join(sorted({l.split()[1] for l in o.splitlines() if l.startswith('test ') and l.endswith('FAILED')}))[:200]
    print(f'M|{i}|{what}|{a[:70]!r} -> {b[:50]!r}',flush=True); open(B+f,'w').write(old)
