export interface SuiteResult {
  id: string;
  label: string;
  status: 'idle' | 'pass' | 'fail';
  detail: string;
}

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function runSuite(id: string, label: string, fn: () => string): SuiteResult {
  try {
    const detail = fn();
    return { id, label, status: 'pass', detail };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { id, label, status: 'fail', detail: msg };
  }
}

export function runSyncSuites(): SuiteResult[] {
  return [
    runSuite('events', 'Events & DOMException', () => {
      assert(DOMException.INDEX_SIZE_ERR === 1 && DOMException.DATA_CLONE_ERR === 25, 'DOMException constants');
      assert(new DOMException('bad', 'DataCloneError').code === 25, 'DOMException code');
      assert(new DOMException('bad', 'DOMStringSizeError').code === 0, 'DOMStringSizeError code 0');

      const target = new EventTarget();
      const seen: string[] = [];
      const ac = new AbortController();
      target.addEventListener(
        'ping',
        (ev) => {
          const ce = ev as CustomEvent<{ v: number }>;
          seen.push(`fn:${ce.detail.v}`);
          ce.preventDefault();
          let reentryErr: unknown = null;
          try {
            target.dispatchEvent(ev);
          } catch (e) {
            reentryErr = e;
          }
          assert(
            reentryErr instanceof DOMException && reentryErr.name === 'InvalidStateError',
            're-entrant dispatchEvent throws DOMException',
          );
        },
        { signal: ac.signal },
      );
      target.addEventListener(
        'ping',
        {
          handleEvent(ev) {
            seen.push(`obj:${ev.type}`);
          },
        },
        { once: true },
      );
      const ev1 = new CustomEvent('ping', { detail: { v: 7 }, cancelable: true });
      const notCancelled = target.dispatchEvent(ev1);
      assert(notCancelled === false && ev1.defaultPrevented === true, 'preventDefault');
      ac.abort();
      target.dispatchEvent(new CustomEvent('ping', { detail: { v: 9 } }));
      assert(seen.join(',') === 'fn:7,obj:ping', `unexpected events: ${seen.join(',')}`);
      return '25 codes, Event/CustomEvent/EventTarget ok';
    }),

    runSuite('abort', 'AbortController & AbortSignal', () => {
      const c1 = new AbortController();
      const c2 = new AbortController();
      assert(c1.signal instanceof EventTarget, 'AbortSignal extends EventTarget');
      const combined = AbortSignal.any([c1.signal, c2.signal]);
      let fired = 0;
      combined.addEventListener('abort', () => {
        fired++;
      });
      c2.abort('cancelled-by-c2');
      assert(combined.aborted && combined.reason === 'cancelled-by-c2' && fired === 1, 'AbortSignal.any');
      const pre = AbortSignal.abort('preset');
      let threw = '';
      try {
        pre.throwIfAborted();
      } catch (e) {
        threw = String(e);
      }
      assert(threw === 'preset', 'throwIfAborted');
      return 'EventTarget inheritance, any(), abort() ok';
    }),

    runSuite('fetch-files', 'Headers, Request, Response, Blob, File, FormData', () => {
      const h = new Headers([
        ['Set-Cookie', 'a=1'],
        ['Set-Cookie', 'b=2'],
        ['X-Custom', '  trimmed  '],
      ]);
      assert(h.get('x-custom') === 'trimmed', 'header trim');
      assert(h.getSetCookie().length === 2, 'getSetCookie');

      const redir = Response.redirect('https://example.com/next', 307);
      assert(redir.status === 307 && redir.headers.get('location') === 'https://example.com/next', 'Response.redirect');
      let immutThrew = false;
      try {
        redir.headers.set('x-test', '1');
      } catch (e) {
        immutThrew = e instanceof TypeError;
      }
      assert(immutThrew, 'immutable headers');

      const jsonRes = Response.json({ ok: true }, { status: 201 });
      assert(jsonRes.status === 201 && jsonRes.ok, 'Response.json');
      const req = new Request('https://example.com/api', { method: 'post', body: 'hi' });
      assert(req.method === 'POST', 'Request method normalize');

      const blob = new Blob(['hello', ' ', 'world'], { type: 'TEXT/PLAIN' });
      assert(blob.size === 11 && blob.type === 'text/plain', 'Blob');
      const sliced = blob.slice(-5);
      assert(sliced.size === 5, 'Blob.slice');
      const file = new File(['abc'], 'note.txt', { lastModified: 1700000000000 });
      assert(file instanceof Blob && file.name === 'note.txt' && file.webkitRelativePath === '', 'File');

      const fd = new FormData();
      fd.append('k', '1');
      fd.append('k', '2');
      fd.set('k', '3');
      fd.append('f', file);
      assert(fd.getAll('k').length === 1 && fd.get('k') === '3', 'FormData.set');
      assert(fd.get('f') instanceof File, 'FormData File entry');
      return 'Headers, Request, Response, Blob, File, FormData ok';
    }),

    runSuite('url-crypto', 'URL, URLSearchParams & Crypto', () => {
      const u = new URL('https://example.com:8080/a?x=1&y=2#top');
      u.pathname = '//foo';
      u.search = '?z=9';
      assert(
        u.pathname === '//foo' && u.href === 'https://example.com:8080//foo?z=9#top' && u.searchParams.get('z') === '9',
        `URL setter: ${u.href}`,
      );
      u.search = '';
      assert(
        u.search === '' && u.searchParams.size === 0 && u.href === 'https://example.com:8080//foo#top',
        'URL clear search',
      );
      assert(URL.canParse('https://example.com/') && !URL.canParse('not a url'), 'URL.canParse');
      const parsed = URL.parse('https://example.com/p');
      assert(parsed !== null && parsed.pathname === '/p', 'URL.parse');

      const sp = new URLSearchParams('b=2&a=1&a=3');
      sp.delete('a', '1');
      sp.sort();
      assert(sp.toString() === 'a=3&b=2' && sp.has('a', '3') && !sp.has('a', '1'), 'URLSearchParams 2-arg');
      assert(new URLSearchParams('??a=1').has('?a'), 'URLSearchParams preserves second ?');
      assert(new FileReader() instanceof EventTarget, 'FileReader extends EventTarget');
      assert(WebSocket.prototype instanceof EventTarget, 'WebSocket extends EventTarget');

      const bytes = crypto.getRandomValues(new Uint8Array(16));
      assert(bytes.length === 16, 'getRandomValues');
      const uuid = crypto.randomUUID();
      assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid), 'randomUUID');

      let spoofErr = '';
      try {
        const f32 = new Float32Array(2);
        Object.defineProperty(f32, Symbol.toStringTag, { value: 'Uint8Array' });
        crypto.getRandomValues(f32 as unknown as Uint8Array);
      } catch (e) {
        spoofErr = (e as Error).name;
      }
      assert(spoofErr === 'TypeMismatchError', `anti-spoof got ${spoofErr}`);
      return 'URL setters, 2-arg SearchParams, Crypto anti-spoof ok';
    }),

    runSuite('runtime', 'structuredClone, Console, Performance, Float16Array', () => {
      assert(typeof Float16Array === 'function', 'Float16Array');
      const f16 = new Float16Array([1.5, 2.5]);
      assert(f16[0] === 1.5 && f16[1] === 2.5, 'Float16Array values');

      const cyclic: { n: number; self?: unknown; arr: number[] } = { n: 42, arr: new Array(4) };
      cyclic.arr[2] = 9;
      cyclic.self = cyclic;
      const cloned = structuredClone(cyclic);
      assert(cloned !== cyclic && cloned.self === cloned && cloned.n === 42, 'structuredClone cyclic');
      assert(cloned.arr.length === 4 && !(0 in cloned.arr) && cloned.arr[2] === 9, 'structuredClone sparse');
      assert(structuredClone('\uD800') === '\uD800', 'structuredClone lone surrogate');
      const clonedBlob = structuredClone(new Blob(['hi'], { type: 'text/plain' }));
      assert(
        clonedBlob instanceof Blob && clonedBlob.size === 2 && clonedBlob.type === 'text/plain',
        'structuredClone Blob',
      );

      let cloneErr = '';
      try {
        structuredClone(new WeakMap());
      } catch (e) {
        cloneErr = e instanceof DOMException ? e.name : `not-domex:${(e as Error).name}`;
      }
      assert(cloneErr === 'DataCloneError', `WeakMap got ${cloneErr}`);

      const consoleMethods = [
        'log',
        'debug',
        'info',
        'warn',
        'error',
        'assert',
        'count',
        'countReset',
        'group',
        'groupCollapsed',
        'groupEnd',
        'table',
        'time',
        'timeEnd',
        'timeLog',
        'trace',
        'dir',
        'clear',
      ] as const;
      for (const m of consoleMethods) {
        assert(typeof console[m] === 'function', `console.${m}`);
      }
      console.debug('web-standards debug check');
      console.count('ws-check');
      console.countReset('ws-check');

      assert(performance instanceof EventTarget, 'performance extends EventTarget');
      assert(!Object.keys(performance).includes('_listeners'), 'performance has no _listeners leak');
      assert(typeof performance.timeOrigin === 'number' && performance.timeOrigin > 0, 'timeOrigin');
      performance.clearMarks();
      performance.clearMeasures();
      performance.mark('ws-start', { detail: { step: 1 } });
      performance.mark('ws-end', { detail: { step: 2 } });
      const measure = performance.measure('ws-span', 'ws-start', 'ws-end');
      assert(measure instanceof PerformanceMeasure && measure.name === 'ws-span', 'PerformanceMeasure');
      assert(performance.getEntriesByType('mark').length >= 2, 'getEntriesByType');
      performance.clearMarks();
      performance.clearMeasures();
      return 'Float16Array, structuredClone, 18 console methods, User Timing ok';
    }),
  ];
}

