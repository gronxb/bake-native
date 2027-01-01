# cost.sh <head dir> <parent dir>: instructions of 20 rounds less those of 0 rounds, least of 3 runs.
ins() { for _ in 1; do valgrind --tool=callgrind --callgrind-out-file=/dev/null "$1" "$2" "$3" 2>&1 | sed -n 's/.*Collected : //p'; done | sort -n | head -1; }
MODES="first text class tree text-signs class-signs deep-w deep-c deep-p"; for w in fixed flow same other all unseen gone upper sign move; do for c in 0 1 100; do MODES="$MODES ref-$w-$c"; done; done
one() { for d in "$3" "$2"; do "$d/rv_cost" $1 20; z=$(ins "$d/rv_cost" $1 0); t=$(ins "$d/rv_cost" $1 20); echo "INSTR $1 $([ "$d" = "$2" ] && echo head || echo parent): build $z, 20 rounds $((t-z))"; done > "one-$1.txt" 2>&1; }
export -f one ins; printf '%s\n' $MODES | xargs -P 4 -I{} bash -c 'one {} "'"$1"'" "'"$2"'"'
for mode in $MODES; do cat "one-$mode.txt"; done
