import assert from 'node:assert/strict';
import { describe, expect, test, vi } from 'vitest';
import { blobBytes, installWebFetch } from './web-fetch.js';
import { installWebSocket } from './web-socket.js';
import { installWebUrl } from './web-url.js';

function host({ useBakeUrl = false } = {}) {
  const calls: any[] = [];
  const g: any = {
    URL,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    __bnHostListeners: {},
    __bn: {
      invokeModule(name: string, method: string, args: any[]) {
        calls.push([name, method, args]);
        return true;
      },
    },
  };
  if (useBakeUrl) installWebUrl(g, { force: true });
  installWebFetch(g, null);
  installWebSocket(g, blobBytes);
  const emit = (id: number, type: string, data?: any, code?: number, reason?: string, wireFallbackCode?: number) =>
    g.__bnHostListeners.WebSocket[0]({ id, type, data, code, reason, wireFallbackCode });
  return { g, calls, emit };
}

test('invalid URLs, protocols and close requests never reach the transport', () => {
  const { g, calls } = host();
  for (const url of ['file:///bad', 'ws://host/#', 'relative']) {
    assert.throws(() => new g.WebSocket(url), { name: 'SyntaxError' });
  }
  for (const protocols of [['a', 'a'], ['not valid'], ['']]) {
    assert.throws(() => new g.WebSocket('wss://host', protocols), { name: 'SyntaxError' });
  }
  const ws = new g.WebSocket('https://host', 'chat');
  assert.throws(() => ws.send('early'), { name: 'InvalidStateError' });
  assert.throws(() => ws.close(1006), { name: 'InvalidAccessError' });
  assert.throws(() => ws.close(3001, '한'.repeat(42)), { name: 'SyntaxError' });
  assert.deepEqual(calls, [['WebSocket', 'open', [1, 'wss://host/', ['chat']]]]);
});

test('parallel sockets keep messages separate and terminal events fire exactly once', async () => {
  const { g, calls, emit } = host();
  const a = new g.WebSocket('ws://host');
  const b = new g.WebSocket('ws://host');
  const events: any[] = [];
  a.addEventListener('open', () => a.send(new g.Blob(['한'])), { once: true });
  a.onmessage = (e: any) => events.push(e.data);
  b.onerror = (e: any) => events.push([e.type, b.readyState]);
  b.onclose = (e: any) => events.push([e.type, e.code, e.wasClean]);
  emit(1, 'open', '');
  assert.deepEqual(calls[2][2], [1, new TextEncoder().encode('한')]);
  emit(1, 'message', new Uint8Array([255, 0]));
  assert.deepEqual(await events.pop().bytes(), new Uint8Array([255, 0]));
  a.binaryType = 'arraybuffer';
  emit(1, 'message', new Uint8Array([1, 2]));
  emit(2, 'error');
  emit(2, 'close');
  a.close(3002, 'bye');
  emit(1, 'message', 'late');
  assert.equal(a.readyState, a.CLOSING);
  emit(1, 'sent', 3);
  emit(1, 'close');
  assert.deepEqual(events, [new Uint8Array([1, 2]).buffer, ['error', 3], ['close', 1006, false]]);
});

test('close drains queued UTF-8 and binary messages before sending the close frame', () => {
  const { g, calls, emit } = host();
  const ws = new g.WebSocket('ws://host');
  emit(1, 'open');
  ws.send('한');
  ws.send(new Uint8Array([255]));
  assert.equal(ws.bufferedAmount, 4);
  ws.close(3001, 'end');
  ws.close();
  ws.send('ignored');
  assert.equal(ws.readyState, ws.CLOSING);
  emit(1, 'sent', 3);
  assert.equal(calls.length, 3);
  emit(1, 'sent', 1);
  assert.deepEqual(calls.slice(3), [['WebSocket', 'close', [1, 3001, 'end']]]);
  assert.equal(ws.bufferedAmount, 7);
  emit(1, 'close');
});