export async function runAsyncSuite(): Promise<SuiteResult> {
  try {
    // 1. Response UTF-8 BOM stripping & FormData roundtrip
    const bomRes = new Response('\uFEFF{"bom":true}');
    const bomJson = await bomRes.json();
    assert(bomJson.bom === true, 'UTF-8 BOM json()');

    const fd = new FormData();
    fd.append('greeting', 'hello');
    const fdRes = new Response(fd);
    const parsedFd = await fdRes.formData();
    assert(parsedFd.get('greeting') === 'hello', 'Response.formData()');

    // 2. FileReader readAsText + readAsDataURL
    const textRead = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error ?? new Error('FileReader error'));
      fr.readAsText(new Blob(['\uFEFFbake-native'], { type: 'text/plain' }));
    });
    assert(textRead === 'bake-native', `FileReader text: ${textRead}`);

    // 3. AbortSignal.timeout
    const timedOut = await new Promise<string>((resolve) => {
      const sig = AbortSignal.timeout(15);
      sig.addEventListener('abort', () => {
        resolve((sig.reason as Error)?.name ?? 'unknown');
      });
    });
    assert(timedOut === 'TimeoutError', `AbortSignal.timeout: ${timedOut}`);

    // 4. PerformanceObserver
    const observed = await new Promise<string>((resolve) => {
      const obs = new PerformanceObserver((list) => {
        const names = list.getEntries().map((e) => e.name);
        obs.disconnect();
        resolve(names.join(','));
      });
      obs.observe({ entryTypes: ['mark'] });
      performance.mark('ws-observed-mark');
    });
    assert(observed.includes('ws-observed-mark'), `PerformanceObserver: ${observed}`);

    // 5. requestIdleCallback (use globalThis feature check because Safari/WebKit lacks it on web)
    let idleOk = 'skipped-no-ric';
    if (typeof requestIdleCallback === 'function') {
      const remaining = await new Promise<number>((resolve) => {
        requestIdleCallback(
          (deadline) => {
            resolve(deadline.timeRemaining());
          },
          { timeout: 50 },
        );
      });
      assert(typeof remaining === 'number' && remaining >= 0 && remaining <= 50, `IdleDeadline: ${remaining}`);
      idleOk = 'idleCallback ok';
    }

    return {
      id: 'async',
      label: 'Async Suite (BOM, FormData, FileReader, Timeout, Observer, Idle)',
      status: 'pass',
      detail: `BOM/FormData/FileReader/Timeout/Observer/${idleOk}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      id: 'async',
      label: 'Async Suite (BOM, FormData, FileReader, Timeout, Observer, Idle)',
      status: 'fail',
      detail: msg,
    };
  }
}
