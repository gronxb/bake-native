# charts-map: every combination of the shapes that the first review of #1755 found wrong. The first letter of an id says which:
# e the range of an empty grid, f `fr` columns with a minimum, m the last margin in a block with a ratio, g the height of a grid
# as wide as its content, h the maximum of an empty grid, q an empty grid with a ratio.
import json,itertools,os
out=[]
def page(id,kids): out.append({'id':id,'css':'body { margin: 0 }','kids':kids,'w':280,'h':160})
S={'scroll':True}; END=[-1,'height: 9px; width: 9px',{}]
# 1: what the tracks of a grid without children add to the range of the page and of the grid
for c,r in itertools.product(['','200px 200px','100px','repeat(4, 90px)'],['','30px 90px','100px 120px']):
    if not c and not r: continue
    g='display: grid; '+(f'grid-template-columns: {c}; ' if c else '')+(f'grid-template-rows: {r}; ' if r else '')
    for sn,s in {'auto':'','w66':'width: 66px; ','h40':'height: 40px; ','w0':'width: 0; ','h0':'height: 0; ','mw':'max-width: 66px; ','mh':'max-height: 33px; ','both':'width: 66px; height: 40px; ','pad':'width: 66px; height: 40px; padding: 5px; border: 2px solid; ','gap':'width: 66px; height: 40px; gap: 6px; '}.items():
        for on,o in {'visible':'','auto':'overflow: auto; ','hidden':'overflow: hidden; ','clip':'overflow: clip; '}.items():
            for pn,p in {'flow':None,'abs':'position: absolute; '}.items():
                i=f'e/{c}/{r}/{sn}/{on}/{pn}'
                page(i,[[-1,g+s+o+(p or ''),S if on in('auto','hidden') else {}],END])
                if sn in('both','w66','auto') and on=='visible' and not p: page(i+'/in-scroll',[[-1,'width: 100px; height: 50px; overflow: auto',S],[0,g+s+'flex-shrink: 0',{}]])
# 2: fr columns with a minimum
for c in ['minmax(10%, 1fr) auto','minmax(10%, 1fr)','minmax(10%, 1fr) minmax(0, 1fr)','minmax(10%, 1fr) 40px','1fr auto','1fr 10%','minmax(20px, 1fr) auto','minmax(0, 1fr) auto','minmax(50%, 1fr) 1fr','minmax(calc(10% + 5px), 1fr) auto','minmax(10%, 1fr) minmax(10%, 1fr)','minmax(auto, 1fr) 10%','minmax(min-content, 1fr) auto','minmax(10%, 20px) 1fr','minmax(10%, max-content) 1fr','minmax(calc(10% + 1px), 1fr)']:
    for w in(14,100,333):
        for two in(0,1):
            for pn,p in {'abs':'position: absolute','abs-in-0':'position: absolute','start':'align-self: flex-start','abs-pad':'position: absolute; padding: 5px','abs-min':'position: absolute; min-width: 50px','abs-max':'position: absolute; max-width: 200px','float-row':'flex-shrink: 0'}.items():
                wrap={'abs-in-0':'width: 0; position: absolute','float-row':'flex-direction: row'}.get(pn,''); k=[[-1,wrap,{}],[0,f'display: grid; grid-template-columns: {c}; '+p,{}],[1,f'width: {w}px; height: 8px',{}]]+([[1,'width: 30px; height: 8px',{}]] if two else [])
                page(f'f/{c}/{w}/{two}/{pn}',k)