test('closing during the handshake cancels transport and ignores a late open', async () => {
  const { g, calls, emit } = host();
  const ws = new g.WebSocket('ws://host');
  const observed: string[] = [];
  const done = new Promise<void>((resolve) => {
    ws.onopen = () => observed.push('open');
    ws.onerror = () => observed.push('error');
    ws.onclose = (e: any) => {
      observed.push(String(e.code));
      resolve();
    };
  });
  ws.close();
  assert.deepEqual(calls[1], ['WebSocket', 'cancel', [1]]);
  emit(1, 'open');
  await done;
  assert.deepEqual(observed, ['error', '1006']);
});

test('missing required arguments fail before any network call', () => {
  const { g, calls, emit } = host();
  assert.throws(() => new g.WebSocket(), TypeError);
  const ws = new g.WebSocket('ws://host');
  emit(1, 'open');
  assert.throws(() => ws.send(), TypeError);
  assert.equal(calls.length, 1);
});

test('onmessage keeps its first registration position until cleared', () => {
  const { g, emit } = host();
  const ws = new g.WebSocket('ws://host');
  emit(1, 'open');
  const seen: string[] = [];
  ws.addEventListener('message', () => seen.push('first'));
  ws.onmessage = () => seen.push('old');
  ws.addEventListener('message', () => seen.push('last'));
  ws.onmessage = () => seen.push('replacement');
  emit(1, 'message', 'a');
  ws.onmessage = null;
  ws.onmessage = () => seen.push('new');
  emit(1, 'message', 'b');
  assert.deepEqual(seen, ['first', 'replacement', 'last', 'first', 'last', 'new']);
});

test('JSI transport exceptions and stalled sends terminate once without waiting for a host callback', async () => {
  vi.useFakeTimers();
  try {
    for (const failure of ['open', 'send', 'close', 'cancel', 'stall']) {
      const { g, emit } = host();
      const calls: string[] = [];
      g.__bn.invokeModule = (_: string, method: string) => {
        calls.push(method);
        if (method === failure || method === 'cancel') throw new Error('transport unavailable');
        return true;
      };
      const ws = new g.WebSocket('ws://host');
      const events: any[] = [];
      ws.onerror = () => events.push('error');
      ws.onclose = (event: any) => events.push([event.code, event.wasClean]);
      if (failure !== 'open') {
        if (failure !== 'cancel') emit(1, 'open');
        if (failure === 'send' || failure === 'stall') ws.send('pending');
        ws.close();
      }
      assert.deepEqual(events, []);
      await vi.advanceTimersByTimeAsync(30_010);
      emit(1, 'sent', 7);
      emit(1, 'close');
      assert.deepEqual(events, ['error', [1006, false]], failure);
      assert.equal(ws.readyState, ws.CLOSED);
      if (failure === 'stall') assert.deepEqual(calls, ['open', 'send', 'cancel']);
      assert.equal(vi.getTimerCount(), 0);
    }
  } finally {
    vi.useRealTimers();
  }
});

test('UTF-8 queue accounting includes unpaired surrogates and limits empty-message floods', () => {
  const { g, emit, calls } = host();
  const ws = new g.WebSocket('ws://host');
  emit(1, 'open');
  ws.send('Aé한🧁\ud800');
  assert.equal(ws.bufferedAmount, 13);
  emit(1, 'sent', 13);
  for (let i = 0; i < 16_384; i++) ws.send('');
  assert.equal(ws.readyState, ws.OPEN);
  ws.send('');
  assert.equal(ws.readyState, ws.CLOSING);
  assert.deepEqual(calls.at(-1), ['WebSocket', 'cancel', [1]]);
});

test('File uses the Blob binary path and keeps the exact range sent over JSI', () => {
  const { g, emit, calls } = host();
  const ws = new g.WebSocket('ws://host');
  emit(1, 'open');
  const source = new Uint8Array([99, 0, 128, 255, 99]);
  const file = new g.File([source.subarray(1, 4)], 'sample.bin');
  source.fill(0);
  ws.send(file);
  assert.deepEqual(calls.at(-1), ['WebSocket', 'send', [1, new Uint8Array([0, 128, 255])]]);
  assert.equal(ws.bufferedAmount, 3);
});

// ------------------------------------------------------------------ Ported Bun WebSocket conformance tests

