# states.sh NAME "from:count ...": each page after each of its changes, both commits
set -euo pipefail; D="$L/$1"; export D; mkdir -p "$D"; RV_MODE=names RV_OUT="$D/names.txt" "$T/seq-head" --exact rv_seq > /dev/null; n=$(wc -l < "$D/names.txt"); echo "by hand: $n"
one() { RV_MODE=file RV_FROM=$2 RV_SEEDS=$3 RV_OUT="$D/seeds-$1-$2.txt" timeout 900 "$T/seq-$1" --exact rv_seq > "$D/seq-$1-$2.log" 2>&1 || echo "FAILED $1 $2: $?"; }; export -f one
{ for f in $(seq 1000000 250 $((1000000+n-1))); do for s in head parent; do echo "$s $f 250"; done; done; for r in $2; do for f in $(seq ${r%:*} 500 $((${r%:*}+${r#*:}-1))); do for s in head parent; do echo "$s $f 500"; done; done; done; } | xargs -P 4 -L 1 bash -c 'one "$@"' _ | tee "$D/failed.txt"
timeout 1200 node "$P/mini.mjs" "$D" "$T/seq-head" "$T/seq-parent" 20 > "$D/mini.log" || true; cut -c1-900 "$D/mini.log"
RV_MODE=list RV_IN="$D/small.txt" timeout 300 "$T/seq-head" --exact rv_seq --nocapture > "$D/small-head.txt" 2>&1 || true; head -c 20000 "$D/small-head.txt"; test ! -s "$D/failed.txt"
