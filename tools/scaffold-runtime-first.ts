/**
 * Two apps for check-scaffold.ts, whose modules read the runtime's globals while they load. They have to be
 * built with installed packages: only there the bundler decides where the runtime's code goes, as in a user's app.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Globals of the runtime (host-runtime.js), and TextEncoder of Hermes, which the bake gets from the runtime. */
const NAMES = ['EventTarget', 'Headers', 'Blob', 'structuredClone', 'TextEncoder', 'URL', 'AbortController'];

const check = (place: string) => `const missing = ${JSON.stringify(NAMES)}.filter((name) => !(name in globalThis));
if (missing.length) throw new Error('${place} runs before the runtime: no ' + missing.join(', '));
export const size = new TextEncoder().encode('ab').length;
`;

type Renderer = 'react' | 'octane';
const appFile = (renderer: Renderer) => (renderer === 'react' ? 'src/App.tsx' : 'src/App.tsrx');

/** The template's app, with a first import that needs the runtime. */
export function writeFirstImport(appDir: string, renderer: Renderer) {
  const file = join(appDir, appFile(renderer));
  writeFileSync(join(appDir, 'src/first.ts'), check("the app's first module"));
  writeFileSync(file, `import './first.ts';\n${readFileSync(file, 'utf8')}`);
}

/** An app that shares a module with an `import()`: the bundler gives it a file that runs before the entry. */
export function writeSharedImport(appDir: string, renderer: Renderer) {
  const text = `<Text>{String(size)}</Text>`;
  writeFileSync(join(appDir, 'src/shared.ts'), check('a file shared with an import()'));
  writeFileSync(join(appDir, 'src/later.ts'), `import { size } from './shared.ts';\nexport const later = size + 1;\n`);
  writeFileSync(
    join(appDir, appFile(renderer)),
    `import { Text } from '@bake-native/${renderer}';
import { size } from './shared.ts';
export const load = () => import('./later.ts');
void load();
export function App() ${renderer === 'react' ? `{ return ${text}; }` : `@{ ${text} }`}
`,
  );
}
