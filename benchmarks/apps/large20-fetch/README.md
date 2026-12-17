# Large20 + `fetch()` Cold-Start Benchmark

Fair, reproducible 20-screen cold-start comparison of **Bake Native** (Zero-API Frame-0 baked UI + baked `fetch()` prefetch) vs **React Native** (Fabric + Hermes).

## Fairness Rules

Both apps are generated from the exact same deterministic script ([`generate.ts`](./generate.ts)):

- **Identical app scale**: 20 screens (`Screen00`–`Screen19`), 3,600 indexed catalog SKUs per screen (**72,000 SKUs total**, 1,000 deterministic seed rows per screen).
- **Identical first-screen React code**: Standard `useEffect(() => { fetch('/api/catalog') ... }, [])` — **zero custom prefetch APIs** in either app.
- **Identical UI**: Identical skeleton shell and 6 live product rows + featured banner.
- **Identical Release build & launch conditions**: Release APKs, identical clean white Android 12+ launch theme (no splash icon), identical USB `adb reverse` local API server ([`server.ts`](./server.ts)) with deterministic **700 ms** simulated API RTT, 5 interleaved unrecorded cold launches per arm (`am force-stop` + `am start -W -S`), measured on-device using `Process.getStartElapsedRealtime()`.

## Reproduction

```bash
# 1. Generate both 20-screen projects
node benchmarks/apps/large20-fetch/generate.ts \
  --bake /tmp/large20-fetch-bake \
  --rn /tmp/large20-fetch-rn

# 2. Start the deterministic API server (default 700ms RTT on 127.0.0.1:4173)
DEMO_RTT_MS=700 node benchmarks/apps/large20-fetch/server.ts

# 3. Forward port over USB to the physical Android device
adb reverse tcp:4173 tcp:4173
```

Build Release bundles/APKs for both projects (`bake build --target android` for Bake Native, `:app:assembleRelease` for React Native) and launch both from cold state against `http://127.0.0.1:4173/api/catalog`.

## Reference Measurements (Samsung Galaxy A18 · `SM-A185N`, 700 ms API RTT)

Median of 5 interleaved unrecorded cold launches (`origin/main` `6b76d67a4` vs React Native `0.89.0` Fabric + Hermes):

| Metric | Bake Native (React) | React Native (Fabric) | Difference |
|---|---:|---:|---:|
| **First Frame (Skeleton)** | **129.6 ms** | 511.3 ms | **-381.7 ms (3.95× faster)** |
| **HTTP `fetch()` Dispatched** | **66.8 ms** *(before JS)* | 500.8 ms *(after 20-screen JS)* | **-433.9 ms earlier (7.49×)** |
| **Hermes Claims In-Flight `fetch()`** | **242.3 ms** *(1/1 claimed, 0 dupes)* | — | Zero duplicate requests |
| **Live API Data Painted** | **797.2 ms** | 1,340.6 ms | **-543.5 ms (1.68× faster)** |
| **Native Views Adopted** | **46 / 46** *(0 recreated)* | — | Zero view churn |
