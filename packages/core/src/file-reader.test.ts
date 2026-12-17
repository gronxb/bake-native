import { expect, it, vi } from 'vitest';
import { installWebFetch } from './web-fetch.js';

function environment() {
  const g = {} as typeof globalThis;
  installWebFetch(g, null);
  return g;
}

it('reads a file snapshot as a data URL, an ArrayBuffer and UTF-8 text', async () => {
  const g = environment();
  const source = Uint8Array.of(99, 0, 255, 128, 10);
  const file = new g.File([source.subarray(1)], 'sample.bin', { type: 'APPLICATION/octet-stream', lastModified: 42 });
  source.fill(1);
  expect(file.lastModified).toBe(42);
  const reader = new g.FileReader();
  const read = (start: () => void) =>
    new Promise((resolve, reject) => {
      reader.onload = (event) => resolve(event.target!.result);
      reader.onerror = () => reject(reader.error);
      start();
      expect(reader.readyState).toBe(reader.LOADING);
    });
  expect(await read(() => reader.readAsDataURL(file))).toBe('data:application/octet-stream;base64,AP+ACg==');
  expect(await read(() => reader.readAsArrayBuffer(file))).toEqual(Uint8Array.of(0, 255, 128, 10).buffer);
  expect(await read(() => reader.readAsText(new g.Blob(['안녕'])))).toBe('안녕');
  expect(reader.readyState).toBe(reader.DONE);
});

it('aborting a read allows immediate reuse without delivering the old result', async () => {
  const g = environment();
  const reader = new g.FileReader();
  const events: string[] = [];
  for (const type of ['abort', 'load', 'loadend'] as const) reader.addEventListener(type, () => events.push(type));
  reader.readAsText(new g.Blob(['old']));
  expect(() => reader.readAsText(new g.Blob())).toThrow(/in progress/);
  reader.abort();
  expect(reader.error).toBeNull();
  await new Promise<void>((resolve) => {
    reader.onloadend = () => resolve();
    reader.readAsText(new g.Blob(['new']));
  });
  expect(reader.error).toBeNull();
  expect(reader.result).toBe('new');
  expect(events).toEqual(['abort', 'loadend', 'load', 'loadend']);
});

it('reports byte counts for a UTF-8 file and skips progress for a known empty file', async () => {
  const g = environment();
  const reader = new g.FileReader();
  const events: [string, number, number, boolean][] = [];
  for (const type of ['loadstart', 'progress', 'load', 'loadend'] as const) {
    reader.addEventListener(type, (e) => events.push([e.type, e.loaded, e.total, e.lengthComputable]));
  }
  for (const text of ['한글', '']) {
    await new Promise<void>((resolve) => {
      reader.onloadend = () => resolve();
      reader.readAsText(new g.File([text], 'sample.txt'));
    });
  }
  expect(events).toEqual([
    ['loadstart', 0, 6, true],
    ['progress', 6, 6, true],
    ['load', 6, 6, true],
    ['loadend', 6, 6, true],
    ['loadstart', 0, 0, true],
    ['load', 0, 0, true],
    ['loadend', 0, 0, true],
  ]);
});

it('reports exceptions from progress handlers without failing the read or skipping other listeners', async () => {
  const g = environment();
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const reader = new g.FileReader();
    const failed = new Error('progress handler failed');
    const throws = () => {
      throw failed;
    };
    const observed = vi.fn();
    reader.onprogress = throws;
    reader.addEventListener('progress', throws);
    reader.addEventListener('progress', observed);
    await new Promise<void>((resolve) => {
      reader.onloadend = () => resolve();
      reader.readAsText(new g.Blob(['ok']));
    });
    expect(reader.result).toBe('ok');
    expect(reader.error).toBeNull();
    expect(observed).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledWith(failed);
  } finally {
    errorSpy.mockRestore();
  }
});

it('exposes FileReader constants, Symbol.toStringTag, and validates arguments and state', () => {
  const g = environment();
  const { FileReader, Blob } = g;
  expect(FileReader.EMPTY).toBe(0);
  expect(FileReader.LOADING).toBe(1);
  expect(FileReader.DONE).toBe(2);
  expect(FileReader.prototype.EMPTY).toBe(0);
  expect(FileReader.prototype.LOADING).toBe(1);
  expect(FileReader.prototype.DONE).toBe(2);

  const reader = new FileReader();
  expect(reader.readyState).toBe(FileReader.EMPTY);
  expect(reader.result).toBeNull();
  expect(reader.error).toBeNull();
  expect(Object.prototype.toString.call(reader)).toBe('[object FileReader]');

  // Non-Blob arguments throw TypeError.
  for (const method of ['readAsArrayBuffer', 'readAsText', 'readAsDataURL', 'readAsBinaryString'] as const) {
    for (const bad of [undefined, null, 'hello', {}, new Uint8Array([1])]) {
      expect(() => (reader as any)[method](bad)).toThrow(TypeError);
    }
  }

  // Starting a second read while LOADING throws DOMException InvalidStateError.
  reader.readAsText(new Blob(['abc']));
  let stateErr: any;
  try {
    reader.readAsArrayBuffer(new Blob(['def']));
  } catch (e) {
    stateErr = e;
  }
  expect(stateErr).toBeInstanceOf(g.DOMException);
  expect(stateErr.name).toBe('InvalidStateError');
  reader.abort();

  // Brand checks on prototype getters/methods.
  expect(() => Object.getOwnPropertyDescriptor(FileReader.prototype, 'readyState')!.get!.call({})).toThrow(TypeError);
  expect(() => FileReader.prototype.abort.call({})).toThrow(TypeError);
});

