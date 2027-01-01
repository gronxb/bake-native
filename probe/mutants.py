import subprocess,os,re,time
H='head/native/rust/'; S=H+'crates/bake-core/src/'; L=os.environ['L']; N='doc/names.rs'; Q='doc/pseudo.rs'; SN='a11y/snapshot.rs'
T='n.text_outside_children()'; O='n.text.as_deref()'; R='self.rename_by_pseudo(ptr);'
AT='doc/attributes.rs'; TR='doc/tree.rs'; CO='doc/commit.rs'; PR='doc/properties.rs'; NA='a11y/name.rs'; HA='doc/host_apply.rs'
M=[('no-reach',N,'restyle | reach as u64','restyle',0),('any-reach-stops',N,'renamed >= now','renamed >= restyle',0),('reach-not-seen',N,'if !seen { Reach::Labels }','if !seen { Reach::Nearest }',0),('reach-not-found',N,'else if found { Reach::NamedByContent }','else if found { Reach::Nearest }',0),
('before-layout',CO,'        let root = self.root;\n\n        // 3.','        self.mark_named_by_others();\n        let root = self.root;\n\n        // 3.',0),('no-late-step',CO,'        self.mark_named_by_others();\n        if laid_out','        if laid_out',0),
('labels-not-asked',N,'            self.mark_labelable_dirty();\n        }\n        self.ref','        }\n        self.ref',0),('asked-not-marked',N,'        self.references.mark_asked();\n','',0),
('inside-not-asked',N,'        self.references.ask_for(inside);\n','',0),('outer-not-asked',N,'            self.references.ask_for(outer);\n','',0),('root-not-asked',N,'while !outer.is_null() {\n            self','while !outer.is_null() && !(*outer).is_root {\n            self',0),
('old-id-not-asked',AT,'self.references.ask(node);\n                (*node).id = next;','(*node).id = next;',0),('new-id-not-asked',AT,'(*node).id = next;\n                self.references.ask(node);','(*node).id = next;',0),
('old-ids-kept-label',AT,'self.references.forget(node);\n                (*node).a11y.labelled_by','(*node).a11y.labelled_by',0),('old-ids-kept-error',AT,'self.references.forget(node);\n                (*node).a11y.error_message','(*node).a11y.error_message',0),
('hidden-not-asked-inside',AT,'                self.references.ask_inside(node);\n','',0),('child-not-asked',N,'        self.ask_in_page(child);\n        self.labels','        self.labels',0),('cleared-not-asked',N,'            children.iter().for_each(|&child| self.ask_in_page(child));\n','',0),
('only-the-child-asked',N,'(*node).children.iter().for_each(|&child| self.ask_inside(child));','',0),('unconnected-asked-too',N,'&& self.is_connected(child.cast_mut())','',0),
('freed-not-forgotten',TR,'        self.references.forget(node);\n','',0),('freed-target-not-forgotten',TR,'        self.references.forget_target(node);\n','',0),('asked-not-forgotten',N,'        self.asked.remove(&node);\n','',0),('ask-keeps-target',N,'        self.forget_target(node);\n        self.ask_for(node);','        self.ask_for(node);',0),
('no-direct-names',PR,'            self.send_names();\n','',0),('direct-with-dirty-page',N,'|| (*self.root).dirty != 0','',0),('direct-empty-name',N,'if name.as_deref() == Some("") {','if false {',0),('direct-over-own-label',N,'.filter(|_| n.a11y.label.is_none())','',0),('direct-error-unseen',N,'had.error != error || ','',0),('direct-always',N,'if had.error != error || name.as_ref().is_some_and(|name| *name != had.label) {','if true {',0),
('reach-self-only',NA,'        around = (*around).parent;\n    }\n    (*node).computed','        break;\n    }\n    (*node).computed',0),('reach-no-display',NA,' || (*around).computed.display == DISPLAY_NONE','',0),('reach-no-aria',NA,'(*around).a11y.hidden || ','',0),('reach-no-visibility',NA,'    (*node).computed.is_hidden()\n','    false\n',0),('hidden-always-counts',NA,'is_out_of_reach(target), false','true, false',0),('hint-old',SN,'hint = referenced_text(node, n.a11y.described_by.as_deref());','n.a11y.described_by.as_deref().unwrap_or("").split_whitespace().for_each(|id| { let t = super::name::find_node_by_id(super::name::root_of(node), id); if !t.is_null() { super::name::collect_descendant_text(t, &mut hint); } });',0)]
E={**os.environ}
def t(name,args):
    with open(f'{L}/mut-{name}.log','a') as f: r=subprocess.run(['cargo','test','-q','--manifest-path',H+'Cargo.toml','-p','bake-core','--features','bake-core/url-ffi',*args],stdout=f,stderr=subprocess.STDOUT,env=E).returncode
    return r,open(f'{L}/mut-{name}.log').read()
k_,n_=int(os.environ['PART']),int(os.environ['PARTS'])
for i,(name,f,a,b,k) in enumerate(M):
    if i%n_!=k_: continue
    f=S+f; s=open(f).read(); at=-1; t0=time.time()
    try:
        for _ in range(k+1): at=s.index(a,at+1)
    except ValueError: print('MUTANT',name,'DOES NOT FIT',flush=True); continue
    open(f,'w').write(s[:at]+b+s[at+len(a):])
    try:
        r,log=t(name,['--lib','names']); by='unit tests of names'
        if r==0: r,log=t(name,['--no-fail-fast','--test','label_references','--test','late_names','--test','pseudo_elements']); by='new tests'
        if r==0: r,log=t(name,['--no-fail-fast']); by='all tests of bake-core'
        if r==0:
            P=os.environ['P']; T_=H+'crates/bake-core/tests/rv_pages.rs'; open(T_,'w').write(open(P+'/rv_pages.rs').read())
            def run(o): env={**E,'RV_IN':os.path.abspath('g3.json'),'RV_OUT':os.path.abspath(o)}; return subprocess.run(['cargo','test','-q','--manifest-path',H+'Cargo.toml','-p','bake-core','--features','bake-core/url-ffi','--test','rv_pages'],stdout=open(f'{L}/mut-{name}.log','a'),stderr=subprocess.STDOUT,env=env).returncode
            if not os.path.exists('head-g3.jsonl'):
                open(f,'w').write(s); subprocess.run(['touch',f]); assert run('head-g3.jsonl')==0; open(f,'w').write(s[:at]+b+s[at+len(a):])
            q=run('m.jsonl'); os.remove(T_); print('PAGES',name,'do not run' if q else subprocess.run(['node',P+'/differ.mjs','g3.json','head-g3.jsonl','m.jsonl'],capture_output=True,text=True).stdout[:900],flush=True)
        bad='COMPILE ERROR' if 'could not compile' in log else ','.join(sorted(set(re.findall(r'^    ([\w:]+)$',log,re.M))))[:260]
        print(f"MUTANT {name}: {'NOT NOTICED' if r==0 else 'killed by '+by+': '+bad} {time.time()-t0:.0f}s",flush=True)
    finally: open(f,'w').write(s)
