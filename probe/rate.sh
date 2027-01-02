set -eu; P=$W/mine/probe
for d in head parent; do bash $P/build.sh $d "--profile unit-perf" rv_mine rv_hand2 & done
(cd head/native/rust && CARGO_TARGET_DIR=$T/t-lint cargo build --locked -p bake-css-lint > $L/lint.log 2>&1) & wait
python3 $P/hand.py $P $T/t-lint/debug/bake-css-lint $T/refused.txt; export RV_REFUSED=$T/refused.txt
for d in parent head; do "$T/rv_hand2-$d" --exact cases --nocapture | grep -o 'CASE.*' > $L/c-$d.txt; done
paste -d'\n' $L/c-parent.txt $L/c-head.txt | awk 'NR%2{p=$0;next} {n++; if(p~/WRONG/)a++; if(/WRONG/){b++; print "PARENT",p; print "HEAD  ",$0}} END{print "HAND",n,"cases, wrong on the parent",a+0,"on the head",b+0}'
cat > $T/a.html <<'H'
<!doctype html><meta charset=utf8><style>body{font:16px monospace} .b{display:inline-flex} </style>
<div><span class=b id=a>New<span> item</span></span></div><div><span class=b id=b>New<span>item</span></span></div><div><span id=c>New<span> item</span></span></div><div><span class=b id=f><span>one </span>two</span></div><div><span class=b id=g><span>one</span>two</span></div><pre id=o></pre>
<script>o.textContent=[...'abcfg'].map(i=>i+' '+document.getElementById(i).getBoundingClientRect().width.toFixed(2)).join(', ')</script>
H
google-chrome --headless=new --no-sandbox --dump-dom file://$T/a.html 2>/dev/null | grep -o '<pre id="o">[^<]*' | sed 's/^/CHROMIUM /'
one() { RV_MODE=file RV_FROM=$2 RV_SEEDS=250 RV_OUT="$L/o-$1-mine-$2" timeout 900 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1 || echo "BLOCK $1 $2 exit $?"; }; export -f one
SECONDS=0; k=0; while [ $SECONDS -lt 600 ]; do for j in 0 1 2 3; do for d in head parent; do echo "$d $((SEED+(k*4+j)*250))"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done
timeout 900 python3 $P/rate.py $P $T/rv_mine-head $T/rv_mine-parent $L; gzip -q $L/o-*
