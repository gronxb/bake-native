import { describe, expect, it } from 'vitest';
import {
  buildTemplateFromSpans,
  diffSlotInString,
  pickProbeValues,
  renderPrefetchTemplate,
  validatePrefetchCapture,
  type SlotDescriptor,
} from './build-prefetch-template.ts';
import { probeScreenPrefetches } from './build-prefetch.ts';

describe('build-prefetch-template (pure differential logic)', () => {
  it('matches raw and encodeURIComponent substitutions across multiple slots', () => {
    const idSlot: SlotDescriptor = { kind: 'param', key: 'id', source: 'param', defaultValue: '78' };
    const qSlot: SlotDescriptor = { kind: 'search', key: 'q', source: 'search', defaultValue: '' };
    const pId = pickProbeValues(idSlot, 0);
    const pQ = pickProbeValues(qSlot, 1);

    const base = `https://api.example.com/items/${pId.a}?q=${encodeURIComponent(pQ.a)}`;
    const dId = diffSlotInString(
      base,
      pId.a,
      `https://api.example.com/items/${pId.v1}?q=${encodeURIComponent(pQ.a)}`,
      pId.v1,
      `https://api.example.com/items/${pId.v2}?q=${encodeURIComponent(pQ.a)}`,
      pId.v2,
      { sEnc: undefined, vEnc: pId.vEnc, isUrl: true },
    );
    expect(dId.status).toBe('matched');
    if (dId.status !== 'matched') return;
    // Validator rejected vEnc -> safe default 'enc' in path
    expect(dId.spans[0].encode).toBe('enc');

    const dQ = diffSlotInString(
      base,
      pQ.a,
      `https://api.example.com/items/${pId.a}?q=${encodeURIComponent(pQ.v1)}`,
      pQ.v1,
      `https://api.example.com/items/${pId.a}?q=${encodeURIComponent(pQ.v2)}`,
      pQ.v2,
      {
        sEnc: `https://api.example.com/items/${pId.a}?q=${encodeURIComponent(pQ.vEnc!)}`,
        vEnc: pQ.vEnc,
        isUrl: true,
      },
    );
    expect(dQ.status).toBe('matched');
    if (dQ.status !== 'matched') return;
    expect(dQ.spans[0].encode).toBe('enc');

    const tpl = buildTemplateFromSpans(base, [
      { ...dId.spans[0], slot: idSlot },
      { ...dQ.spans[0], slot: qSlot },
    ]);
    expect(tpl).toBe('https://api.example.com/items/${enc:param:id=78}?q=${enc:search:q}');
    expect(renderPrefetchTemplate(tpl!, { 'param:id': '99', 'search:q': 'a/b c' }, true)).toBe(
      'https://api.example.com/items/99?q=a%2Fb%20c',
    );
  });

  it('rejects transformed values, DELETE, cleartext non-loopback http, pre-scheme dynamic-origin + storage, and userinfo', () => {
    const diff = diffSlotInString(
      'https://api.example.com/items/bake',
      'bakeProbeA1',
      'https://api.example.com/items/bake',
      'bakeProbeV1_1',
      'https://api.example.com/items/diff',
      'bakeProbeV2_1',
      { isUrl: true },
    );
    expect(diff.status).toBe('transformed');

    expect(
      validatePrefetchCapture(
        {
          method: 'DELETE',
          url: 'https://api.example.com/a',
          headers: {},
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        'https://api.example.com/a',
        {},
        [],
      )?.id,
    ).toBe('first-screen-fetch-method');

    // POST with deterministic JSON body is allowed; POST with binary body fails closed
    expect(
      validatePrefetchCapture(
        {
          method: 'POST',
          url: 'https://api.example.com/graphql',
          headers: { 'content-type': 'application/json' },
          body: '{"query":"{feed}"}',
          credentials: 'same-origin',
          hasBody: true,
          stack: '',
        },
        'https://api.example.com/graphql',
        { 'content-type': 'application/json' },
        [],
        { templateBody: '{"query":"{feed}"}' },
      ),
    ).toBeNull();

    expect(
      validatePrefetchCapture(
        {
          method: 'POST',
          url: 'https://api.example.com/upload',
          headers: {},
          body: null,
          credentials: 'same-origin',
          hasBody: true,
          hasNonStringBody: true,
          stack: '',
        },
        'https://api.example.com/upload',
        {},
        [],
      )?.id,
    ).toBe('first-screen-fetch-body');

    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'http://api.example.com/a',
          headers: {},
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        'http://api.example.com/a',
        {},
        [],
      )?.id,
    ).toBe('first-screen-fetch-url');

    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'http://127.0.0.1:8791/api/threads',
          headers: {},
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        'http://127.0.0.1:8791/api/threads',
        {},
        [],
      ),
    ).toBeNull();

    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'https://bake-probe-a1.invalid/me',
          headers: { authorization: 'Bearer tok' },
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        '${prop:apiBase}/me',
        { authorization: 'Bearer ${storage:token}' },
        ['prop:apiBase', 'storage:token'],
      )?.id,
    ).toBe('first-screen-fetch-auth-origin');

    // Placeholder before `://` with storage token is also rejected as dynamic origin
    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'https://api.example.com/me',
          headers: { authorization: 'Bearer tok' },
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        'http${search:s}://api.example.com/me',
        { authorization: 'Bearer ${storage:token}' },
        ['storage:token'],
      )?.id,
    ).toBe('first-screen-fetch-auth-origin');

    // Storage secret inside POST body on dynamic origin is rejected
    expect(
      validatePrefetchCapture(
        {
          method: 'POST',
          url: 'https://bake-probe-a1.invalid/graphql',
          headers: { 'content-type': 'application/json' },
          body: '{"token":"tok"}',
          credentials: 'same-origin',
          hasBody: true,
          stack: '',
        },
        '${prop:apiBase}/graphql',
        { 'content-type': 'application/json' },
        ['prop:apiBase', 'storage:token'],
        { templateBody: '{"token":"${json:storage:token}"}' },
      )?.id,
    ).toBe('first-screen-fetch-auth-origin');

    // Userinfo in URL is rejected
    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'https://user:pass@api.example.com/feed',
          headers: {},
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        'https://user:pass@api.example.com/feed',
        {},
        [],
      )?.id,
    ).toBe('first-screen-fetch-url');

    // Dynamic origin + dynamic auth header (${prop:token} in Authorization / Auth / X-Api-Key) is blocked fail-closed.
    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'https://alpha1.bake-probe.invalid/me',
          headers: { auth: 'secret' },
          body: null,
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        '${prop:apiBase}/me',
        { auth: '${prop:token}' },
        ['prop:apiBase', 'prop:token'],
      )?.id,
    ).toBe('first-screen-fetch-auth-origin');
  });
});

