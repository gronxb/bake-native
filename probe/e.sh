STEP=e; . "$RUNNER_TEMP/probe/lib.sh"; cd $L
pgrep -fa tsrs && touch $R/bad-e; cat /proc/loadavg; nproc
want e-warm 0 pnpm check --only js-build,native-tools --no-cache
for i in 1 2 3; do want e-root-$i 0 node $TSC --noEmit; want e-packages-$i 0 pnpm -r --if-present typecheck; done
for i in 1 2; do want e-stage-$i 0 pnpm check --only typecheck --no-cache; table e-stage-$i; done
tail -30 $R/e-packages-1.log
# The CI list as the workflow has it, and without the new stage.
for i in 1 2; do
  want e-ci-without-$i 0 pnpm check --only $CI_P --no-cache; table e-ci-without-$i
  want e-ci-with-$i 0 pnpm check --only $CI_L --no-cache; table e-ci-with-$i
done
end
