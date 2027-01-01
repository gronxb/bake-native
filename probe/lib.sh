P=ecd824ee0faf35b373421b28fc398e27896384d4; H=a2f80296e0e93d8d6b65fcc349f220ef3f9636e4; T="$RUNNER_TEMP"; Q="$T/p"
SIX=".github/workflows/parity.yml project.json tools/check-plan.test.ts tools/check-plan.ts tools/check.ts tools/ci-tests.ts"
HL=rules,deps,names,typecheck,brownfield,react,swift-api,e2e-helpers,licenses; PL=rules,deps,names,brownfield,react,swift-api,e2e-helpers,licenses
bad=0; export NO_COLOR=1
say() { echo "$@"; }
want() { # name expected(0|n) got
  if { [ "$2" = 0 ] && [ "$3" = 0 ]; } || { [ "$2" = n ] && [ "$3" != 0 ]; }; then echo "OK  $1 (exit $3)"; else echo "BAD $1: wanted $2, got exit $3"; bad=$((bad+1)); fi; }
parent() { git checkout -q $P -- $SIX; }
clean() { git reset -q --hard $H; git clean -fdq; }
seed() { printf '\nconst zzSeed: string = 1; void zzSeed;\n' >> "$1"; }
stagecmds() { node node_modules/typescript/bin/tsc --noEmit > "$T/a.log" 2>&1; ra=$?; pnpm -r --if-present typecheck > "$T/b.log" 2>&1; rb=$?; }
errs() { grep -hE 'error TS|ERR_PNPM|Exit status|ELIFECYCLE' "$@" | cut -c1-200 | head -5; }