function makeMiniBundle(bodyCode: string): string {
  return `
    function fetch(url, init = {}) {
      const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
      const rawBody = init.body;
      let body = null;
      let hasNonStringBody = false;
      if (typeof rawBody === 'string') {
        body = rawBody || null;
        if (!('content-type' in headers)) headers['content-type'] = 'text/plain;charset=UTF-8';
      } else if (typeof URLSearchParams === 'function' && rawBody instanceof URLSearchParams) {
        body = rawBody.toString() || null;
        if (!('content-type' in headers)) headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
      } else if (rawBody != null) {
        hasNonStringBody = true;
      }
      globalThis.__bakeRecordPrefetchProbe({
        method: (init.method || 'GET').toUpperCase(),
        url: String(url),
        headers,
        body,
        credentials: init.credentials || 'same-origin',
        hasBody: body !== null || hasNonStringBody,
        hasNonStringBody,
        unsupportedReason: init.redirect === 'manual' ? "redirect: 'manual'" : hasNonStringBody ? 'binary or multipart request body' : null,
        stack: String(new Error().stack || ''),
      });
      return new Promise(() => {});
    }
    const host = { get props() { return globalThis.__bakeInitialProps; } };
    const props = globalThis.__bakeProbeProps;
    const screenParams = globalThis.__bnScreenParams || {};
    ${bodyCode}
  `;
}