it('readAsText strips UTF-8 BOM and falls back to UTF-8 on unrecognized encoding labels', async () => {
  const g = environment();
  const reader = new g.FileReader();
  const readText = (blob: any, enc?: any) =>
    new Promise<string>((resolve) => {
      reader.onloadend = () => resolve(reader.result as string);
      reader.readAsText(blob, enc);
    });

  expect(await readText(new g.Blob([new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])]))).toBe('hi');
  expect(await readText(new g.Blob(['\uFEFFhello']), 'utf-8')).toBe('hello');
  expect(await readText(new g.Blob(['\uFEFFfallback']), 'x-unknown-encoding')).toBe('fallback');
  expect(await readText(new g.Blob(['ok']), '')).toBe('ok');
});

it('readAsDataURL handles empty blobs, typed blobs, and binary strings without global btoa', async () => {
  const g = environment();
  const reader = new g.FileReader();
  const read = (fn: () => void) =>
    new Promise<any>((resolve) => {
      reader.onloadend = () => resolve(reader.result);
      fn();
    });

  expect(await read(() => reader.readAsDataURL(new g.Blob([])))).toBe('data:application/octet-stream;base64,');
  expect(await read(() => reader.readAsDataURL(new g.Blob(['A'], { type: 'text/plain' })))).toBe(
    'data:text/plain;base64,QQ==',
  );
  expect(await read(() => reader.readAsDataURL(new g.Blob(['AB'], { type: 'text/plain;charset=utf-8' })))).toBe(
    'data:text/plain;charset=utf-8;base64,QUI=',
  );
  expect(await read(() => reader.readAsDataURL(new g.Blob(['ABC'])))).toBe('data:application/octet-stream;base64,QUJD');
  expect(await read(() => reader.readAsBinaryString(new g.Blob([new Uint8Array([0, 65, 255])])))).toBe('\u0000A\u00ff');
});

it('abort() on EMPTY or DONE clears result without firing events, and supports handleEvent / non-function on*', async () => {
  const g = environment();
  const reader = new g.FileReader();
  const events: string[] = [];
  const objListener = {
    handleEvent(ev: any) {
      events.push('obj:' + ev.type);
    },
  };
  reader.addEventListener('abort', objListener);
  reader.addEventListener('loadend', objListener);

  // Non-function event handler coerces to null.
  (reader as any).onload = 'not-a-function';
  expect(reader.onload).toBeNull();

  // abort() in EMPTY fires nothing.
  reader.abort();
  expect(reader.readyState).toBe(g.FileReader.EMPTY);
  expect(reader.result).toBeNull();
  expect(events).toEqual([]);

  // Complete a read, then abort() in DONE clears result and fires nothing.
  await new Promise<void>((resolve) => {
    reader.addEventListener('loadend', () => resolve(), { once: true });
    reader.readAsText(new g.Blob(['done-text']));
  });
  expect(reader.readyState).toBe(g.FileReader.DONE);
  expect(reader.result).toBe('done-text');
  events.length = 0;

  reader.abort();
  expect(reader.readyState).toBe(g.FileReader.DONE);
  expect(reader.result).toBeNull();
  expect(events).toEqual([]);

  // removeEventListener stops notifications.
  reader.removeEventListener('abort', objListener);
  reader.removeEventListener('loadend', objListener);
  reader.readAsText(new g.Blob(['will-abort']));
  reader.abort();
  expect(events).toEqual([]);
});

it('extends EventTarget: instanceof, dispatchEvent, { signal }, HTML on* ordering, and enumerable prototype', async () => {
  const g = environment();
  const reader = new g.FileReader();

  expect(reader).toBeInstanceOf(g.EventTarget);

  // Enumerable prototype methods/getters per WebIDL.
  const keys = Object.keys(g.FileReader.prototype);
  for (const prop of [
    'readyState',
    'result',
    'error',
    'readAsArrayBuffer',
    'readAsText',
    'readAsDataURL',
    'readAsBinaryString',
    'abort',
    'onloadstart',
    'onprogress',
    'onload',
    'onerror',
    'onabort',
    'onloadend',
  ]) {
    expect(keys).toContain(prop);
  }

  // dispatchEvent works with Event instances and sets target / isTrusted: false.
  const customSeen: any[] = [];
  reader.addEventListener('custom', (ev: any) =>
    customSeen.push({ type: ev.type, target: ev.target, isTrusted: ev.isTrusted }),
  );
  const customEv = new g.Event('custom');
  expect(reader.dispatchEvent(customEv)).toBe(true);
  expect(customSeen).toEqual([{ type: 'custom', target: reader, isTrusted: false }]);

  // { signal } removes listener when aborted.
  const ac = new g.AbortController();
  const signalCalls: string[] = [];
  reader.addEventListener('load', () => signalCalls.push('should-not-run'), { signal: ac.signal });
  ac.abort();

  // HTML event-handler ordering: addEventListener registered before onload fires BEFORE onload,
  // and replacing onload preserves its slot before listeners added after it.
  const order: string[] = [];
  let loadEventTrusted = false;
  let loadEventIsEvent = false;
  reader.addEventListener('load', (ev: any) => {
    order.push('listener-1');
    loadEventTrusted = ev.isTrusted;
    loadEventIsEvent = ev instanceof g.Event;
  });
  reader.onload = () => order.push('onload-initial');
  reader.addEventListener('load', () => order.push('listener-2'));
  reader.onload = () => order.push('onload-replaced');

  await new Promise<void>((resolve) => {
    reader.onloadend = () => resolve();
    reader.readAsText(new g.Blob(['hello']));
  });

  expect(signalCalls).toEqual([]);
  expect(order).toEqual(['listener-1', 'onload-replaced', 'listener-2']);
  expect(loadEventTrusted).toBe(true);
  expect(loadEventIsEvent).toBe(true);
});
