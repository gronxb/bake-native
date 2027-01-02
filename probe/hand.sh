set -eu; P=$W/mine/probe
for d in head parent; do bash $P/build.sh $d "--profile unit-perf" rv_mine rv_hand2 & done
(cd head/native/rust && CARGO_TARGET_DIR=$T/t-lint cargo build --locked -p bake-css-lint > $L/lint.log 2>&1) & wait
python3 $P/hand.py $P $T/t-lint/debug/bake-css-lint || tail -5 $L/lint.log
for d in parent head; do "$T/rv_hand2-$d" --exact cases --nocapture | grep -o 'CASE.*' > $L/c-$d.txt; done
python3 - <<'PY'
import os
L=os.environ['L']; a,b=[open(f'{L}/c-{d}.txt').read().split('\n')[:-1] for d in ('parent','head')]; assert len(a)==len(b)
print('HAND',len(a),'cases, wrong on the parent',sum('| WRONG |' in x for x in a),'on the head',sum('| WRONG |' in x for x in b))
for x,y in zip(a,b):
    if x!=y or 'WRONG' in y: print('PARENT',x); print('HEAD  ',y)
PY
python3 - <<'PY' > $T/seeds.txt
import json,os
s=json.load(open(os.environ['W']+'/mine/probe/small.json'))
for k in ('5103145','5242915','5247375','5250042'): print(k,s[k])
PY
for swap in 'none=>none' '\n=>words\n' '=>seen'; do for d in parent head; do echo "######## $swap $d"; RV_SWAP="$swap" RV_SENT=1 RV_MODE=list RV_IN=$T/seeds.txt "$T/rv_mine-$d" --exact rv_mine --nocapture | grep -E '^====|->|SENT|HAS|NEW|panic' | cut -c1-420; done; done
cat > $T/a.html <<'H'
<!doctype html><meta charset=utf8><style>body{font:16px monospace} .b{display:inline-flex} .t{display:inline-flex;white-space:pre-line} .t1::after{content:" end"} .t2::after{content:"end"} </style>
<div><span class=b id=a>New<span> item</span></span></div><div><span class=b id=b>New<span>item</span></span></div><div><span id=c>New<span> item</span></span></div>
<div><span class="t t1" id=d>New</span></div><div><span class="t t2" id=e>New</span></div>
<div><span class=b id=f><span>one</span> <span>two</span></span></div><div><span class=b id=g><span>one </span>two</span></div><pre id=o></pre>
<script>o.textContent='CHROMIUM '+[...'abcdefg'].map(i=>i+' '+document.getElementById(i).getBoundingClientRect().width.toFixed(2)).join(', ')</script>
H
google-chrome --version; google-chrome --headless=new --no-sandbox --dump-dom file://$T/a.html 2>/dev/null | grep -o 'CHROMIUM [^<]*' | tail -1
