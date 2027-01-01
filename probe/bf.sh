STEP=b; . "$RUNNER_TEMP/probe/lib.sh"
( cd $L; want b-landed 0 node $T/probe/choice.mts $L landed ) &
( cd $P; want b-parent 0 node $T/probe/choice.mts $P parent ) &
( cd $L; want f-landed 0 pnpm exec vitest run $(git ls-files 'tools/ci-*.test.ts' 'tools/check-*.test.ts') --reporter=verbose ) &
( cd $P; cp $L/tools/check-plan.test.ts tools/check-plan.test.ts; want f-parent-product 1 pnpm exec vitest run tools/check-plan.test.ts --reporter=verbose
  git checkout -q tools/check-plan.test.ts; want f-parent-own 0 pnpm exec vitest run tools/check-plan.test.ts --reporter=verbose ) &
wait
cat $R/b-landed.log $R/b-parent.log
for n in f-landed f-parent-product f-parent-own; do echo "--- $n"; grep -E '^ +(×|✗)|FAIL |Tests |Test Files |AssertionError|TypeError' $R/$n.log | head -40; done
# The program itself: change one file, and read what it says it would run.
cli() { ( cd $1; git checkout -q .; git ls-files --error-unmatch "$3" > /dev/null || touch $R/bad-b; printf '\n' >> "$3"
  c=0; node tools/check.ts --base HEAD --quick --plan > $R/cli.txt 2>&1 || c=$?
  grep -q '^▸ 1 changed path ' $R/cli.txt || { echo "INVALID: not one changed path"; touch $R/bad-b; }
  if grep -qE '^▸ run .*[ ,]typecheck(,|$)' $R/cli.txt; then got=runs; elif grep -qE '^ +skip typecheck ' $R/cli.txt; then got=skipped; else got=absent; fi
  v=OK; [ $got = $4 ] && [ $c = 0 ] || { v=UNEXPECTED; touch $R/bad-b; }
  echo "CLI $v $2 $3: $got, expected $4"; git checkout -q . ); }
for f in packages/core/src/style.js packages/compiler/src/index.ts examples/codex-relay/src/App.tsx benchmarks/run.ts tsconfig.json packages/cli/tsconfig.json packages/core/tsconfig.native.json pnpm-lock.yaml docs/package.json registry/r/index.json packages/core/src/native-support.json docs/src/data/benchmarks.json; do
  cli $L landed $f runs; cli $P parent $f absent
done
for f in README.md docs/content/docs/index.mdx packages/core/src/controls.css examples/brownfield-catalog.json; do cli $L landed $f skipped; done
end
