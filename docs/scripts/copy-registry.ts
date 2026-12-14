// Serve both generations of CLI on the docs host. The original registry's index pins its final
// releases. Bake uses the full history so it can merge app-owned changes from any locked version.
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load the checkout's registry tool at build time. Codegen typechecks its own implementation.
const registryTool = new URL('../../packages/codegen/src/index.ts', import.meta.url);
const { buildRegistry, sha256 }: {
  buildRegistry(dir: string, options: { check: true }): { stale: string[] };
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

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(join(registry, 'r'), join(outDir, 'bake'), { recursive: true });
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
