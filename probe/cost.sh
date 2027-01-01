#!/bin/bash
# cost.sh <head dir> <parent dir> <repo>: instructions of reading sheets and of commits, parent, head, head, parent.
H=$1; P=$2; R=$3; D=$RUNNER_TEMP/css; mkdir -p $D; node probes/probe/sheets.mjs $D; cp "$R/docs/src/pages/(home)/landing.css" $D/landing.css; cp $R/examples/shadcn/src/styles.css $D/shadcn.css
ir() { valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null "$@" 2>&1 >/dev/null | sed -n 's/.*I *refs: *//p' | tr -d ,; }
one() { # label low high program args
  local l=$1 lo=$2 hi=$3 b=$4; shift 4; local v=(); for s in $P $H $H $P; do a=$(ir $s/$b "${@/@/$lo}"); z=$(ir $s/$b "${@/@/$hi}"); v+=($(( (z-a)/(hi-lo) ))); done
  awk -v l="$l" -v a=${v[0]} -v b=${v[1]} -v c=${v[2]} -v d=${v[3]} 'BEGIN{p=(a+d)/2;h=(b+c)/2;printf "COST %-34s parent %12d %12d head %12d %12d  change %+.2f %%  spread %.2f %%\n",l,a,d,b,c,(h-p)/p*100,(((a>d?a-d:d-a)/p)>((b>c?b-c:c-b)/h)?((a>d?a-d:d-a)/p):((b>c?b-c:c-b)/h))*100}'; }
par() { while [ $(jobs -rp | wc -l) -ge 4 ]; do wait -n; done; }
for f in landing shadcn plain mixed hover layers vars; do for m in sheet resolver; do [ $f = landing ] || [ $f = shadcn ] && hi=12 || hi=3; par; one "read $f, $m" 1 $hi rv_read $D/$f.css $m @ & done; done; wait
for c in mount-plain mount-layer mount-rel sheet-plain sheet-layer; do par; one "$c" 1 5 rv_cost $c @ & done
for c in class-plain class-layer layout-plain layout-layer section-plain section-layer hover-hov hover-plain tick-plain tick-layer tick-kept tick-rel fade-plain fade-kept; do par; one "$c" 20 220 rv_cost $c @ & done
par; one "mount-plain, 10000 mixed rules" 0 2 rv_cost mount-plain @ $D/mixed.css & par; one "mount-layer, 10000 mixed rules" 0 2 rv_cost mount-layer @ $D/mixed.css & par; one "mount-layer, 10000 hover rules" 0 2 rv_cost mount-layer @ $D/hover.css &
par; one "mount-plain, 10000 hover rules" 0 2 rv_cost mount-plain @ $D/hover.css & wait