# 3: blocks with a ratio around a box with margins
for rn,r in {'none':'','r3':'aspect-ratio: 3; ','r3w0':'aspect-ratio: 3; width: 0; ','r3w60':'aspect-ratio: 3; width: 60px; ','r3h0':'aspect-ratio: 3; height: 0; ','r3h20':'aspect-ratio: 3; height: 20px; ','h0':'height: 0; ','min0':'aspect-ratio: 3; min-height: 0; ','r3mh':'aspect-ratio: 3; min-height: 5px; ','r3max0':'aspect-ratio: 3; max-height: 0; ','r3clip':'aspect-ratio: 3; overflow: hidden; '}.items():
    for mn,m in {'bottom':'margin-bottom: 18px','top':'margin-top: 18px','both':'margin: 7px 0 18px','neg':'margin: -7px 0 18px','two':'margin-bottom: 18px'}.items():
        for dn,d in {'flex':'','block':'display: block; ','flex-h':'height: 6px; ','block-h':'display: block; height: 6px; '}.items():
            for pn,p in {'abs':'display: block; position: absolute','flow':'display: block','column':'','flow-root':'display: block; overflow: hidden','abs-w':'display: block; position: absolute; width: 90px'}.items():
                page(f'm/{rn}/{mn}/{dn}/{pn}',[[-1,p,{}],[0,'display: block; '+r,{}],[1,d+m,{}]]+([[1,d+'margin-top: 11px',{}]] if mn=='two' else [])+[[0,'display: block; height: 4px; margin-top: 3px',{}],[-1,'height: 9px; width: 9px',{}]])
                page(f'm/{rn}/{mn}/{dn}/{pn}/last',[[-1,p,{}],[0,'display: block; '+r,{}],[1,d+m,{}]]+([[1,d+'margin-top: 11px',{}]] if mn=='two' else []))
# 4: a grid as wide as its content says, whose items break at another width
ROW='flex-direction: row; flex-wrap: wrap'
for c in ['minmax(120px, 1fr) minmax(90px, 2fr)','1fr 1fr','minmax(0, 1fr) 2fr','1fr','auto 1fr','auto auto','60px 1fr','repeat(3, minmax(0, 1fr))','minmax(10%, 1fr) 1fr']:
    for wn in ['max-content','min-content','fit-content','auto']:
        for an,a in {'start':'align-items: flex-start','stretch':'','abs':'position: absolute','abs-start':'position: absolute; align-items: flex-start','row':'flex-direction: row','block':'display: block','grid':'display: grid','narrow':'width: 130px','abs-block':'display: block; position: absolute'}.items():
            for bn,b in {'':'','max':'max-width: 150px; ','min':'min-width: 320px; ','pad':'padding: 3px 9px; ','margin':'margin: 4px 11px; '}.items():
                for kn,ks in {'2':[90,55],'3':[70,70,70]}.items():
                    page(f'g/{c}/{wn}/{an}/{bn}/{kn}',[[-1,a,{}],[0,f'display: grid; grid-template-columns: {c}; width: {wn}; {b}',{}],[1,ROW,{}]]+[[2,f'width: {k}px; height: 12px',{}] for k in ks]+[[0,'height: 4px',{}]])
# 5: the largest size of an empty grid in the box around it, and 6: an empty grid with a ratio. "kid": with a box without a size.
AROUND={'abs':'position: absolute','maxc':'width: max-content','start':'align-items: flex-start','column':'','row':'flex-direction: row; align-items: flex-start','block':'display: block; position: absolute','grid':'display: grid; position: absolute','row-abs':'flex-direction: row; position: absolute','w100':'width: 100px; position: absolute'}
for an,a in AROUND.items():
    for t in ['grid-template-rows: 40px','grid-template-columns: 70px','grid-template-columns: 70px; grid-template-rows: 18px 22px','grid-template-rows: repeat(auto-fill, 30px)']:
        for bn,b in {'':'','pad':'padding: 8px 11px; ','border':'border: 2px solid; ','flex':'flex: 1; ','keep':'flex-shrink: 0; '}.items():
            for k in('','kid'):
                for m in ['max-height: 13px','max-height: 0','max-width: 30px','max-width: 50%','max-height: 50%','max-height: 13px; max-width: 30px','max-height: 13px; min-height: 20px','max-height: 100px']:
                    page(f'h/{an}/{t}/{bn}/{m}/{k}',[[-1,a,{}],[0,f'display: grid; {t}; {b}{m}',{}]]+([[1,'width: 0; height: 0',{}]] if k else [])+[[0,'flex: 1',{}]])
                for r in ['3/4','2','1']:
                    for m in ['','height: 24px','width: 30px','min-height: 50px','max-height: 20px','min-width: 9px','align-self: flex-start','position: absolute']:
                        page(f'q/{an}/{t}/{bn}/{r}/{m}/{k}',[[-1,a,{}],[0,f'display: grid; {t}; {b}aspect-ratio: {r}; {m}',{}]]+([[1,'width: 0; height: 0',{}]] if k else [])+([[0,'height: 4px; width: 4px',{}]] if r!='1' else []))
