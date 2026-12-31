// The proof that a crate's source is the unchanged one of crates.io (tools/release/crates.ts), and the
// rule that an MPL-2.0 component says where its source is. `third-party.ts --check` applies both to every build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { renderComponents } from '../../packages/cli/src/notices.ts';
import { UNICODE } from '../codegen/letter-marks.ts';
import { crateData, crateSource, lockChecksums, stdSource } from './crates.ts';
import { mplProblems } from './licenses.ts';

const CRATES_IO = 'registry+https://github.com/rust-lang/crates.io-index';
const archive = Buffer.from('the crate');
const checksum = createHash('sha256').update(archive).digest('hex');
const lock = (sum = checksum) => `version = 4

[[package]]
name = "app"
version = "0.1.0"
dependencies = [
 "sel",
]

[[package]]
name = "sel"
version = "0.44.0"
source = "${CRATES_IO}"
checksum = "${sum}"
`;

/** A cargo registry with one crate, and what `cargo metadata` says about it. */
function registry() {
  const home = mkdtempSync(join(tmpdir(), 'bake-crates-'));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, 'src/index-1/sel-0.44.0'), { recursive: true });
  mkdirSync(join(home, 'cache/index-1'), { recursive: true });
  const file = join(home, 'cache/index-1/sel-0.44.0.crate');
  writeFileSync(file, archive);
  const manifest_path = join(home, 'src/index-1/sel-0.44.0/Cargo.toml');
  return { file, crate: { name: 'sel', version: '0.44.0', source: CRATES_IO as string | null, manifest_path } };
}
const why = (result: ReturnType<typeof crateSource>) => ('why' in result ? result.why : null);

test('a build that links bake-text has the license of the Unicode data in it', () => {
  const [data, ...more] = crateData('bake-text', ['bin/app']);
  assert.deepEqual(more, []);
  assert.equal(data.version, UNICODE);
  assert.equal(data.license, 'Unicode-3.0');
  assert.deepEqual(data.where, ['bin/app']);
  assert.match(data.texts[0].text, /UNICODE LICENSE V3/);
  assert.deepEqual(crateData('bake-core', ['bin/app']), []);
});

test('an unchanged crate of crates.io names the address of its source', () => {
  const { crate } = registry();
  assert.deepEqual(crateSource(crate, lockChecksums(lock())), {
    source: 'The source of this version, unchanged, is at https://static.crates.io/crates/sel/sel-0.44.0.crate',
  });
});

test('a patched, vendored or git crate is never called unchanged', () => {
  const { crate } = registry();
  const checksums = lockChecksums(lock());
  assert.match(why(crateSource({ ...crate, source: null }, checksums)), /a path or a \[patch\].*may be changed/);
  assert.match(
    why(crateSource({ ...crate, source: 'git+https://example.com/sel?rev=1#1' }, checksums)),
    /git\+https:\/\/example\.com\/sel.*may be changed/,
  );
});

test('without the checksum of Cargo.lock nothing is claimed', () => {
  const { crate, file } = registry();
  assert.match(why(crateSource(crate, lockChecksums(lock('0'.repeat(64))))), /does not have the checksum/);
  assert.match(why(crateSource(crate, new Map())), /Cargo\.lock has no checksum/);
  rmSync(file);
  assert.match(why(crateSource(crate, lockChecksums(lock()))), /not in cargo's cache/);
});

test('an MPL-2.0 component without the address of its source fails the check', () => {
  const component = { name: 'sel', version: '0.44.0', license: 'MPL-2.0', url: '', where: ['bin/x'], texts: [] };
  assert.deepEqual(
    mplProblems([component], () => 'it is patched'),
    ['sel 0.44.0 is used under MPL-2.0 and its notice does not say where its source is: it is patched'],
  );
  assert.equal(mplProblems([{ ...component, license: 'MIT AND MPL-2.0' }]).length, 1);
  assert.deepEqual(mplProblems([{ ...component, license: 'MIT OR MPL-2.0' }]), []);
  const told = { ...component, source: 'It is at https://example.com/sel.' };
  assert.deepEqual(mplProblems([told]), []);
  assert.ok(renderComponents([told]).includes('Source code: It is at https://example.com/sel.'));
});

test('the standard library names its one MPL-2.0 crate, and a second one needs a look', () => {
  const crate = (id: string, license: string) => `    📦 ${id}\n\n    URL: x\n\n    License: ${license}\n\n`;
  const sgx = crate('fortanix-sgx-abi-0.6.1', 'MPL-2.0');
  assert.match(
    stdSource(crate('a-1.0.0', 'MIT') + sgx),
    /fortanix-sgx-abi 0\.6\.1 alone.*fortanix-sgx-abi-0\.6\.1\.crate$/,
  );
  assert.equal(stdSource(sgx + crate('b-1.0.0', 'MPL-2.0 AND MIT')), undefined);
  assert.equal(stdSource(crate('a-1.0.0', 'MIT')), undefined);
});
