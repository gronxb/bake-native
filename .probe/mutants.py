import subprocess,sys,re
C='native/rust/crates/bake-core/src/doc/inline_text/'; T='native/rust/crates/bake-text/src/inline/own_line.rs'
M=[
('no part is a block',C+'own_line.rs','n.computed.display == DISPLAY_BLOCK\n','false && n.computed.display == DISPLAY_BLOCK\n'),
('the width is the one of the layout',C+'own_line.rs','MeasureWidth::Definite(w) if self.holds_blocks =>','MeasureWidth::Definite(w) if false && self.holds_blocks =>'),
('a percentage counts in the content width',C+'own_line.rs','let own = content(s.width, edges, false);','let own = content(s.width, edges, known);'),
('pieces in the order of the parts',C+'fragments.rs','if self.holds_blocks {','if false {'),
('boxes around a block do not hold it',C+'placement.rs','if p.blocks_inside {','if false {'),
('a clamp does not cut the block',C+'fragments.rs','let bottom = if atom.own_line && self.clamped','let bottom = if false && atom.own_line && self.clamped'),
('a new width keeps the blocks',C+'atoms.rs','(self.holds_blocks || px(self.room)','(false || px(self.room)'),
('a new display changes nothing','native/rust/crates/bake-core/src/doc/restyle.rs',"parent.kind == Tag::Text)","false && parent.kind == Tag::Text)"),
('a new display keeps the text','native/rust/crates/bake-core/src/doc/restyle.rs','                parent.dirty |= DIRTY_TEXT;\n                self.layout_state.invalidate();\n            }\n            let old_child_clamp','                self.layout_state.invalidate();\n            }\n            let old_child_clamp'),
('a new display does not ask for a layout','native/rust/crates/bake-core/src/doc/restyle.rs','                parent.dirty |= DIRTY_TEXT;\n                self.layout_state.invalidate();\n            }\n            let old_child_clamp','                parent.dirty |= DIRTY_TEXT;\n            }\n            let old_child_clamp'),
('a new display does not mark the part','native/rust/crates/bake-core/src/doc/restyle.rs','                (*node).dirty |= DIRTY_LAYOUT;\n                parent.dirty |= DIRTY_TEXT;','                parent.dirty |= DIRTY_TEXT;'),
('the sign has the room of the text',C+'ellipsis.rs','rooms.get(i).copied().unwrap_or(width)','rooms.get(i).copied().map_or(width, |_| width)'),
('an inline-block is wider than the line',C+'atoms.rs','MeasureWidth::Definite(w) if !bake_text','MeasureWidth::Definite(w) if false && !bake_text'),
('margins do not collapse',T,'self.above_zero.max(other.above_zero)','self.above_zero + other.above_zero'),
('margins do not go through an empty block',T,'        if through {','        if false && through {'),
]
k,n=map(int,sys.argv[1].split('/')); bad=0
for i,(name,path,old,new) in enumerate(M):
    if i%n!=k: continue
    s=open(path).read(); assert s.count(old)==1,(name,s.count(old))
    open(path,'w').write(s.replace(old,new))
    r=subprocess.run('cargo test --no-fail-fast --locked --manifest-path native/rust/Cargo.toml -p bake-text -p bake-core --features bake-core/url-ffi --lib --test own_line 2>&1',shell=True,capture_output=True,text=True).stdout
    open(path,'w').write(s)
    red=sorted(set(re.findall(r'^test (\S+) \.\.\. FAILED',r,re.M))); err=re.findall(r'^error.*',r,re.M)[:2]
    ok=bool(red); bad+=not ok
    print(('red    ' if ok else 'GREEN  '),name,'|',', '.join(x.split('::')[-1] for x in red) or err,flush=True)
sys.exit(bad)
