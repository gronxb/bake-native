import subprocess,sys,os,re,time
H=os.environ['HEADDIR']; L=os.environ['L']; C='native/rust/crates/'
T=C+'bake-core/src/style/text_align.rs'; M=C+'bake-core/src/css_bridge/merge.rs'; I=C+'bake-core/src/css_bridge/inherit.rs'; S=C+'bake-core/src/style.rs'; P=C+'bake-core/src/doc/paint.rs'; N=C+'bake-core/src/doc/inline_text.rs'; W=C+'bake-wasm/src/paint.rs'
MUT=[
('merge-no-settle',M,'    out.inherited.settle_text_align();\n',''),
('merge-old-2-not-kept-for-child',M,'parent_inherited.text_align_word == TextAlignWord::RightOrEnd && !css_declared("text-align")','false'),
('merge-declared-not-asked',M,' && !css_declared("text-align")',''),
('merge-word-of-style-object-lost',M,'                dst.inherited.text_align_word = src.inherited.text_align_word;\n',''),
('merge-left-is-start',M,'CssTextAlign::Left => (0, TextAlignWord::Side)','CssTextAlign::Left => (0, TextAlignWord::Start)'),
('inherit-right-is-end',I,'(2, TextAlignWord::Side) => CssTextAlign::Right','(2, TextAlignWord::Side) => CssTextAlign::End'),
('inherit-left-is-start',I,'(_, TextAlignWord::Side) => CssTextAlign::Left','(_, TextAlignWord::Side) => CssTextAlign::Start'),
('inherit-old-2-is-right',I,'(_, TextAlignWord::End | TextAlignWord::RightOrEnd) => CssTextAlign::End,\n','(_, TextAlignWord::End) => CssTextAlign::End,\n                    (_, TextAlignWord::RightOrEnd) => CssTextAlign::Right,\n'),
('style-no-settle',S,'        inherited.settle_text_align();\n',''),
('style-word-of-parent-lost',S,'(parent_inherited.text_align, parent_inherited.text_align_word)','(parent_inherited.text_align, TextAlignWord::Start)'),
('paint-field-false',P,'host_text_align(matches!(node.effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA))','host_text_align(false)'),
('paint-textarea-forgotten',P,'matches!(node.effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)','matches!(node.effective_view_kind(), VIEW_KIND_INPUT)'),
('inline-justify-left',N,'        3 => TextAlign::Justify,\n',''),
('host-2-not-turned',T,'        0 | 2 if rtl => 2 - side,','        0 if rtl => 2,'),
('wasm-number-of-the-host',W,'                // The side. What a host gets follows the direction, which the preview does not have.\n                text_align: n.computed.inherited.text_align,','                text_align: meta.map_or(n.computed.inherited.text_align, |m| m.text_align),'),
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
            r,t=run(name,['cargo','test','-q','--no-fail-fast','-p','bake-core','-p','bake-abi','-p','bake-host-android','-p','bake-wasm','--features','bake-core/url-ffi'],900)
        else: r,t=run(name,['cargo','test','-q','--no-fail-fast','-p','bake-wasm'],500)
        log=open(f'{L}/mut-{name}.log').read()
        failed=sorted(set(re.findall(r'^    ([\w:]+)$',log,re.M)))
        print(f'{name}: {"NOT NOTICED" if r==0 else "timeout" if r=="timeout" else "killed by the other tests: "+",".join(failed)[:300]} {t:.0f}s',flush=True)
    finally: open(p,'w').write(src)
