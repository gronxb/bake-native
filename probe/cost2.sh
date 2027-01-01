#!/bin/bash
# cost2.sh: run in the folder that holds head, parent, fixed (checkouts), t-<side>/release (programs) and css. Parent, head, head, parent.
ir() { valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null "$@" 2>&1 >/dev/null | sed -n 's/.*I *refs: *//p' | tr -d ,; }
one() { local l=$1 lo=$2 hi=$3 b=$4; shift 4; local v=(); for s in parent head head parent; do a=$(ir $R/$s/$b "${@/@/$lo}"); z=$(ir $R/$s/$b "${@/@/$hi}"); v+=($(( (z-a)/(hi-lo) ))); done
  awk -v l="$l" -v a=${v[0]} -v b=${v[1]} -v c=${v[2]} -v d=${v[3]} 'BEGIN{p=(a+d)/2;h=(b+c)/2;printf "COST %-30s parent %11d %11d head %11d %11d  change %+.2f %%  spread %.2f %%\n",l,a,d,b,c,(h-p)/p*100,(((a>d?a-d:d-a)/p)>((b>c?b-c:c-b)/h)?((a>d?a-d:d-a)/p):((b>c?b-c:c-b)/h))*100}'; }
par() { while [ $(jobs -rp | wc -l) -ge 4 ]; do wait -n; done; }
par; one "landing.css" 1 51 rv_read $CSS/landing.css resolver @ & one "shadcn styles.css" 1 51 rv_read $CSS/shadcn.css resolver @ &
for k in plain mixed hover layers vars; do for n in 100:401 1000:101 10000:5; do par; one "$k, ${n%:*} rules" 1 ${n#*:} rv_read $CSS/$k-${n%:*}.css resolver @ & done; done; wait
for n in 1:10 2:25 10:25 40:25; do export RV_SECTIONS=${n%:*} RV_ROWS=${n#*:}; for c in fade-plain fade-kept fade-layer fade-rel; do par; (o="FADE $((RV_SECTIONS*RV_ROWS)) boxes $c, instructions per tick:"; for s in parent head fixed fixed head parent; do o="$o $s $(( ($(ir $R/$s/rv_cost $c 220) - $(ir $R/$s/rv_cost $c 20)) / 200 ))"; done; echo "$o") & done; wait; done
