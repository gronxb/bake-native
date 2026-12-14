#!/usr/bin/env node
// Stages the verified Chromium DevTools frontend assets into packages/debugger-frontend/dist/front_end/.
import { getPackageFrontendDir, hydrateFrontend, UPSTREAM_SOURCE } from '../src/index.js';

const force = process.argv.includes('--force');
const targetDir = getPackageFrontendDir();
const result = await hydrateFrontend(targetDir, { force });
if (result.cached) {
  console.log(`@bake-native/debugger-frontend: ${UPSTREAM_SOURCE.version} already staged at ${result.dir}`);
} else {
  console.log(
    `@bake-native/debugger-frontend: staged ${result.fileCount} Chromium DevTools files (${UPSTREAM_SOURCE.version}) to ${result.dir}`,
  );
}
