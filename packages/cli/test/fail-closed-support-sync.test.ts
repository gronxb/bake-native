import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FAIL_CLOSED_RULES, lookupFailClosedRule, parseSync, SUPPORT } from '@bake-native/compiler';
import { installPageElements } from '../../core/src/page-elements.js';
import { installVisualViewport } from '../../core/src/visual-viewport.js';
import { installWebCrypto } from '../../core/src/web-crypto.js';
import { installWebFetch } from '../../core/src/web-fetch.js';
import { installWebSocket } from '../../core/src/web-socket.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

function publicOwnNames(obj: object): string[] {
  const names = new Set<string>();
  const add = (target: object) => {
    for (const k of Object.getOwnPropertyNames(target)) {
      if (!k.startsWith('__') && k !== 'constructor' && k !== 'length' && k !== 'name' && k !== 'prototype') {
        names.add(k);
      }
    }
  };
  add(obj);
  if (typeof obj !== 'function') {
    let proto = Object.getPrototypeOf(obj);
    while (proto && proto !== Object.prototype) {
      add(proto);
      proto = Object.getPrototypeOf(proto);
    }
  }
  return [...names].sort();
}

function bootRuntimeGlobals(): Record<string, any> {
  const g: Record<string, any> = {
    __bnViewport: { width: 390, height: 844, scale: 3 },
  };
  installWebFetch(g, () => {});
  installWebSocket(g, () => new Uint8Array());
  installWebCrypto(g, (count: number) => new Array(count).fill(0));
  installVisualViewport(g, new Map());
  installPageElements(g, () => {});
  return g;
}

