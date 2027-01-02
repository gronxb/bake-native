# The wrong change that #1728 makes possible: a text whose direction alone is new counts as unchanged, in both places.
import os,subprocess,re
H=os.environ['HEADDIR']+'/native/rust/'; C=H+'crates/bake-core/src/'
edits=[(C+'style/text_align.rs','let Self { cursor, text_align, text_align_word, .. } = *old;\n        Self { cursor, text_align, text_align_word, ..*self }','let Self { cursor, text_align, text_align_word, direction, .. } = *old;\n        Self { cursor, text_align, text_align_word, direction, ..*self }'),
 (C+'doc/host_content.rs','                || (*node).applied.text_meta != Some(meta);','                || (*node).applied.text_meta.map(|mut m| { m.direction = meta.direction; m }) != Some(meta);')]
old=[]
for f,a,b in edits:
    s=open(f).read(); assert s.count(a)==1,(f,s.count(a)); old.append((f,s)); open(f,'w').write(s.replace(a,b))
try:
    for args in (['--test','text_align_direction'],['--test','probe1729','whole','--','--nocapture']):
        r=subprocess.run(['cargo','test','-q','-p','bake-core',*args],cwd=H,capture_output=True,text=True); o=r.stdout+r.stderr
        print('direction-not-compared',args[1],'exit',r.returncode,'COMPILE ERROR' if 'could not compile' in o else '',re.findall(r'^    (\w+)$',o,re.M),flush=True)
        if 'could not compile' in o: print(o[-3000:]); raise SystemExit('no result')
        for l in o.split('\n'):
            if l.startswith('WHOLE'): print('  wrong change:',l[:260])
finally:
    for f,s in old: open(f,'w').write(s)
