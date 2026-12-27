// The `bake.config.ts` examples of the public docs as files, checked against the types that the packages publish.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DocExample } from './doc-examples.ts';

/** A piece that belongs deeper than the top level of the config, and the reason. */
export interface Inside {
  page: string;
  first: string;
  key: string;
  why: string;
}

/**
 * An example as a whole config file. A piece gets `defineConfig({ … })` around it, and a file without imports
 * gets the import that the page shows above it. Nothing adds a line, so an error keeps the line of the page.
 */
export function configFile(example: DocExample, inside?: Inside): string {
  const { code } = example;
  const start = /\bfrom 'bake-native'/.test(code) ? '' : "import { defineConfig } from 'bake-native'; ";
  if (/^export default /m.test(code)) return start + code;
  const [open, close] = inside ? [`${inside.key}: { `, '} '] : ['', ''];
  return `${start}export default defineConfig({ ${open}${code}${close}});\n`;
}

/** The type file that a package publishes for its root. */
function publishedTypes(repo: string, folder: string): string {
  const manifest = JSON.parse(readFileSync(join(repo, folder, 'package.json'), 'utf8')) as {
    exports: Record<string, { types: string }>;
  };
  return join(repo, folder, manifest.exports['.']!.types).replaceAll('\\', '/');
}

/** What TypeScript says about the examples: one `page:line message` for each error. */
export function configErrors(repo: string, examples: readonly DocExample[], inside: readonly Inside[]): string[] {
  const root = mkdtempSync(join(tmpdir(), 'bake-native-doc-configs-'));
  try {
    const names = examples.map((example, at) => {
      const around = inside.find(({ page, first }) => page === example.page && first === example.first);
      writeFileSync(join(root, `config-${at}.ts`), configFile(example, around));
      return `config-${at}.ts`;
    });
    const options = {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      target: 'esnext',
      module: 'esnext',
      moduleResolution: 'bundler',
      lib: ['esnext', 'dom'],
      types: ['node'],
      typeRoots: [join(repo, 'node_modules/@types')],
      paths: {
        'bake-native': [publishedTypes(repo, 'packages/cli')],
        '@bake-native/plugin-rozenite': [publishedTypes(repo, 'packages/plugin-rozenite')],
      },
    };
    writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: options, files: names }));
    const tsc = join(repo, 'node_modules/typescript/bin/tsc');
    const { status, stdout, stderr } = spawnSync(process.execPath, [tsc, '-p', root, '--pretty', 'false'], {
      cwd: root,
      encoding: 'utf8',
    });
    const lines = stdout.split(/\r?\n/).filter((line) => /^\S.*\berror TS\d+/.test(line));
    if (status !== 0 && lines.length === 0) throw new Error(`tsc ended with ${status}: ${stdout}${stderr}`);
    return lines.map((line) => {
      const [, at, row, message] = /^config-(\d+)\.ts\((\d+),\d+\): (.*)$/.exec(line) ?? [];
      const example = examples[Number(at)];
      return at === undefined || !example ? line : `${example.page}:${example.line + Number(row) - 1} ${message}`;
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
