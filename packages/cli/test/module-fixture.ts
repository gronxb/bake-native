import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The shared dependency fixtures still use HTML. Keep their imports and module
// calls intact and mount the CLI test copies using native host primitives.
export function copyModuleFixture(source: string, destination: string) {
  cpSync(source, destination, { recursive: true });
  const entry = join(destination, 'src/App.tsrx');
  const text = readFileSync(entry, 'utf8')
    .replace(/<(\/?)(?:div|button)(?=[ >])/g, '<$1bake-container')
    .replace(/<(\/?)p>/g, '<$1bake-text>');
  writeFileSync(entry, text);
}
