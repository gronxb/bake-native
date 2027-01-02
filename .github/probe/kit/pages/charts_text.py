# charts-text: charts of three ratios beside a text that wraps. Every combination, so no seed.
import json,os
D=os.environ.get('OUT','sets')+'/'
R={'16-9':'16 / 9','1-1':'1 / 1','4-3':'4 / 3'}; L={'none':'width: 100%','min200':'min-height: 200px; width: 100%','min300':'min-height: 300px; width: 100%','max250':'max-height: 250px; width: 100%','min200-no-width':'min-height: 200px'}
O={'row':'display: flex; flex-direction: row; gap: 8px','row-start':'display: flex; flex-direction: row; align-items: flex-start; gap: 8px','column':'display: flex; flex-direction: column; gap: 8px','grid':'display: grid; gap: 8px','grid2':'display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px'}
W={'page':None,'scroll':'height: 160px; overflow-y: auto; flex-shrink: 0','placed':'position: absolute; left: 0; top: 0; width: 100%'}
IN={'empty':[],'responsive':[(0,'width: 100%; height: 100%; min-width: 0'),(1,'width: 0; height: 0; overflow: visible'),(2,'width: 320px; height: 200px; flex-shrink: 0')],'picture':[(0,'width: 320px; height: 200px; flex-shrink: 0')]}
TX='font-size: 10px; line-height: 12px'; out=[]
for r,rv in R.items():
  for l,lv in L.items():
    for o,ov in O.items():
      for w,wv in W.items():
        for i in IN:
          for n in(150,700):
            for vw in(320,390,768,1280):
                K=[]
                def add(p,s,d=None): K.append([p,s,d or {}]); return len(K)-1
                t=add(-1,wv,{'scroll':w=='scroll'}) if wv else -1
                c=add(t,'display: flex; flex-direction: column; padding: 16px'+('; flex-shrink: 0' if wv else '')); b=add(c,ov); h=add(b,f'display: flex; flex-direction: row; justify-content: center; aspect-ratio: {rv}; {lv}'); ids=[h]
                for q,s in IN[i]: ids.append(add(ids[q],s))
                add(b,TX,{'text':'x '*(n//2-1)+'x'}); add(c,TX,{'text':'x '*(n//4-1)+'x'})
                out.append({'id':f'text/{r}-{l}/{w}/{o}/{i}/{n}/{vw}','css':'body { margin: 0 }','kids':K,'w':vw,'h':160})
json.dump(out,open(D+'charts-text.json','w')); print(len(out))
