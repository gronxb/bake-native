import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';

test('regeneration protects existing Signal IDs and restores stale C and Kotlin bindings', () => {
  const root = mkdtempSync(join(tmpdir(), 'signal-schema-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const core = 'native/rust/crates/bake-core/src';
  const header = 'native/rust/crates/bake-core/include/bake_core.h';
  const kotlin = 'native/android/bakenative/src/main/kotlin/com/bakenative/BakeSignalSchema.kt';
  for (const dir of [core, dirname(header), dirname(kotlin), 'tools', 'packages/core/src/signal']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  for (const file of [header, 'tools/signal-schema.abi.json', join(core, 'custom_view.rs'), join(core, 'a11y.rs')]) {
    copyFileSync(file, join(root, file));
  }
  copyFileSync('tools/signal-schema.ts', join(root, 'tools/signal-schema.ts'));
  const tags = readFileSync(join(core, 'tags.rs'), 'utf8');
  const styles = readFileSync(join(core, 'style_keys.rs'), 'utf8');
  function generate(tagSource: string, styleSource: string) {
    writeFileSync(join(root, core, 'tags.rs'), tagSource);
    writeFileSync(join(root, core, 'style_keys.rs'), styleSource);
    return spawnSync(process.execPath, ['tools/signal-schema.ts'], { cwd: root, encoding: 'utf8' });
  }

  const reordered = tags
    .replace('View = 0,\n    Text = 1,', 'Text = 0,\n    View = 1,')
    .replace('c"View",\n    c"Text",', 'c"Text",\n    c"View",');
  assert.match(generate(reordered, styles).stderr, /KIND_TABLE_VERSION.*View/);
  const renamed = styles.replace('Width = 3,', 'Depth = 3,').replace('c"width"', 'c"depth"');
  assert.match(generate(tags, renamed).stderr, /STYLE_SCHEMA_VERSION.*width/);
  const units = styles
    .replace('UNIT_POINT: u8 = 0', 'UNIT_POINT: u8 = 1')
    .replace('UNIT_PERCENT: u8 = 1', 'UNIT_PERCENT: u8 = 0');
  assert.match(generate(tags, units).stderr, /UNIT_POINT/);
  const handlers = styles
    .replace('HANDLER_PRESS: u32 = 1 << 0', 'HANDLER_PRESS: u32 = 1 << 1')
    .replace('HANDLER_SCROLL: u32 = 1 << 1', 'HANDLER_SCROLL: u32 = 1 << 0');
  assert.match(generate(tags, handlers).stderr, /HANDLER_PRESS/);
  const shortRange = styles.replace('UNIT_MAX: u8 = UNIT_RAD', 'UNIT_MAX: u8 = UNIT_EM');
  assert.match(generate(tags, shortRange).stderr, /UNIT_MAX/);
  const alias = styles + '\npub const HANDLER_EXTRA: u32 = 1 << 7;\n';
  assert.match(generate(tags, alias).stderr, /HANDLER_EXTRA.*HANDLER_POINTER/);
  const wide = styles + '\npub const HANDLER_EXTRA: u32 = 1 << 24;\n';
  assert.match(generate(tags, wide).stderr, /HANDLER_EXTRA does not fit the 24 handler bits/);
  const customPath = join(root, core, 'custom_view.rs');
  const custom = readFileSync(customPath, 'utf8');
  writeFileSync(customPath, custom.replace('CustomViewTypeId = 100;', 'CustomViewTypeId = 102;'));
  assert.match(generate(tags, styles).stderr, /CUSTOM_TYPE_FIRST_USER/);
  writeFileSync(customPath, custom);
  const bumped = tags.replace('KIND_TABLE_VERSION: u16 = 4', 'KIND_TABLE_VERSION: u16 = 5');
  assert.match(generate(bumped, styles).stderr, /Review the KIND_TABLE_VERSION baseline/);
  const swapped = tags
    .replace('VIEW_KIND_VIEW: u32 = 0', 'VIEW_KIND_VIEW: u32 = 1')
    .replace('VIEW_KIND_TEXT: u32 = 1', 'VIEW_KIND_TEXT: u32 = 0');
  assert.match(generate(swapped, styles).stderr, /VIEW_KIND_VIEW/);
  const appended = tags
    .replace(/(\w+ = (\d+),)\n}/, (_, last, id) => `${last}\n    NewTag = ${Number(id) + 1},\n}`)
    .replace(/(c"\w+",)\n\];/, '$1\n    c"NewTag",\n];');
  const shadowed = appended.replace('NewTag =', 'VIEW =').replace('c"NewTag"', 'c"View"');
  assert.match(generate(shadowed, styles).stderr, /Duplicate TAG_NAMES_C/);
  const valid = generate(appended, styles);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(readFileSync(join(root, 'packages/core/src/signal/schema.js'), 'utf8'), /'NewTag'/);
  const check = () =>
    spawnSync(process.execPath, ['tools/signal-schema.ts', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(check().status, 0);
  for (const file of [header, kotlin]) {
    const path = join(root, file);
    const correct = readFileSync(path, 'utf8');
    writeFileSync(
      path,
      correct.replace(/HANDLER_POINTER.*7/, (match) => match.replace('7', '9')),
    );
    const stale = check();
    assert.notEqual(stale.status, 0);
    assert.ok(stale.stderr.includes(`Stale Signal schema in ${file}`), stale.stderr);
    assert.equal(generate(appended, styles).status, 0);
    assert.equal(readFileSync(path, 'utf8'), correct);
  }
  assert.match(generate(tags, styles).stderr, /KIND_TABLE_VERSION.*NewTag.*removed/);
});
