import subprocess,os,re,time
H='head/native/rust/'; S=H+'crates/bake-core/src/'; L=os.environ['L']; N='doc/names.rs'; Q='doc/pseudo.rs'; SN='a11y/snapshot.rs'
T='n.text_outside_children()'; O='n.text.as_deref()'; R='self.rename_by_pseudo(ptr);'
M=[('no-reach',N,'restyle | reach as u64','restyle',0),('any-reach-stops',N,'renamed >= now','renamed >= restyle',0),('number-not-raised','doc/commit.rs','self.restyles += 1;','',0),
('reach-not-seen',N,'if !seen { Reach::Labels }','if !seen { Reach::Nearest }',0),('reach-not-found',N,'else if found { Reach::NamedByContent }','else if found { Reach::Nearest }',0),
('reach-content-is-labels',N,'else if found { Reach::NamedByContent }','else if found { Reach::Labels }',0),
('stop-at-dirty',N,'(*outer).renamed >= now;','(*outer).renamed >= now || (*outer).dirty & DIRTY_A11Y != 0;',0),('never-stops',N,'(*outer).renamed >= now;','false;',0),('number-not-kept',N,'(*outer).renamed = now;','',0),
('only-greater',N,'renamed >= now','renamed > now',0),('equal-only',N,'renamed >= now','renamed == now',0),('shift-1',N,'self.restyles << 2','self.restyles << 1',0),('shift-0',N,'self.restyles << 2','self.restyles',0),('starts-full','node.rs','renamed: 0','renamed: u64::MAX',0),('starts-at-10','node.rs','renamed: 0','renamed: 10 << 2',0),
('child-always-once',N,'if (*child).is_generated() {','if true {',0),('child-never-once',N,'if (*child).is_generated() {','if false {',0),
('element-not-dirty',Q,'(*element).dirty |= DIRTY_A11Y;','',0),('no-frame-guard',Q,'if (*element).applied.frame.is_some() {\n            (*element).dirty |= DIRTY_A11Y;','if true {\n            (*element).dirty |= DIRTY_A11Y;',0),
('words-not-told',Q,R,'',0),('coming-not-told',Q,R,'',1),('going-not-told',Q,R,'',2),('only-tag',Q,'if tag_differs || text_differs {\n                        self.ren','if tag_differs {\n                        self.ren',0),('only-text',Q,'if tag_differs || text_differs {\n                        self.ren','if text_differs {\n                        self.ren',0),
('name-collect','a11y/name.rs',T,O,0),('host-label',SN,T,O,0),('tree-label',SN,T,O,1),('tree-value',SN,T,O,2),('tree-text',SN,T,O,3),('inline-collect','doc/inline_text.rs',T,O,0)]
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
        if r==0: r,log=t(name,['--test','pseudo_elements']); by='pseudo_elements'
        if r==0: r,log=t(name,['--no-fail-fast']); by='all tests of bake-core'
        bad='COMPILE ERROR' if 'could not compile' in log else ','.join(sorted(set(re.findall(r'^    ([\w:]+)$',log,re.M))))[:260]
        print(f"MUTANT {name}: {'NOT NOTICED' if r==0 else 'killed by '+by+': '+bad} {time.time()-t0:.0f}s",flush=True)
    finally: open(f,'w').write(s)
