import { isAbsolute, relative } from 'node:path';
import { realpathOr } from './build-checks.ts';

export function appSourcePath(root: string, id: string) {
  if (id.startsWith('\0') || /\.web\.[^.]+$/.test(id)) return;
  const file = relative(realpathOr(root), realpathOr(id)).replaceAll('\\', '/');
  if (isAbsolute(file) || /^(?:\.\.\/|\.bake\/|native\/views\/generated\/)|(?:^|\/)node_modules\//.test(file)) return;
  return file;
}

/** A renderer's error with its file relative to the project and its position in `loc` only, like every other finding. */
export function projectError(error: any, root: string) {
  if (!error?.rule || !error.loc) return error;
  const { file, line } = error.loc;
  error.message = error.message.replace(`${file}:${line}: `, '');
  error.loc = { ...error.loc, file: relative(realpathOr(root), realpathOr(file)).replaceAll('\\', '/') };
  for (const other of error.more ?? []) projectError(other, root);
  return error;
}
