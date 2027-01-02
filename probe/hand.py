# The looks, selectors and contents of the generator, each alone: what bake-css-lint refuses.
import re,subprocess,json,sys
P,LINT=sys.argv[1:3]; s=open(P+'/rv_mine.rs').read()
def arr(name):
    a=s.rindex(f'const {name}: &[&str] = &['); b=s.index('];\n',a); return [json.loads('"'+x+'"') for x in re.findall(r'"((?:[^"\\]|\\.)*)"',s[a:b].split('= &[',1)[1])]
L=arr('LOOKS'); sel=['.k1','.k1 .k2','.k1 > .k2','.k1 + *','.k1 ~ .k2','.k1:not(.k2)','.k1 > :nth-child(2)','.k1:empty','[data-on] .k1','.k1[data-on]','.k1 > :last-child','.k1:hover .k2',':root, .k1','.k1:has(> .k2)','.k1:focus-within','.k1:is(.k2, :first-child)','.k1::before','.k1::after']
con=['""','"> "','" end"','attr(data-on)','"\u062f"','"\\201C"','none','"a\\A b"']; at=['@media (min-width: 300.5px)','@media (max-width: 300px)','@media (orientation: landscape)','@media (min-height: 401px)','@media (prefers-color-scheme: dark)','@media (min-resolution: 2dppx)','@layer low']
css=[('look',x,f'.k1 {{ {x} }}') for x in L]+[('selector',x,f'{x} {{ {"content: none; " if "::" in x else ""}color: red }}') for x in sel]+[('content',x,f'.k1::before {{ content: {x} }}') for x in con]+[('at',x,f'{x} {{ .k1 {{ color: red }} }}') for x in at]+[('frames','all',re.search(r'const FRAMES_OK: &str = "(.*?)";',s).group(1))]
bad={}
for t in ('ios','android','mac','windows'):
    r=subprocess.run([LINT],input=json.dumps(dict(target=t,sources=[dict(file=f'{i}.css',line=1,css=c[2]) for i,c in enumerate(css)])),capture_output=True,text=True); assert r.returncode==0,r.stderr
    for d in json.loads(r.stdout): f=d.get('file') or d.get('source'); bad.setdefault(css[int(str(f).split('.')[0])][:2],set()).add((d['id'],t))
for k,v in bad.items(): print('REFUSED',json.dumps([k[0],k[1]]),sorted({i for i,_ in v}),len({t for _,t in v}),'targets')
print('ACCEPTED',sum(1 for c in css if c[:2] not in bad),'of',len(css))

open(sys.argv[3],'w').write(''.join(k[1]+'\n' for k in bad if k[0]=='look'))
