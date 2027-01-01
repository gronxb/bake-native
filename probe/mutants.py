import subprocess,os,sys
root=sys.argv[1]; os.chdir(root+'/native/rust'); b='crates/bake-core/src/'
M=[('no follow_box',b+'doc/restyle.rs','                self.follow_box(node);','                {}'),
('ends not compared',b+'doc/restyle.rs','|parent| has_other_ends(run, parent.computed.display))','|_| false)'),
('synthesis not compared',b+'doc/restyle.rs','|| old.synthesis != synthesis {','{'),
('family not compared',b+'doc/restyle.rs','old.families.as_ref() != families;','false && old.families.as_ref() != families;'),
('no new measure',b+'doc/restyle.rs','            self.layout.mark_dirty((*run).layout_id);\n            self.layout_state.invalidate();','            self.layout_state.invalidate();'),
('no new layout',b+'doc/restyle.rs','            self.layout.mark_dirty((*run).layout_id);\n            self.layout_state.invalidate();','            self.layout.mark_dirty((*run).layout_id);'),
('no family for a field',b+'doc/restyle.rs','paint::text_metrics_differ(&old_computed, &new_computed, css_diff.font_family)\n                {','paint::text_metrics_differ(&old_computed, &new_computed, false)\n                {'),
('no mark at the text around a part',b+'doc/restyle.rs','                parent.dirty |= DIRTY_TEXT;','                let _ = parent;'),
('ends at the front alone',b+'doc/restyle.rs','trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len()','!text.starts_with(&trimmed_item(text, (*run).computed.inherited.white_space)[..1])'),
('ends at the back alone',b+'doc/restyle.rs','trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len()','!text.ends_with(trimmed_item(text, (*run).computed.inherited.white_space))'),
('ends of any space',b+'doc/restyle.rs','trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len()','text.trim().len() != text.len()'),
('exact edges not used',b+'doc/host_content.rs','let sent = meta.in_snapped_frame((*node).applied.snapped_insets);\n        let font','let sent = meta;\n        let font'),
('a frame forgets whole lines',b+'doc/animation.rs','let unbroken = (*node).applied.unbroken;','let unbroken = false;'),
('a text is no call',b+'doc/host_content.rs','            self.host.apply_text(view, &text, font, sent, unbroken);\n        }\n        1','            self.host.apply_text(view, &text, font, sent, unbroken);\n        }\n        0'),
('a new paragraph is not laid out',b+'doc/layout_pass.rs','if changed || other_text ||','if other_text ||'),
('the bare style for the children of a container',b+'doc/layout_queries.rs','self.css_for_children_of(c, window.is_some(), scope);','(*c).css_computed.clone();'),
('no style around the container',b+'doc/restyle.rs','let parent_css = if inherits {','let parent_css = if false && inherits {'),
('a part without a paragraph has the size of the layout',b+'doc/layout_queries/query_container.rs',' || !out_of_flow && in_text() {',' {'),
('a text that fits has the size of the layout',b+'doc/layout_queries/query_container.rs','if out_of_flow && (*n).kind.is_text_host() {','if false {'),
('a text between two edges is empty',b+'doc/layout_queries/query_container.rs','&& (from == Dim::Auto || to == Dim::Auto)',''),
('the view of a part keeps its old text',b+'doc/inline_text/placement.rs','            (*child).applied.text_applied = false;\n',''),
('hidden parts count',b+'doc/layout_pass.rs','.filter(|&&part| (*part).computed.display != DISPLAY_NONE)','.filter(|&&part| !part.is_null())'),
('parts do not count',b+'doc/layout_pass.rs','marks | (*part).dirty)','{ let _ = part; marks })'),
('a part stays an item',b+'doc/inline_text/placement.rs','            (*child).applied.text_is_item = false;\n',''),
('the page for a Modal',b+'doc/layout_queries.rs','let window = if in_modal {','let window = if false && in_modal {'),
('another container is no change',b+'css_bridge/diff.rs','self.other_inherited || self.container','self.other_inherited'),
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
('no style is a style',b+'css_bridge/diff.rs','.font_family,\n'*0+'a.font_family != b.font_family\n        }\n        (None, Some(_)) | (Some(_), None) => true,','a.font_family != b.font_family\n        }\n        (None, Some(_)) | (Some(_), None) => false,'),
]
part=os.environ.get('PART'); M=M if part is None else M[int(part)::2]
for name,f,a,c in M:
    s=open(f).read()
    if s.count(a)!=1: print('MUTANT',name,'NOT APPLIED',s.count(a)); continue
    open(f,'w').write(s.replace(a,c))
    r=subprocess.run('cargo test --locked --no-fail-fast --profile unit-perf -p bake-core --features url-ffi --test text_follows_its_box --test text_sent_once --test text_font_review_cases --test container_parts --test text_field_width --test text_snapped_insets --test unbroken_text',shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    failed=sorted({l.split()[1] for l in r.stdout.split('\n') if l.startswith('test ') and l.endswith('FAILED')})
    print('MUTANT',name,':','no build '+r.stderr[-600:] if 'could not compile' in r.stderr else f'killed by {len(failed)}: {failed}' if failed else 'SURVIVES',flush=True)
