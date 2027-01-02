set -eu; P=$W/mine/probe; cp -r head headA; export RV_REFUSED=$P/refused.txt
python3 - headA/native/rust/crates/bake-core/src/doc/layout_pass.rs <<'Y'
import sys; f=sys.argv[1]; s=open(f).read(); a='(*node).dirty |= if other_text { DIRTY_TEXT | DIRTY_LAYOUT } else { DIRTY_LAYOUT };'; assert s.count(a)==1; open(f,'w').write(s.replace(a,'(*node).dirty |= DIRTY_TEXT | DIRTY_LAYOUT;'))
Y
for d in head parent headA; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
one() { RV_MODE=file RV_FROM=$2 RV_SEEDS=250 RV_OUT="$L/o-$1-mine-$2" timeout 900 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$2" 2>&1 || echo "BLOCK $1 $2 exit $?"; }; export -f one
SECONDS=0; k=0; while [ $SECONDS -lt 720 ]; do for j in 0 1 2 3; do for d in head parent; do echo "$d $((SEED+(k*4+j)*250))"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done
grep -l '@container' $L/o-* && exit 1
python3 $P/count.py $L $T/bad6.json; timeout 1500 python3 -u $P/why.py $P $T/rv_mine-head $T/rv_mine-parent $T/rv_mine-headA $L $T/bad6.json; gzip -q $L/o-*
