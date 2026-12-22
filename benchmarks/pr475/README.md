# Mobile comparison for #475 after #473

Test branch only. Never merge. Earlier startup results for `31b367050` and `d195504c2` used
the List implementation from before #473. For this repeat both revisions have the shared pool.

## Prepare the startup repeat

Fetch `test/475-bench-2` with its history. Use the kit directory in that branch as `KIT`.
Use two separate clean checkouts for the actual builds. Set `BASE` and `HEAD_DIR` to
their absolute paths. No separate benchmark base branch is needed.

| Checkout | Required revision |
| --- | --- |
| `BASE` | `a008b8323a82e43af9cff16ae1807116a3644868` |
| `HEAD_DIR` | `4022d6dcc5e98b8d70421a2c0c41cf600f15d4db` (parent of the kit) |

Use matching Hermes artifacts in each checkout's `native/hermes/artifacts`, including
`bin/hermesc` or export an absolute `BAKE_HERMESC`. Use Node 24, the same release toolchain
for both arms, and a fresh artifact directory per platform. Set `ANDROID_NDK_ROOT` on the Air.
From the kit checkout root on each Mac, with `BASE` and `HEAD_DIR` set, run the following.

```sh
set -eu
export KIT="$PWD/benchmarks/pr475"
export BUILDS="$(mktemp -d "$HOME/pr475-builds.XXXXXX")"
export OUT="$BUILDS/results"
printf 'Artifacts in %s\n' "$BUILDS"
for dir in "$BASE" "$HEAD_DIR"; do
  (cd "$dir" && pnpm install --frozen-lockfile && pnpm build)
done
```

Run on the machine hosting the Simlock lease. Build before leasing. Use the AGENTS.md
session flow and release the lease afterwards, including on failure. Keep the same device,
OS and viewport throughout. Keep the Mac idle, on power, with no debugger.

### Mac mini, arm64 iOS simulator

```sh
(cd "$BASE" && sh "$KIT/build.sh" ios start)
(cd "$HEAD_DIR" && sh "$KIT/build.sh" ios start)
# Export SIM for the locally hosted simulator lease before launching.
node "$KIT/ios.ts" --start-only
```

### MacBook Air, arm64 Android emulator

```sh
(cd "$BASE" && sh "$KIT/build.sh" android start)
(cd "$HEAD_DIR" && sh "$KIT/build.sh" android start)
# Export E2E_ANDROID_SERIAL for the locally hosted emulator lease before launching.
node "$KIT/android.ts" --start-only
```

The startup repeat runs both Norrow apps with no probe artifacts. The runner prints
library and HBC SHA-256 hashes before launching. Keep `records.jsonl`, `summary.json`
and individual logs, including failures. A nonzero exit requires review.

## Full comparison

For the full suite, also build `sh "$KIT/build.sh" ios probe` or
`sh "$KIT/build.sh" android probe` in fresh prepared checkouts of each revision with the
same `BUILDS`. Run the platform script without `--start-only` and with a fresh `OUT`.
The kit applies the appropriate base or head patch only in probe builds.

- **Native** measures `TICKS100_MS` for 100 synchronous commits with four fixed-box price
  writes each, using the 500-row CoinList snapshot with 18 slots. This bypasses JS mounting.
- **Batch** mounts React and Octane through `mountNative`. Only the probe build hides the
  direct signal shortcut from each renderer so one 160 × 32 text update reaches each
  `prepareBatch().apply()`. The inclusive interval ends on return from `signalSession.applyBatch`.
  The nested `bn.commit()` time is also reported separately. After 64 warmups, preallocated
  buffers collect 16 groups of 64 intervals and log once. Each sample reports mean ms per
  batch and the smallest positive clock step in 10,000 reads. Groups below 100 clock steps,
  unexpected commands, counts or layout invalidate the affected measurement.
- **Start** uses uninstrumented React and Octane Norrow bundles and runtime. The Android
  activity selects assets and reads existing host metrics. Both hosts report `firstCommitMs`
  and process age at hydration (interactive), requiring successful snapshot adoption with zero
  new views. The Android process start timestamp has millisecond precision.

Each row uses 40 pairs of fresh processes, alternating order. Finish all base/base rows first.
For each pair compute 100 × (second arm − first arm) / first arm, keeping arm labels fixed
when launch order reverses. Take the median and a seeded 95% percentile bootstrap interval
over pairs (20,000 resamples). Missing samples or a baseline interval wider than three
percentage points mean **cannot answer** and exclude that row from base/head. Metrics from
one launch share a raw log. Only eligible rows enter the comparison. Never retry or discard
a failed launch. With 40 complete comparison pairs, a median change of 3% or less passes.
A median above 3% indicates regression. Each report prints the 95% range and states when
it crosses 3%. Crossing the limit leaves the median verdict unchanged. An incomplete row
reports **cannot answer** and marks the range unavailable.
