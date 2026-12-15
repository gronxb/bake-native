import type { E2EConfig } from 'e2e';

// parity5 verdicts on saved cells (parity5/rejudge.e2e.ts): no device and no engine, Chromium
// through the parity5 comparator. PARITY5_SAVED names the cells.
export default {
  tests: ['parity5/rejudge.e2e.ts'],
  targets: [{ name: 'saved', platform: 'host' }],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
