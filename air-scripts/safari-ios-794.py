# 22 pairs of the six pages in Safari on one booted simulator, with and without ?none. See README.md.
# Never run yet: the pressed and scrolled pairs go through agent-device and are untried.
# The crop (62 pt above, 110 pt below) and the scale 3 are those of an iPhone 17 Pro.
import subprocess as sp, os, time, sys
from PIL import Image, ImageChops
U=os.environ['UDID']; E=os.path.join(os.path.abspath(os.environ['OUT']),'ios'); os.makedirs(E,exist_ok=True)
NAMES=['pressable-react','starter-react','starter-home-react','pressable-octane','starter-octane','starter-home-octane']
def sim(*a,**k): return sp.run(['xcrun','simctl',*a],capture_output=True,text=True,timeout=k.get('t',90))
def shot(f): sim('io',U,'screenshot',f); return Image.open(f).convert('RGB')
S=3
def crop(im): return im.crop((0,62*S,im.width,im.height-110*S))
def box(a,b): return ImageChops.difference(a,b).getbbox()
def openp(port,q,f):
    sim('openurl',U,f'http://127.0.0.1:{port}/{q}'); time.sleep(3.5)
    last=shot(f)
    for _ in range(5):
        time.sleep(.5); n=shot(f)
        if box(crop(last),crop(n)) is None: return n
        last=n
    print('   not still:',f); return last
res=[]
def pair(kind,name,a,b,fa,fb):
    d=box(crop(a),crop(b)); whole=box(a,b)
    res.append((kind,name,d)); print(('SAME     ' if d is None else 'DIFFERENT'),kind,name,'' if d is None else f'box(px, cropped) {d}', '' if whole is None or d is not None else f'(bars differ: {whole})',flush=True)
def both(port,q,kind,name):
    out=[]
    for n in ('','none'):
        parts=[p for p in (q,n) if p]; f=f'{E}/{name}-{kind}{"-none" if n else ""}.png'
        out.append((openp(port,('?'+'&'.join(parts)) if parts else '',f),f))
    pair(kind,name,out[0][0],out[1][0],out[0][1],out[1][1]); return out
print(sim('getenv',U,'SIMULATOR_RUNTIME_VERSION').stdout.strip(),sim('getenv',U,'SIMULATOR_MODEL_IDENTIFIER').stdout.strip())
print('was',sim('ui',U,'appearance').stdout.strip()); sim('ui',U,'appearance','light')
sim('status_bar',U,'override','--time','9:41','--batteryState','charged','--batteryLevel','100')
for i,n in enumerate(NAMES): both(4800+i,'','normal',n)
for i in (0,3):
    for t in ('plain','background','states'): both(4800+i,f'focus=%23{t}',f'focus-{t}',NAMES[i])
for i in (1,4):
    for t in ('light-field-0',): both(4800+i,f'focus=%23{t}',f'focus-{t}',NAMES[i])
# pressed: find the buttons by their pixels on the normal picture
def blue(p): return abs(p[0]-190)<8 and abs(p[1]-219)<8 and p[2]>245
def find(im):
    x=205*S; rows=[y for y in range(62*S,im.height-110*S) if blue(im.getpixel((x,y)))]
    g=[]
    for y in rows:
        if g and y-g[-1][1]<=2: g[-1][1]=y
        else: g.append([y,y])
    g=[r for r in g if r[1]-r[0]>20*S]
    t=[y for y in range(62*S,300*S) if any(sum(im.getpixel((x,y)))<200 for x in range(196*S,240*S,2))]
    top=t[0]; end=top
    for y in t:
        if y-end<=3: end=y
        else: break
    c=lambda r:(r[0]+r[1])//2//S
    # background, background disabled, states
    return {'plain':(211,(top+end)//2//S),'background':(227,c(g[0])),'states':(227,c(g[2]))}, g
AD=['agent-device']; SE=['--session','s794','--platform','ios','--udid',U]
r=sp.run(AD+['open','com.apple.mobilesafari','--no-snapshot']+SE,capture_output=True,text=True,timeout=600); print('agent-device open',r.returncode,(r.stdout+r.stderr)[-400:])
# the lower half of the starter pages: scrolled to the end, which is the same place on both
for i in (1,4):
    out=[]
    for q in ('','?none'):
        top=openp(4800+i,q,f'{E}/tmp.png')
        for _ in range(3): sp.run(AD+['swipe','200','600','200','150','400']+SE,capture_output=True,text=True,timeout=120)
        time.sleep(2); f=f'{E}/{NAMES[i]}-scrolled{"-none" if q else ""}.png'; a=shot(f); b=shot(f)
        print('   scrolled',NAMES[i],q or '/','moved:',box(crop(top),crop(b)) is not None,'still:',box(crop(a),crop(b)) is None); out.append((b,f))
    pair('scrolled',NAMES[i],out[0][0],out[1][0],out[0][1],out[1][1])
for i in (0,3):
    im=Image.open(f'{E}/{NAMES[i]}-normal.png').convert('RGB'); at,g=find(im); print(NAMES[i],'buttons at',at,'blue rows',g)
    for t,(x,y) in at.items():
        got=[]
        for q in ('','?none'):
            normal=openp(4800+i,q,f'{E}/tmp.png')
            p=sp.Popen(AD+['longpress',str(x),str(y),'5000']+SE,stdout=sp.PIPE,stderr=sp.STDOUT,text=True); fr=[]
            t0=time.time()
            while p.poll() is None and time.time()-t0<90:
                f=f'{E}/tmp-{len(fr)}.png'; s=time.time(); a=shot(f); fr.append((s,time.time(),a))
            end=time.time(); o=p.stdout.read()
            mid=[a for s,e,a in fr if s>end-4.2 and e<end-1.0]
            if p.returncode or not mid: print('NOT REACHED',NAMES[i],t,q,p.returncode,o[-300:]); got=None; break
            a=mid[len(mid)//2]; f=f'{E}/{NAMES[i]}-pressed-{t}{"-none" if q else ""}.png'; a.save(f)
            print('   held',NAMES[i],t,q or '/',f'{len(mid)} frames in the hold of {len(fr)}; differs from normal: {box(crop(a),crop(normal))}; all hold frames equal: {all(box(crop(a),crop(m)) is None for m in mid)}')
            got.append((a,f))
        if got: pair(f'pressed-{t}',NAMES[i],got[0][0],got[1][0],got[0][1],got[1][1])
        else: res.append((f'pressed-{t}',NAMES[i],'not reached'))
sp.run(AD+['close']+SE,capture_output=True,timeout=120)
sim('status_bar',U,'clear')
for f in os.listdir(E):
    if f.startswith('tmp'): os.remove(f'{E}/{f}')
print(len(res),'pairs planned,',sum(d is None for *_,d in res),'same,',sum(d not in(None,'not reached') for *_,d in res),'different,',sum(d=='not reached' for *_,d in res),'not reached')