describe('WebSocket interface metadata, URL upgrade, binaryType, and constants', () => {
  test('Symbol.toStringTag and constants on constructor and prototype', () => {
    const { g } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://example.com');
    expect(Object.prototype.toString.call(ws)).toBe('[object WebSocket]');
    expect(g.WebSocket.prototype[Symbol.toStringTag]).toBe('WebSocket');
    expect(g.WebSocket.CONNECTING).toBe(0);
    expect(g.WebSocket.OPEN).toBe(1);
    expect(g.WebSocket.CLOSING).toBe(2);
    expect(g.WebSocket.CLOSED).toBe(3);
    expect(g.WebSocket.prototype.CONNECTING).toBe(0);
    expect(g.WebSocket.prototype.OPEN).toBe(1);
    expect(g.WebSocket.prototype.CLOSING).toBe(2);
    expect(g.WebSocket.prototype.CLOSED).toBe(3);
  });

  test('calling WebSocket without new throws TypeError before dialing', () => {
    const { g, calls } = host({ useBakeUrl: true });
    expect(() => g.WebSocket('ws://example.com')).toThrow(TypeError);
    expect(calls).toEqual([]);
  });

  test('http: upgrades to ws:, https: upgrades to wss:, other schemes and fragments throw SyntaxError', () => {
    const { g, calls } = host({ useBakeUrl: true });
    const w1 = new g.WebSocket('http://example.com/chat');
    const w2 = new g.WebSocket('https://example.com/chat');
    expect(w1.url).toBe('ws://example.com/chat');
    expect(w2.url).toBe('wss://example.com/chat');
    for (const bad of [
      'ftp://example.com',
      'mailto:a@b.com',
      'data:text/plain,hi',
      'ws://example.com/#frag',
      'ws://example.com/#',
      'not-a-url',
    ]) {
      assert.throws(
        () => new g.WebSocket(bad),
        (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError',
        bad,
      );
    }
    // Symbol or throwing toString propagates its own error rather than turning into SyntaxError.
    expect(() => new g.WebSocket(Symbol('x'))).toThrow(TypeError);
    expect(calls.length).toBe(2);
  });

  test('binaryType silently ignores invalid values', () => {
    const { g } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://example.com');
    expect(ws.binaryType).toBe('blob');
    ws.binaryType = 'arraybuffer';
    expect(ws.binaryType).toBe('arraybuffer');
    ws.binaryType = 'invalid';
    expect(ws.binaryType).toBe('arraybuffer');
    ws.binaryType = 'BLOB';
    expect(ws.binaryType).toBe('arraybuffer');
    ws.binaryType = 'blob';
    expect(ws.binaryType).toBe('blob');
  });
});

// Ported from Bun web/websocket/websocket-close-code.test.ts
describe('WebSocket close() argument validation (Bun websocket-close-code.test.ts)', () => {
  const INVALID_CODES = [0, 1, 999, 1001, 1002, 1004, 1005, 1006, 1015, 1016, 2999, 5000, 65535, -1, NaN, Infinity];
  const VALID_CODES = [1000, 3000, 3001, 4000, 4999];
  const LONG_REASON = 'R'.repeat(124);

  test('throws InvalidAccessError for disallowed close codes without closing socket', () => {
    const { g, emit } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(1, 'open');
    for (const code of INVALID_CODES) {
      assert.throws(
        () => ws.close(code),
        (e: any) => e instanceof g.DOMException && e.name === 'InvalidAccessError',
        `code=${String(code)}`,
      );
      expect(ws.readyState).toBe(g.WebSocket.OPEN);
    }
  });

  test('converts code via WebIDL unsigned short (ToUint16)', () => {
    const { g, calls, emit } = host({ useBakeUrl: true });
    // String '3000', float 3001.9, and wrapped 65536 + 1000 -> 1000
    const w1 = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(1, 'open');
    w1.close('3000', 'ok');
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [1, 3000, 'ok']]);

    const w2 = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(2, 'open');
    w2.close(3001.9);
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [2, 3001, '']]);

    const w3 = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(3, 'open');
    w3.close(65536 + 1000);
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [3, 1000, '']]);
  });

  test('accepts all valid close codes (1000 and 3000-4999)', () => {
    for (const code of VALID_CODES) {
      const { g, calls, emit } = host({ useBakeUrl: true });
      const ws = new g.WebSocket('ws://127.0.0.1:8080/');
      emit(1, 'open');
      ws.close(code, 'bye');
      expect(calls.at(-1)).toEqual(['WebSocket', 'close', [1, code, 'bye']]);
    }
  });

  test('throws SyntaxError when reason exceeds 123 UTF-8 bytes and accepts exactly 123 bytes', () => {
    const { g, calls, emit } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(1, 'open');
    assert.throws(
      () => ws.close(1000, LONG_REASON),
      (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError' && e.message.includes('123 UTF-8 bytes'),
    );
    assert.throws(
      () => ws.close(undefined, LONG_REASON),
      (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError',
    );
    // 62 two-byte characters = 124 UTF-8 bytes
    assert.throws(
      () => ws.close(4000, 'é'.repeat(62)),
      (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError' && e.message.includes('124 bytes'),
    );
    // 42 lone surrogates = 126 UTF-8 bytes (each U+FFFD is 3 bytes)
    assert.throws(
      () => ws.close(4000, '\ud800'.repeat(42)),
      (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError',
    );
    expect(ws.readyState).toBe(g.WebSocket.OPEN);

    const exact123 = 'R'.repeat(123);
    ws.close(3000, exact123);
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [1, 3000, exact123]]);
  });

  test('validates arguments while CONNECTING and when already CLOSED', () => {
    const { g, emit } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://127.0.0.1:8080/');
    expect(ws.readyState).toBe(g.WebSocket.CONNECTING);
    assert.throws(() => ws.close(5000), { name: 'InvalidAccessError' });
    assert.throws(() => ws.close(3000, LONG_REASON), { name: 'SyntaxError' });
    expect(ws.readyState).toBe(g.WebSocket.CONNECTING);

    emit(1, 'open');
    emit(1, 'close', undefined, 1000, '');
    expect(ws.readyState).toBe(g.WebSocket.CLOSED);
    assert.throws(() => ws.close(5000), { name: 'InvalidAccessError' });
    assert.throws(() => ws.close(1000, LONG_REASON), { name: 'SyntaxError' });
  });
});

