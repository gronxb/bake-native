# cost.sh <head dir> <parent dir>: instructions of 20 rounds less those of 0 rounds, least of 3 runs.
ins() { for _ in 1 2; do valgrind --tool=callgrind --callgrind-out-file=/dev/null "$1" "$2" "$3" 2>&1 | sed -n 's/.*Collected : //p'; done | sort -n | head -1; }
for mode in first text class tree text-signs class-signs deep-w deep-c deep-p; do for d in "$2" "$1"; do
  "$d/rv_cost" $mode 20; z=$(ins "$d/rv_cost" $mode 0); t=$(ins "$d/rv_cost" $mode 20); echo "INSTR $mode $([ "$d" = "$1" ] && echo head || echo parent): build $z, 20 rounds $((t-z))"; done; done
