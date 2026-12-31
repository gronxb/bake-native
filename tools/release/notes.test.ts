import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { renderChangelogNotes, renderNightlyNotes } from './notes.ts';

describe('renderChangelogNotes', () => {
  const changelog = '# @bake-native/core\n\n## 0.15.0\n\n- Added feature A\n\n## 0.14.0\n\n- Older entry\n';

  test('extracts only the requested version section', () => {
    assert.equal(renderChangelogNotes(changelog, '0.15.0'), '- Added feature A\n');
    assert.equal(renderChangelogNotes(changelog, '0.14.0'), '- Older entry\n');
  });

  test('throws when the version section is absent', () => {
    assert.throws(() => renderChangelogNotes(changelog, '0.99.0'), /no "## 0\.99\.0" section/);
  });
});

describe('renderNightlyNotes', () => {
  test('includes nightly install instructions, commit sha, and changes since previous tag', () => {
    const notes = renderNightlyNotes({
      version: '0.15.1-nightly-20261230.1',
      commit: '4fbec9d76f0123456789abcdef',
      previousTag: 'v0.15.0',
      commits: ['4fbec9d76f fix(ios): pick requested icon size', 'd8f31bd959 ci: split hermes prebuilds'],
    });
    assert.match(notes, /Nightly prerelease `0\.15\.1-nightly-20261230\.1` built from `4fbec9d76f01`/);
    assert.match(notes, /@bake-native\/core@nightly/);
    assert.match(notes, /pnpm create bake-app@nightly/);
    assert.match(notes, /### Changes since `v0\.15\.0`/);
    assert.match(notes, /- 4fbec9d76f fix\(ios\): pick requested icon size/);
  });

  test('caps long commit lists cleanly', () => {
    const commits = Array.from({ length: 120 }, (_, i) => `deadbee${i} commit ${i}`);
    const notes = renderNightlyNotes({ version: '0.15.1-nightly-20261230.2', commits });
    assert.match(notes, /\*\(and 20 more commits\)\*/);
  });
});