describe('probeScreenPrefetches (6-step VM differential probe)', () => {
  it('captures static GET fetch inside immediate macrotask (simulating React useEffect)', async () => {
    const code = makeMiniBundle(`
      setTimeout(() => {
        fetch('https://api.example.com/v1/feed', { headers: { Accept: 'application/json' } });
      }, 0);
    `);
    const res = await probeScreenPrefetches({ code, css: '', target: 'ios' });
    expect(res.errors).toEqual([]);
    expect(res.specs).toEqual([
      {
        method: 'GET',
        url: 'https://api.example.com/v1/feed',
        headers: { accept: 'application/json' },
      },
    ]);
  });

  it('captures jointly-required props + auto-upgrades origin slot + verifies with Run J', async () => {
    const code = makeMiniBundle(`
      setTimeout(() => {
        const apiBase = props.apiBase;
        const userId = props.userId;
        if (!apiBase || !userId) return;
        fetch(apiBase + '/v1/users/' + encodeURIComponent(userId));
      }, 0);
    `);
    const res = await probeScreenPrefetches({
      code,
      css: '',
      target: 'ios',
      rootParamNames: ['apiBase', 'userId'],
    });
    expect(res.errors).toEqual([]);
    expect(res.specs).toEqual([
      {
        method: 'GET',
        url: '${prop:apiBase}/v1/users/${enc:prop:userId}',
        require: ['prop:apiBase', 'prop:userId'],
      },
    ]);
  });

  it('captures NativeModuleRegistry KvStorage and SecureStorage tokens while tolerating internal Date.now() (TanStack Query)', async () => {
    const kvCode = makeMiniBundle(`
      const _updatedAt = Date.now();
      const KvStorage = globalThis.native.KvStorage;
      setTimeout(() => {
        const token = KvStorage.getString('accessToken', { id: 'auth' });
        if (!token) return;
        fetch('https://api.example.com/v1/me', { headers: { Authorization: 'Bearer ' + token } });
      }, 0);
    `);
    const kvRes = await probeScreenPrefetches({ code: kvCode, css: '', target: 'android' });
    expect(kvRes.errors).toEqual([]);
    expect(kvRes.specs).toEqual([
      {
        method: 'GET',
        url: 'https://api.example.com/v1/me',
        headers: { authorization: 'Bearer ${storage:kv:auth/accessToken}' },
        require: ['storage:kv:auth/accessToken'],
      },
    ]);

    const secCode = makeMiniBundle(`
      const SecureStorage = globalThis.native.SecureStorage;
      setTimeout(async () => {
        const token = await SecureStorage.getItem('sessionToken');
        if (!token) return;
        fetch('https://api.example.com/v1/session', { headers: { Authorization: 'Bearer ' + token } });
      }, 0);
    `);
    const secRes = await probeScreenPrefetches({ code: secCode, css: '', target: 'ios' });
    expect(secRes.errors).toEqual([]);
    expect(secRes.specs).toEqual([
      {
        method: 'GET',
        url: 'https://api.example.com/v1/session',
        headers: { authorization: 'Bearer ${storage:secure:sessionToken}' },
        require: ['storage:secure:sessionToken'],
      },
    ]);
  });

  it('captures POST with templated JSON body (${json:...}) and verifies with Run J', async () => {
    const code = makeMiniBundle(`
      setTimeout(() => {
        const apiBase = props.apiBase;
        const topic = props.topic;
        if (!apiBase || !topic) return;
        fetch(apiBase + '/api/query', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'feed', topic }),
        });
      }, 0);
    `);
    const res = await probeScreenPrefetches({
      code,
      css: '',
      target: 'ios',
      rootParamNames: ['apiBase', 'topic'],
    });
    expect(res.errors).toEqual([]);
    expect(res.specs).toEqual([
      {
        method: 'POST',
        url: '${prop:apiBase}/api/query',
        headers: { 'content-type': 'application/json' },
        body: '{"query":"feed","topic":"${json:prop:topic}"}',
        require: ['prop:apiBase', 'prop:topic'],
      },
    ]);
  });

  it('normalizes webMode location.origin/relative URLs without leaking bake-web.invalid and tolerates non-string root props', async () => {
    const webRes = await probeScreenPrefetches({
      code: makeMiniBundle(`
        setTimeout(() => {
          fetch(location.origin + '/api/feed');
        }, 0);
      `),
      css: '',
      target: 'web',
      webMode: true,
    });
    expect(webRes.errors).toEqual([]);
    expect(webRes.specs).toEqual([{ method: 'GET', url: '/api/feed' }]);

    // Non-string root prop (e.g. callback/boolean guard) breaking Run A should NOT cause false first-screen-fetch-dynamic
    const guardRes = await probeScreenPrefetches({
      code: makeMiniBundle(`
        setTimeout(() => {
          if (props.disabled) return;
          fetch('https://api.example.com/v1/feed');
        }, 0);
      `),
      css: '',
      target: 'ios',
      rootParamNames: ['disabled'],
    });
    expect(guardRes.errors).toEqual([]);
    expect(guardRes.specs).toEqual([{ method: 'GET', url: 'https://api.example.com/v1/feed' }]);
  });

  it('fails closed on Date.now() in URL or POST body, JS-transformed prop, DELETE, binary POST body, and non-empty root-prop default', async () => {
    const dyn = await probeScreenPrefetches({
      code: makeMiniBundle(`setTimeout(() => { fetch('https://api.example.com/feed?t=' + Date.now()); }, 0);`),
      css: '',
      target: 'ios',
    });
    expect(dyn.errors[0]?.id).toBe('first-screen-fetch-dynamic');

    const dynPostBody = await probeScreenPrefetches({
      code: makeMiniBundle(`
        setTimeout(() => {
          fetch('https://api.example.com/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ts: Date.now() }),
          });
        }, 0);
      `),
      css: '',
      target: 'ios',
    });
    expect(dynPostBody.errors[0]?.id).toBe('first-screen-fetch-dynamic');

    const xform = await probeScreenPrefetches({
      code: makeMiniBundle(`
        setTimeout(() => {
          const id = props.id;
          if (!id) return;
          fetch('https://api.example.com/items/' + id.slice(0, 4));
        }, 0);
      `),
      css: '',
      target: 'ios',
      rootParamNames: ['id'],
    });
    expect(xform.errors[0]?.id).toBe('first-screen-fetch-transformed');

    const del = await probeScreenPrefetches({
      code: makeMiniBundle(`setTimeout(() => { fetch('https://api.example.com/events', { method: 'DELETE' }); }, 0);`),
      css: '',
      target: 'ios',
    });
    expect(del.errors[0]?.id).toBe('first-screen-fetch-method');

    const binPost = await probeScreenPrefetches({
      code: makeMiniBundle(
        `setTimeout(() => { fetch('https://api.example.com/upload', { method: 'POST', body: new Uint8Array([1, 2]) }); }, 0);`,
      ),
      css: '',
      target: 'ios',
    });
    expect(binPost.errors[0]?.id).toBe('first-screen-fetch-body');

    const rootDef = await probeScreenPrefetches({
      code: makeMiniBundle(`
        setTimeout(() => {
          const apiBase = props.apiBase ?? 'https://default.example.com';
          fetch(apiBase + '/feed');
        }, 0);
      `),
      css: '',
      target: 'ios',
      rootParamNames: ['apiBase'],
    });
    expect(rootDef.errors[0]?.id).toBe('first-screen-fetch-prop-default');

    // Reading host.props instead of rootProp default is allowed (runs on Render 1 with 0 duplicate!).
    const hostPropOk = await probeScreenPrefetches({
      code: makeMiniBundle(`
        setTimeout(() => {
          const apiBase = host.props.apiBase ?? 'https://default.example.com';
          fetch(apiBase + '/feed');
        }, 0);
      `),
      css: '',
      target: 'ios',
    });
    expect(hostPropOk.errors).toEqual([]);
    expect(hostPropOk.specs[0]?.url).toBe('${prop:apiBase}/feed');
  });
});
