import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { performance as clock } from 'node:perf_hooks';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { devCommand } from '../dev.ts';
import { createDevRoundRunner } from './round.ts';
import type { PendingChange } from './types.ts';
import {
  classifyWatchedFile,
  createDebounce,
  createSaveFilter,
  isDarwinRootDirNoise,
  isStaleWatchCtime,
  mergePendingChange,
  watchedChange,
  watchedFiles,
  type WatchDirEntry,
} from './watch.ts';

vi.mock('node:fs', async (original) => {
  const real = await original<typeof fs>();
  return {
    ...real,
    watch: vi.fn(),
    statSync: vi.fn(real.statSync),
    mkdirSync: vi.fn(real.mkdirSync),
    rmSync: vi.fn(real.rmSync),
  };
});
vi.mock('./round.ts', async (original) => ({
  ...(await original<typeof import('./round.ts')>()),
  createDevRoundRunner: vi.fn(),
}));
vi.mock('../dev-report.ts', () => ({ devReporter: () => () => {} }));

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

describe('createSaveFilter', () => {
  const stamp = { ctimeNs: 1_000_000_001n, ino: 7n, size: 20n };

  test('only the same stamp of the same file is a repeat', () => {
    const saves = createSaveFilter();
    assert.equal(saves.isRepeat('src/App.tsx', stamp), false);
    assert.equal(saves.isRepeat('src/App.tsx', { ...stamp }), true);
    assert.equal(saves.isRepeat('src/Other.tsx', stamp), false);
    for (const change of [{ ctimeNs: 1_000_000_002n }, { ino: 8n }, { size: 21n }]) {
      assert.equal(saves.isRepeat('src/App.tsx', { ...stamp, ...change }), false);
      assert.equal(saves.isRepeat('src/App.tsx', stamp), false, 'back to what it was is a save too');
    }
  });

  test('a file that was gone is new', () => {
    const saves = createSaveFilter();
    saves.isRepeat('src/App.tsx', stamp);
    saves.forget('src/App.tsx');
    assert.equal(saves.isRepeat('src/App.tsx', stamp), false);
  });

  test('a folder that was gone makes every file below it new, and no other', () => {
    const saves = createSaveFilter();
    const files = [
      'src/ui/Button.tsx',
      'src/ui/icons/Close.tsx',
      'src/ui2/Button.tsx',
      'src/ui.tsx',
      'lib/src/ui/Button.tsx',
    ];
    for (const file of files) saves.isRepeat(file, stamp);
    saves.forget('src/ui');
    assert.deepEqual(
      files.filter((file) => !saves.isRepeat(file, stamp)),
      ['src/ui/Button.tsx', 'src/ui/icons/Close.tsx'],
    );
  });

  test('a clock that is too coarse to tell two saves apart never drops one', () => {
    const saves = createSaveFilter();
    for (const ctimeNs of [2_000_000_000n, 2_010_000_000n])
      for (let i = 0; i < 2; i++) assert.equal(saves.isRepeat('src/App.tsx', { ...stamp, ctimeNs }), false);
  });
});

