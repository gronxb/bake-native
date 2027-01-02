import { isAbsolute, relative } from 'node:path';
import { type BuildFinding, realpathOr } from './build-checks.ts';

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

const oneBased = <P extends { column: number }>(place: P): P => ({ ...place, column: place.column + 1 });

/**
 * Adds the errors of a renderer to `refused`, so that the build goes on to its other checks and reports them all at
 * its end. Nothing without a list: then the renderer throws the first one.
 */
export function refuseInto(refused: BuildFinding[] | undefined, root: string): ((error: any) => void) | undefined {
  if (!refused) return;
  return (error) => {
    const { rule, subject, message, loc, tag } = projectError(error, root);
    refused.push({ id: rule, subject, message, ...oneBased(loc), renderer: { tag: tag && oneBased(tag) } });
  };
}