NEW=len(out)
# 7: w, a smallest width below padding and border
for s in ['overflow: hidden','overflow: clip','','min-width: 0','width: 0','max-width: 0','min-width: 3px','width: 3px','overflow: auto','min-width: 10%','width: 10%']:
    for e in ['border: 2px solid','padding: 2px 11px','padding: 0 10%','padding: 9px; border: 1px solid']:
        for c in ['220px 1fr','1fr 1fr','220px auto','auto auto','minmax(0, 1fr) 30px','repeat(2, min-content)','220px minmax(0, auto)','40px max-content']:
            for an,a in {'start':'align-self: flex-start','abs':'position: absolute','stretch':'','rows':'grid-auto-flow: column; position: absolute'}.items():
                page(f'w/{s}/{e}/{c}/{an}',[[-1,'width: 210px',{}],[0,f'display: grid; grid-template-columns: {c}; {a}',{}],[1,'',{}],[1,f'{s}; {e}',S if 'auto' in s or 'hidden' in s else {}]])
# 8: p, tracks in percent of a grid whose size comes from a minimum or the ratio
for t in ['grid-template-rows: 30% 15px','grid-template-rows: 50%','grid-template-columns: 30% 15px','grid-template-rows: 30% 1fr','grid-template-rows: minmax(10%, 20px) 8px','grid-template-columns: 25%; grid-template-rows: 50% 5px']:
    for s in ['','min-width: 30px','min-height: 15px','min-height: 40px','width: 30px','height: 30px','min-width: 80px','max-width: 30px; min-width: 20px','min-width: 30px; max-height: 12px','min-width: 30px; min-height: 9px']:
        for r in ['','aspect-ratio: 2; ','aspect-ratio: 0.5; ']:
            for an,a in {'abs':'position: absolute','start':'align-self: flex-start','flow':'','pad':'position: absolute; padding: 3px 5px'}.items():
                for kn,k in {'none':None,'abs':'position: absolute','kid':'','kid-h':'height: 6px; width: 6px'}.items():
                    page(f'p/{t}/{s}/{r}/{an}/{kn}',[[-1,f'display: grid; {t}; {r}{s}; {a}',{}]]+([[0,k,{}]] if k is not None else [])+[END])
# 9: x, the last margin with a largest height, and c, margins around and in a box with `clip`
B='display: block; '
for on,o in {'auto':'','h50':'height: 50px'}.items():
    for m in ['max-height: 15px','max-height: 20px','max-height: 60px','max-height: 0','max-height: 15px; min-height: 18px','max-height: 15px; padding: 2px','max-height: 15px; overflow: hidden','max-height: 15px; overflow: clip','max-height: 15px; height: 18px','max-height: 50%']:
        for c in ['margin-bottom: 9px','margin-bottom: -9px','margin-top: 9px','margin: 6px 0 9px']:
            for h in(20,14,0):
                for d in ['',B]:
                    for l in(0,1): page(f'x/{on}/{m}/{c}/{h}/{d}/{l}',[[-1,B+'position: absolute',{}],[0,B+o,{}],[1,B+m+'; margin: 7px 0',{}],[2,d+f'height: {h}px; width: 20px; '+c,{}]]+([[1,B+'height: 5px; margin-top: 4px',{}]] if l else []))
    for ov in ['clip','clip visible','visible clip','hidden']:
        for c in ['','height: 0','height: 10px','margin-top: 30px','height: 0; margin-top: 30px','height: 10px; margin-top: 30px','margin-bottom: 30px','padding-top: 3px','min-height: 7px','aspect-ratio: 3']:
            for kn,k in {'none':None,'kid':'margin-top: -12px','kidp':'margin-top: 12px','kidh':'margin-top: 12px; height: 4px','kidb':'margin-bottom: 12px; height: 4px'}.items():
                for d in ['',B]:
                    page(f'c/{on}/{ov}/{c}/{kn}/{d}',[[-1,B+'position: absolute',{}],[0,B+o,{}],[1,d+f'overflow: {ov}; '+c,S if ov=='hidden' else {}]]+([[2,B+k,{}]] if k else [])+[[1,B+'height: 5px; width: 5px; margin-top: 4px',{}]])