/** The whole watch session of `bake dev`, on a clock and with file events that the test controls. */
describe('bake dev builds', () => {
  const root = '/virtual/app';
  /** What the disk says of each file: its change time in nanoseconds and its size. */
  const disk = new Map<string, { ctimeNs: bigint; size: bigint; folder?: boolean }>();
  /** When each build started, and with which files. */
  let builds: { at: number; files: string[]; structural: boolean }[] = [];
  let buildTime = 0;
  let report: (file: string, type?: string) => void;
  const listeners = () => (['SIGINT', 'SIGTERM'] as const).map((signal) => process.listeners(signal).slice());
  let before: ReturnType<typeof listeners>;

  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    // `dev.ts` reads the time of its start from the clock of Node, which the fake timers leave alone.
    vi.spyOn(clock, 'now').mockImplementation(() => Date.now() - clock.timeOrigin);
    vi.spyOn(process, 'chdir').mockImplementation(() => {});
    before = listeners();
    disk.clear();
    builds = [];
    buildTime = 0;
    vi.mocked(fs.mkdirSync).mockImplementation((() => undefined) as never);
    vi.mocked(fs.rmSync).mockImplementation(() => {});
    vi.mocked(fs.statSync).mockImplementation(((path: string, options?: { bigint?: boolean }) => {
      const file = disk.get(path);
      if (!file) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return {
        isDirectory: () => file.folder === true,
        ino: options?.bigint ? 1n : 1,
        size: options?.bigint ? file.size : Number(file.size),
        ctimeNs: file.ctimeNs,
        ctimeMs: Number(file.ctimeNs) / 1e6,
      };
    }) as never);
    vi.mocked(fs.watch).mockImplementation(((_: string, __: object, listener: (type: string, file: string) => void) => {
      report = (file, type = 'change') => listener(type, file);
      return { close() {} };
    }) as never);
    vi.mocked(createDevRoundRunner).mockReturnValue({
      async runRound(change: PendingChange) {
        if (change.reason !== 'start')
          builds.push({ at: performance.now(), files: change.files, structural: change.structural });
        if (buildTime) await new Promise((done) => setTimeout(done, buildTime));
        return true;
      },
      resetPreflightCache() {},
      currentBuild: () => 1,
      settledOnce: () => [],
    });
    await start();
  });

  const start = () =>
    devCommand({
      root,
      out: join(root, '.bake/dev'),
      targets: [],
      json: true,
      once: false,
      debounce: 20,
      devtoolsEnabled: false,
    } as never);

  afterEach(() => {
    for (const [i, signal] of (['SIGINT', 'SIGTERM'] as const).entries())
      for (const listener of process.listeners(signal))
        if (!before[i].includes(listener)) process.removeListener(signal, listener);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  let odd = 0n;
  const save = (file = 'src/App.tsx', size = 20n) => {
    disk.set(join(root, file), { ctimeNs: BigInt(Date.now()) * 1_000_000n + 1_000_001n + odd++, size });
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  test.each([5, 50, 300, 5000])('one save, reported again %i ms later, is one build', async (later) => {
    save();
    report('src/App.tsx');
    await pass(later);
    report('src/App.tsx');
    await pass(1000);
    assert.equal(builds.length, 1);
  });

  test('one save, reported again while its build runs, is one build', async () => {
    buildTime = 200;
    save();
    report('src/App.tsx');
    await pass(50);
    report('src/App.tsx');
    await pass(1000);
    assert.equal(builds.length, 1);
  });

  test('a build starts 20 ms after the save is reported', async () => {
    const start = performance.now();
    save();
    report('src/App.tsx');
    await pass(1000);
    // The wait ends with a `setImmediate`, for which the clock of the test takes one more millisecond.
    assert.deepEqual(
      builds.map((build) => build.at - start),
      [21],
    );
  });

  test.each([0, 200])('two saves of the same size are two builds (a build takes %i ms)', async (ms) => {
    buildTime = ms;
    for (let i = 0; i < 2; i++) {
      save();
      report('src/App.tsx');
      await pass(50);
    }
    await pass(1000);
    assert.equal(builds.length, 2);
  });

  test('on macOS a write from before the start is not built, and the next save is', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    await start();
    disk.set(join(root, 'src/App.tsx'), { ctimeNs: BigInt(Date.now() - 1000) * 1_000_000n + 1n, size: 20n });
    report('src/App.tsx');
    await pass(50);
    assert.equal(builds.length, 0);
    await pass(1000);
    save();
    report('src/App.tsx');
    await pass(50);
    assert.equal(builds.length, 1);
  });

  test('a second save on a coarse clock is built', async () => {
    for (let i = 0; i < 2; i++) {
      disk.set(join(root, 'src/App.tsx'), { ctimeNs: 1_800_000_002_000_000_000n, size: 20n });
      report('src/App.tsx');
      await pass(50);
    }
    assert.equal(builds.length, 2);
  });

  test('the late report of one file does not hide the save of another', async () => {
    save();
    report('src/App.tsx');
    await pass(50);
    save('src/Other.tsx');
    report('src/App.tsx');
    report('src/Other.tsx');
    await pass(50);
    assert.deepEqual(
      builds.map((build) => build.files),
      [['src/App.tsx'], ['src/Other.tsx']],
    );
  });

  test('a deleted file, and the same file put back with its old time, are both built', async () => {
    save();
    report('src/App.tsx');
    await pass(50);
    const old = disk.get(join(root, 'src/App.tsx'))!;
    disk.clear();
    report('src/App.tsx', 'rename');
    await pass(50);
    disk.set(join(root, 'src/App.tsx'), old);
    report('src/App.tsx', 'rename');
    await pass(50);
    assert.deepEqual(
      builds.map((build) => build.structural),
      [true, true, true],
    );
  });

  describe('a folder whose files keep their time, as when it is moved', () => {
    const button = 'src/ui/Button.tsx';
    const ui = join(root, 'src/ui');
    const folder = { ctimeNs: 1n, size: 0n, folder: true };

    beforeEach(async () => {
      disk.set(ui, folder);
      save(button);
      report(button);
      await pass(50);
      builds = [];
    });

    /** Takes the folder away and gives back what puts it there again, unchanged. */
    const takeAway = () => {
      const file = disk.get(join(root, button))!;
      disk.delete(ui);
      disk.delete(join(root, button));
      return () => void disk.set(ui, folder).set(join(root, button), file);
    };

    test('is built when it goes and when it comes back', async () => {
      const putBack = takeAway();
      report('src/ui', 'rename');
      await pass(50);
      putBack();
      report('src/ui', 'rename');
      report(button, 'rename');
      await pass(50);
      assert.deepEqual(
        builds.map((build) => build.files),
        [['src/ui'], [button]],
      );
    });

    test('is built when it is back before its first report is read', async () => {
      takeAway()();
      report('src/ui', 'rename');
      report(button, 'rename');
      await pass(50);
      assert.deepEqual(
        builds.map((build) => build.files),
        [[button]],
      );
    });

    test('a late report of a save stays one build when only its folder is reported as changed', async () => {
      report('src/ui', 'change');
      report(button);
      await pass(50);
      assert.equal(builds.length, 0);
    });

    test('a path that goes and is only the start of its name leaves the late report a repeat', async () => {
      report('src/u', 'rename');
      report(button);
      await pass(50);
      assert.deepEqual(
        builds.map((build) => build.files),
        [['src/u']],
      );
    });
  });
});
