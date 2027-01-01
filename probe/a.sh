STEP=a; . "$RUNNER_TEMP/probe/lib.sh"
grep -- '--only rules' $L/.github/workflows/parity.yml $P/.github/workflows/parity.yml
( cd $L; want a-landed-nx 0 timeout 900 pnpm typecheck --skip-nx-cache ) &
( cd $P; want a-parent-nx 124 timeout -k 5 150 pnpm typecheck --skip-nx-cache ) &
wait; pkill -f tsrs || true
echo "--- landed"; grep -vE '^$' $R/a-landed-nx.log | tail -45; echo "--- parent"; tail -25 $R/a-parent-nx.log
cd $L
echo "root command: $(node -p "require('./project.json').targets.typecheck.options.command")"
want a-landed-root-files 0 node $TSC --noEmit --listFilesOnly
grep -n 'tools/ci-gate.test.ts$' $R/a-landed-root-files.log || touch $R/bad-a
# The root project of the parent alone, 90 s; then the same tree with tsc, as a control.
cd $P
want a-parent-build 0 pnpm check --only js-build --no-cache
want a-parent-root-tsrs 124 timeout -k 5 90 pnpm exec tsrs --noEmit
pkill -f tsrs || true
want a-parent-root-tsc 0 node $TSC --noEmit
cd $L; echo "--- projects of nx"; NX_DAEMON=false pnpm exec nx show projects --with-target typecheck | sort
echo "--- packages of pnpm -r"; pnpm -r --if-present exec node -e "const p=JSON.parse(require('fs').readFileSync('package.json'));if(p.scripts?.typecheck)console.log(p.name)" | sort
end
