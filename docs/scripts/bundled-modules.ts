// Writes which source files the site's browser bundles contain (scripts, styles, fonts), for their third-party
// notices: tools/release/studio-notices.ts --site reads the list after the build.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
export const modulesFile = join(docsDir, 'dist', 'bundled-modules.json');

/**
 * The browser gets the scripts of the `client` build. Waku also gives it the styles and fonts of the server
 * components, which the `rsc` build writes.
 */
export function bundledModules(): Plugin {
  const files = new Set<string>();
  return {
    name: 'docs-bundled-modules',
    sharedDuringBuild: true,
    writeBundle(_options, bundle) {
      const client = this.environment.name === 'client';
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') {
          for (const id of output.moduleIds) if (client || /\.css(\?|$)/.test(id)) files.add(id);
        } else for (const name of output.originalFileNames) files.add(resolve(docsDir, name));
      }
      mkdirSync(dirname(modulesFile), { recursive: true });
      writeFileSync(modulesFile, JSON.stringify([...files].sort(), null, 1) + '\n');
    },
  };
}
