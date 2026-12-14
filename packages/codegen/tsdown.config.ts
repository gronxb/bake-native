import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
  },
  platform: 'node',
  format: 'esm',
  fixedExtension: false,
  target: 'node22',
  // Fail closed: keep all dependencies external so third-party packages are never silently bundled into dist/.
  deps: {
    onlyBundle: [],
  },
  dts: true,
});
