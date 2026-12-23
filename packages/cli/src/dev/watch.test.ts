import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import {
  classifyWatchedFile,
  createDebounce,
  isDarwinRootDirNoise,
  isStaleWatchCtime,
  mergePendingChange,
  watchedChange,
  watchedFiles,
  type WatchDirEntry,
} from './watch.ts';

function dirEntry(name: string, directory: boolean): WatchDirEntry {
  return { name, isDirectory: () => directory };
}

describe('watchedChange', () => {
  test('ignores empty, hidden, build output, and editor swap paths', () => {
    assert.equal(watchedChange(undefined), false);
    assert.equal(watchedChange(null), false);
    assert.equal(watchedChange(''), false);
    assert.equal(watchedChange('node_modules/react/index.js'), false);
    assert.equal(watchedChange('dist/app.js'), false);
    assert.equal(watchedChange('.bake/dev/1/app.hbc'), false);
    assert.equal(watchedChange('.git/HEAD'), false);
    assert.equal(watchedChange('src/.env'), false);
    assert.equal(watchedChange('src/App.tsx~'), false);
    assert.equal(watchedChange('src/App.tsx.swp'), false);
    assert.equal(watchedChange('src/App.tsx.tmp'), false);
    assert.equal(watchedChange('node_modules\\pkg\\index.js'), false);
  });

  test('accepts normal source, config, and native paths', () => {
    assert.equal(watchedChange('src/App.tsx'), true);
    assert.equal(watchedChange('src\\styles.css'), true);
    assert.equal(watchedChange('bake.config.ts'), true);
    assert.equal(watchedChange('native/audio/audio.native.json'), true);
  });
});

describe('watchedFiles', () => {
  test('collects only watched files with forward slashes using injected readdirSync and tolerates unreadable dirs', () => {
    const root = '/virtual/app';
    const tree = new Map<string, WatchDirEntry[]>([
      [
        root,
        [
          dirEntry('src', true),
          dirEntry('node_modules', true),
          dirEntry('.bake', true),
          dirEntry('unreadable', true),
          dirEntry('bake.config.ts', false),
        ],
      ],
      [join(root, 'src'), [dirEntry('App.tsx', false), dirEntry('App.tsx.tmp', false), dirEntry('nested', true)]],
      [join(root, 'src', 'nested'), [dirEntry('Button.tsx', false)]],
      [join(root, 'node_modules'), [dirEntry('index.js', false)]],
      [join(root, '.bake'), [dirEntry('out.js', false)]],
    ]);

    const visited: string[] = [];
    const found = watchedFiles(root, {
      readdirSync(dir) {
        visited.push(dir);
        if (dir === join(root, 'unreadable')) throw new Error('EACCES');
        return tree.get(dir) ?? [];
      },
    });

    assert.deepEqual([...found].sort(), ['bake.config.ts', 'src/App.tsx', 'src/nested/Button.tsx']);
    assert.equal(visited.includes(join(root, 'node_modules')), false);
    assert.equal(visited.includes(join(root, '.bake')), false);
  });
});

