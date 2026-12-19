import { afterEach, expect, test, vi } from 'vitest';
import { installCanvas } from './canvas.js';
import { createDevice } from './gpu-device.js';

afterEach(() => vi.unstubAllGlobals());

test('geometry uploads use typed array offsets and reject foreign or destroyed buffers', () => {
  const send = vi.fn();
  const device = createDevice(send);
  const vertices = new Float32Array([0, 1, 2, 3, 4, 5]).subarray(1, 5);
  const buffer = device.createBuffer({ size: 12, usage: 40 });
  device.queue.writeBuffer(buffer, 4, vertices, 1, 2);
  expect(send).toHaveBeenCalledWith(expect.any(String), vertices.buffer, 8, 8, undefined);
  expect(() => device.queue.writeBuffer(buffer, 0, vertices, 3, 2)).toThrow(/range/);
  expect(() => createDevice(send).queue.writeBuffer(buffer, 0, vertices, 0, 1)).toThrow(/foreign/);
  buffer.destroy();
  expect(() => device.queue.writeBuffer(buffer, 0, vertices, 0, 1)).toThrow(/destroyed/);
  expect(send).toHaveBeenCalledTimes(1);
});

test('RGBA texture uploads use byte offsets relative to the view, without row padding', () => {
  const send = vi.fn();
  const device = createDevice(send);
  const size = { width: 3, height: 2, depthOrArrayLayers: 1 };
  const texture = device.createTexture({ size, format: 'rgba8unorm', usage: 23 });
  const pixels = new Uint16Array(20).subarray(2, 16);
  const destination = { texture, mipLevel: 0, origin: { x: 0, y: 0, z: 0 }, aspect: 'all' };
  device.queue.writeTexture(destination, pixels, { offset: 4, bytesPerRow: 12 }, size);
  expect(send).toHaveBeenCalledWith(
    JSON.stringify([{ Texture: [1, 3, 2, 'rgba8unorm', 23] }, { WriteTexture: 1 }]),
    pixels.buffer,
    8,
    24,
    undefined,
  );
});

test('invalid or partial texture uploads never reach the native queue', () => {
  const send = vi.fn();
  const device = createDevice(send);
  const size = [3, 2];
  const texture = device.createTexture({ size, format: 'rgba8unorm', usage: 6 });
  const pixels = new Uint8Array(24);
  const write = device.queue.writeTexture;
  const layout = { bytesPerRow: 12 };
  expect(() => write({ texture }, pixels.subarray(1), layout, size)).toThrow(/range/);
  expect(() => write({ texture }, pixels, { bytesPerRow: 8 }, size)).toThrow(/packed/);
  expect(() => write({ texture }, pixels, layout, [3, 1])).toThrow(/full/);
  expect(() => write({ texture, origin: [1, 0] }, pixels, layout, size)).toThrow(/full/);
  expect(() => write({ texture, mipLevel: 1 }, pixels, layout, size)).toThrow(/full/);
  const target = device.createTexture({ size, format: 'rgba8unorm', usage: 17 });
  expect(() => write({ texture: target }, pixels, layout, size)).toThrow(/COPY_DST/);
  texture.destroy();
  expect(() => write({ texture }, pixels, layout, size)).toThrow(/destroyed/);
  expect(send).not.toHaveBeenCalled();
});

test('a final draw while the previous frame is in flight reaches the canvas even when animation stops', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  const commit = vi.fn();
  const node = {};
  const attach = installCanvas(
    {},
    { nodes: new Map([[1, { kind: 12, customTypeId: 6 }]]), getHandle: () => node, scheduleDirectCommit: commit },
  );
  const el: any = { id: 1 };
  attach(el);
  expect(el.getContext('webgl2')).toBeNull();
  const ctx = el.getContext('webgpu');
  const send = vi.fn(
    (batch: string, _buffer: unknown, _offset: number, _len: number, handle: unknown) =>
      handle === node && batch.includes('"Poll"'),
  );
  const device = createDevice(send);
  ctx.configure({ device, format: 'rgba8unorm' });
  function clear(red: number) {
    const encoder = device.createCommandEncoder();
    encoder
      .beginRenderPass({
        colorAttachments: [
          { view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [red, 0, 0, 1] },
        ],
      })
      .end();
    device.queue.submit([encoder.finish()]);
  }
  clear(1);
  clear(0);
  expect(frames).toHaveLength(1);
  frames.shift()!(1);
  frames.shift()!(2);
  expect(commit).toHaveBeenCalledTimes(2);
  expect(frames).toHaveLength(0);
  clear(1);
  el.width = 128;
  frames.shift()!(3);
  expect(commit).toHaveBeenCalledTimes(2);
  expect(ctx.getCurrentTexture().width).toBe(128);
});
