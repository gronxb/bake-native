import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { TsconfigPathRule } from '../types.ts';

/** Strip JSONC comments (`//`, `/* ... *\/`) and trailing commas outside string literals. */
export function stripJsonc(input: string): string {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < input.length) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < input.length) {
        out += input[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  let cleaned = '';
  inString = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j]!;
    if (inString) {
      cleaned += ch;
      if (ch === '\\' && j + 1 < out.length) {
        cleaned += out[j + 1]!;
        j++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && (out[k] === ' ' || out[k] === '\t' || out[k] === '\r' || out[k] === '\n')) k++;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

/** Parses `compilerOptions.paths` rules from raw JSONC text relative to `root`. */
export function parseTsconfigPathRules(rawJsonc: string, root: string): TsconfigPathRule[] {
  const rules: TsconfigPathRule[] = [];
  let cfg: any;
  try {
    cfg = JSON.parse(stripJsonc(rawJsonc));
  } catch {
    return rules;
  }
  const co = cfg?.compilerOptions;
  const base = co?.baseUrl ? resolve(root, co.baseUrl) : root;
  const paths = co?.paths;
  if (!paths || typeof paths !== 'object') return rules;
  for (const [pattern, rawTargets] of Object.entries(paths)) {
    if (!Array.isArray(rawTargets) || rawTargets.length === 0) continue;
    const star = pattern.indexOf('*');
    const targets = rawTargets
      .filter((t): t is string => typeof t === 'string')
      .map((t) => resolve(base, t).replace(/\\/g, '/'));
    if (targets.length === 0) continue;
    if (star === -1) {
      rules.push({ prefix: pattern, suffix: '', exact: true, targets });
    } else {
      rules.push({ prefix: pattern.slice(0, star), suffix: pattern.slice(star + 1), exact: false, targets });
    }
  }
  return rules;
}

/** Computes candidate resolved file paths for an import specifier against parsed tsconfig path rules. */
export function matchTsconfigPath(id: string, rules: readonly TsconfigPathRule[]): string[] {
  const candidates: string[] = [];
  for (const rule of rules) {
    let matched: string | null = null;
    if (rule.exact) {
      if (id === rule.prefix) matched = '';
    } else if (
      id.startsWith(rule.prefix) &&
      id.endsWith(rule.suffix) &&
      id.length >= rule.prefix.length + rule.suffix.length
    ) {
      matched = id.slice(rule.prefix.length, id.length - rule.suffix.length);
    }
    if (matched === null) continue;
    for (const target of rule.targets) {
      candidates.push(rule.exact ? target : target.replace('*', matched));
    }
  }
  return candidates;
}

/** Resolve TypeScript `compilerOptions.paths` (e.g. `@/*` -> `./src/*`) across web and native builds. */
export function tsconfigPathsPlugin(
  root: string,
  io: { exists?: (path: string) => boolean; readFile?: (path: string) => string } = {},
) {
  const exists = io.exists ?? existsSync;
  const readFile = io.readFile ?? ((path: string) => readFileSync(path, 'utf8'));
  const tsconfigPath = join(root, 'tsconfig.json');
  const read = (): TsconfigPathRule[] => {
    try {
      return exists(tsconfigPath) ? parseTsconfigPathRules(readFile(tsconfigPath), root) : [];
    } catch {
      // Ignore unreadable tsconfig.json; the bundler will report unresolved imports normally.
      return [];
    }
  };
  let rules = read();

  return {
    name: 'bake-tsconfig-paths',
    enforce: 'pre' as const,
    /** Reads `tsconfig.json` again, for a dev server that outlives a change of it. */
    reload(): void {
      rules = read();
    },
    async resolveId(this: any, id: string, importer: string | undefined, options: any) {
      if (!rules.length || !importer || id.startsWith('\0') || id.startsWith('.') || id.startsWith('/')) return null;
      for (const candidate of matchTsconfigPath(id, rules)) {
        const resolved = await this.resolve(candidate, importer, { ...options, skipSelf: true });
        if (resolved) return resolved;
      }
      return null;
    },
  };
}
