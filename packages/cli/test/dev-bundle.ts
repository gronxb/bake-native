// Runs what `bake dev` sends an app, without a device: the bundle, then its patches.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createMockHost, HANDLER_PRESS } from '@bake-native/core/host';
import { onTestFinished } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** An app in a temporary folder, with the repository's packages. */
export function createTempProject(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-inc-hmr-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  return { root, write };
}

/** Runs a native development bundle on the mock host. */
export function mountVm(js: string, css: string) {
  const bn = createMockHost({ platform: 'ios' });
  const logs: string[] = [];
  const say = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  const context = createContext({
    __bn: bn,
    __bnPlatform: 'ios',
    __bnViewport: { width: 393, height: 852 },
    __bakeAppCss: css,
    __host: { post() {} },
    console: { log: say, info: say, debug: say, warn: say, error: say },
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
  });
  runInContext(js, context, { filename: 'app.js' });
  const walk = (node: any, out: any[] = []) => {
    out.push(node);
    for (const child of node.children) walk(child, out);
    return out;
  };
  return {
    logs,
    text: () =>
      walk(bn._root)
        .map((n) => n.text)
        .join(''),
    press() {
      const target = walk(bn._root).find((n) => n.handlers & HANDLER_PRESS);
      assert.ok(target, 'an element with a press handler');
      runInContext(`__bnDispatch(${target._key}, 'click', 0, '{"button":0,"pointerId":1}')`, context);
    },
    patch(patchJs: string): number {
      runInContext(patchJs, context, { filename: 'patch.js' });
      const level = runInContext('globalThis.__bakeHmrLastLevel', context);
      runInContext('globalThis.__bakeHmrLastLevel = undefined', context);
      return level;
    },
  };
}
