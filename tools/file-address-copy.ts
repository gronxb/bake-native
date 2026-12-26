#!/usr/bin/env node
// The desktop plugins of an app are built without the core, so codegen carries the text of the core's `file:` address
// files. tools/file-address-cases.test.ts fails when the two differ; this writes the copy again:
//   node tools/file-address-copy.ts
import { readFileSync, writeFileSync } from 'node:fs';

const repo = new URL('../', import.meta.url);
export const COPY = new URL('packages/codegen/src/link/file-address.ts', repo);
const SOURCES = {
  FILE_ADDRESS_SWIFT: 'native/uikit/Sources/BakeFileAddress.swift',
  FILE_ADDRESS_RUST: 'native/rust/crates/bake-services/src/file_address.rs',
};

export function fileAddressCopy(): string {
  const parts = Object.entries(SOURCES).map(([name, path]) => {
    const text = readFileSync(new URL(path, repo), 'utf8').replace(/[\\`]|\$\{/g, '\\$&');
    return `/** ${path} */\nexport const ${name} = \`${text}\`;\n`;
  });
  return `// Written by tools/file-address-copy.ts. Change the files that it names, never this one.\n\n${parts.join('\n')}`;
}

if (import.meta.main) writeFileSync(COPY, fileAddressCopy());
