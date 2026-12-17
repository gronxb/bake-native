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
    // Validator rejected vEnc -> safe default enc=true in path
    expect(dId.spans[0].encode).toBe(true);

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
    expect(dQ.spans[0].encode).toBe(true);

    const tpl = buildTemplateFromSpans(base, [
      { ...dId.spans[0], slot: idSlot },
      { ...dQ.spans[0], slot: qSlot },
    ]);
    expect(tpl).toBe('https://api.example.com/items/${enc:param:id=78}?q=${enc:search:q}');
    expect(renderPrefetchTemplate(tpl!, { 'param:id': '99', 'search:q': 'a/b c' }, true)).toBe(
      'https://api.example.com/items/99?q=a%2Fb%20c',
    );
  });

  it('rejects transformed values, POST, cleartext non-loopback http, and dynamic-origin + storage', () => {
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
          method: 'POST',
          url: 'https://api.example.com/a',
          headers: {},
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        'https://api.example.com/a',
        {},
        [],
      )?.id,
    ).toBe('first-screen-fetch-method');

    expect(
      validatePrefetchCapture(
        {
          method: 'GET',
          url: 'http://api.example.com/a',
          headers: {},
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
          credentials: 'same-origin',
          hasBody: false,
          stack: '',
        },
        '${prop:apiBase}/me',
        { authorization: 'Bearer ${storage:token}' },
        ['prop:apiBase', 'storage:token'],
      )?.id,
    ).toBe('first-screen-fetch-auth-origin');
  });
});

function makeMiniBundle(bodyCode: string): string {
  return `
    function fetch(url, init = {}) {
      globalThis.__bakeRecordPrefetchProbe({
        method: (init.method || 'GET').toUpperCase(),
        url: String(url),
        headers: Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)])),
        credentials: init.credentials || 'same-origin',
        hasBody: Boolean(init.body),
        unsupportedReason: init.redirect === 'manual' ? "redirect: 'manual'" : null,
        stack: String(new Error().stack || ''),
      });
      return new Promise(() => {});
    }
    const native = {
      Storage: {
        getItemSync: (k) => globalThis.__bn.invokeModule('Storage', 'getItemSync', [k]),
        getItem: (k) => globalThis.__bn.invokeModuleAsync('Storage', 'getItem', [k]),
      },
    };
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

  it('captures async Storage token + static origin while tolerating internal Date.now() (TanStack Query)', async () => {
    const code = makeMiniBundle(`
      const _updatedAt = Date.now();
      setTimeout(async () => {
        const token = await native.Storage.getItem('accessToken');
        if (!token) return;
        fetch('https://api.example.com/v1/me', { headers: { Authorization: 'Bearer ' + token } });
      }, 0);
    `);
    const res = await probeScreenPrefetches({ code, css: '', target: 'android' });
    expect(res.errors).toEqual([]);
    expect(res.specs).toEqual([
      {
        method: 'GET',
        url: 'https://api.example.com/v1/me',
        headers: { authorization: 'Bearer ${storage:accessToken}' },
        require: ['storage:accessToken'],
      },
    ]);
  });

  it('fails closed on Date.now() in URL, JS-transformed prop, POST, and non-empty root-prop default', async () => {
    const dyn = await probeScreenPrefetches({
      code: makeMiniBundle(`setTimeout(() => { fetch('https://api.example.com/feed?t=' + Date.now()); }, 0);`),
      css: '',
      target: 'ios',
    });
    expect(dyn.errors[0]?.id).toBe('first-screen-fetch-dynamic');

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

    const post = await probeScreenPrefetches({
      code: makeMiniBundle(`setTimeout(() => { fetch('https://api.example.com/events', { method: 'POST' }); }, 0);`),
      css: '',
      target: 'ios',
    });
    expect(post.errors[0]?.id).toBe('first-screen-fetch-method');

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
