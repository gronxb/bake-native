// `bake build` for macOS and Windows stops when the code uses a permission that bake.config.ts does not name. Without
// it the app fails only on the user's computer. Real apps with the registry module `audio`.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addModules } from '@bake-native/codegen';
import { beforeAll, describe, expect, test } from 'vitest';
import { bake, repo } from './native-link-support.ts';

const TARGETS = ['mac', 'windows'] as const;
type Desktop = (typeof TARGETS)[number];
interface Result {
  ok: boolean;
  text: string;
}

const RECORDS = 'void Audio.startRecording();';
const PLAYS = 'void Audio.play();';

async function build(target: Desktop, body: string, permissions: unknown): Promise<Result> {
  const root = mkdtempSync(join(tmpdir(), 'bake-desktop-permission-'));
  try {
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    await addModules(['audio'], { root, targets: [target], registry: join(repo, 'registry/r') });
    const settings = { targets: [target], app: { appId: 'com.example.notes', name: 'Notes' }, permissions };
    writeFileSync(join(root, 'bake.config.ts'), `export default ${JSON.stringify(settings)};\n`);
    const dependencies = { '@bake-native/react': '*', react: '*' };
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'notes', type: 'module', dependencies }));
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, 'src/App.tsx'),
      `import { Text, View } from '@bake-native/react';
import { Audio } from '../native/audio/Audio.native';
export default function App() {
  return <View onClick={() => { ${body} }}><Text>x</Text></View>;
}
`,
    );
    return await new Promise((done) =>
      execFile(
        process.execPath,
        [bake, 'build', '--root', root, '--target', target, '--json'],
        { cwd: repo, maxBuffer: 1 << 26 },
        (error, stdout, stderr) => done({ ok: !error, text: stdout + stderr }),
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const CASES = {
  'recording, not named': [RECORDS, {}],
  'recording, refused': [RECORDS, { microphone: false }],
  'recording, named': [RECORDS, { microphone: 'Record a voice note.' }],
  'playing only, refused': [PLAYS, { microphone: false }],
} as const;
type Case = keyof typeof CASES;

describe.each(TARGETS)('%s', (target) => {
  let results: Record<Case, Result>;
  // Every build is its own process and waits for other programs most of the time.
  beforeAll(async () => {
    const all = Object.entries(CASES).map(async ([name, [body, permissions]]) => [
      name,
      await build(target, body, permissions),
    ]);
    results = Object.fromEntries(await Promise.all(all));
  }, 120_000);

  test('code that records stops the build, and the message names the setting', () => {
    const { ok, text } = results['recording, not named'];
    expect(text).toContain('permission-missing');
    expect(text).toContain('permissions: { microphone:');
    expect(ok).toBe(false);
  });

  test('so does code that records when the config says `false`', () => {
    const { ok, text } = results['recording, refused'];
    expect(text).toContain('src/App.tsx:4 calls native.Audio.startRecording');
    expect(ok).toBe(false);
  });

  test('it builds when the config names the permission', () => {
    expect(results['recording, named'].text).not.toContain('permission-missing');
    expect(results['recording, named'].ok).toBe(true);
  });

  test('an app that only plays builds with `false`', () => {
    expect(results['playing only, refused'].ok).toBe(true);
  });
});
