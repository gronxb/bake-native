// Signal Engine fetch() upgrade: standard Headers, AbortSignal, Request input,
// and real-time streaming response.body (ReadableStream / getReader / asyncIterator)
// backed by the host's native.HttpStream module across iOS, Android, macOS and Windows.
//
// Zero third-party shims, zero C ABI changes: uses the existing `__bn.fetchStart`,
// `__bn.invokeModule('HttpStream', ...)`, and `__bnHostListeners` channels.

import { redirectError, redirectRefusal } from './fetch-redirect.js';
import { createFetchedResponse, installWebFetch, readRequestBody, stripUrlFragment } from './web-fetch.js';

function headersToRecord(headers) {
  const out = Object.create(null);
  if (!headers) return out;
  headers.forEach((v, k) => {
    out[k] = k in out ? `${out[k]}, ${v}` : v;
  });
  return out;
}

function makeAbortError(g, signal) {
  if (signal && signal.reason !== undefined) return signal.reason;
  if (typeof g.DOMException === 'function') {
    return new g.DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function createReadableStream(onCancel) {
  const queue = [];
  const waiters = [];
  let closed = false;
  let errored = false;
  let errorVal = null;
  let locked = false;
  let cancelled = false;
  let disturbed = false;

  function enqueue(chunk) {
    if (closed || errored || cancelled) return;
    if (waiters.length > 0) {
      const w = waiters.shift();
      w.resolve({ value: chunk, done: false });
    } else {
      queue.push(chunk);
    }
  }

  function close() {
    if (closed || errored) return;
    closed = true;
    while (waiters.length > 0) {
      const w = waiters.shift();
      w.resolve({ value: undefined, done: true });
    }
  }

  function fail(err) {
    if (closed || errored) return;
    queue.length = 0;
    errored = true;
    errorVal = err;
    while (waiters.length > 0) {
      const w = waiters.shift();
      w.reject(err);
    }
  }

  function readNext() {
    disturbed = true;
    if (queue.length > 0) {
      return Promise.resolve({ value: queue.shift(), done: false });
    }
    if (errored) return Promise.reject(errorVal);
    if (closed || cancelled) return Promise.resolve({ value: undefined, done: true });
    return new Promise((resolve, reject) => {
      waiters.push({ resolve, reject });
    });
  }

  function cancelStream(reason) {
    disturbed = true;
    if (errored) return Promise.reject(errorVal);
    if (cancelled) return Promise.resolve();
    cancelled = true;
    queue.length = 0;
    while (waiters.length > 0) {
      const w = waiters.shift();
      w.resolve({ value: undefined, done: true });
    }
    try {
      if (!closed && onCancel) onCancel(reason);
    } catch {}
    return Promise.resolve();
  }

  const stream = {
    get locked() {
      return locked;
    },
    cancel(reason) {
      if (locked) return Promise.reject(new TypeError('ReadableStream is locked to a reader'));
      return cancelStream(reason);
    },
    getReader() {
      if (locked) throw new TypeError('ReadableStream is locked to a reader');
      locked = true;
      let active = true;
      return {
        read() {
          if (!active) return Promise.reject(new TypeError('Reader has been released'));
          return readNext();
        },
        cancel(reason) {
          if (!active) return Promise.reject(new TypeError('Reader has been released'));
          return cancelStream(reason);
        },
        releaseLock() {
          if (!active) return;
          active = false;
          locked = false;
          while (waiters.length) waiters.shift().reject(new TypeError('Reader has been released'));
        },
      };
    },
    [Symbol.asyncIterator]() {
      const reader = stream.getReader();
      return {
        next() {
          return reader.read().then((res) => {
            if (res.done) reader.releaseLock();
            return res;
          });
        },
        return() {
          return reader.cancel().then(() => {
            reader.releaseLock();
            return { value: undefined, done: true };
          });
        },
      };
    },
  };

  async function readAllBytes() {
    if (disturbed) throw new TypeError('Body has already been read');
    const reader = stream.getReader();
    const chunks = [];
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return concatChunks(chunks);
  }

  const ctrl = {
    stream,
    enqueue,
    close,
    fail,
    readAllBytes,
    tee() {
      return teeStreamCtrl(ctrl);
    },
    get disturbed() {
      return disturbed;
    },
  };
  return ctrl;
}

// Splits one body stream into two independent branches, as ReadableStream.tee() does.
function teeStreamCtrl(src) {
  const left = createReadableStream();
  const right = createReadableStream();
  const reader = src.stream.getReader();
  const pump = () =>
    reader.read().then(
      ({ value, done }) => {
        if (done) {
          reader.releaseLock();
          left.close();
          right.close();
          return;
        }
        left.enqueue(value);
        right.enqueue(value.slice());
        return pump();
      },
      (err) => {
        left.fail(err);
        right.fail(err);
      },
    );
  pump();
  return [left, right];
}

function concatChunks(chunks) {
  let total = 0;
  for (let i = 0; i < chunks.length; i++) total += chunks[i].byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

function addBnListener(g, name, fn) {
  const map = (g.__bnHostListeners ??= Object.create(null));
  const list = map[name] || [];
  map[name] = [...list, fn];
}

function removeBnListener(g, name, fn) {
  const map = g.__bnHostListeners;
  if (!map || !Array.isArray(map[name])) return;
  map[name] = map[name].filter((f) => f !== fn);
}

export function installSignalFetch(g) {
  const bn = g.__bn;
  if (!bn || typeof bn.fetchStart !== 'function') return;

  if (typeof g.Request !== 'function' || typeof g.Response !== 'function' || typeof g.Headers !== 'function') {
    installWebFetch(g, null);
  }

  // Binary zero-JSON stream chunk registry: C++ JSI `dispatchStreamChunk` allocates a Uint8Array
  // directly from native bytes and calls `g.__bnStreamChunk(streamId, uint8Array)`.
  const binaryStreamHandlers = new Map();
  let openingEvents = null;
  g.__bnStreamChunk = function onBnStreamChunk(id, bytes) {
    const sid = Number(id);
    const handler = binaryStreamHandlers.get(sid);
    if (handler) {
      handler(bytes);
      return;
    }
    if (openingEvents) {
      // A synchronous bridge can deliver the head, bytes and end before returning its id.
      openingEvents.push(['chunk', { id: sid, chunk: bytes }]);
      return;
    }
    const listeners = g.__bnHostListeners && g.__bnHostListeners['HttpStream.chunk'];
    if (Array.isArray(listeners) && listeners.length > 0) {
      const ev = { id: sid, chunk: decodeUtf8(bytes) };
      for (const fn of [...listeners]) {
        try {
          fn(ev);
        } catch {}
      }
    }
  };

  const encoder = typeof g.TextEncoder === 'function' ? new g.TextEncoder() : null;
  const decoder = typeof g.TextDecoder === 'function' ? new g.TextDecoder() : null;

  const encodeUtf8 = (str) => {
    if (encoder) return encoder.encode(str);
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  };
  const decodeUtf8 = (bytes) => {
    if (decoder) return decoder.decode(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  };

  function makeResponse(meta, body) {
    return createFetchedResponse(g, meta, body);
  }

  function bufferedFetch(url, method, headersObj, body, signal) {
    if (typeof body !== 'string') {
      return Promise.reject(new TypeError('Binary request bodies require native HttpStream'));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        reject(makeAbortError(g, signal));
      };
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      bn.fetchStart(url, method, headersObj, body).then(
        (res) => {
          if (signal && typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onAbort);
          }
          if (settled) return;
          settled = true;
          const bodyBytes = typeof res?.body === 'string' ? encodeUtf8(res.body) : new Uint8Array(res?.body ?? 0);
          const ctrl = createReadableStream();
          if (bodyBytes.byteLength > 0) ctrl.enqueue(bodyBytes);
          ctrl.close();
          resolve(
            makeResponse(
              {
                status: res?.status ?? 0,
                statusText: typeof res?.statusText === 'string' ? res.statusText : '',
                headers: res?.headers ?? {},
                url: stripUrlFragment(typeof res?.url === 'string' && res.url ? res.url : url),
                redirected: Boolean(res?.redirected),
                method,
              },
              ctrl,
            ),
          );
        },
        (err) => {
          if (signal && typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onAbort);
          }
          if (settled) return;
          settled = true;
          reject(err instanceof Error ? err : new TypeError(String(err || 'Failed to fetch')));
        },
      );
    });
  }

  function streamFetch(url, method, headersObj, body, signal, stream, credentials, redirect) {
    return new Promise((resolve, reject) => {
      let streamId = null;
      let opened = false;
      let finished = false;
      const pendingEvents = [];

      const abortHost = () => {
        if (streamId == null) return;
        const sid = streamId;
        try {
          bn.invokeModule('HttpStream', 'abort', [sid]);
        } catch {}
      };

      const ctrl = createReadableStream(() => {
        if (!finished) {
          finished = true;
          cleanup();
          abortHost();
        }
      });

      function cleanup() {
        if (streamId != null) {
          binaryStreamHandlers.delete(Number(streamId));
        }
        removeBnListener(g, 'HttpStream.open', onOpen);
        removeBnListener(g, 'HttpStream.chunk', onChunk);
        removeBnListener(g, 'HttpStream.done', onDone);
        removeBnListener(g, 'HttpStream.error', onError);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
      }

      function onAbort() {
        if (finished) return;
        finished = true;
        const err = makeAbortError(g, signal);
        cleanup();
        abortHost();
        if (!opened) reject(err);
        else ctrl.fail(err);
      }

      function handleOpen(ev) {
        if (finished || opened) return;
        const redirected = redirectError(redirect, Number(ev?.status));
        if (redirected) {
          finished = true;
          cleanup();
          abortHost();
          reject(redirected);
          return;
        }
        opened = true;
        if (ev?.prefetched === true) {
          const stats = (g.__bakePrefetchStats ??= { claimed: 0 });
          stats.claimed = (Number(stats.claimed) || 0) + 1;
        }
        resolve(
          makeResponse(
            {
              status: ev?.status ?? 200,
              statusText: typeof ev?.statusText === 'string' ? ev.statusText : '',
              headers: ev?.headers ?? {},
              url: typeof ev?.url === 'string' && ev.url ? ev.url : url,
              redirected: Boolean(ev?.redirected),
              method,
            },
            ctrl,
          ),
        );
      }

      function handleBinaryChunk(bytes) {
        if (finished) return;
        if (!opened) handleOpen({ status: 200, headers: {} });
        if (bytes && bytes.byteLength > 0) {
          ctrl.enqueue(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        }
      }

      function handleChunk(ev) {
        if (finished) return;
        if (!opened) handleOpen({ status: 200, headers: {} });
        if (ev.chunk instanceof Uint8Array) return handleBinaryChunk(ev.chunk);
        const text = typeof ev?.chunk === 'string' ? ev.chunk : '';
        if (text.length > 0) ctrl.enqueue(encodeUtf8(text));
      }

      function handleDone(ev) {
        if (finished) return;
        if (ev?.aborted) {
          handleError({ aborted: true, error: 'The operation was aborted.' });
          return;
        }
        if (!opened) handleOpen({ status: 200, headers: {} });
        finished = true;
        cleanup();
        ctrl.close();
      }

      function handleError(ev) {
        if (finished) return;
        finished = true;
        cleanup();
        const err = ev?.aborted
          ? makeAbortError(g, signal)
          : new TypeError(ev?.error ? String(ev.error) : 'Failed to fetch');
        if (!opened) reject(err);
        else ctrl.fail(err);
      }

      function dispatch(kind, ev) {
        if (!ev || typeof ev !== 'object') return;
        if (streamId == null) {
          pendingEvents.push([kind, ev]);
          return;
        }
        if (Number(ev.id) !== Number(streamId)) return;
        if (kind === 'open') handleOpen(ev);
        else if (kind === 'chunk') handleChunk(ev);
        else if (kind === 'done') handleDone(ev);
        else if (kind === 'error') handleError(ev);
      }

      const onOpen = (ev) => dispatch('open', ev);
      const onChunk = (ev) => dispatch('chunk', ev);
      const onDone = (ev) => dispatch('done', ev);
      const onError = (ev) => dispatch('error', ev);

      addBnListener(g, 'HttpStream.open', onOpen);
      addBnListener(g, 'HttpStream.chunk', onChunk);
      addBnListener(g, 'HttpStream.done', onDone);
      addBnListener(g, 'HttpStream.error', onError);
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      // The buffered transport cannot carry `redirect`, so it would follow.
      const useBuffered = () =>
        redirect === 'follow'
          ? bufferedFetch(url, method, headersObj, body, signal)
          : Promise.reject(new TypeError("Failed to fetch: redirect: 'error' requires native HttpStream"));

      let rawId;
      const previousEvents = openingEvents;
      openingEvents = pendingEvents;
      try {
        rawId = bn.invokeModule('HttpStream', 'open', [
          url,
          {
            method,
            headers: headersObj,
            body,
            binary: true,
            stream,
            ...(credentials !== 'same-origin' ? { credentials } : {}),
            ...(redirect !== 'follow' ? { redirect } : {}),
          },
        ]);
      } catch (e) {
        cleanup();
        const msg = String(e?.message || e || '');
        if (/unknown .*module|HttpStream/i.test(msg)) {
          useBuffered().then(resolve, reject);
          return;
        }
        reject(e instanceof Error ? e : new TypeError(msg));
        return;
      } finally {
        openingEvents = previousEvents;
      }

      const parsedId = Number(rawId);
      if (!Number.isFinite(parsedId) || parsedId <= 0) {
        cleanup();
        useBuffered().then(resolve, reject);
        return;
      }
      streamId = parsedId;
      binaryStreamHandlers.set(parsedId, handleBinaryChunk);
      for (let i = 0; i < pendingEvents.length; i++) {
        dispatch(pendingEvents[i][0], pendingEvents[i][1]);
      }
      pendingEvents.length = 0;
    });
  }

  g.fetch = function signalFetch(input, init) {
    if (typeof g.__bakeRecordPrefetchProbe === 'function') {
      let req = null;
      let body = '';
      let unsupportedReason = null;
      let headersObj = Object.create(null);
      try {
        // Web probes have a page origin. The native Request constructor requires an absolute URL.
        const url =
          g.__bnPlatform === 'web' && typeof input === 'string' && g.location
            ? new g.URL(input, g.location.href).href
            : input;
        req = new g.Request(url, init);
        headersObj = headersToRecord(req.headers);
        if (req.redirect === 'manual' || req.redirect === 'error') {
          unsupportedReason = `redirect: '${req.redirect}'`;
        }
        body = readRequestBody(req);
      } catch (error) {
        unsupportedReason = String(error?.message || error || 'unsupported request body');
      }
      const isStringBody = typeof body === 'string';
      const hasNonStringBody = !isStringBody && body != null && (body.byteLength ?? 0) > 0;
      const bodyStr = isStringBody && body.length > 0 ? body : null;
      const hasBody = bodyStr !== null || hasNonStringBody;
      if (hasNonStringBody && !unsupportedReason) {
        unsupportedReason = 'binary or multipart request body';
      }
      const fallbackUrl =
        input && typeof input === 'object' && typeof input.url === 'string'
          ? input.url
          : input instanceof g.URL
            ? input.href
            : String(input);
      g.__bakeRecordPrefetchProbe({
        method: req ? req.method : String(init?.method || 'GET').toUpperCase(),
        url: req ? req.url : fallbackUrl,
        ...(g.__bnPlatform === 'web' && typeof input === 'string' ? { inputUrl: input } : {}),
        headers: headersObj,
        body: bodyStr,
        credentials: req ? req.credentials : String(init?.credentials || 'same-origin'),
        hasBody,
        hasNonStringBody,
        unsupportedReason,
        stack: String(new Error().stack ?? ''),
      });
      return new Promise(() => {});
    }

    let req;
    try {
      req = new g.Request(input, init);
    } catch (error) {
      return Promise.reject(error);
    }

    const signal = req.signal;
    if (signal && signal.aborted) {
      return Promise.reject(makeAbortError(g, signal));
    }

    const url = req.url;
    const method = req.method;
    const headersObj = headersToRecord(req.headers);
    const credentials = req.credentials;
    const redirect = req.redirect;
    const refusal = redirectRefusal(redirect, bn);
    if (refusal) return Promise.reject(refusal);

    let body;
    try {
      body = readRequestBody(req);
    } catch (error) {
      return Promise.reject(error);
    }

    const wantsStream =
      Boolean(init && init.stream === true) ||
      (typeof headersObj['accept'] === 'string' && headersObj['accept'].toLowerCase().includes('text/event-stream'));

    // Even a plain GET can return arbitrary bytes. fetchStart's C string ABI is text-only.
    if (typeof bn.invokeModule === 'function') {
      return streamFetch(url, method, headersObj, body, signal, wantsStream, credentials, redirect);
    }
    return bufferedFetch(url, method, headersObj, body, signal);
  };
}
