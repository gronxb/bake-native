import subprocess,sys,os,re,time
H=os.environ['HEADDIR']; L=os.environ['L']; C='native/rust/crates/'
T=C+'bake-core/src/style/text_align.rs'; M=C+'bake-core/src/css_bridge/merge.rs'; I=C+'bake-core/src/css_bridge/inherit.rs'; S=C+'bake-core/src/style.rs'; P=C+'bake-core/src/doc/paint.rs'; N=C+'bake-core/src/doc/inline_text.rs'; W=C+'bake-wasm/src/paint.rs'
K=C+'bake-core/src/style_keys.rs'; R=C+'bake-core/src/doc/restyle.rs'
MUT=[
('number-sent-beside-the-pieces',C+'bake-core/src/doc/text_sign.rs','if node.inline_items != 0 && self.host.legacy()','if node.inline_items == u32::MAX && self.host.legacy()'),
('c-table-loses-the-number',C+'bake-core/src/doc/text_sign.rs','!= 0 && self.host.legacy().is_none() {','!= 0 {'),
('paint-textarea-forgotten',P,'matches!(node.effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)','matches!(node.effective_view_kind(), VIEW_KIND_INPUT)'),
('restyle-stylesheet-below-old-0-not-seen',R,'side(&old_inherited, prev_css.as_deref())','side(&old_inherited, (*node).css_computed.as_deref())'),
('merge-match-parent-forgets-old',M,'CssTextAlign::Left if old_parent','CssTextAlign::Left if false && old_parent'),
('restyle-text-in-a-line-counts',R,'!inline_text::flows_in_a_line(&*node, new_computed.display)','true'),
('restyle-box-in-a-line-does-not-count',N,'&& !is_atomic(&*n.parent, n, display)','&& (display != 255)'),
('paragraph-side-not-seen',R,'                    != side(&old_inherited, prev_css.as_deref())\n','                    != side(&new_computed.inherited, (*node).css_computed.as_deref())\n'),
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
