import json,re
N='/Volumes/SSD_2TB/.tmp/bakery-mini-20261230/new/a53250019315/'
H=[json.loads(l) for l in open(N+'noc-diff-head.jsonl')]
P={(x:=json.loads(l))['seed']:x['page'] for l in open(N+'noc-diff-parent.jsonl')}
for h in H:
    g=h['page'];p=P[h['seed']]
    for i,(a,b) in enumerate(zip(g['fresh'],p['fresh'])):
        if a==b: continue
        for x,y in zip(a['all'],b['all']):
            if x!=y:
                t=x[0];u=y[0]
                k='tab' if '\t' in u and '\t' not in t else 'break-all' if '\u200b' in t else 'last break' if u.rstrip('\n')==t else 'edge' if u.strip()==t or u.split()==t.split() else '?'
                css=g['css'][2] if len(g['css'])>2 else ' '.join(g['css'])
                print(h['seed'],i,a.get('id'),k,'anim-rule' , re.findall(r'[^{}]*\{[^{}]*animation:[^{}]*\}',css)[:3])
