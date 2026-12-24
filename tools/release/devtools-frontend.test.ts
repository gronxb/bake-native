// The check of the DevTools package's third-party list (tools/release/devtools-frontend.ts) on small file sets;
// `third-party.ts --check` runs it on the staged files.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { describe, test } from 'vitest';
import { FRONTEND_COMPONENTS, type FrontendComponent } from './devtools-frontend-list.ts';
import { frontendProblems, versionLabel } from './devtools-frontend.ts';
import { checkLicense } from './third-party.ts';

const file = (relPath: string, text = '') => ({ relPath, data: Buffer.from(text) });
const component = (over: Partial<FrontendComponent>): FrontendComponent => ({
  name: 'acorn',
  in: ['third_party/acorn/'],
  license: 'MIT',
  url: 'https://example.com',
  texts: ['acorn'],
  ...over,
});
const files = () => [
  file('inspector.html', '<script type="module" src="./core/core.js"></script>'),
  file('core/core.js', '// Copyright 2024 The Chromium Authors\nimport"../third_party/acorn/acorn.js";'),
  file('third_party/acorn/acorn.js', 'version:"8.10.0";"Unterminated regular expression"'),
];
const list = [component({ stated: { version: '8.10.0', text: 'version:"8.10.0"' }, sign: 'Unterminated' })];
const rules = { excludedPrefixes: ['panels/lighthouse/'], unresolvedLinks: ['served.js'] };
const check = (shipped = files(), components = list) => frontendProblems(shipped, components, rules);

describe('the third-party list of the DevTools package', () => {
  test('passes when it names what is there', () => assert.deepEqual(check(), []));

  test('fails for a folder that is on no list', () => {
    assert.match(check([...files(), file('third_party/new/new.js')]).join(), /third_party\/new is on no list/);
    // Red proof with the real list: one entry taken out.
    assert.match(check(files(), []).join(), /third_party\/acorn is on no list/);
  });

  test('fails for a listed place that is gone', () => {
    const gone = component({ name: 'marked', in: ['third_party/marked/'] });
    assert.match(check(files(), [...list, gone]).join(), /marked: third_party\/marked\/ is gone/);
  });

  test('fails when the code no longer states the listed version, or no longer is that package', () => {
    const shipped = files();
    shipped[2] = file('third_party/acorn/acorn.js', 'version:"9.0.0"');
    const problems = check(shipped).join('\n');
    assert.match(problems, /acorn: the code does not state version 8\.10\.0 any more/);
    assert.match(problems, /acorn: "Unterminated" is not in third_party\/acorn\/ any more/);
  });

  test('fails for a license comment that no entry covers, also inside a listed bundle', () => {
    for (const comment of [
      '/*! Copyright (c) 2020 Somebody */',
      '// @license MIT',
      '/* SPDX-License-Identifier: MIT */',
    ])
      assert.match(check([...files(), file('ui/ui.js', comment)]).join(), /ui\/ui\.js has a license comment/, comment);
    assert.match(
      check([...files(), file('third_party/acorn/more.js', '/* Copyright (c) Jane Doe */')]).join(),
      /third_party\/acorn\/more\.js has a license comment that no entry covers: Copyright \(c\) Jane Doe/,
    );
  });

  test('fails for the code of a known package that no entry covers', () => {
    assert.match(
      check([...files(), file('ui/ui.js', 'throw "Unterminated regular expression"')]).join(),
      /ui\/ui\.js contains acorn, which no entry covers/,
    );
    assert.match(check([...files(), file('ui/a.js', '"https://dequeuniversity.com/"')]).join(), /contains axe-core/);
    assert.match(
      check([...files(), file('ui/r.js', 'Symbol.for("react.transitional.element")')]).join(),
      /contains React/,
    );
  });

  test('fails when a part that is left out comes back, or a file links to one', () => {
    assert.match(
      check([...files(), file('panels/lighthouse/lighthouse.js')]).join(),
      /panels\/lighthouse\/lighthouse\.js is shipped again/,
    );
    assert.match(
      check([...files(), file('ui/ui.js', 'import("../panels/lighthouse/lighthouse.js")')]).join(),
      /ui\/ui\.js links to panels\/lighthouse\/lighthouse\.js, which is not shipped/,
    );
  });

  test('says what is not known about a version', () => {
    assert.equal(versionLabel({ stated: { version: '8.10.0', text: '' }, listed: '8.0.0' }), '8.10.0');
    assert.match(
      versionLabel({ listed: '13.0.1' }),
      /^\(version not stated; upstream commit [0-9a-f]{12} lists 13\.0\.1\)$/,
    );
    assert.equal(versionLabel({ evidence: 'a 1.0.0 requires 2.0.0' }), '(version not stated; a 1.0.0 requires 2.0.0)');
    assert.match(versionLabel({}), /^\(version not stated; upstream commit [0-9a-f]{12}\)$/);
  });

  test('every entry has an allowed license and texts that exist, and every text is used', () => {
    const used = new Set<string>();
    for (const c of FRONTEND_COMPONENTS) {
      assert.ok(!(c.listed && c.evidence), `${c.name}: one source for its version`);
      assert.deepEqual(checkLicense(c.license), { ok: true }, c.name);
      assert.ok(c.texts.length > 0, c.name);
      for (const text of c.texts) if (typeof text === 'string') used.add(`${text}.txt`);
    }
    const dir = new URL('./licenses/devtools-frontend/', import.meta.url);
    assert.ok(existsSync(dir));
    assert.deepEqual(readdirSync(dir).sort(), [...used].sort());
  });
});
