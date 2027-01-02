import subprocess,sys,os,re,time
H=os.environ['HEADDIR']; L=os.environ['L']; C='native/rust/crates/'
T=C+'bake-core/src/style/text_align.rs'; M=C+'bake-core/src/css_bridge/merge.rs'; I=C+'bake-core/src/css_bridge/inherit.rs'; S=C+'bake-core/src/style.rs'; P=C+'bake-core/src/doc/paint.rs'; N=C+'bake-core/src/doc/inline_text.rs'; W=C+'bake-wasm/src/paint.rs'
K=C+'bake-core/src/style_keys.rs'; R=C+'bake-core/src/doc/restyle.rs'
MUT=[
('center-waits-too',C+'bake-core/src/doc/late_word.rs','&& matches!((word.0, (*node).computed.inherited.text_align), (0 | 2, 0 | 2))',''),
('nothing-looked-at',C+'bake-core/src/doc/late_word.rs','&& !moves_a_text(node, word)',''),
('side-not-asked',C+'bake-core/src/doc/late_word.rs','if !stays && n.kind','if false && n.kind'),
('empty-box-counts',C+'bake-core/src/doc/late_word.rs','if !stays && n.kind != Tag::View &&','if !stays &&'),
('part-of-a-paragraph-counts',C+'bake-core/src/doc/late_word.rs','&& !is_part_of_a_paragraph(n)',''),
('container-query-not-asked',C+'bake-core/src/doc/late_word.rs','&& !self.css.has_container_queries()',''),
('below-not-looked-at',C+'bake-core/src/doc/late_word.rs','n.children.iter().any(','false && n.children.iter().any('),
('own-word-of-a-child-not-seen',C+'bake-core/src/doc/late_word.rs','if child.style.get(StyleKey::TextAlign).is_some() || (','if ('),
('match-parent-takes-the-word',C+'bake-core/src/doc/late_word.rs','(parent_stays && matches_its_parent(child))','false'),
('match-parent-not-followed',C+'bake-core/src/doc/late_word.rs','|| (!stays && matches_its_parent(&*child))',''),
('class-of-a-child-not-seen',C+'bake-core/src/doc/late_word.rs','TextAlignWord::comes_from_parent(css.declared.get("text-align").map(String::as_str))','true'),
('field-takes-the-word',C+'bake-core/src/doc/late_word.rs','None => child.kind != Tag::TextInput','None => true'),
('late-word-never-taken',R,'if std::mem::take(&mut (*node).late_style) {','if false && std::mem::take(&mut (*node).late_style) {'),
('late-word-not-kept',C+'bake-core/src/doc/properties.rs','(*node).late_style = true;',''),
('same-side-always-commits',C+'bake-core/src/doc/properties.rs','if key == StyleKey::TextAlign && unit == UNIT_POINT &&','if false &&'),
('old-number-now-stands-too',T,'!self.text_align_word.is_old() && word.side','word.side'),
('old-new-number-waits',C+'bake-core/src/doc/late_word.rs','&& !word.1.is_old()',''),
('restyled-part-counts',R,'&& !late_word::is_part_of_a_paragraph(&*node)',''),
('part-inside-a-part-counts',C+'bake-core/src/doc/late_word.rs','        parent = node.parent;\n','        break;\n'),
('plain-paragraph-has-parts',C+'bake-core/src/doc/late_word.rs','return !paragraph.plain;','return true;'),
('placed-number-not-told',C+'bake-core/src/doc/text_sign.rs','if node.inline_items != 0 && self.host.legacy().is_none() {','if false {'),
('placed-number-also-to-the-c-table',C+'bake-core/src/doc/text_sign.rs','if node.inline_items != 0 && self.host.legacy().is_none() {','if node.inline_items != 0 {'),
('placed-number-also-without-pieces',C+'bake-core/src/doc/text_sign.rs','if node.inline_items != 0 && self.host.legacy().is_none() {','if node.paragraph.is_some() && self.host.legacy().is_none() {'),
('merge-match-parent-forgets-old-right',M,'CssTextAlign::Right if old.is_some()','CssTextAlign::Right if false && old.is_some()'),
('matched-word-not-passed-on',M,'|| matches!(word, TextAlignWord::MatchedLeft | TextAlignWord::MatchedRight)',''),
('matched-left-is-old-left',M,'CssTextAlign::Left if matched =>','CssTextAlign::Left if false && matched =>'),
('matched-right-is-old-right',M,'CssTextAlign::Right if matched =>','CssTextAlign::Right if false && matched =>'),
('justify-of-an-input',T,'(3, _) if view_kind() == VIEW_KIND_INPUT => 0,',''),
('textarea-forgotten',T,'matches!(kind, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)','matches!(kind, VIEW_KIND_INPUT)'),
('restyle-stylesheet-below-old-0-not-seen',R,'side(&old_inherited, prev_css.as_deref())','side(&old_inherited, (*node).css_computed.as_deref())'),
('merge-match-parent-forgets-old',M,'CssTextAlign::Left if old.is_some()','CssTextAlign::Left if false && old.is_some()'),
('paragraph-side-not-seen',R,'!= side(&old_inherited, prev_css.as_deref())','!= side(&new_computed.inherited, (*node).css_computed.as_deref())'),
]
def run(name,args,t):
    s=time.time()
    with open(f'{L}/mut-{name}.log','a') as f:
        try: r=subprocess.run(args,cwd=H+'/native/rust',stdout=f,stderr=subprocess.STDOUT,timeout=t).returncode
        except subprocess.TimeoutExpired: return 'timeout',time.time()-s
    return r,time.time()-s
only=sys.argv[1:]
for name,f,a,b in MUT:
    if only and name not in only: continue
    p=f'{H}/{f}'; src=open(p).read(); assert src.count(a)==1,(name,src.count(a))
    open(p,'w').write(src.replace(a,b))
    try:
        if f!=W:
            r,t=run(name,['cargo','test','-q','-p','bake-core','--test','text_align_direction'],400)
            log=open(f'{L}/mut-{name}.log').read()
            if r!=0:
                assert 'test result' in log or 'error' in log
                print(f'{name}: killed by text_align_direction ({"COMPILE ERROR" if "could not compile" in log else ",".join(sorted(set(re.findall(r"^    (\w+)$",log,re.M))))}) {t:.0f}s',flush=True); continue
            r,t=run(name,['cargo','test','-q','-p','bake-core','--lib','text_align'],400)
            if r!=0: print(f'{name}: killed by the unit tests of text_align {t:.0f}s',flush=True); continue
            r,t=run(name,['cargo','test','-q','--no-fail-fast','-p','bake-core','-p','bake-abi','-p','bake-host-android','-p','bake-wasm','--features','bake-core/url-ffi'],900)
        else: r,t=run(name,['cargo','test','-q','--no-fail-fast','-p','bake-wasm'],500)
        log=open(f'{L}/mut-{name}.log').read()
        failed=sorted(set(re.findall(r'^    ([\w:]+)$',log,re.M)))
        print(f'{name}: {"NOT NOTICED" if r==0 else "timeout" if r=="timeout" else "killed by the other tests: "+",".join(failed)[:300]} {t:.0f}s',flush=True)
    finally: open(p,'w').write(src)
