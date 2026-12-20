import { isAbsolute, relative } from 'node:path';
import { realpathOr } from './build-checks.ts';

export function appSourcePath(root: string, id: string) {
  if (id.startsWith('\0') || /\.web\.[^.]+$/.test(id)) return;
  const file = relative(realpathOr(root), realpathOr(id)).replaceAll('\\', '/');
  if (isAbsolute(file) || /^(?:\.\.\/|\.bake\/|native\/views\/generated\/)|(?:^|\/)node_modules\//.test(file)) return;
  return file;
}
