import type { E2EConfig } from 'e2e';
import { android } from './android-target';

export default {
  tests: ['android-runtime-aar/consumer.e2e.ts'],
  targets: [android({ name: 'android-aar', bundleId: 'com.bakenative.aarapp' })],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
