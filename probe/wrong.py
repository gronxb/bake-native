# wrong.py TREE PART/PARTS [dry]: one wrong change each. Those that the eight files miss run against all tests of the crate.
import subprocess,os,sys,time
os.chdir(sys.argv[1]+'/native/rust'); D='crates/bake-core/src/doc/'; part,parts=map(int,sys.argv[2].split('/')); dry=len(sys.argv)>3
M=[('control: nothing changed (must survive)',D+'restyle.rs','self.follow_box(node);','self.follow_box(node);'),
('1 pre-line keeps the spaces at its ends',D+'../doc.rs',"        4 => text.trim_matches(|c: char| matches!(c, ' ' | '\\t')),\n        _ => text,\n    }\n}\n\n/// How many of","        _ => text,\n    }\n}\n\n/// How many of"),
('2 nowrap keeps the spaces at its ends',D+'../doc.rs',"        0 | 1 => text.trim_matches(|c: char| matches!(c, ' ' | '\\t' | '\\n' | '\\r' | '\\x0c')),\n        4 =>","        0 => text.trim_matches(|c: char| matches!(c, ' ' | '\\t' | '\\n' | '\\r' | '\\x0c')),\n        4 =>"),
('3 only hide and show mark the text around',D+'restyle.rs','if new_computed.display != old_computed.display\n                && let Some(parent)','if (new_computed.display == DISPLAY_NONE) != (old_computed.display == DISPLAY_NONE)\n                && let Some(parent)'),
('4 a paragraph is not laid out again',D+'layout_pass.rs','(state.refresh, state.plain) = (true, false);','(state.refresh, state.plain) = (state.refresh, false);'),
('5 a frame sends only for another look',D+'animation.rs','if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {','if (*node).applied.text_meta != Some(meta) {'),
('6 a frame always sends',D+'animation.rs','if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {','{'),
('7 a hidden text is sent again after a layout',D+'host_apply.rs','&= dirty & DIRTY_TEXT == 0;','&= dirty & (DIRTY_TEXT | DIRTY_LAYOUT) == 0;'),
('8 the runs keep a node that left',D+'inline_text/forget.rs','boxes.chain(self.runs.iter_mut().map(|run| &mut run.node))','boxes.chain(self.runs.iter_mut().take(0).map(|run| &mut run.node))'),
('9 the boxes keep a node that left',D+'inline_text/forget.rs','boxes.chain(self','boxes.take(0).chain(self'),
('10 an empty line is sent without a run',D+'host_content.rs','if runs.is_empty() {\n                self.host.apply_text(view, "", font, sent, unbroken);','if false {\n                self.host.apply_text(view, "", font, sent, unbroken);'),
('11 the short way forgets break-all',D+'text_breaks.rs','ws <= 1 && node.computed.inherited.word_break != 1 && !is_item','ws <= 1 && !is_item'),
('12 the short way forgets the items',D+'text_breaks.rs','ws <= 1 && node.computed.inherited.word_break != 1 && !is_item','ws <= 1 && node.computed.inherited.word_break != 1 && (is_item || !is_item)'),
('13 the short way takes pre too',D+'text_breaks.rs','ws <= 1 && node','ws <= 2 && node'),
('14 the short way forgets the transform',D+'text_breaks.rs','if text_transform == 0 && ws','if ws'),
('15 a family that comes is not seen','crates/bake-core/src/css_bridge/diff.rs','(None, Some(_)) | (Some(_), None) => true,\n        (None, None) => false,\n    }\n}\n','(Some(_), None) => true,\n        (None, _) => false,\n    }\n}\n'),
('16 a family that goes is not seen','crates/bake-core/src/css_bridge/diff.rs','(None, Some(_)) | (Some(_), None) => true,\n        (None, None) => false,\n    }\n}\n','(None, Some(_)) => true,\n        (_, None) => false,\n    }\n}\n'),
('17 ends: only an item that is none any more',D+'restyle.rs','&& (*run).applied.text_is_item != has_items(display)','&& (*run).applied.text_is_item && !has_items(display)'),
('18 ends: only a text that becomes an item',D+'restyle.rs','&& (*run).applied.text_is_item != has_items(display)','&& !(*run).applied.text_is_item && has_items(display)'),
('19 grid has no items',D+'restyle.rs','matches!(display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)','matches!(display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX)'),
('20 inline-flex has no items',D+'restyle.rs','matches!(display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)','matches!(display, DISPLAY_FLEX | DISPLAY_GRID)'),
('21 the own marks of a line do not count',D+'layout_pass.rs','shown.fold((*node).dirty, |marks','shown.fold(0, |marks'),
('22 ends: a hidden box counts',D+'restyle.rs','        && display != DISPLAY_NONE\n',''),
('23 another family is no new text',D+'restyle.rs','        (*run).dirty |= DIRTY_TEXT;\n        if other_family {','        if !other_family { (*run).dirty |= DIRTY_TEXT; }\n        if other_family {'),
('24 the old synthesis is remembered',D+'restyle.rs','RunFont { families: families.cloned(), synthesis };','RunFont { families: families.cloned(), synthesis: old.synthesis };'),
('25 the look of a sent text is not kept',D+'host_content.rs','        (*node).applied.text_meta = Some(meta);\n        (*node).applied.text_applied = true;\n        (*node).applied.text_is_item','        (*node).applied.text_applied = true;\n        (*node).applied.text_is_item'),
('26 new insets come from the exact frame',D+'host_content.rs','                let sent = meta.in_snapped_frame((*node).applied.snapped_insets);\n                need_text','                let sent = meta;\n                need_text')]
env={**os.environ}; base='cargo test --locked --no-fail-fast --profile unit-perf -p bake-core --features bake-core/url-ffi '
def run(more):
    r=subprocess.run(base+more,shell=True,capture_output=True,text=True,env=env)
    failed=sorted({l.split()[1] for l in r.stdout.split('\n') if l.startswith('test ') and l.endswith('FAILED')})
    return r,failed
for k,(name,f,a,c) in enumerate(M):
    if k and k%parts!=part: continue
    s=open(f).read()
    if s.count(a)!=1: print('WRONG',name,': NOT APPLIED',s.count(a),flush=True); continue
    if dry: print('applies',name); continue
    t=time.time(); open(f,'w').write(s.replace(a,c))
    r,failed=run('--lib --test text_follows_its_box --test text_sent_once --test text_field_width --test text_snapped_insets --test unbroken_text --test motion_end_of_a_gone_box')
    if 'could not compile' in r.stderr: say='NO BUILD '+r.stderr[-700:]
    elif failed: say=f'caught by {len(failed)}: {failed[:4]}'
    elif r.returncode: say='caught, a program stopped: '+r.stderr[-300:].replace('\n',' ')
    else:
        r,failed=run(''); say=f'missed by the eight, caught by {len(failed)} of all: {failed[:4]}' if failed else 'caught by all, a program stopped: '+r.stderr[-300:].replace('\n',' ') if r.returncode else 'SURVIVES ALL TESTS OF THE CRATE'
    open(f,'w').write(s); print('WRONG',name,':',say,f'| {time.time()-t:.0f} s',flush=True)
print('TREE',subprocess.run('git status --short',shell=True,capture_output=True,text=True).stdout.strip() or 'clean')
