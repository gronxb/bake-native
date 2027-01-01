STEP=c; . "$RUNNER_TEMP/probe/lib.sh"
# A wrong type of my own in a file of my own: a function that gives text where a width is asked for.
F=tests/svg-parity/stroke-width.ts
for t in $L $P; do cat > $t/$F <<'X'
// The width of a stroke in px.
export const strokeWidth: (text: string) => number = (text) => text.trim();
X
done
NOCARGO=$(echo "$PATH" | tr : '\n' | while read d; do [ -x "$d/cargo" ] || echo "$d"; done | paste -sd:)
one() { # tree name list expected
  cd $1
  [ $2 = parent ] || want c-$2-stage $4 pnpm check --only typecheck --no-cache
  want c-$2-ci $4 pnpm check --only $3 --no-cache
  # What a developer types: the stages come from the changed file. No cargo, as the Rust stages need Hermes.
  want c-$2-local $4 env PATH="$NOCARGO" pnpm check:quick --base HEAD --no-cache --keep-going
  # The same with the right type: green again.
  sed -i 's/text\.trim()/Number(text)/' $F
  [ $2 = parent ] || want c-$2-stage-right 0 pnpm check --only typecheck --no-cache
  want c-$2-right 0 env PATH="$NOCARGO" pnpm check:quick --base HEAD --no-cache --keep-going
}
one $L landed $CI_L 1 & one $P parent $CI_P 0 & wait
for n in landed parent; do for k in stage ci local stage-right right; do [ -e $R/c-$n-$k.log ] || continue; echo "--- $n $k"; table c-$n-$k; done; done
for k in stage ci local; do grep -q "$F(2,.*error TS2322" $R/c-landed-$k.log || { echo "INVALID: another failure in $k"; touch $R/bad-c; }; done
grep -l 'error TS' $R/c-parent-*.log && touch $R/bad-c
for t in $L $P; do git -C $t clean -fq tests/svg-parity; done
# One wrong type in a package, the docs and the example app, with the second step of the stage.
cd $L
for d in packages/compiler docs examples/codex-relay; do
  echo 'export const width: number = "wide";' > $d/src/acc-width.ts
  n=c-pkg-$(basename $d); want $n 1 pnpm -r --if-present typecheck; grep -m2 'error TS' $R/$n.log; git clean -fq $d/src
done
end
