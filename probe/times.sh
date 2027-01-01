#!/bin/bash
# times.sh <name> <runs> <jobs> <program> [args] : runs it, counts the results
name=$1 runs=$2 jobs=$3; shift 3; [ -x "$1" ] || { echo "no program: $1"; exit 1; }; d="$L/runs/$name"; mkdir -p "$d"; s=$(date +%s%N)
export d; seq "$runs" | xargs -P "$jobs" -I{} bash -c 'i=$1; shift; "$@" --nocapture > "$d/$i.txt" 2>&1; echo $? > "$d/$i.code"' _ {} "$@"
e=$(date +%s%N); ok=$(grep -lx 0 "$d"/*.code | wc -l)
echo "== $name: $runs runs, $ok exit 0, $((runs-ok)) other, wall $(((e-s)/1000000)) ms with $jobs at once"
cat "$d"/*.txt | grep -ohE 'SEEN .*|^test result: [A-Za-z]+\. [0-9]+ passed; [0-9]+ failed; [0-9]+ ignored' | sort | uniq -c | sort -k3,3 -k4,4n | head -40
cat "$d"/*.txt | grep -ohE "panicked at [^ ]*|^assertion.*|^  (left|right): .*|no address came back.*" | sort | uniq -c | head
[ "$(cat "$d"/*.txt | grep -c "^test result")" = "$runs" ] || { echo "not every run has a result"; exit 1; }
