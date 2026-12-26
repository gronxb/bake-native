// The files of every project of the test server: a few made-up ones, only to read.
import { WS_METHODS } from '@t3tools/contracts/rpc';
import * as Effect from 'effect/Effect';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

export const FILES: Readonly<Record<string, string>> = {
  'README.md': '# Shop\n\nA small shop. Run `npm start` and open the address it prints.\n\n- products\n- orders\n',
  'package.json': '{\n  "name": "shop",\n  "scripts": { "start": "node src/server.ts" }\n}\n',
  'src/server.ts': "import { products } from './products/list.ts';\n\nconsole.log(products().length);\n",
  'src/products/cache.ts':
    'const FIVE_MINUTES = 5 * 60_000;\n\nexport function fresh(savedAt: number, now = Date.now()) {\n  return now - savedAt < FIVE_MINUTES;\n}\n',
  'src/products/list.ts': "export const products = () => ['Lamp', 'Chair', '한국어 이름'];\n",
};

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const directories = new Set(
  Object.keys(FILES).flatMap((path) => {
    const parts = folderOf(path).split('/').filter(Boolean);
    return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
  }),
);
const ENTRIES = [
  ...[...directories].map((path) => ({ path, kind: 'directory' as const })),
  ...Object.keys(FILES).map((path) => ({ path, kind: 'file' as const })),
].sort((a, b) => (a.path < b.path ? -1 : 1));

export function serveFiles(host: FakeHost) {
  const reply = <A>(tag: string, answer: (input: A) => unknown) =>
    host.setRpcHandler(tag, ({ socket, request }) =>
      Effect.sync(() => {
        const value = answer(request.payload as A);
        if (value !== null) return socket.sendExitSuccess(request.id, value);
        const { cwd, relativePath } = request.payload as { cwd: string; relativePath: string };
        socket.sendExitFail(request.id, {
          _tag: 'ProjectReadFileError',
          cwd,
          relativePath,
          failure: 'path_not_file',
          message: `There is no file ${relativePath}.`,
        });
      }),
    );
  reply<{ directoryPath?: string }>(WS_METHODS.projectsListEntries, ({ directoryPath }) => ({
    entries: ENTRIES.filter(({ path }) => directoryPath === undefined || folderOf(path) === directoryPath),
    truncated: false,
  }));
  reply<{ query: string; limit: number; kind?: string }>(WS_METHODS.projectsSearchEntries, ({ query, limit, kind }) => {
    const found = ENTRIES.filter(
      (entry) =>
        (kind === undefined || entry.kind === kind) && entry.path.toLowerCase().includes(query.trim().toLowerCase()),
    );
    return { entries: found.slice(0, limit), truncated: found.length > limit };
  });
  reply<{ relativePath: string; allowMissing?: boolean }>(
    WS_METHODS.projectsReadFile,
    ({ relativePath, allowMissing }) => {
      const contents = FILES[relativePath];
      if (contents === undefined && !allowMissing) return null;
      return {
        relativePath,
        contents: contents ?? '',
        byteLength: new TextEncoder().encode(contents ?? '').length,
        truncated: false,
        exists: contents !== undefined,
      };
    },
  );
}
