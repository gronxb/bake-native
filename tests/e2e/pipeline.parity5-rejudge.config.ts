import type { E2EConfig } from 'e2e';

// A measurement pipeline, not E2E. parity5 verdicts on saved cells (parity5/rejudge.e2e.ts): no
// device and no engine, Chromium through the parity5 comparator. PARITY5_SAVED names the cells.
//   PARITY5_SAVED=<cell dirs> pnpm --filter @bake-native/e2e-tests parity5:rejudge
export default {
  tests: ['parity5/rejudge.e2e.ts'],
  targets: [{ name: 'saved', platform: 'host' }],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
