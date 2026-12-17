import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, test, vi } from 'vitest';
import { readViewSpec } from '../../../packages/codegen/src/index.ts';
import {
  CameraView,
  mapFacingToMode,
  normalizeBarcodeFormats,
  startWebCameraSession,
} from '../../../registry/modules/camera-view/render.web.tsx';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const specPath = join(repo, 'registry/modules/camera-view/CameraView.native.ts');

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('camera-view registry view: spec, web helpers, fail-closed mediaDevices, and session lifecycle', () => {
  test('CameraView.native.ts parses cleanly with readViewSpec', () => {
    const spec = readViewSpec(readFileSync(specPath, 'utf8'), 'CameraView.native.ts');
    assert.equal(spec.name, 'CameraView');
    assert.equal(spec.role, 'region');
    assert.deepEqual(spec.permissions, ['camera']);
    assert.deepEqual(spec.props.map((p) => p.name).sort(), ['active', 'facing', 'requestPermission']);
    assert.equal(spec.props.find((p) => p.name === 'active')?.default, true);
    assert.equal(spec.props.find((p) => p.name === 'facing')?.default, 'back');
    assert.equal(spec.props.find((p) => p.name === 'requestPermission')?.default, false);
    assert.deepEqual(spec.events.map((e) => e.name).sort(), ['onBarcodeScanned', 'onError', 'onPermission', 'onReady']);
  });

  test('mapFacingToMode and normalizeBarcodeFormats normalize props cleanly', () => {
    assert.equal(mapFacingToMode('front'), 'user');
    assert.equal(mapFacingToMode('back'), 'environment');
    assert.equal(mapFacingToMode(undefined), 'environment');

    assert.deepEqual(normalizeBarcodeFormats(undefined), ['qr_code']);
    assert.deepEqual(normalizeBarcodeFormats([]), ['qr_code']);
    assert.deepEqual(normalizeBarcodeFormats(['qr', 'ean13', 'QR', 'unknown']), ['qr_code', 'ean_13']);
    assert.deepEqual(normalizeBarcodeFormats(['unsupported']), ['qr_code']);
  });

  test('CameraView renders accessible muted autoplay video element on web', () => {
    const html = renderToStaticMarkup(React.createElement(CameraView, { testID: 'cam-preview' }));
    assert.ok(html.includes('<video'));
    assert.ok(html.includes('data-testid="cam-preview"'));
    assert.ok(html.includes('autoPlay') || html.includes('autoplay'));
    assert.ok(html.includes('playsInline') || html.includes('playsinline'));
  });

  test('startWebCameraSession fails closed when navigator.mediaDevices is missing', () => {
    const perms: unknown[] = [];
    const errors: unknown[] = [];
    const ready = vi.fn();

    const stop = startWebCameraSession({
      active: true,
      facing: 'back',
      getVideoElement: () => null,
      mediaDevices: null,
      onPermissionChange: (e) => perms.push(e),
      onError: (e) => errors.push(e),
      onReady: ready,
    });
    stop();

    assert.deepEqual(perms, [{ granted: false, status: 'denied', canAskAgain: false }]);
    assert.equal(errors.length, 1);
    assert.equal(ready.mock.calls.length, 0);
  });

  test('startWebCameraSession with active=false stays idle without falsely reporting denied permission', () => {
    const getUserMedia = vi.fn();
    const onPermissionChange = vi.fn();
    const onError = vi.fn();

    const stop = startWebCameraSession({
      active: false,
      facing: 'back',
      getVideoElement: () => null,
      mediaDevices: { getUserMedia },
      onPermissionChange,
      onError,
    });
    stop();

    assert.equal(getUserMedia.mock.calls.length, 0);
    assert.equal(onPermissionChange.mock.calls.length, 0);
    assert.equal(onError.mock.calls.length, 0);
  });

  test('startWebCameraSession streams video, tolerates unsupported BarcodeDetector, and stops tracks on cleanup', async () => {
    const stopTrack = vi.fn();
    const fakeStream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    const constraintsSeen: unknown[] = [];
    const videoEl = { srcObject: null as unknown, readyState: 4, play: vi.fn().mockResolvedValue(undefined) };
    const perms: unknown[] = [];
    const readies: unknown[] = [];
    const errors: unknown[] = [];

    class ThrowingDetector {
      constructor() {
        throw new Error('unsupported barcode format');
      }
      detect = vi.fn();
    }

    const cleanup = startWebCameraSession({
      active: true,
      facing: 'front',
      barcodeTypes: ['qr'],
      getVideoElement: () => videoEl,
      mediaDevices: {
        getUserMedia: async (c) => {
          constraintsSeen.push(c);
          return fakeStream;
        },
      },
      BarcodeDetectorCtor: ThrowingDetector as any,
      onPermissionChange: (e) => perms.push(e),
      onReady: (e) => readies.push(e),
      onError: (e) => errors.push(e),
    });

    await flushMicrotasks();

    assert.deepEqual(constraintsSeen, [{ video: { facingMode: 'user' } }]);
    assert.equal(videoEl.srcObject, fakeStream);
    assert.equal(videoEl.play.mock.calls.length, 1);
    assert.deepEqual(perms, [{ granted: true, status: 'granted', canAskAgain: true }]);
    assert.deepEqual(readies, [{ facing: 'front' }]);
    assert.deepEqual(errors, []);

    cleanup();
    assert.equal(stopTrack.mock.calls.length, 1);
    assert.equal(videoEl.srcObject, null);
  });

  test('startWebCameraSession stops late-arriving stream if unmounted before getUserMedia resolves and reports denial', async () => {
    // Case 1: unmounted while getUserMedia is pending
    const stopTrack = vi.fn();
    let resolveMedia!: (stream: MediaStream) => void;
    const pending = new Promise<MediaStream>((res) => {
      resolveMedia = res;
    });
    const onReady = vi.fn();
    const cleanup = startWebCameraSession({
      active: true,
      facing: 'back',
      getVideoElement: () => null,
      mediaDevices: { getUserMedia: () => pending },
      onReady,
    });
    cleanup();
    resolveMedia({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
    await flushMicrotasks();
    assert.equal(stopTrack.mock.calls.length, 1);
    assert.equal(onReady.mock.calls.length, 0);

    // Case 2: getUserMedia rejects
    const perms: unknown[] = [];
    const errors: unknown[] = [];
    startWebCameraSession({
      active: true,
      facing: 'back',
      getVideoElement: () => null,
      mediaDevices: { getUserMedia: async () => { throw new Error('NotAllowedError'); } },
      onPermissionChange: (e) => perms.push(e),
      onError: (e) => errors.push(e),
    });
    await flushMicrotasks();
    assert.deepEqual(perms, [{ granted: false, status: 'denied', canAskAgain: false }]);
    assert.deepEqual(errors, [{ message: 'NotAllowedError' }]);
  });
});
