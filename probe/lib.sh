# want <name> <expected exit> <command...> : log in r/<name>.log, a RESULT line, and a mark when the exit is another one
T=$RUNNER_TEMP; R=$T/r; L=$GITHUB_WORKSPACE; P=$T/parent; TSC=node_modules/typescript/bin/tsc
want() { local n=$1 e=$2 c=0 s; shift 2; s=$(date +%s%N); "$@" > "$R/$n.log" 2>&1 || c=$?
  local ms=$(( ($(date +%s%N) - s) / 1000000 )) v=OK; [ $c = "$e" ] || { v=UNEXPECTED; touch "$R/bad-$STEP"; }
  echo "RESULT $v $n: exit $c, expected $e, $ms ms"; }
end() { pkill -f tsrs || true; git -C $L status --short; git -C $P status --short; [ ! -e "$R/bad-$STEP" ]; }
CI_L=rules,deps,names,typecheck,brownfield,react,swift-api,e2e-helpers,licenses
CI_P=rules,deps,names,brownfield,react,swift-api,e2e-helpers,licenses
table() { grep -E '^▸ run |^▸ [0-9]+ changed|^(✓|✗) check|^[a-z0-9-]+ +(ok|FAILED|TIMEOUT|stopped|not run|blocked) |^typecheck |^total |error TS' "$R/$1.log" | cut -c1-170 | sed "s/^/  $1: /"; }