describe('fail-closed SSOT (native-support.json) vs live runtime contract sync', () => {
  const g = bootRuntimeGlobals();

  it('keeps internal native-support.json tables consistent with zero overlap', () => {
    expect([...(SUPPORT.globals.members.console ?? [])].sort()).toEqual([...(SUPPORT.globals.console ?? [])].sort());
    expect([...(SUPPORT.globals.members.crypto ?? [])].sort()).toEqual([...(SUPPORT.globals.crypto ?? [])].sort());

    for (const key of Object.keys(SUPPORT.globals.memberUnsupported ?? {})) {
      const [api, member] = key.split('.');
      expect(SUPPORT.globals.members[api], `memberUnsupported key ${key} references unknown API ${api}`).toBeDefined();
      expect(
        SUPPORT.globals.members[api].includes(member),
        `${key} cannot be in both globals.members.${api} and globals.memberUnsupported`,
      ).toBe(false);
    }

    const allowedElementMembers = new Set(SUPPORT.element.members ?? []);
    for (const member of Object.keys(SUPPORT.element.unsupportedMembers ?? {})) {
      expect(
        allowedElementMembers.has(member),
        `element member "${member}" cannot be in both element.members and element.unsupportedMembers`,
      ).toBe(false);
    }
  });

  it('matches live runtime installers for every closed global member allowlist (no phantom entries)', () => {
    const installedApis = [
      'crypto',
      'URL',
      'AbortSignal',
      'Response',
      'WebSocket',
      'FileReader',
      'DOMException',
      'visualViewport',
    ] as const;

    for (const api of installedApis) {
      const live = g[api];
      expect(live, `runtime installer must define globalThis.${api}`).toBeDefined();
      const allowed: string[] = SUPPORT.globals.members[api] ?? [];
      expect(allowed.length, `globals.members.${api} must not be empty`).toBeGreaterThan(0);

      for (const member of allowed) {
        if (member === 'prototype') {
          expect(typeof live === 'function', `${api} lists prototype so it must be a constructor`).toBe(true);
          continue;
        }
        expect(member in live, `SSOT allows ${api}.${member}, but live runtime does not implement it`).toBe(true);
      }
    }

    // Bidirectional 1:1 check on non-constructor singleton objects (crypto, visualViewport)
    expect(publicOwnNames(g.crypto)).toEqual([...SUPPORT.globals.members.crypto].sort());
    expect(publicOwnNames(g.visualViewport)).toEqual([...SUPPORT.globals.members.visualViewport].sort());

    // Bidirectional 1:1 check on static properties of constructors installed by web-fetch / web-socket
    for (const ctorApi of ['URL', 'AbortSignal', 'Response', 'WebSocket', 'FileReader', 'DOMException'] as const) {
      const allowedStatics = (SUPPORT.globals.members[ctorApi] ?? []).filter((m: string) => m !== 'prototype').sort();
      expect(publicOwnNames(g[ctorApi]), `static members on ${ctorApi} drifted from native-support.json`).toEqual(
        allowedStatics,
      );
    }
  });

  it('matches live installPageElements 1:1 with element.pageMembers and element.pageClassListMembers', () => {
    const expectedMembers = [...(SUPPORT.element.pageMembers ?? [])].sort();
    const expectedClassList = [...(SUPPORT.element.pageClassListMembers ?? [])].sort();

    for (const key of ['__bakePageHtml', '__bakePageBody'] as const) {
      const el = g[key];
      expect(el, `installPageElements must define ${key}`).toBeDefined();
      const own = Object.getOwnPropertyNames(el)
        .filter((k) => !k.startsWith('__'))
        .sort();
      expect(own, `${key} members drifted from element.pageMembers`).toEqual(expectedMembers);

      const clOwn = Object.getOwnPropertyNames(el.classList)
        .filter((k) => !k.startsWith('__'))
        .sort();
      expect(clOwn, `${key}.classList members drifted from element.pageClassListMembers`).toEqual(expectedClassList);
    }
  });

  it('matches packages/react/src/dom.js named exports 1:1 with imports.reactDom', () => {
    const domPath = resolve(repoRoot, 'packages/react/src/dom.js');
    const source = readFileSync(domPath, 'utf8');
    const { program } = parseSync('dom.js', source);
    const exported = new Set<string>();
    for (const stmt of program.body as any[]) {
      if (stmt.type !== 'ExportNamedDeclaration') continue;
      if (stmt.declaration?.id?.name) exported.add(stmt.declaration.id.name);
      for (const d of stmt.declaration?.declarations ?? []) {
        if (d.id?.name) exported.add(d.id.name);
      }
      for (const spec of stmt.specifiers ?? []) {
        const name = spec.exported?.name ?? spec.exported?.value;
        if (typeof name === 'string') exported.add(name);
      }
    }
    expect([...exported].sort()).toEqual([...(SUPPORT.imports?.reactDom ?? [])].sort());
  });

  it('registers a catalog entry in FAIL_CLOSED_RULES for every member-allowlist and event-allowlist API', () => {
    for (const api of Object.keys(SUPPORT.globals.members ?? {})) {
      const ruleId = api === 'document' ? 'global-document-member' : `global-${api.toLowerCase()}`;
      expect(lookupFailClosedRule(ruleId), `missing rule catalog entry for ${ruleId}`).toBeDefined();
    }

    const eventRuleByApi: Record<string, string> = {
      document: 'global-document-event',
      visualViewport: 'visual-viewport-event',
      CloseWatcher: 'close-watcher-event',
      AbortSignal: 'abort-signal-event',
      WebSocket: 'websocket-event',
      FileReader: 'file-reader-event',
      Worker: 'worker-event',
    };
    for (const api of Object.keys(SUPPORT.globals.eventsByApi ?? {})) {
      const ruleId = eventRuleByApi[api];
      expect(ruleId, `add eventRuleByApi mapping for ${api}`).toBeDefined();
      expect(lookupFailClosedRule(ruleId), `missing rule catalog entry for ${ruleId}`).toBeDefined();
    }

    // No duplicate rule IDs in FAIL_CLOSED_RULES
    const ids = FAIL_CLOSED_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
