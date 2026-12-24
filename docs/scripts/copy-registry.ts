// Serve both generations of CLI on the docs host. The original registry's index pins its final
// releases. Bake uses the full history so it can merge app-owned changes from any locked version.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishedVersion, servedIndex, type RegistryIndex } from './served-registry.ts';

// Load the checkout's registry tool at build time. Codegen typechecks its own implementation.
const registryTool = new URL('../../packages/codegen/src/index.ts', import.meta.url);
const {
  buildRegistry,
  satisfies,
  sha256,
}: {
  buildRegistry(dir: string, options: { check: true }): { stale: string[] };
  satisfies(version: string, range: string): boolean;
  sha256(text: string): string;
} = await import(registryTool.href);

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const registry = join(docsDir, '..', 'registry');
const outDir = join(docsDir, 'public', 'r');

const { stale } = buildRegistry(registry, { check: true });
if (stale.length) throw new Error(`registry/ is out of date (run bake registry build): ${stale.join(', ')}`);
const legacyIndexFile = join(registry, 'legacy-index.json');
const legacyIndex: { modules: Record<string, { versions: Record<string, { sha256: string }> }> } = JSON.parse(
  readFileSync(legacyIndexFile, 'utf8'),
);

const publishedFile = join(registry, 'published.json');
const published = publishedVersion(existsSync(publishedFile) ? readFileSync(publishedFile, 'utf8') : null);
const index: RegistryIndex = JSON.parse(readFileSync(join(registry, 'r', 'index.json'), 'utf8'));
const served = servedIndex(index, (range) => satisfies(published, range));

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, 'bake'));
writeFileSync(join(outDir, 'bake', 'index.json'), JSON.stringify(served, null, 2) + '\n');
for (const [name, { versions }] of Object.entries(served.modules)) {
  mkdirSync(join(outDir, 'bake', name));
  for (const version of Object.keys(versions)) {
    cpSync(join(registry, 'r', name, `${version}.json`), join(outDir, 'bake', name, `${version}.json`));
  }
}
for (const [name, { latest }] of Object.entries(index.modules)) {
  const now = served.modules[name]?.latest;
  if (now !== latest)
    console.log(`${name}@${latest} waits for a newer BakeNative on npm than ${published}; serving ${now ?? 'none'}`);
}
cpSync(legacyIndexFile, join(outDir, 'index.json'));
for (const [name, { versions }] of Object.entries(legacyIndex.modules)) {
  mkdirSync(join(outDir, name), { recursive: true });
  for (const [version, entry] of Object.entries(versions)) {
    const item = join(registry, 'r', name, `${version}.json`);
    if (sha256(readFileSync(item, 'utf8')) !== entry.sha256)
      throw new Error(`Published registry item differs from its original hash: ${item}`);
    cpSync(item, join(outDir, name, `${version}.json`));
  }
}
console.log(`copied ${registry} -> ${outDir}`);
