import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  computeNightlyVersion,
  findNightlyTagOnCommit,
  formatUtcDate,
  isNightlyVersion,
  nextNightlyBase,
  resolveDistTag,
} from './nightly-version.ts';

describe('formatUtcDate', () => {
  test('formats UTC calendar date with zero padding', () => {
    assert.equal(formatUtcDate(new Date('2026-01-05T23:30:00Z')), '20260105');
    assert.equal(formatUtcDate(new Date('2026-12-30T00:05:00Z')), '20261230');
  });

  test('rejects invalid dates', () => {
    assert.throws(() => formatUtcDate(new Date('not-a-date')), /Invalid date/);
  });
});

describe('nextNightlyBase', () => {
  test('bumps patch when core version is a published stable release', () => {
    assert.equal(nextNightlyBase('0.15.0', { published: true }), '0.15.1');
    assert.equal(nextNightlyBase('0.15.3', { published: true }), '0.15.4');
  });

  test('keeps core version when not yet published or already a prerelease', () => {
    assert.equal(nextNightlyBase('0.16.0', { published: false }), '0.16.0');
    assert.equal(nextNightlyBase('0.16.0-rc.1', { published: true }), '0.16.0');
    assert.equal(nextNightlyBase('0.15.1-nightly-20261230.1', { published: true }), '0.15.1');
  });

  test('uses explicit base directly (stripping any prerelease suffix)', () => {
    assert.equal(nextNightlyBase('0.15.0', { explicitBase: '0.16.0', published: true }), '0.16.0');
    assert.equal(nextNightlyBase('0.15.0', { explicitBase: '0.16.0-nightly-20261230.1' }), '0.16.0');
  });

  test('enforces the 0.x cap and rejects malformed semver', () => {
    assert.throws(() => nextNightlyBase('0.15.0', { explicitBase: '1.0.0' }), /stays on 0\.x/);
    assert.throws(() => nextNightlyBase('1.0.0', { published: true }), /stays on 0\.x/);
    assert.throws(() => nextNightlyBase('0.15.0', { explicitBase: 'bad' }), /not a valid semver/);
  });
});

describe('computeNightlyVersion', () => {
  const date = new Date('2026-12-30T04:00:00Z');

  test('starts at .1 when no nightly exists for the date', () => {
    assert.equal(computeNightlyVersion({ baseVersion: '0.15.1', date }), '0.15.1-nightly-20261230.1');
  });

  test('increments past collisions in both git tags and npm versions', () => {
    assert.equal(
      computeNightlyVersion({
        baseVersion: '0.15.1',
        date,
        existingTags: ['v0.15.1-nightly-20261230.1', 'v0.15.1-nightly-20261229.4'],
        existingVersions: ['0.15.0', '0.15.1-nightly-20261230.2'],
      }),
      '0.15.1-nightly-20261230.3',
    );
  });

  test('ignores other base versions and dates', () => {
    assert.equal(
      computeNightlyVersion({
        baseVersion: '0.16.0',
        date,
        existingTags: ['v0.15.1-nightly-20261230.1'],
        existingVersions: ['0.16.0-nightly-20261229.1'],
      }),
      '0.16.0-nightly-20261230.1',
    );
  });
});

describe('dist-tag and nightly detection', () => {
  test('classifies nightly, rc/prerelease, and stable versions', () => {
    assert.equal(isNightlyVersion('0.15.1-nightly-20261230.1'), true);
    assert.equal(isNightlyVersion('0.15.1-rc.1'), false);
    assert.equal(isNightlyVersion('0.15.0'), false);

    assert.equal(resolveDistTag('0.15.1-nightly-20261230.1'), 'nightly');
    assert.equal(resolveDistTag('0.15.1-rc.1'), 'next');
    assert.equal(resolveDistTag('0.15.0'), 'latest');
    assert.equal(resolveDistTag('0.15.0', 'canary'), 'canary');
    assert.throws(() => resolveDistTag('0.15.0', 'bad tag!'), /Invalid npm dist-tag/);
  });

  test('finds a nightly tag pointing at HEAD', () => {
    assert.equal(findNightlyTagOnCommit(['v0.15.0', 'v0.15.1-nightly-20261230.2']), 'v0.15.1-nightly-20261230.2');
    assert.equal(findNightlyTagOnCommit(['v0.15.0']), null);
  });
});
