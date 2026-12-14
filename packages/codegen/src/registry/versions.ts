import { REGISTRY_VERSION_RE } from './types.ts';

export function parseVersion(v: unknown): [number, number, number] | null {
  const m = REGISTRY_VERSION_RE.exec(String(v));
  return m ? (m.slice(1).map(Number) as [number, number, number]) : null;
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`not a version: ${!x ? a : b} (use major.minor.patch)`);
  for (let k = 0; k < 3; k++) if (x[k]! !== y[k]!) return x[k]! - y[k]!;
  return 0;
}

/** Does `version` satisfy `range`? Ranges: `*`, `x.y.z`, `>=x.y.z`, `^x.y.z` (same major; 0.y: same minor), joined by spaces (all must hold). */
export function satisfies(version: string, range: string | null | undefined): boolean {
  // Registry module versions and ranges are stable, but the running CLI can be an npm prerelease.
  const prerelease = /^(\d+\.\d+\.\d+)-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/.exec(String(version));
  const base = prerelease?.[1] ?? version;
  return String(range ?? '*')
    .trim()
    .split(/\s+/)
    .every((part) => {
      if (part === '*' || part === '') return true;
      const m = /^(>=|\^|=)?(\d+\.\d+\.\d+)$/.exec(part);
      if (!m) throw new Error(`unsupported version range "${part}" (use *, x.y.z, >=x.y.z or ^x.y.z)`);
      const c = compareVersions(base, m[2]!) || (prerelease ? -1 : 0);
      if (m[1] === '>=') return c >= 0;
      if (m[1] === '^') {
        const [vm, vn] = parseVersion(base)!;
        const [rm, rn] = parseVersion(m[2]!)!;
        return c >= 0 && vm === rm && (rm !== 0 || vn === rn);
      }
      return c === 0;
    });
}
