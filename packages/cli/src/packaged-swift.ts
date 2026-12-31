// The Swift files of the `modules` folders in package.json, which `bake package ios` compiles in.
import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { classify } from '@bake-native/codegen';

export interface PackagedSwift {
  /** The file on disk. */
  path: string;
  /** How a message names it: the path from its folder on. */
  file: string;
  /** Its name among all compiled files, which must be unique in a Swift module. */
  stagedName: string;
}

/**
 * The files that an iOS app would get from these folders. The build makes the contracts itself, so the ones of
 * `bake module gen` in `generated` stay out, as do tests and files for macOS.
 */
export function packagedSwiftFiles(dirs: readonly string[]): PackagedSwift[] {
  const found = new Map<string, PackagedSwift>();
  const names = new Set<string>();
  for (const dir of dirs) {
    if (!existsSync(dir)) throw new Error(`package.json: the \`modules\` folder ${dir} does not exist`);
    const files = (readdirSync(dir, { recursive: true }) as string[]).map((file) => file.replaceAll('\\', '/')).sort();
    for (const file of files) {
      const path = join(dir, file);
      const { role, platforms } = classify(file);
      if (found.has(path) || role !== 'impl' || !platforms.includes('ios') || file.split('/').includes('generated'))
        continue;
      // Two modules can each have a `Model.swift`.
      let stagedName = basename(path);
      for (let n = 2; names.has(stagedName.toLowerCase()); n++) stagedName = `${basename(path, '.swift')}_${n}.swift`;
      names.add(stagedName.toLowerCase());
      found.set(path, { path, file: `${basename(dir)}/${file}`, stagedName });
    }
  }
  return [...found.values()];
}
