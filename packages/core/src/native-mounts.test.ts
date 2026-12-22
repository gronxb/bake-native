import { expect, test, vi } from 'vitest';
import { createNativeMounts } from './native-mounts.js';

test('teardown finishes all roots after reentrant and throwing cleanup', () => {
  const mounts = createNativeMounts({});
  const first = {
    root: {
      dispose: vi.fn(() => {
        first.handle.unmount();
        throw Error('cleanup');
      }),
    },
    activate: vi.fn(),
    handle: undefined as any,
  };
  const second = { root: { dispose: vi.fn() }, activate: vi.fn() };
  const release = vi.fn();
  mounts.add(first, release);
  mounts.add(second, release);
  expect(mounts.unmountAll).toThrow('cleanup');
  mounts.unmountAll();
  expect(first.root.dispose).toHaveBeenCalledTimes(1);
  expect(second.root.dispose).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(2);
  expect(mounts.live.size).toBe(0);
});

test('intervals, frames and nested timeouts belong to the scheduling root', () => {
  const timers: Function[] = [];
  const frames: Function[] = [];
  const host = {
    setTimeout: (fn: Function) => timers.push(fn),
    clearTimeout: vi.fn(),
    setInterval: (fn: Function) => timers.push(fn),
    clearInterval: vi.fn(),
    requestAnimationFrame: (fn: Function) => frames.push(fn),
    cancelAnimationFrame: vi.fn(),
  };
  const { clearTimeout, clearInterval, cancelAnimationFrame } = host;
  const mounts = createNativeMounts(host);
  const mount = () => {
    const root: any = { activate() {}, root: { dispose() {} } };
    mounts.add(root, () => {});
    return root.handle;
  };
  const first = mount();
  const late = vi.fn();
  host.setInterval(() => host.setTimeout(late));
  host.requestAnimationFrame(late);
  const next = mount();
  const keep = vi.fn();
  host.setTimeout(keep);
  timers[0]();
  first.unmount();
  expect(clearInterval).toHaveBeenCalledWith(1);
  expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  expect(clearTimeout).toHaveBeenCalledWith(3);
  for (const fn of [...timers, ...frames]) fn();
  expect(late).not.toHaveBeenCalled();
  expect(keep).toHaveBeenCalledTimes(1);
  next.unmount();
  expect(clearTimeout).toHaveBeenCalledTimes(1);
});