// Ported from Bun web/websocket/websocket-subprotocol-strict.test.ts
describe('WebSocket strict RFC 6455 subprotocol handling (Bun websocket-subprotocol-strict.test.ts)', () => {
  test('detects exact and ASCII case-insensitive duplicate protocols', () => {
    const { g, calls } = host({ useBakeUrl: true });
    assert.throws(
      () => new g.WebSocket('ws://127.0.0.1:1/', ['a', 'a']),
      (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError' && e.message.includes("'a'"),
    );
    assert.throws(
      () => new g.WebSocket('ws://127.0.0.1:1/', ['chat', 'Chat']),
      (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError' && e.message.includes("'Chat'"),
    );
    expect(calls).toEqual([]);
  });

  test('rejects invalid token characters and empty subprotocol strings', () => {
    const { g } = host({ useBakeUrl: true });
    for (const invalid of ['', ' ', 'a b', 'a,b', 'a/b', 'a:b', 'a;b', 'chat\r\n', 'é']) {
      assert.throws(
        () => new g.WebSocket('ws://127.0.0.1:1/', [invalid]),
        (e: any) => e instanceof g.DOMException && e.name === 'SyntaxError',
        JSON.stringify(invalid),
      );
    }
    // Accepts iterables (Set, generator) and valid RFC 7230 token characters
    const ws = new g.WebSocket('ws://127.0.0.1:1/', new Set(['chat-v2.0', 'com.example.chat', "!#$%&'*+-.^_`|~"]));
    expect(ws.readyState).toBe(g.WebSocket.CONNECTING);
  });

  test('truncates huge invalid or duplicate subprotocols in error messages', () => {
    const { g } = host({ useBakeUrl: true });
    let err1: any;
    try {
      new g.WebSocket('ws://127.0.0.1:1/', ['\u00ff'.repeat(200_000)]);
    } catch (e) {
      err1 = e;
    }
    expect(err1.name).toBe('SyntaxError');
    expect(err1.message.startsWith("Wrong protocol for WebSocket '\\u00FF\\u00FF")).toBe(true);
    expect(err1.message.endsWith("...'")).toBe(true);
    expect(err1.message.length).toBeLessThan(1200);

    const longValid = 'a'.repeat(200_000);
    let err2: any;
    try {
      new g.WebSocket('ws://127.0.0.1:1/', [longValid, longValid]);
    } catch (e) {
      err2 = e;
    }
    expect(err2.name).toBe('SyntaxError');
    expect(err2.message.startsWith("WebSocket protocols contain duplicates: 'aa")).toBe(true);
    expect(err2.message.endsWith("a...'")).toBe(true);
    expect(err2.message.length).toBeLessThan(1200);
  });

  test('server open handshake enforces strict RFC 6455 subprotocol negotiation', async () => {
    const badServerResponses: [string[], string | undefined][] = [
      [['chat', 'echo'], 'chat, echo'],
      [['chat', 'echo'], ''],
      [['chat', 'echo'], undefined],
      [['chat', 'echo'], '   '],
      [['chat', 'echo'], ','],
      [['chat', 'echo'], 'unknown'],
      [[], 'unexpected'],
    ];

    for (const [offered, serverSelected] of badServerResponses) {
      const { g, emit } = host({ useBakeUrl: true });
      const ws = offered.length
        ? new g.WebSocket('ws://localhost:8080', offered)
        : new g.WebSocket('ws://localhost:8080');
      const events: any[] = [];
      const done = new Promise<void>((resolve) => {
        ws.onopen = () => events.push('open');
        ws.onerror = () => events.push('error');
        ws.onclose = (e: any) => {
          events.push(['close', e.code, e.wasClean]);
          resolve();
        };
      });
      emit(1, 'open', serverSelected);
      await done;
      expect(events).toEqual(['error', ['close', 1006, false]]);
      expect(ws.readyState).toBe(g.WebSocket.CLOSED);
    }

    // Valid selections succeed (first, middle, last, none requested)
    for (const [offered, serverSelected] of [
      [['chat', 'echo', 'binary'], 'chat'],
      [['chat', 'echo', 'binary'], 'echo'],
      [['chat', 'echo', 'binary'], 'binary'],
      [['com.example.chat', 'chat-v2.0'], 'chat-v2.0'],
      [[], ''],
    ] as [string[], string][]) {
      const { g, emit } = host({ useBakeUrl: true });
      const ws = offered.length
        ? new g.WebSocket('ws://localhost:8080', offered)
        : new g.WebSocket('ws://localhost:8080');
      let opened = false;
      ws.onopen = () => {
        opened = true;
      };
      emit(1, 'open', serverSelected);
      expect(opened).toBe(true);
      expect(ws.readyState).toBe(g.WebSocket.OPEN);
      expect(ws.protocol).toBe(serverSelected);
    }
  });
});

// Ported from Bun web/websocket/websocket-new-target.test.ts
describe('new WebSocket() with unreadable new.target.prototype (Bun websocket-new-target.test.ts)', () => {
  function unreadableNewTargets(): [Function, string | typeof TypeError][] {
    const accessor = function () {}.bind(null);
    Object.defineProperty(accessor, 'prototype', {
      get() {
        throw new Error('prototype getter');
      },
    });
    const trap = new Proxy(function () {}, {
      get(target, key, receiver) {
        if (key === 'prototype') throw new Error('prototype trap');
        return Reflect.get(target, key, receiver);
      },
    });
    const { proxy: revoked, revoke } = Proxy.revocable(function () {}, {});
    revoke();
    return [
      [accessor, 'prototype getter'],
      [trap, 'prototype trap'],
      [revoked, TypeError],
    ];
  }

  for (const [label, args] of [
    ['url', ['ws://127.0.0.1:8080/']],
    ['url, protocols', ['ws://127.0.0.1:8080/', ['chat', 'superchat']]],
    ['url, protocol', ['ws://127.0.0.1:8080/', 'chat']],
  ] as [string, any[]][]) {
    test(`new WebSocket(${label}) throws before dialing`, () => {
      const { g, calls } = host({ useBakeUrl: true });
      for (const [newTarget, expectedError] of unreadableNewTargets()) {
        expect(() => Reflect.construct(g.WebSocket, args, newTarget)).toThrow(expectedError as any);
      }
      // None of the failing Reflect.construct calls may have dialed!
      expect(calls).toEqual([]);

      // A proper subclass dials once and gets Subclass.prototype.
      class Subclass extends g.WebSocket {}
      const instance = Reflect.construct(Subclass, args);
      expect(Object.getPrototypeOf(instance)).toBe(Subclass.prototype);
      expect(instance instanceof Subclass).toBe(true);
      expect(instance instanceof g.WebSocket).toBe(true);
      expect(calls.length).toBe(1);
    });
  }
});

describe('WebSocket EventTarget inheritance, CloseEvent/MessageEvent, and WebIDL ordering', () => {
  test('inherits EventTarget, supports dispatchEvent and { signal }, and dispatches trusted CloseEvent/MessageEvent', () => {
    const { g, emit } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://127.0.0.1:8080/chat');
    expect(ws instanceof g.EventTarget).toBe(true);
    expect(() => (Object.create(ws) as any).readyState).toThrow(TypeError);

    // dispatchEvent works with real Event instances (isTrusted === false)
    const syntheticEvents: boolean[] = [];
    const ac = new AbortController();
    ws.addEventListener('open', (e: any) => syntheticEvents.push(e.isTrusted), { signal: ac.signal });
    ws.dispatchEvent(new g.Event('open'));
    expect(syntheticEvents).toEqual([false]);
    ac.abort();
    ws.dispatchEvent(new g.Event('open'));
    expect(syntheticEvents).toEqual([false]);

    // onopen vs addEventListener registration order
    const openOrder: string[] = [];
    ws.addEventListener('open', () => openOrder.push('before'));
    ws.onopen = (e: any) => {
      expect(e instanceof g.Event).toBe(true);
      expect(e.isTrusted).toBe(true);
      openOrder.push('onopen');
    };
    ws.addEventListener('open', () => openOrder.push('after'));
    emit(1, 'open', '');
    expect(openOrder).toEqual(['before', 'onopen', 'after']);

    // MessageEvent fields
    let msgEvent: any = null;
    ws.onmessage = (e: any) => {
      msgEvent = e;
    };
    emit(1, 'message', 'hello');
    expect(msgEvent instanceof g.Event).toBe(true);
    expect(msgEvent.isTrusted).toBe(true);
    expect(Object.prototype.toString.call(msgEvent)).toBe('[object MessageEvent]');
    expect(msgEvent.data).toBe('hello');
    expect(msgEvent.origin).toBe('ws://127.0.0.1:8080');
    expect(msgEvent.lastEventId).toBe('');
    expect(msgEvent.source).toBeNull();
    expect(msgEvent.ports).toEqual([]);

    // Clean close without status code emits CloseEvent with code 1005 and wasClean true
    let closeEvent: any = null;
    ws.onclose = (e: any) => {
      closeEvent = e;
    };
    emit(1, 'close');
    expect(closeEvent instanceof g.Event).toBe(true);
    expect(closeEvent.isTrusted).toBe(true);
    expect(Object.prototype.toString.call(closeEvent)).toBe('[object CloseEvent]');
    expect(closeEvent.code).toBe(1005);
    expect(closeEvent.reason).toBe('');
    expect(closeEvent.wasClean).toBe(true);
  });

  test('ws.close() wire contract and CloseEvent handling for empty, undefined, 1000, and 3000 + reason', () => {
    const { g, calls, emit } = host({ useBakeUrl: true });

    // 1. close() with no arguments sends null sentinel (empty Close frame) and yields clean 1005 with no error
    const wsEmpty = new g.WebSocket('ws://127.0.0.1:8080/');
    const emptyEvents: any[] = [];
    wsEmpty.onerror = () => emptyEvents.push('error');
    wsEmpty.onclose = (e: any) => emptyEvents.push([e.code, e.reason, e.wasClean]);
    emit(1, 'open', '');
    wsEmpty.close();
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [1, null, '']]);
    emit(1, 'close', undefined, 1005, '');
    expect(emptyEvents).toEqual([[1005, '', true]]);

    // 2. close(undefined) and close(undefined, '') also send null sentinel
    const wsUndef = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(2, 'open', '');
    wsUndef.close(undefined);
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [2, null, '']]);

    const wsUndefEmpty = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(3, 'open', '');
    wsUndefEmpty.close(undefined, '');
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [3, null, '']]);

    // 3. close(undefined, 'note') uses status code 1000 per WHATWG / RFC 6455 §5.5.1
    const wsUndefReason = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(4, 'open', '');
    wsUndefReason.close(undefined, 'note');
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [4, 1000, 'note']]);

    // 4. close(1000) sends numeric 1000 and yields clean 1000 with no error
    const ws1000 = new g.WebSocket('ws://127.0.0.1:8080/');
    const events1000: any[] = [];
    ws1000.onerror = () => events1000.push('error');
    ws1000.onclose = (e: any) => events1000.push([e.code, e.reason, e.wasClean]);
    emit(5, 'open', '');
    ws1000.close(1000);
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [5, 1000, '']]);
    emit(5, 'close', undefined, 1000, '');
    expect(events1000).toEqual([[1000, '', true]]);

    // 5. close(3000, 'x') sends numeric 3000 + 'x' and yields clean 3000 + 'x' with no error
    const ws3000 = new g.WebSocket('ws://127.0.0.1:8080/');
    const events3000: any[] = [];
    ws3000.onerror = () => events3000.push('error');
    ws3000.onclose = (e: any) => events3000.push([e.code, e.reason, e.wasClean]);
    emit(6, 'open', '');
    ws3000.close(3000, 'x');
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [6, 3000, 'x']]);
    emit(6, 'close', undefined, 3000, 'x');
    expect(events3000).toEqual([[3000, 'x', true]]);

    // 6. Android OkHttp wireFallbackCode=1000: echoed 1000 with empty reason maps to 1005
    const wsAndroidEcho = new g.WebSocket('ws://127.0.0.1:8080/');
    const androidEchoEvents: any[] = [];
    wsAndroidEcho.onerror = () => androidEchoEvents.push('error');
    wsAndroidEcho.onclose = (e: any) => androidEchoEvents.push([e.code, e.reason, e.wasClean]);
    emit(7, 'open', '');
    wsAndroidEcho.close();
    emit(7, 'close', undefined, 1000, '', 1000);
    expect(androidEchoEvents).toEqual([[1005, '', true]]);

    // 7. Android OkHttp wireFallbackCode=1000: server replying with a different code (4000) preserves 4000
    const wsAndroidServerCode = new g.WebSocket('ws://127.0.0.1:8080/');
    const androidServerCodeEvents: any[] = [];
    wsAndroidServerCode.onerror = () => androidServerCodeEvents.push('error');
    wsAndroidServerCode.onclose = (e: any) => androidServerCodeEvents.push([e.code, e.reason, e.wasClean]);
    emit(8, 'open', '');
    wsAndroidServerCode.close();
    emit(8, 'close', undefined, 4000, 'server', 1000);
    expect(androidServerCodeEvents).toEqual([[4000, 'server', true]]);

    // 8. Android OkHttp wireFallbackCode=1000: server replying 1000 with non-empty reason preserves 1000
    const wsAndroidServerReason = new g.WebSocket('ws://127.0.0.1:8080/');
    const androidServerReasonEvents: any[] = [];
    wsAndroidServerReason.onerror = () => androidServerReasonEvents.push('error');
    wsAndroidServerReason.onclose = (e: any) => androidServerReasonEvents.push([e.code, e.reason, e.wasClean]);
    emit(9, 'open', '');
    wsAndroidServerReason.close();
    emit(9, 'close', undefined, 1000, 'bye', 1000);
    expect(androidServerReasonEvents).toEqual([[1000, 'bye', true]]);

    // 9. Explicit close(1000) keeps 1000 even if wireFallbackCode is passed
    const wsExplicit1000 = new g.WebSocket('ws://127.0.0.1:8080/');
    const explicit1000Events: any[] = [];
    wsExplicit1000.onerror = () => explicit1000Events.push('error');
    wsExplicit1000.onclose = (e: any) => explicit1000Events.push([e.code, e.reason, e.wasClean]);
    emit(10, 'open', '');
    wsExplicit1000.close(1000);
    emit(10, 'close', undefined, 1000, '', 1000);
    expect(explicit1000Events).toEqual([[1000, '', true]]);

    // 10. Server drops TCP without answering close(): emits error + CloseEvent(1006, '', false)
    const wsDropped = new g.WebSocket('ws://127.0.0.1:8080/');
    const droppedEvents: any[] = [];
    wsDropped.onerror = () => droppedEvents.push('error');
    wsDropped.onclose = (e: any) => droppedEvents.push([e.code, e.reason, e.wasClean]);
    emit(11, 'open', '');
    wsDropped.close();
    emit(11, 'error');
    expect(droppedEvents).toEqual(['error', [1006, '', false]]);
  });

  test('unclean error close emits CloseEvent with code 1006 and wasClean false', () => {
    const { g, emit } = host({ useBakeUrl: true });
    const ws = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(1, 'open', '');
    let closeEv: any = null;
    let errorEv: any = null;
    ws.onerror = (e: any) => {
      errorEv = e;
    };
    ws.onclose = (e: any) => {
      closeEv = e;
    };
    emit(1, 'error');
    expect(errorEv instanceof g.Event).toBe(true);
    expect(errorEv.isTrusted).toBe(true);
    expect(closeEv.code).toBe(1006);
    expect(closeEv.wasClean).toBe(false);
  });

  test('WebIDL conversions: BigInt close code, send(Symbol) while CONNECTING, lone surrogate reason, single iterator read, OWS protocol trim', () => {
    const { g, calls, emit } = host({ useBakeUrl: true });

    // Single [Symbol.iterator] read on protocols
    let iterGets = 0;
    const protocols = {
      get [Symbol.iterator]() {
        iterGets++;
        return function* () {
          yield 'chat';
        };
      },
    };
    const ws = new g.WebSocket('ws://127.0.0.1:8080/', protocols);
    expect(iterGets).toBe(1);

    // send(Symbol()) throws TypeError even while CONNECTING (WebIDL conversion before InvalidStateError)
    expect(() => ws.send(Symbol('s'))).toThrow(TypeError);
    expect(() =>
      ws.send({
        toString() {
          throw new RangeError('custom-to-string');
        },
      }),
    ).toThrow(RangeError);

    // BigInt close code throws TypeError (unary + rejects BigInt)
    expect(() => ws.close(1000n)).toThrow(TypeError);

    // OWS (' ' and '\t') trimmed on negotiated protocol header
    emit(1, 'open', ' \tchat\t ');
    expect(ws.readyState).toBe(g.WebSocket.OPEN);
    expect(ws.protocol).toBe('chat');

    // Lone surrogate in close reason replaced with U+FFFD before byte-length check and transport call
    ws.close(3000, 'a\uD800b');
    expect(calls.at(-1)).toEqual(['WebSocket', 'close', [1, 3000, 'a\uFFFDb']]);
  });

  test('uses target global DOMException constructor for SyntaxError, InvalidAccessError, and InvalidStateError', () => {
    const { g } = host({ useBakeUrl: true });
    class CustomDOMException extends Error {
      constructor(message: string, name: string) {
        super(message);
        this.name = name;
      }
    }
    g.DOMException = CustomDOMException;

    assert.throws(
      () => new g.WebSocket('ftp://bad'),
      (e: any) => e instanceof CustomDOMException && e.name === 'SyntaxError',
    );
    const ws = new g.WebSocket('ws://127.0.0.1:8080/');
    assert.throws(
      () => ws.send('early'),
      (e: any) => e instanceof CustomDOMException && e.name === 'InvalidStateError',
    );
    assert.throws(
      () => ws.close(1006),
      (e: any) => e instanceof CustomDOMException && e.name === 'InvalidAccessError',
    );
  });
});
