import subprocess,os,sys
os.chdir(sys.argv[1]+'/native/rust')
M=[('nothing changed (must survive)', 'crates/bake-core/src/doc/restyle.rs', 'self.follow_box(node);', 'self.follow_box(node);'),
('nothing changed, again (must survive)', 'crates/bake-core/src/doc/restyle.rs', 'self.follow_box(node);', 'self.follow_box(node);'),
('a moved child stays in its old text', 'crates/bake-core/src/doc/tree.rs', '            if old_parent != parent {\n                inline_text::forget_in_texts(old_parent, Some(child), parent);\n            }\n', ''),
('a removed child stays in its text', 'crates/bake-core/src/doc/tree.rs', '        inline_text::forget_in_texts(parent, Some(child), std::ptr::null_mut());\n', ''),
('cleared children stay in their text', 'crates/bake-core/src/doc/tree.rs', '        inline_text::forget_in_texts(parent, None, std::ptr::null_mut());\n', ''),
('a kept text remembers its parts', 'crates/bake-core/src/doc/tree.rs', '        inline_text::forget_all(node);\n', ''),
('a gone ::before stays in its text', 'crates/bake-core/src/doc/pseudo.rs', '            inline_text::forget_in_texts(node, Some((&(*node).children)[pos]), std::ptr::null_mut());\n', ''),
('a gone ::after stays in the text around', 'crates/bake-core/src/doc/pseudo.rs', '                    inline_text::forget_in_texts(parent, Some((&(*parent).children)[pos]), std::ptr::null_mut());\n', ''),
('forgetting asks for no layout', 'crates/bake-core/src/doc/inline_text/forget.rs', '                self.refresh = true;\n', ''),
('a part that moves inside its text is forgotten', 'crates/bake-core/src/doc/inline_text/forget.rs', ' && !is_in_text(to, text)', ''),
('a part that goes into a view of its text is kept', 'crates/bake-core/src/doc/inline_text/forget.rs', '    while !node.is_null() && (*node).kind == Tag::Text {\n', '    while !node.is_null() {\n'),
('only the nearest text forgets', 'crates/bake-core/src/doc/inline_text/forget.rs', '        text = (*text).parent;\n', '        break;\n'),
('only new items are styled again', 'crates/bake-core/src/doc/restyle.rs', 'if has_items(new_computed.display) != has_items(old_computed.display) {', 'if has_items(new_computed.display) && !has_items(old_computed.display) {'),
('a completion of a gone node', 'crates/bake-core/src/doc/animation.rs', 'self.nodes.contains(&c.node) && !(*c.node).removed', '!c.node.is_null() && !(*c.node).removed'),
('no follow_box', 'crates/bake-core/src/doc/restyle.rs', '                self.follow_box(node);', '                {}'),
('ends not compared', 'crates/bake-core/src/doc/restyle.rs', '|parent| has_other_ends(run, parent.computed.display))', '|_| false)'),
('synthesis not compared', 'crates/bake-core/src/doc/restyle.rs', '|| old.synthesis != synthesis {', '{'),
('family not compared', 'crates/bake-core/src/doc/restyle.rs', 'old.families.as_ref() != families;', 'false && old.families.as_ref() != families;'),
('no new measure', 'crates/bake-core/src/doc/restyle.rs', '            self.layout.mark_dirty((*run).layout_id);\n            self.layout_state.invalidate();', '            self.layout_state.invalidate();'),
('no new layout', 'crates/bake-core/src/doc/restyle.rs', '            self.layout.mark_dirty((*run).layout_id);\n            self.layout_state.invalidate();', '            self.layout.mark_dirty((*run).layout_id);'),
('no family for a field', 'crates/bake-core/src/doc/restyle.rs', 'paint::text_metrics_differ(&old_computed, &new_computed, css_diff.font_family)\n                {', 'paint::text_metrics_differ(&old_computed, &new_computed, false)\n                {'),
('no mark at the text around a part', 'crates/bake-core/src/doc/restyle.rs', '                parent.dirty |= DIRTY_TEXT;', '                let _ = parent;'),
('ends at the front alone', 'crates/bake-core/src/doc/restyle.rs', 'trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len()', '!text.starts_with(&trimmed_item(text, (*run).computed.inherited.white_space)[..1])'),
('ends at the back alone', 'crates/bake-core/src/doc/restyle.rs', 'trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len()', '!text.ends_with(trimmed_item(text, (*run).computed.inherited.white_space))'),
('ends of any space', 'crates/bake-core/src/doc/restyle.rs', 'trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len()', 'text.trim().len() != text.len()'),
('exact edges not used', 'crates/bake-core/src/doc/host_content.rs', 'let sent = meta.in_snapped_frame((*node).applied.snapped_insets);\n        let font', 'let sent = meta;\n        let font'),
('a frame forgets whole lines', 'crates/bake-core/src/doc/animation.rs', 'let unbroken = (*node).applied.unbroken;', 'let unbroken = false;'),
('a text is no call', 'crates/bake-core/src/doc/host_content.rs', '            self.host.apply_text(view, &text, font, sent, unbroken);\n        }\n        1', '            self.host.apply_text(view, &text, font, sent, unbroken);\n        }\n        0'),
('a new paragraph is not laid out', 'crates/bake-core/src/doc/layout_pass.rs', 'if changed || other_text ||', 'if other_text ||'),
('the view of a part keeps its old text', 'crates/bake-core/src/doc/inline_text/placement.rs', '            (*child).applied.text_applied = false;\n', ''),
('hidden parts count', 'crates/bake-core/src/doc/layout_pass.rs', '.filter(|&&part| (*part).computed.display != DISPLAY_NONE)', '.filter(|&&part| !part.is_null())'),
('parts do not count', 'crates/bake-core/src/doc/layout_pass.rs', 'marks | (*part).dirty)', '{ let _ = part; marks })'),
('a part stays an item', 'crates/bake-core/src/doc/inline_text/placement.rs', '            (*child).applied.text_is_item = false;\n', ''),
('font not remembered', 'crates/bake-core/src/doc/restyle.rs', '(*run).run_font = RunFont', 'let _ = RunFont'),
('no style is a style', 'crates/bake-core/src/css_bridge/diff.rs', 'a.font_family != b.font_family\n        }\n        (None, Some(_)) | (Some(_), None) => true,', 'a.font_family != b.font_family\n        }\n        (None, Some(_)) | (Some(_), None) => false,'),
('items are not styled again', 'crates/bake-core/src/doc/restyle.rs', '                        restyle_items(node);', '                        {}'),
('hidden marks stay', 'crates/bake-core/src/doc/host_apply.rs', '(*node).dirty &= !DIRTY_SUBTREE;', ''),
('a text that changed while hidden', 'crates/bake-core/src/doc/host_apply.rs', '            (*node).applied.text_applied &= dirty & DIRTY_TEXT == 0;\n', ''),
('a moved part is no other text', 'crates/bake-core/src/doc/layout_pass.rs', 'DIRTY_TEXT | DIRTY_CHILDREN;', 'DIRTY_TEXT;'),
('a new layout sends', 'crates/bake-core/src/doc/layout_pass.rs', 'if other_text { DIRTY_TEXT | DIRTY_LAYOUT } else { DIRTY_LAYOUT };', 'DIRTY_TEXT | DIRTY_LAYOUT;'),
('a stylesheet sends all', 'crates/bake-core/src/doc/stylesheets.rs', '            self.mark_all_dirty_reset_css();\n        } else {\n            self.mark_all_dirty(Texts::Compare);', '            self.mark_all_dirty_reset_css();\n        } else {\n            self.mark_all_dirty(Texts::Send);'),
('the safe area sends all', 'crates/bake-core/src/doc/stylesheets.rs', 'safe_area(top, right, bottom, left) {\n            self.mark_all_dirty(Texts::Compare);', 'safe_area(top, right, bottom, left) {\n            self.mark_all_dirty(Texts::Send);'),
('the height sends all', 'crates/bake-core/src/doc/commit.rs', 'Texts::Compare', 'Texts::Send'),
('another pixel ratio compares', 'crates/bake-core/src/doc/commit.rs', 'Texts::Send', 'Texts::Compare'),
('the dark mode compares', 'crates/bake-core/src/doc/stylesheets.rs', 'self.mark_all_dirty(Texts::Send);', 'self.mark_all_dirty(Texts::Compare);'),
('the display transform is lost', 'crates/bake-core/src/doc/text_breaks.rs', 'Cow::Borrowed(_) => transformed,', 'Cow::Borrowed(_) => Cow::Owned(raw.to_owned()),'),
('the cut ends come back', 'crates/bake-core/src/doc/text_breaks.rs', 'if stripped.len() != tabbed.len() {', 'if false {'),
('a restored element keeps an empty text', 'crates/bake-core/src/baked.rs', '!is_text_run(&*node) && ', 'false && '),
('a run asks no parent for its font', 'crates/bake-core/src/doc/text_measure.rs', 'None => unsafe { n.parent.as_ref()? }.css_computed.as_deref()?,', 'None => return None,'),
('a balanced text goes without its lines', 'crates/bake-core/src/doc/host_content.rs', '(*node).balanced_text.as_deref() {\n            self.host.apply_text(view, lines', '(*node).balanced_text.as_deref().filter(|_| false) {\n            self.host.apply_text(view, lines'),
('a sent text is no item', 'crates/bake-core/src/doc/host_content.rs', '(*node).applied.text_is_item = (*node).parent', '(*node).applied.text_is_item = false && (*node).parent'),
('the places of the parts stay after a new width', 'crates/bake-core/src/doc/inline_text/placement.rs', '        p.first_pieces.take();\n', ''),
('no other ends for the children', 'crates/bake-core/src/doc/restyle.rs', 'if has_other_ends(c, (*node).computed.display) {', 'if false && has_other_ends(c, (*node).computed.display) {')]
part=os.environ.get('PART'); M=M if part is None else M[int(part)::2]
for name,f,a,c in M:
    s=open(f).read()
    if s.count(a)!=1: print('MUTANT',name,'NOT APPLIED',s.count(a)); continue
    open(f,'w').write(s.replace(a,c))
    r=subprocess.run('cargo test --locked --no-fail-fast --profile unit-perf -p bake-core --features bake-core/url-ffi --lib --test text_follows_its_box --test text_sent_once --test text_font_review_cases --test text_field_width --test text_snapped_insets --test unbroken_text --test motion_end_of_a_gone_box',shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    failed=sorted({l.split()[1] for l in r.stdout.split('\n') if l.startswith('test ') and l.endswith('FAILED')})
    print('MUTANT',name,':','no build '+r.stderr[-600:] if 'could not compile' in r.stderr else f'killed by {len(failed)}: {failed}' if failed else 'killed: a test program stopped: '+r.stderr[-400:] if r.returncode and 'signal: 6' in r.stderr else 'NO RESULT '+r.stderr[-600:] if r.returncode else 'SURVIVES',flush=True)