# and the smallest size of such a box in a row, a column and a grid
for ov in ['clip','clip visible','visible clip','hidden','visible']:
    for an,a in {'row':'flex-direction: row; width: 60px','column':'height: 30px','grid':'display: grid; width: 60px; grid-template-columns: 1fr 1fr','rows':'display: grid; height: 30px; grid-template-rows: 1fr 1fr','baseline':'flex-direction: row; align-items: baseline'}.items():
        for s in ['','width: 90px','height: 50px','flex: 1','max-width: 40px']:
            for k in ['width: 80px; height: 40px; flex-shrink: 0','width: 20px; height: 40px']:
                page(f'c/{ov}/{an}/{s}/{k}',[[-1,a,{}],[0,f'overflow: {ov}; {s}',S if ov=='hidden' else {}],[1,k,{}],[0,'width: 20px; height: 20px',{}]])
# r: how far a box scrolls around one with `clip`, and that one itself
for ov in ['clip','clip visible','visible clip','hidden','visible','auto']:
    for an,a in {'page':None,'auto':'width: 100px; height: 60px; overflow: auto','hidden':'width: 100px; height: 60px; overflow: hidden','rtl':'width: 100px; height: 60px; overflow: auto; direction: rtl','clip':'width: 100px; height: 60px; overflow: clip','grid':'display: grid; width: 100px; height: 60px; overflow: auto'}.items():
        for s in ['width: 50px; height: 40px; flex-shrink: 0','width: 150px; height: 90px; flex-shrink: 0','height: 40px','position: absolute; left: 30px; top: 30px; width: 50px; height: 40px','width: 0; height: 0']:
            for k in ['width: 300px; height: 20px; flex-shrink: 0','width: 20px; height: 300px; flex-shrink: 0','position: absolute; left: 90px; top: 130px; width: 40px; height: 200px','margin: 50px 0 70px; width: 10px; height: 10px; flex-shrink: 0']:
                y=[[] ,0] if a is None else [[[-1,a,S if 'auto' in a or 'hidden' in a else {}]],1]
                page(f'r/{ov}/{an}/{s}/{k}',y[0]+[[y[1]-1,f'{s}; overflow: {ov}',S if ov in('hidden','auto') else {}],[y[1],k,{}]])
# v: margins in percent of a width that comes from the content
for on,o in {'abs':'position: absolute','start':'align-items: flex-start','maxc':'width: max-content','row':'flex-direction: row','w100':'width: 100px','abs-block':'display: block; position: absolute','grid':'display: grid; position: absolute','abs-wrap':'position: absolute; flex-wrap: wrap','abs-rev':'position: absolute; flex-direction: column-reverse; height: 70px','abs-max':'position: absolute; max-width: 30px','abs-pad':'position: absolute; padding: 4px 9px'}.items():
    for m in ['margin-top: 25%','margin-bottom: 25%','margin: 10% 0','margin-top: -20%','margin-top: calc(25% + 2px)','padding-top: 25%','margin-left: 25%']:
        for w in ['','width: 60px','width: 50%','max-height: 15px','flex: 1']:
            LAST=[0,'height: 5px; width: 40px',{}]
            page(f'v/{on}/{m}/{w}/own',[[-1,o,{}],[0,f'height: 10px; width: 20px; {m}',{}],LAST])
            page(f'v/{on}/{m}/{w}/deep',[[-1,o,{}],[0,w,{}],[1,f'height: 10px; width: 20px; {m}',{}],LAST])
            page(f'v/{on}/{m}/{w}/block',[[-1,o,{}],[0,'display: block; '+w,{}],[1,f'display: block; height: 10px; width: 20px; {m}',{}],LAST])
            page(f'v/{on}/{m}/{w}/two',[[-1,'',{}],[0,o,{}],[1,w,{}],[2,'align-self: flex-start',{}],[3,f'height: 10px; width: 20px; {m}',{}],[1,'height: 5px; width: 40px',{}]])
json.dump(out[NEW:],open(os.environ.get('OUT','sets')+'/charts-more.json','w')); print(len(out)-NEW); out=out[:NEW]
json.dump(out,open(os.environ.get('OUT','sets')+'/charts-map.json','w')); print(len(out))
