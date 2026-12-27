// Builds one web app per renderer and serves both, for the browser tests of layers in this folder.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
export const renderers = ['react', 'octane'] as const;
export type Renderer = (typeof renderers)[number];
export type Apps = { url: (renderer: Renderer) => string; close: () => void };

/** Builds `app(renderer)`, the source of the App file, for the web and serves it from a folder of its own. */
export async function serveApps(app: (renderer: Renderer) => string): Promise<Apps> {
  const out = join(repo, 'tests/e2e/.out');
  mkdirSync(out, { recursive: true });
  const dir = mkdtempSync(join(out, 'layers-web-'));
  const build = async (renderer: Renderer) => {
    const root = join(dir, renderer);
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), app(renderer));
    const dependencies = { [`@bake-native/${renderer}`]: 'workspace:*' };
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: `layers-web-${renderer}`, private: true, type: 'module', dependencies }),
    );
    const bake = join(repo, 'packages/cli/dist/bake.js');
    await promisify(execFile)(process.execPath, [bake, 'build', '--root', root, '--target', 'web'], { cwd: repo });
  };
  // Both have to end first: Windows cannot delete the folder of a running build.
  const failed = (await Promise.allSettled(renderers.map(build))).find((result) => result.status === 'rejected');
  if (failed) {
    rmSync(dir, { recursive: true, force: true });
    throw failed.reason;
  }
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const file = resolve(dir, `.${path.endsWith('/') ? path + 'index.html' : path}`);
    try {
      if (!file.startsWith(dir + sep)) throw new Error('outside the build');
      const content = readFileSync(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: (renderer) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${renderer}/dist/web/`,
    close: () => {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
