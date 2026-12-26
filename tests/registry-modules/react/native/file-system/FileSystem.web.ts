// FileSystem on the web: in-memory virtual filesystem rooted at file:///documents/, file:///cache/
// and file:///tmp/, with UTF-8/base64 encoding and fetch()-backed downloadFile / toTempFile.
// Spec: FileSystem.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { DownloadResult, FileInfo, FileSystem } from './FileSystem.native';

function failure(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

interface Entry {
  data: Uint8Array;
  mtime: number;
  mimeType?: string;
}

const DOC_DIR = 'file:///documents/';
const CACHE_DIR = 'file:///cache/';
const TEMP_DIR = 'file:///tmp/';

const files = new Map<string, Entry>();
const dirs = new Set<string>(['file:///', DOC_DIR, CACHE_DIR, TEMP_DIR]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The part up to the line `end` is the same text in Audio.web.ts and FileSystem.web.ts: a module is one file of its own.
// oxlint-disable-next-line no-control-regex -- the URL parser drops them
const isFileAddress = (uri: string) => /^[\0-\x20]*file:/i.test(uri);

/** Where a `file:` address is refused on every host, because it could mean another file than the one it was made for. */
const REFUSED: [RegExp, string][] = [
  [/[#?]/, 'write # as %23, ? as %3F'],
  [/\\/, 'write \\ as %5C'],
  [/\t/, 'write a tab as %09'],
  [/\n/, 'write a line break as %0A'],
  [/\r/, 'write a line break as %0D'],
  [/%00/, 'a name cannot have a NUL (%00)'],
  [/%2f/i, 'a name cannot have a / (%2F)'],
  // oxlint-disable-next-line no-control-regex -- the URL parser drops them
  [/[\0-\x20]$/, 'write a space at the end as %20'],
  [/^file:(?!\/(?!\/)|\/\/[^/]*\/|\/\/[a-z][:|]$)/i, 'write file:/// and an absolute path'],
];

/** The names of a `file:` address, or why it is refused. The URL parser of the browser reads it, so dots and `C|` are done. */
function fileAddressNames(uri: string): string[] | string {
  // oxlint-disable-next-line no-control-regex -- the URL parser drops them
  const address = uri.replace(/^[\0-\x20]+/, '');
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || url.host) return 'a file: address cannot name another host';
  const problem = REFUSED.find(([found]) => found.test(address));
  if (problem) return problem[1];
  try {
    // A % without two hex digits stays.
    return url.pathname.split('/').map((name) => name.replace(/(?:%[0-9a-f]{2})+/gi, decodeURIComponent));
  } catch {
    return 'the % signs are not UTF-8 text';
  }
}
// end

/** The same letters stay as they are on every host. */
const encodeName = (name: string) =>
  encodeURIComponent(name).replace(/%(?:24|26|2B|2C|3A|3B|3D|40|5B|5D)/g, decodeURIComponent);

function normalizeUri(uri: string, asDir = false): string {
  if (!uri) throw failure('E_ARGUMENT', 'FileSystem: URI must not be empty');
  if (uri.includes('\0')) throw failure('E_ARGUMENT', 'FileSystem: a name cannot have a NUL');
  const names = isFileAddress(uri) ? fileAddressNames(uri) : uri.split('/');
  if (typeof names === 'string') throw failure('E_ARGUMENT', `FileSystem: ${names}: "${uri}"`);
  if (!isFileAddress(uri) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uri))
    throw failure('E_ARGUMENT', `FileSystem: unsupported URI scheme in "${uri}"`);
  const parts: string[] = [];
  for (const seg of names) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const encoded = parts.map((name) => {
    try {
      return encodeName(name);
    } catch {
      throw failure('E_ARGUMENT', `FileSystem: the path is not UTF-8 text: "${uri}"`);
    }
  });
  return `file:///${encoded.join('/')}${asDir && encoded.length ? '/' : ''}`;
}

/** An app never loses a folder that it has from the start, nor one above it. */
function keepAppFolders(uri: string, call: string) {
  const dir = normalizeUri(uri, true);
  if ([DOC_DIR, CACHE_DIR, TEMP_DIR].some((folder) => folder.startsWith(dir)))
    throw failure('E_ARGUMENT', `FileSystem.${call}: "${uri}" is a folder of the app, or has one in it`);
}

function parentDir(uri: string): string {
  const noSlash = uri.endsWith('/') ? uri.slice(0, -1) : uri;
  const idx = noSlash.lastIndexOf('/');
  return idx <= 'file://'.length ? 'file:///' : `${noSlash.slice(0, idx)}/`;
}

function ensureParents(uri: string) {
  let cur = parentDir(uri);
  const toAdd: string[] = [];
  while (cur.length >= 'file:///'.length) {
    const asFile = cur.endsWith('/') && cur !== 'file:///' ? cur.slice(0, -1) : cur;
    if (files.has(asFile)) {
      throw failure('E_FAILED', `FileSystem: parent "${asFile}" exists and is not a directory`);
    }
    toAdd.push(cur);
    if (cur === 'file:///') break;
    cur = parentDir(cur);
  }
  for (const d of toAdd) dirs.add(d);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  try {
    const bin = atob(b64.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw failure('E_ARGUMENT', 'FileSystem.writeAsString: invalid base64 content');
  }
}

function guessMime(uri: string): string | undefined {
  const ext = uri.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    txt: 'text/plain',
    json: 'application/json',
    html: 'text/html',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    pdf: 'application/pdf',
    mp4: 'video/mp4',
  };
  return ext ? map[ext] : undefined;
}

function makeInfo(uri: string): FileInfo {
  const fileKey = normalizeUri(uri, false);
  const dirKey = normalizeUri(uri, true);
  const f = files.get(fileKey);
  if (f) {
    return {
      exists: true,
      uri: fileKey,
      isDirectory: false,
      size: f.data.byteLength,
      modificationTime: f.mtime,
      mimeType: f.mimeType ?? guessMime(fileKey),
    };
  }
  if (dirs.has(dirKey)) {
    return { exists: true, uri: dirKey, isDirectory: true };
  }
  return { exists: false, uri: fileKey, isDirectory: false };
}

/** Removes a file, or a folder with all that is in it. Returns whether one was there. */
function remove(uri: string): boolean {
  if (files.delete(normalizeUri(uri))) return true;
  const folder = normalizeUri(uri, true);
  if (!dirs.has(folder)) return false;
  for (const key of [...files.keys()]) if (key.startsWith(folder)) files.delete(key);
  for (const dir of [...dirs]) if (dir.startsWith(folder)) dirs.delete(dir);
  return true;
}

/** Whether a copy or move has something to do. Refuses it before anything changes, in the order of the native hosts. */
function areTwoPlaces(call: 'copy' | 'move', from: string, to: string): boolean {
  const [src, dst] = [normalizeUri(from, true), normalizeUri(to, true)];
  if (!files.has(normalizeUri(from)) && !dirs.has(src)) {
    throw failure('E_NOT_FOUND', `FileSystem.${call}: "${from}" does not exist`);
  }
  if (src === dst) return false;
  if (call === 'move') keepAppFolders(from, call);
  keepAppFolders(to, call);
  if (dirs.has(src) && dst.startsWith(src)) {
    throw failure('E_ARGUMENT', `FileSystem.${call}: cannot ${call} directory "${from}" into itself "${to}"`);
  }
  if (dirs.has(dst) && src.startsWith(dst)) {
    const why = `cannot replace directory "${to}" by "${from}", which is in it`;
    throw failure('E_ARGUMENT', `FileSystem.${call}: ${why}`);
  }
  return true;
}

/** Puts a copy of `from` in the place of `to`. `areTwoPlaces` has checked both. */
function copyTo(from: string, to: string) {
  const [src, srcDir] = [normalizeUri(from), normalizeUri(from, true)];
  const [dst, dstDir] = [normalizeUri(to), normalizeUri(to, true)];
  ensureParents(dst);
  remove(to);
  const put = (key: string, { data, mimeType }: Entry) =>
    files.set(key, { data: data.slice(), mtime: Date.now() / 1000, mimeType });
  const entry = files.get(src);
  if (entry) {
    put(dst, entry);
    return;
  }
  for (const dir of [...dirs]) if (dir.startsWith(srcDir)) dirs.add(dstDir + dir.slice(srcDir.length));
  for (const [key, file] of [...files]) if (key.startsWith(srcDir)) put(dstDir + key.slice(srcDir.length), file);
}

let tempCounter = 0;

const web: FileSystem = {
  documentDirectory: DOC_DIR,
  cacheDirectory: CACHE_DIR,
  tempDirectory: TEMP_DIR,

  async toTempFile(uri) {
    const extMatch = /\.([A-Za-z0-9]{1,8})(?:[?#]|$)/.exec(uri);
    const dest = normalizeUri(`${TEMP_DIR}handoff-${++tempCounter}${extMatch ? `.${extMatch[1]}` : ''}`, false);
    if (/^(https?:\/\/|blob:|data:)/i.test(uri)) {
      let res: Response;
      try {
        res = await fetch(uri);
      } catch (err) {
        throw failure('E_FAILED', `FileSystem.toTempFile: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!res.ok) throw failure('E_FAILED', `FileSystem.toTempFile: HTTP ${res.status}`);
      let data: Uint8Array;
      try {
        data = new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        throw failure('E_FAILED', `FileSystem.toTempFile: ${err instanceof Error ? err.message : String(err)}`);
      }
      const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || guessMime(dest);
      ensureParents(dest);
      files.set(dest, { data, mtime: Date.now() / 1000, mimeType });
      return makeInfo(dest);
    }
    const src = normalizeUri(uri, false);
    const srcDir = normalizeUri(uri, true);
    if (dirs.has(srcDir)) {
      throw failure('E_ARGUMENT', `FileSystem.toTempFile: "${uri}" is a directory`);
    }
    const entry = files.get(src);
    if (!entry) throw failure('E_NOT_FOUND', `FileSystem.toTempFile: "${uri}" does not exist`);
    ensureParents(dest);
    files.set(dest, { data: entry.data.slice(), mtime: Date.now() / 1000, mimeType: entry.mimeType });
    return makeInfo(dest);
  },

  async getInfo(uri) {
    return makeInfo(uri);
  },

  async readAsString(uri, options) {
    const key = normalizeUri(uri, false);
    const dirKey = normalizeUri(uri, true);
    if (dirs.has(dirKey)) {
      throw failure('E_FAILED', `FileSystem.readAsString: "${uri}" is a directory`);
    }
    const entry = files.get(key);
    if (!entry) throw failure('E_NOT_FOUND', `FileSystem.readAsString: "${uri}" does not exist`);
    return (options?.encoding ?? 'utf8') === 'base64' ? bytesToBase64(entry.data) : decoder.decode(entry.data);
  },

  async writeAsString(uri, content, options) {
    const key = normalizeUri(uri, false);
    const dirKey = normalizeUri(uri, true);
    keepAppFolders(uri, 'writeAsString');
    if (dirs.has(dirKey)) {
      throw failure('E_FAILED', `FileSystem.writeAsString: "${uri}" is a directory`);
    }
    const data = (options?.encoding ?? 'utf8') === 'base64' ? base64ToBytes(content) : encoder.encode(content);
    ensureParents(key);
    files.set(key, { data, mtime: Date.now() / 1000, mimeType: guessMime(key) });
  },

  async delete(uri, options) {
    keepAppFolders(uri, 'delete');
    if (remove(uri) || options?.idempotent) return;
    throw failure('E_NOT_FOUND', `FileSystem.delete: "${uri}" does not exist`);
  },

  async copy(from, to) {
    if (areTwoPlaces('copy', from, to)) copyTo(from, to);
  },

  async move(from, to) {
    if (!areTwoPlaces('move', from, to)) return;
    copyTo(from, to);
    remove(from);
  },

  async makeDirectory(uri, options) {
    const fileKey = normalizeUri(uri, false);
    const dirKey = normalizeUri(uri, true);
    if (files.has(fileKey)) {
      throw failure('E_FAILED', `FileSystem.makeDirectory: "${uri}" exists and is not a directory`);
    }
    const parent = parentDir(dirKey);
    if (!options?.intermediates && !dirs.has(parent)) {
      throw failure('E_FAILED', `FileSystem.makeDirectory: parent "${parent}" does not exist`);
    }
    if (options?.intermediates) ensureParents(dirKey.slice(0, -1));
    dirs.add(dirKey);
  },

  async readDirectory(uri) {
    const fileKey = normalizeUri(uri, false);
    const dirKey = normalizeUri(uri, true);
    if (files.has(fileKey)) {
      throw failure('E_ARGUMENT', `FileSystem.readDirectory: "${uri}" is not a directory`);
    }
    if (!dirs.has(dirKey)) throw failure('E_NOT_FOUND', `FileSystem.readDirectory: "${uri}" does not exist`);
    const names = new Set<string>();
    for (const k of files.keys()) {
      if (k.startsWith(dirKey)) {
        const rest = k.slice(dirKey.length);
        if (rest && !rest.includes('/')) names.add(decodeURIComponent(rest));
      }
    }
    for (const d of dirs) {
      if (d !== dirKey && d.startsWith(dirKey)) {
        const rest = d.slice(dirKey.length).replace(/\/$/, '');
        if (rest && !rest.includes('/')) names.add(decodeURIComponent(rest));
      }
    }
    return [...names].sort();
  },

  async downloadFile(url, to, options): Promise<DownloadResult> {
    if (!/^https?:\/\//i.test(url)) {
      throw failure('E_ARGUMENT', `FileSystem.downloadFile: "${url}" must be an http:// or https:// URL`);
    }
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {}
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      throw failure('E_ARGUMENT', `FileSystem.downloadFile: "${url}" must be an http:// or https:// URL`);
    }
    const dest = normalizeUri(to, false);
    keepAppFolders(to, 'downloadFile');
    let res: Response;
    try {
      res = await fetch(parsed.href, { headers: options?.headers });
    } catch (err) {
      throw failure('E_FAILED', `FileSystem.downloadFile: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) {
      throw failure('E_FAILED', `FileSystem.downloadFile: HTTP ${res.status}`);
    }
    let data: Uint8Array;
    try {
      data = new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      throw failure('E_FAILED', `FileSystem.downloadFile: ${err instanceof Error ? err.message : String(err)}`);
    }
    ensureParents(dest);
    const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || guessMime(dest);
    files.set(dest, { data, mtime: Date.now() / 1000, mimeType });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    return { uri: dest, status: res.status, headers };
  },
};

registerWebModule('FileSystem', web);
