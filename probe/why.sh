set -eu; P=$W/mine/probe; cp -r head headA; export RV_REFUSED=$P/refused.txt
python3 - headA/native/rust/crates/bake-core/src/doc/layout_pass.rs <<'Y'
import sys; f=sys.argv[1]; s=open(f).read(); a='(*node).dirty |= if other_text { DIRTY_TEXT | DIRTY_LAYOUT } else { DIRTY_LAYOUT };'; assert s.count(a)==1; open(f,'w').write(s.replace(a,'(*node).dirty |= DIRTY_TEXT | DIRTY_LAYOUT;'))
Y
for d in head parent headA; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
timeout 2400 python3 -u $P/why.py $P $T/rv_mine-head $T/rv_mine-parent $T/rv_mine-headA $L