describe('classifyWatchedFile', () => {
  test('classifies desktop native module sources and specs when plugins are managed', () => {
    assert.equal(
      classifyWatchedFile('native/audio/Audio.swift', {
        targets: ['mac'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'desktop-native-plugin',
    );
    assert.equal(
      classifyWatchedFile('native/audio/audio.rs', {
        targets: ['windows'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'desktop-native-plugin',
    );
    assert.equal(
      classifyWatchedFile('native/audio/audio.native.json', {
        targets: ['mac'],
        hasExplicitHost: true,
        managedPlugins: true,
      }),
      'desktop-native-plugin',
    );
  });

  test('treats non-managed or non-matching native sources as native-source notices', () => {
    assert.equal(
      classifyWatchedFile('native/audio/Audio.swift', {
        targets: ['mac'],
        hasExplicitHost: true,
        managedPlugins: false,
      }),
      'native-source',
    );
    assert.equal(
      classifyWatchedFile('native/audio/Audio.swift', {
        targets: ['windows'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'native-source',
    );
    assert.equal(
      classifyWatchedFile('ios/AppDelegate.swift', {
        targets: ['mac', 'ios'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'native-source',
    );
    assert.equal(
      classifyWatchedFile('android/MainActivity.kt', {
        targets: ['android'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'native-source',
    );
  });

  test('falls through to app-source for JS/CSS and unmanaged .native.json', () => {
    assert.equal(
      classifyWatchedFile('src/App.tsx', {
        targets: ['web', 'mac'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'app-source',
    );
    assert.equal(
      classifyWatchedFile('native/audio/audio.native.json', {
        targets: ['web'],
        hasExplicitHost: false,
        managedPlugins: false,
      }),
      'app-source',
    );
    assert.equal(
      classifyWatchedFile('native/audio/audio.native.json', {
        targets: ['mac'],
        hasExplicitHost: true,
        managedPlugins: false,
      }),
      'app-source',
    );
  });
});

describe('macOS FSEvents filters and pending change coalescing', () => {
  test('filters stale ctime and macOS root directory ENOENT noise', () => {
    assert.equal(isStaleWatchCtime(100, 0), false);
    assert.equal(isStaleWatchCtime(99, 100), true);
    assert.equal(isStaleWatchCtime(100, 100), false);

    assert.equal(
      isDarwinRootDirNoise({
        watchStartedAt: 100,
        errorCode: 'ENOENT',
        eventType: 'change',
        rel: 'my-app',
        rootBasename: 'my-app',
      }),
      true,
    );
    assert.equal(
      isDarwinRootDirNoise({
        watchStartedAt: 100,
        errorCode: 'ENOENT',
        eventType: 'rename',
        rel: 'my-app',
        rootBasename: 'my-app',
      }),
      false,
    );
    assert.equal(
      isDarwinRootDirNoise({
        watchStartedAt: 0,
        errorCode: 'ENOENT',
        eventType: 'change',
        rel: 'my-app',
        rootBasename: 'my-app',
      }),
      false,
    );
  });

  test('merges pending changes without losing initial timestamp, reason, or structural flag', () => {
    const first = mergePendingChange(null, ['src/App.tsx'], false, 1000);
    assert.deepEqual(first, { at: 1000, reason: 'save', files: ['src/App.tsx'], structural: false });

    const second = mergePendingChange(first, ['src/App.tsx', 'src/styles.css'], true, 1015);
    assert.deepEqual(second, {
      at: 1000,
      reason: 'save',
      files: ['src/App.tsx', 'src/styles.css'],
      structural: true,
    });
    assert.deepEqual(first.files, ['src/App.tsx']);
    assert.equal(first.structural, false);

    const third = mergePendingChange(second, ['src/Button.tsx'], false, 1020);
    assert.equal(third.structural, true);
    assert.deepEqual(third.files, ['src/App.tsx', 'src/styles.css', 'src/Button.tsx']);
  });
});

describe('createDebounce', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'] }));
  afterEach(() => void vi.useRealTimers());

  // One turn of Node's loop: the timer that is due, the changes that waited to be read, setImmediate.
  const timerIsDue = () => vi.advanceTimersByTime(50);
  const immediate = () => vi.advanceTimersToNextTimer();

  test('a change read just after the time is up is part of the same round', () => {
    const run = vi.fn();
    const change = createDebounce(run, 50);
    change();
    timerIsDue();
    change();
    vi.advanceTimersByTime(49);
    assert.equal(run.mock.calls.length, 0, 'the round started before the waiting change was read');
    vi.advanceTimersByTime(1);
    immediate();
    assert.equal(run.mock.calls.length, 1);
    assert.equal(vi.getTimerCount(), 0);
  });

  test('a single change starts one round in the turn its time is up', () => {
    const run = vi.fn();
    createDebounce(run, 50)();
    vi.advanceTimersByTime(49);
    assert.equal(run.mock.calls.length, 0);
    vi.advanceTimersByTime(1);
    immediate();
    assert.equal(run.mock.calls.length, 1);
    assert.equal(vi.getTimerCount(), 0);
  });
});
