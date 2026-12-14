import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
  },
  platform: 'node',
  format: 'esm',
  fixedExtension: false,
  target: 'node22',
  deps: {
    neverBundle: ['vite', 'vite/internal'],
  },
  dts: true,
});
