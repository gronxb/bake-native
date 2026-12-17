import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface GreenfieldAppleDeps {
  packages?: Array<{ identity: string; url: string; exact?: string; from?: string; products: string[] }>;
  binaryTargets?: Array<{ name: string; path: string }>;
  frameworks?: string[];
}

export function readGreenfieldAppleDeps(root: string): GreenfieldAppleDeps | null {
  const file = join(root, '.bake/native/ios/greenfield/deps.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as GreenfieldAppleDeps;
  } catch {
    return null;
  }
}

function isStaticXcframework(xcframeworkPath: string): boolean {
  const plistPath = join(xcframeworkPath, 'Info.plist');
  if (!existsSync(plistPath)) return false;
  const text = readFileSync(plistPath, 'utf8');
  return text.includes('<key>LibraryPath</key>') && !text.includes('.framework</string>');
}

export function buildXcodeGenGreenfieldDeps(
  root: string,
  deps: GreenfieldAppleDeps | null,
): {
  packages: Record<string, Record<string, string>>;
  dependencies: Array<Record<string, unknown>>;
} {
  const packages: Record<string, Record<string, string>> = {};
  const dependencies: Array<Record<string, unknown>> = [];
  if (!deps) return { packages, dependencies };
  for (const pkg of deps.packages ?? []) {
    packages[pkg.identity] = {
      url: pkg.url,
      ...(pkg.exact ? { exactVersion: pkg.exact } : pkg.from ? { from: pkg.from } : {}),
    };
    for (const product of pkg.products) {
      dependencies.push({ package: pkg.identity, product });
    }
  }
  for (const bin of deps.binaryTargets ?? []) {
    const resolvedBin = resolve(root, bin.path);
    dependencies.push({
      framework: resolvedBin,
      ...(isStaticXcframework(resolvedBin) ? { embed: false } : {}),
    });
  }
  for (const fw of deps.frameworks ?? []) {
    dependencies.push({ sdk: fw.endsWith('.framework') ? fw : `${fw}.framework` });
  }
  return { packages, dependencies };
}
