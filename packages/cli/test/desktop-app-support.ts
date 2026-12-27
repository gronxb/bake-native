// A bundle and a toolchain of plain text files, for tests of the desktop packager.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleRequires } from '@bake-native/compiler';
import { onTestFinished } from 'vitest';
import { COMPAT } from '../src/compat.js';
import { renderOutput, writeOutputNotices } from '../src/notices.ts';

export function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function writeFakeBundle(dir: string, extraRequires: Record<string, unknown> = {}): Record<string, string> {
  mkdirSync(dir, { recursive: true });
  const appHbc = join(dir, 'app.hbc');
  const appCss = join(dir, 'app.css');
  const frameBaked = join(dir, 'frame.baked');
  const manifestJson = join(dir, 'manifest.json');
  writeFileSync(appHbc, 'fake-hbc');
  writeFileSync(appCss, 'body { color: #000; }');
  writeFileSync(frameBaked, 'baked');
  writeFileSync(
    manifestJson,
    JSON.stringify({
      hostProtocol: COMPAT.hostProtocol,
      batchDigest: COMPAT.batchDigest,
      hermesBytecode: COMPAT.hermes.bytecode,
      requires: {
        ...bundleRequires({ events: ['click'], style: ['color'], modules: ['Clipboard'] }),
        ...extraRequires,
      },
    }),
  );
  const { txt, json } = writeOutputNotices(dir, {
    title: 'Test Bundle',
    generator: 'test',
    components: [
      {
        name: 'react',
        version: '19.0.0',
        license: 'MIT',
        url: 'https://react.dev',
        where: ['app.hbc'],
        texts: [{ title: 'LICENSE', text: 'MIT License' }],
      },
    ],
  });
  return {
    'app.hbc': appHbc,
    'app.css': appCss,
    'frame.baked': frameBaked,
    'manifest.json': manifestJson,
    'THIRD_PARTY_NOTICES.txt': txt,
    'THIRD_PARTY_NOTICES.json': json,
  };
}

export function writeFakeToolchain(dir: string, target: 'mac' | 'windows') {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const exe = target === 'windows' ? 'bakenative-app.exe' : 'bakenative-app';
  writeFileSync(join(bin, exe), 'fake-gpui-binary');
  if (target === 'windows') {
    for (const dll of [
      'hermesvm.dll',
      'bakenative_hermes.dll',
      'msvcp140.dll',
      'vcruntime140.dll',
      'vcruntime140_1.dll',
    ]) {
      writeFileSync(join(bin, dll), `fake-${dll}`);
    }
  }
  const notices = renderOutput({
    title: `@bake-native/toolchain-${target === 'mac' ? 'darwin-arm64' : 'win32-x64'} ${COMPAT['@bake-native/core']}`,
    generator: 'test',
    components: [
      {
        name: 'BakeNative',
        version: COMPAT['@bake-native/core'],
        license: 'Apache-2.0',
        url: 'https://github.com/gronxb/bake-native',
        where: [`bin/${exe}`],
        texts: [{ title: 'LICENSE', text: 'Apache 2.0' }],
      },
      {
        name: 'Hermes JavaScript engine (with JSI)',
        version: COMPAT.hermes.commit.slice(0, 12),
        license: 'MIT',
        url: 'https://github.com/facebook/hermes',
        where: [`bin/${exe}`],
        texts: [{ title: 'LICENSE', text: 'MIT Hermes' }],
      },
    ],
  });
  writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.txt'), notices);
}
