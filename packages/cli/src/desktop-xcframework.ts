import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { isStaticArchive, macArchiveSlice } from './desktop-xcframework-slice.ts';

export interface MacArchive {
  archive: string;
  headers: string;
  moduleMaps: string[];
  files: string[];
}

function child(parent: string, name: string, directory: boolean): string {
  const path = join(parent, name);
  const rel = relative(realpathSync(parent), realpathSync(path));
  const stat = lstatSync(path);
  if (
    !rel ||
    isAbsolute(rel) ||
    rel === '..' ||
    rel.startsWith('..' + sep) ||
    !(directory ? stat.isDirectory() : stat.isFile())
  ) {
    throw new Error(`expected a contained ${directory ? 'directory' : 'file'} at ${path}`);
  }
  return path;
}

export function resolveMacArchive(
  root: string,
  bundle: string,
  arch: string,
  readPlist: (path: string) => unknown,
): MacArchive {
  const framework = child(root, relative(root, bundle), true);
  const plist = child(framework, 'Info.plist', false);
  const slice = macArchiveSlice(readPlist(plist), arch);
  const base = child(framework, slice.directory, true);
  const archive = child(base, slice.archive, false);
  const fd = openSync(archive, 'r');
  try {
    const valid = isStaticArchive(arch, fstatSync(fd).size, (offset, size) => {
      const bytes = Buffer.alloc(size);
      if (readSync(fd, bytes, 0, size, offset) !== size) throw new Error(`short read in ${archive}`);
      return bytes;
    });
    if (!valid) throw new Error(`expected a static archive for ${arch} at ${archive}`);
  } finally {
    closeSync(fd);
  }
  const headers = child(base, slice.headers, true);
  const files: string[] = [];
  function visit(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(path);
      else throw new Error(`unsupported entry in XCFramework headers: ${path}`);
    }
  }
  visit(headers);
  files.sort();
  const moduleMaps = files.filter((file) => file.endsWith(sep + 'module.modulemap'));
  if (!moduleMaps.length) {
    throw new Error(`missing module.modulemap in ${headers}`);
  }
  return { archive, headers, moduleMaps, files: [plist, ...files] };
}

/** Include paths as well as bytes, so a renamed header invalidates the plugin too. */
export function archiveFingerprint({ archive, headers, files }: MacArchive): string {
  const hash = createHash('sha256').update(headers).update('\0');
  for (const path of [archive, ...files]) {
    hash
      .update(path)
      .update('\0')
      .update(createHash('sha256').update(readFileSync(path)).digest());
  }
  return hash.digest('hex');
}
