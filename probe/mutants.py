import subprocess,os,sys
root=sys.argv[1]; os.chdir(root+'/native/rust'); b='crates/bake-core/src/'
M=[('no follow_box',b+'doc/restyle.rs','                self.follow_box(node);','                {}'),
('ends not compared',b+'doc/restyle.rs','|parent| has_other_ends(run, parent.computed.display))','|_| false)'),
('synthesis not compared',b+'doc/restyle.rs','|| old.synthesis != synthesis {','{'),
('family not compared',b+'doc/restyle.rs','old.families.as_ref() != families;','false && old.families.as_ref() != families;'),
('no new measure',b+'doc/restyle.rs','                self.layout.mark_dirty((*run).layout_id);\n'.replace('                ','            '),''),
('no new layout',b+'doc/restyle.rs','(*run).unbroken_from.set(f32::INFINITY);\n            self.layout.mark_dirty((*run).layout_id);\n            self.layout_state.invalidate();','(*run).unbroken_from.set(f32::INFINITY);\n            self.layout.mark_dirty((*run).layout_id);'),
('unbroken kept',b+'doc/restyle.rs','(*run).unbroken_from.set(f32::INFINITY);\n            self.layout.mark_dirty((*run)','self.layout.mark_dirty((*run)'),
('font not remembered',b+'doc/restyle.rs','(*run).run_font = RunFont','let _ = RunFont'),
('no text around the container',b+'doc/layout_queries.rs','if around.is_null() || !(*around).kind.is_text_host() {','if true {'),
('not the container itself',b+'doc/layout_queries.rs','                self.sync_layout_box(around, false, w, h);','                if around != c { self.sync_layout_box(around, false, w, h); }'),
('inline boxes have a size',b+'doc/layout_queries/query_container.rs',' || is_piece_of_a_line(&*n) {',' {'),
('contents has a size',b+'doc/layout_queries/query_container.rs','DISPLAY_CONTENTS | DISPLAY_NONE','DISPLAY_NONE'),
('none has a size',b+'doc/layout_queries/query_container.rs','DISPLAY_CONTENTS | DISPLAY_NONE','DISPLAY_CONTENTS'),
('a part has the size of the layout',b+'doc/layout_queries/query_container.rs','is_some_and(|p| !p.plain)','is_some_and(|p| p.plain)'),
('a part always fills the line',b+'doc/layout_queries/query_container.rs','let auto = if fills {','let auto = if fills || true {'),
('a height asks any container',b+'css_bridge/element.rs','(!asks_height || ','(true || '),
('unknown is not a change',b+'doc/layout_queries.rs','(before, now) => before == now,','(before, now) => before == now || now.is_none(),'),
('no style is Times',b+'css_bridge/diff.rs','!x.font_family.is_empty(),','x.font_family.as_slice() != ["Times"],'),
]
part=os.environ.get('PART'); M=M if part is None else M[int(part)::2]
for name,f,a,c in M:
    s=open(f).read()
    if s.count(a)!=1: print('MUTANT',name,'NOT APPLIED',s.count(a)); continue
    open(f,'w').write(s.replace(a,c))
    r=subprocess.run('cargo test --locked --no-fail-fast --profile unit-perf -p bake-core --features url-ffi --test text_follows_its_box --test text_sent_once --test text_font_review_cases --test container_parts',shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    failed=sorted({l.split()[1] for l in r.stdout.split('\n') if l.startswith('test ') and l.endswith('FAILED')})
    print('MUTANT',name,':','no build '+r.stderr[-600:] if 'could not compile' in r.stderr else f'killed by {len(failed)}: {failed}' if failed else 'SURVIVES',flush=True)
