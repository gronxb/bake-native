// Web + spec contract tests for registry/modules/audio.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const dir = join(repo, 'registry/modules/audio');
const specFile = 'Audio.native.ts';

class FakeAudioElement {
  src: string;
  volume = 1.0;
  loop = false;
  paused = true;
  ended = false;
  currentTime = 0;
  duration = 42.5;
  loadCalled = false;
  playShouldFail = false;
  listeners = new Map<string, Set<() => void>>();

  constructor(src: string) {
    this.src = src;
  }
  load() {
    this.loadCalled = true;
  }
  async play() {
    if (this.playShouldFail) throw new Error('autoplay blocked');
    this.paused = false;
    this.ended = false;
    this.emit('play');
  }
  pause() {
    this.paused = true;
    this.emit('pause');
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
}

class FakeMediaRecorder {
  stream: any;
  mimeType = 'audio/webm';
  state = 'inactive';
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(stream: any) {
    this.stream = stream;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio-bytes'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let audioMod: any;
let lastAudio: FakeAudioElement | null = null;
let origAudioDesc: PropertyDescriptor | undefined;
let origNavDesc: PropertyDescriptor | undefined;
let origRecorderDesc: PropertyDescriptor | undefined;
let origCreateObjectURL: any;

function installFakeBrowserAudio() {
  lastAudio = null;
  Object.defineProperty(globalThis, 'Audio', {
    value: class extends FakeAudioElement {
      constructor(src: string) {
        super(src);
        lastAudio = this;
      }
    },
    configurable: true,
    writable: true,
  });
}

beforeAll(async () => {
  origAudioDesc = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  origRecorderDesc = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder');
  origCreateObjectURL = URL.createObjectURL;

  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/audio/Audio.web.ts');
  audioMod = NativeModuleRegistry.getEnforcing('Audio');
});

afterEach(async () => {
  await audioMod.unload();
  await audioMod.setVolume(1.0);
  if (origAudioDesc) Object.defineProperty(globalThis, 'Audio', origAudioDesc);
  else delete (globalThis as any).Audio;
  if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
  if (origRecorderDesc) Object.defineProperty(globalThis, 'MediaRecorder', origRecorderDesc);
  else delete (globalThis as any).MediaRecorder;
  URL.createObjectURL = origCreateObjectURL;
});

describe('Audio registry module on web', () => {
  test('hasNative reports Audio and all declared members', () => {
    assert.equal(hasNative('Audio'), true);
    for (const member of [
      'load',
      'unload',
      'play',
      'pause',
      'stop',
      'seek',
      'setVolume',
      'getStatus',
      'startRecording',
      'stopRecording',
      'onStatusUpdate',
    ]) {
      assert.equal(hasNative(`Audio.${member}`), true, member);
    }
    assert.equal(hasNative('Audio.missing'), false);
  });

  test('idle state, idle actions, and E_FAILED guards', async () => {
    const idle = await audioMod.getStatus();
    assert.deepEqual(idle, {
      isLoaded: false,
      isPlaying: false,
      positionSeconds: 0,
      durationSeconds: 0,
      volume: 1.0,
      isLooping: false,
    });
    await audioMod.pause();
    await audioMod.stop();
    await audioMod.unload();
    await assert.rejects(() => audioMod.play(), { code: 'E_FAILED' });
    await assert.rejects(() => audioMod.seek(1), { code: 'E_FAILED' });
    await assert.rejects(() => audioMod.stopRecording(), { code: 'E_FAILED' });
  });

  test('playback lifecycle: load, play, seek, setVolume, pause, stop, unload, and onStatusUpdate', async () => {
    installFakeBrowserAudio();
    const events: any[] = [];
    const off = audioMod.onStatusUpdate((s: any) => events.push(s));

    const loaded = await audioMod.load('https://example.com/track.mp3', { isLooping: true, volume: 0.6 });
    assert.equal(loaded.isLoaded, true);
    assert.equal(loaded.isLooping, true);
    assert.equal(loaded.volume, 0.6);
    assert.equal(loaded.durationSeconds, 42.5);
    assert.ok(lastAudio?.loadCalled);

    await audioMod.play();
    assert.equal((await audioMod.getStatus()).isPlaying, true);

    await audioMod.seek(12.5);
    assert.equal((await audioMod.getStatus()).positionSeconds, 12.5);

    await audioMod.setVolume(0.25);
    assert.equal((await audioMod.getStatus()).volume, 0.25);

    await audioMod.pause();
    assert.equal((await audioMod.getStatus()).isPlaying, false);

    await audioMod.stop();
    assert.equal((await audioMod.getStatus()).positionSeconds, 0);

    await audioMod.unload();
    assert.equal((await audioMod.getStatus()).isLoaded, false);
    assert.ok(events.length >= 4);

    const beforeCount = events.length;
    off();
    await audioMod.setVolume(0.5);
    assert.equal(events.length, beforeCount);
  });

  test('both web modules read an address with the same text', () => {
    const shared = (file: string) =>
      /\n\/\/ The part up to the line `end`[^]*?\n\/\/ end\n/.exec(readFileSync(join(repo, 'registry/modules', file), 'utf8'))![0];
    assert.equal(shared('audio/Audio.web.ts'), shared('file-system/FileSystem.web.ts'));
  });

  test('an address that could mean another file is refused, and what plays goes on', async () => {
    installFakeBrowserAudio();
    await audioMod.load('https://example.com/track.mp3');
    const playing = lastAudio;
    await audioMod.play();
    const table = readFileSync(join(repo, 'tests/conformance/file-address/cases.json'), 'utf8');
    const cases = (JSON.parse(table).read as any[]).filter((one) => one.os === 'posix' && !one.insert);
    for (const { address } of cases.filter((one) => one.error)) {
      await assert.rejects(() => audioMod.load(address), { code: 'E_ARGUMENT' }, address);
      assert.equal(lastAudio, playing);
      assert.equal((await audioMod.getStatus()).isPlaying, true, address);
    }
    for (const { address } of cases.filter((one) => one.path)) await audioMod.load(address);
    await audioMod.load('a.mp3?v=1#t=5');
  });

  test('argument validation and missing browser APIs fail closed', async () => {
    delete (globalThis as any).Audio;
    await assert.rejects(() => audioMod.load('https://example.com/a.mp3'), { code: 'E_UNAVAILABLE' });

    installFakeBrowserAudio();
    await assert.rejects(() => audioMod.load('   '), { code: 'E_ARGUMENT' });
    await assert.rejects(() => audioMod.load(123), { code: 'E_ARGUMENT' });
    for (const badVol of [-0.1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(() => audioMod.setVolume(badVol), { code: 'E_ARGUMENT' });
      await assert.rejects(() => audioMod.load('https://example.com/a.mp3', { volume: badVol }), {
        code: 'E_ARGUMENT',
      });
    }
    for (const badSec of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(() => audioMod.seek(badSec), { code: 'E_ARGUMENT' });
    }
    assert.throws(() => audioMod.onStatusUpdate('not-a-fn'), { code: 'E_ARGUMENT' });
  });

  test('recording lifecycle, permission denial, and missing MediaRecorder', async () => {
    delete (globalThis as any).MediaRecorder;
    await assert.rejects(() => audioMod.startRecording(), { code: 'E_UNAVAILABLE' });

    let trackStopped = false;
    const fakeStream = {
      getTracks: () => [{ stop: () => { trackStopped = true; } }],
    };
    Object.defineProperty(globalThis, 'MediaRecorder', {
      value: FakeMediaRecorder,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        mediaDevices: {
          getUserMedia: async () => fakeStream,
        },
      },
      configurable: true,
    });
    URL.createObjectURL = () => 'blob:https://example.com/rec-1';

    await audioMod.startRecording();
    const res = await audioMod.stopRecording();
    assert.equal(res.uri, 'blob:https://example.com/rec-1');
    assert.equal(typeof res.durationSeconds, 'number');
    assert.equal(trackStopped, true);

    // Permission denied maps to E_PERMISSION
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        mediaDevices: {
          getUserMedia: async () => {
            throw Object.assign(new Error('Permission dismissed'), { name: 'NotAllowedError' });
          },
        },
      },
      configurable: true,
    });
    await assert.rejects(() => audioMod.startRecording(), { code: 'E_PERMISSION' });
  });
});
