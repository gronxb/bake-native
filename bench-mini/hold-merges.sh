# Sourced by both run scripts. `hold_merges <text>` stops the merge queue until the script ends, also after an error or a signal.
# Called after the wait for the cleaning job, so that merges go on meanwhile, and before the script looks at the machine and at our processes.
hold=${HOLD_MERGES:-$HOME/.merge-keeper/quiet}
hold_merges() {
  # Another bench holds them: its file is not ours to change. The shell creates the file only when there is none.
  ( set -o noclobber; echo "$1 (bench-mini $$)" > $hold ) 2>/dev/null || { echo "NOT STARTED: $hold exists or cannot be written"; return 1; }
  grep -qsF "(bench-mini $$)" $hold || { echo "NOT STARTED: $hold did not stay"; return 1; }
}
let_merges_go() { grep -qsF "(bench-mini $$)" $hold && rm -f $hold; }
trap let_merges_go EXIT
trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM
