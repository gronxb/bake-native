// What a failed build reports: the lines to print and the findings of `--json`.
import { isAbsolute } from 'node:path';
import type { TargetResult } from './build.ts';

/** The errors of a failed bundle, each followed by the others that a renderer found in the same file. */
function allErrors(errors: any[] = []): any[] {
  return errors.flatMap((error) => [error, ...(error?.more ?? [])]);
}

/** The errors of a failed build, one for each line to print. */
function listed(e: any): any[] {
  return allErrors(e.errors?.length ? e.errors : [e]);
}

function errorLine(er: any): string {
  const loc = er.loc ?? er.location;
  const path = er.id ?? loc?.file ?? '';
  const file = path.startsWith('/') ? path.split('/').pop() : path; // project-relative paths stay whole
  const where = loc?.line ? `${file}:${loc.line}:${(loc.column ?? 0) + 1}: ` : file ? `${file}: ` : '';
  const msg = (er.message ?? er.text ?? String(er)).replace(/\u001b\[[0-9;]*m/g, '');
  return `${where}error: ${msg.split('\n').slice(0, 6).join('\n')}`;
}

/** The lines to print for a failed build. */
export function errorLines(e: any): string[] {
  return listed(e).map(errorLine);
}

/** Where the errors of a failed build are. `nameOf` gives a file its name in the project. */
export function errorPlaces(e: any, nameOf: (file: string) => string): string[] {
  return listed(e).map((er) => {
    const loc = er.loc ?? er.location;
    const file = (er.id ?? loc?.file ?? '').split('?')[0];
    return `${isAbsolute(file) ? nameOf(file) : file}:${loc?.line}:${loc?.column}`;
  });
}

/** The lines of `e` for the errors that are at none of `places`. */
export function otherErrorLines(e: any, places: ReadonlySet<string>, nameOf: (file: string) => string): string[] {
  const at = errorPlaces(e, nameOf);
  return errorLines(e).filter((_, i) => !places.has(at[i]));
}

/** Whether one of the printed lines `said` is this one or has an error in the same file. */
export function saidOf(line: string, said: readonly string[]): boolean {
  const fileOf = (of: string) => /^(.+?):\d+:\d+: error: /.exec(of)?.[1];
  const file = fileOf(line);
  return said.some((other) => {
    if (other === line) return true;
    const named = fileOf(other);
    // An error with a whole path is printed with the last name only.
    return !!file && !!named && (file === named || file.endsWith(`/${named}`) || named.endsWith(`/${file}`));
  });
}

/** A target's result for the error `e` its build threw: the lines to print, and the findings by rule & category. */
export function failureResult(e: any, ms: number): TargetResult {
  const errors = allErrors(e.errors)
    .filter((x: any) => x.rule)
    .map((x: any) => ({
      id: x.rule,
      ...(x.category ? { category: x.category } : {}),
      ...(x.severity ? { severity: x.severity } : {}),
      ...(x.docs ? { docs: x.docs } : {}),
      ...(x.subject !== undefined ? { subject: x.subject } : {}),
      ...(x.importedVia ? { importedVia: x.importedVia } : {}),
      file: x.loc?.file,
      line: x.loc?.line,
      column: (x.loc?.column ?? 0) + 1,
      message: x.message,
    }));
  const byCategory: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  for (const item of errors) {
    if (item.category) byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
    byRule[item.id] = (byRule[item.id] ?? 0) + 1;
  }
  return {
    ok: false,
    ms,
    diagnostics: errorLines(e),
    errors,
    ...(errors.length ? { summary: { total: errors.length, byCategory, byRule } } : {}),
  };
}
