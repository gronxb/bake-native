# web.sh NAME "from:count ...": the new pages of both commits
set -euo pipefail; N=$1; export N
web() { RV_ALL=1 RV_MODE=web RV_FROM=$2 RV_SEEDS=250 RV_OUT="$T/$N-$1-$2.jsonl" timeout 600 "$T/seq-$1" --exact rv_seq > /dev/null 2>&1 || echo "FAILED $1 $2: $?"; }; export -f web
for r in $2; do for f in $(seq ${r%:*} 250 $((${r%:*}+${r#*:}-1))); do for s in head parent; do echo "$s $f"; done; done; done | xargs -P 4 -L 1 bash -c 'web "$@"' _ | tee "$L/$N-failed.txt"; test ! -s "$L/$N-failed.txt"
for s in head parent; do cat "$T"/$N-$s-*.jsonl > "$T/$N-$s.all"; wc -l "$T/$N-$s.all"; done
node "$P/differ.mjs" "$T/$N-head.all" "$T/$N-parent.all" "$L/$N-diff-head.jsonl" "$L/$N-diff-parent.jsonl"; head -c 3000 "$L/$N-diff-head.jsonl"; echo; head -c 3000 "$L/$N-diff-parent.jsonl"
