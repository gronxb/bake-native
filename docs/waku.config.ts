import { remarkAvailability } from './src/lib/remark-availability.ts';
import { defineConfig } from 'waku/config';
import { fumadocsMdx } from 'fumadocs-mdx/vite';
import { remarkNpm } from 'fumadocs-core/mdx-plugins';
import tailwindcss from '@tailwindcss/vite';

import { bundledModules } from './scripts/bundled-modules.ts';
import { packageCommand, packageManagerKey, packageManagers } from './src/lib/package-manager.ts';

export default defineConfig({
  // Builds a Cloudflare Worker (search API, markdown negotiation) that serves
  // the prerendered pages from Workers static assets. Deployed to bake-native.com.
  unstable_adapter: 'waku/adapters/cloudflare',
  vite: {
    resolve: {
      tsconfigPaths: true,
      dedupe: ['waku'],
    },

    plugins: [
      tailwindcss(),
      bundledModules(),
      fumadocsMdx({
        globalOptions: {
          mdxOptions: {
            remarkPlugins: [
              remarkAvailability,
              [
                remarkNpm,
                {
                  persist: { id: packageManagerKey },
                  packageManagers: packageManagers.map((name) => ({
                    name,
                    command: (cmd: string) => packageCommand(cmd, name),
                  })),
                },
              ],
            ],
          },
        },
      }),
    ],
  },
});
