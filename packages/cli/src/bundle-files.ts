// The files of one bundle build ship together: app.hbc, app.baked and app.css are one build's
// (`bake release check`). A device that gets build B's app.hbc with build A's app.baked refuses the
// snapshot (bake-runtime core_document.rs `snapshot_pairing`) and mounts from JS: no flicker, but
// no first screen either. This catches the mixed set before it ships.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { extname, join } from 'node:path';
import { BAKED_MAGIC, computeHbcIdentity } from '@bake-native/core/host';

/** Little-endian legacy `.baked` magic number (bake-core v3/v4 `OFRM`). */
const FRAME_MAGIC = 0x4d52464f;
/** Launch screen identifier regex matching `packages/cli/cli/config.ts` and `bake-core/src/screen.rs`. */
const SCREEN_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
/** Hermes `BytecodeFileHeader.magic` (bake-core frame.rs `HBC_MAGIC`). */
const HBC_MAGIC = 0x1f1903c103bc1fc6n;
/** `BytecodeFileHeader`: magic (8), version (4), source SHA-1 (20), then `fileLength` (u32). */
const HBC_FILE_LENGTH_AT = 32;
/** `BytecodeFileFooter`: the SHA-1 hermesc writes over every byte before it. */
const HBC_FOOTER_SIZE = 20;

function fnv1a64(bytes: Uint8Array): bigint {
  let h = 0xcbf29ce484222325n;
  for (const b of bytes) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h;
}

/** bake-core `hbc_identity`: FNV-1a 64 of the bytecode footer's SHA-1 (56 bytes read); a file
 *  that is not Hermes bytecode with a footer: FNV-1a 64 of the whole file. */
export function hbcIdentity(path: string): bigint {
  const fd = openSync(path, 'r');
  try {
    const len = fstatSync(fd).size;
    const header = Buffer.alloc(HBC_FILE_LENGTH_AT + 4);
    const footer = Buffer.alloc(HBC_FOOTER_SIZE);
    if (len >= header.length + HBC_FOOTER_SIZE) {
      readSync(fd, header, 0, header.length, 0);
      readSync(fd, footer, 0, HBC_FOOTER_SIZE, len - HBC_FOOTER_SIZE);
      if (header.readBigUInt64LE(0) === HBC_MAGIC && header.readUInt32LE(HBC_FILE_LENGTH_AT) === len)
        return fnv1a64(footer);
    }
  } finally {
    closeSync(fd);
  }
  return fnv1a64(readFileSync(path));
}

/** The `hbcHash` a binary `.baked` (format 2) or legacy frame (v3/v4) header carries; null when invalid. */
export function bakedHbcHash(bytes: Buffer): bigint | null {
  if (bytes.length < 6) return null;
  const magic = bytes.readUInt32LE(0);
  const version = bytes.readUInt16LE(4);
  if (magic === BAKED_MAGIC) {
    if (version === 2 && bytes.length >= 80) return bytes.readBigUInt64LE(16);
    return null;
  }
  if (magic !== FRAME_MAGIC) return null;
  if (version === 3 && bytes.length >= 56) return bytes.readBigUInt64LE(48);
  if (version === 4 && bytes.length >= 80) return bytes.readBigUInt64LE(16);
  return null;
}

/**
 * Whether `path` is the JS source of a `.hbc` beside it (`app.js`, `chunks/*.js`). Hosts load the bytecode,
 * lazy chunks and worker scripts alike, and symbolication reads `dist/symbols`, so a packaged app
 * leaves these out. A `.js` with no `.hbc` (a build without hermesc) is the code itself and ships.
 */
export function isCompiledJsSource(path: string): boolean {
  return path.endsWith('.js') && existsSync(`${path.slice(0, -3)}.hbc`);
}

/**
 * Whether the bundle directory holds one build's files: each file manifest.json `files` names is
 * there with the build's SHA-256 (app.hbc, app.baked, app.css, app.js), and app.baked was baked from
 * this app.hbc. Returns the reasons it is not (empty: one build).
 */
export function bundleFilesCheck(dir: string, manifest: any): string[] {
  const reasons: string[] = [];
  const files = manifest?.files ?? {};
  for (const [name, sha] of Object.entries(files)) {
    const path = join(dir, name);
    // app.js and chunks/*.js are the sources .hbc was compiled from: OTA bundles ship .hbc alone.
    if (name === 'app.js' && !existsSync(path)) continue;
    if (name.endsWith('.js') && Object.hasOwn(files, `${name.slice(0, -3)}.hbc`) && !existsSync(path)) continue;
    if (!existsSync(path)) {
      reasons.push(
        `${name}: listed in manifest.json but missing (ship app.hbc, app.baked and app.css of one build together)`,
      );
      continue;
    }
    const got = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (got !== sha)
      reasons.push(
        `${name}: not the file this manifest.json was built with (sha256 ${got.slice(0, 12)}…, manifest ${String(sha).slice(0, 12)}…)`,
      );
  }
  if (manifest?.chunks !== undefined) {
    if (!Array.isArray(manifest.chunks)) {
      reasons.push('manifest.json chunks: expected an array of relative .hbc chunk paths');
    } else {
      for (const chunkId of manifest.chunks) {
        if (
          typeof chunkId !== 'string' ||
          !/^chunks\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.hbc$/.test(chunkId) ||
          chunkId.split('/').some((seg) => seg === '.' || seg === '..')
        ) {
          reasons.push(`manifest.json chunks: invalid chunk path ${JSON.stringify(chunkId)}`);
          continue;
        }
        if (!Object.hasOwn(files, chunkId)) {
          reasons.push(`${chunkId}: declared in manifest.json chunks but missing from manifest.json files`);
        }
      }
    }
  }
  const hbc = join(dir, 'app.hbc');
  const defaultScreenUnbaked = Boolean(
    manifest?.screens &&
    typeof manifest.screens === 'object' &&
    !Array.isArray(manifest.screens) &&
    typeof manifest.defaultScreen === 'string' &&
    manifest.screens[manifest.defaultScreen]?.baked === false,
  );
  const defaultFile = manifest?.frame ? manifest.frame.file : 'app.baked';
  const frames = new Set<string>();
  if (defaultScreenUnbaked) {
    if (manifest.frame !== null && manifest.frame !== undefined) {
      reasons.push('manifest.json frame: bundles whose default screen sets bake: false must set frame to null');
    }
    if (existsSync(join(dir, 'frame.baked'))) {
      reasons.push('frame.baked: bundles whose default screen sets bake: false must not ship a root frame.baked');
    }
  } else {
    if (
      typeof defaultFile !== 'string' ||
      !/^(?:app|frame)\.[a-z0-9]+$/.test(defaultFile) ||
      (manifest?.hostProtocol >= 4 && defaultFile !== 'app.baked' && defaultFile !== 'frame.baked')
    ) {
      return [
        ...reasons,
        `manifest.json frame.file: expected app.baked or frame.baked, got ${JSON.stringify(defaultFile)}`,
      ];
    }
    frames.add(defaultFile);
  }
  const locales = Array.isArray(manifest?.locales) ? manifest.locales : [];
  for (const [locale, entry] of Object.entries<any>(manifest?.frames ?? {})) {
    const expected = locale === locales[0] ? defaultFile : `app.${locale}${extname(defaultFile)}`;
    if (!/^[a-zA-Z0-9-]+$/.test(locale) || !locales.includes(locale) || entry?.file !== expected) {
      reasons.push(`manifest.json frames[${JSON.stringify(locale)}]: expected the declared locale's frame ${expected}`);
    } else {
      frames.add(expected);
    }
  }
  const isValidRouteKey = (key: string): boolean => {
    if (SCREEN_ID_RE.test(key)) return true;
    if (key === '/') return true;
    if (!key.startsWith('/') || key.endsWith('/')) return false;
    return key
      .slice(1)
      .split('/')
      .every((seg) => SCREEN_ID_RE.test(seg) || /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(seg));
  };
  const routeFrameFile = (routeKey: string): string => {
    const trimmed = routeKey.replace(/^\/+|\/+$/g, '');
    if (!trimmed) return 'frames/__index.baked';
    const segs = trimmed.split('/');
    if (segs.length === 1 && !segs[0].startsWith('$')) return `frames/${segs[0]}.baked`;
    return `frames/${segs.map((seg) => (seg.startsWith('$') ? `param_${seg.slice(1)}` : seg)).join('__')}.baked`;
  };
  if (manifest?.screens !== undefined) {
    if (manifest.screens === null || typeof manifest.screens !== 'object' || Array.isArray(manifest.screens)) {
      reasons.push('manifest.json screens: expected an object mapping screen names to frame metadata');
    } else {
      const screenNames = Object.keys(manifest.screens);
      if (!screenNames.length) {
        reasons.push('manifest.json screens: expected at least one declared screen');
      }
      if (
        typeof manifest.defaultScreen !== 'string' ||
        !isValidRouteKey(manifest.defaultScreen) ||
        !Object.hasOwn(manifest.screens, manifest.defaultScreen)
      ) {
        reasons.push(
          `manifest.json defaultScreen: expected one of the declared screens (${screenNames.join(', ')}), got ${JSON.stringify(manifest.defaultScreen)}`,
        );
      }
      if (manifest.notFound !== undefined && manifest.notFound !== null) {
        if (typeof manifest.notFound !== 'object' || manifest.notFound.file !== 'frames/__notFound.baked') {
          reasons.push('manifest.json notFound: expected { file: "frames/__notFound.baked", ... }');
        } else {
          frames.add('frames/__notFound.baked');
        }
      }
      for (const [screenName, entry] of Object.entries<any>(manifest.screens)) {
        if (!isValidRouteKey(screenName)) {
          reasons.push(`manifest.json screens[${JSON.stringify(screenName)}]: invalid screen id`);
          continue;
        }
        if (entry?.baked === false) {
          if (entry.file !== undefined && entry.file !== null) {
            reasons.push(
              `manifest.json screens[${JSON.stringify(screenName)}]: unbaked screen (baked: false) must not declare a file`,
            );
          }
        } else {
          const expected = routeFrameFile(screenName);
          if (entry?.file !== expected) {
            reasons.push(
              `manifest.json screens[${JSON.stringify(screenName)}]: expected the declared screen's frame ${expected}`,
            );
          } else {
            frames.add(expected);
          }
        }
        if (entry?.params !== undefined) {
          if (
            !Array.isArray(entry.params) ||
            !entry.params.every((k: any) => typeof k === 'string' && /^[A-Za-z0-9_.-]+$/.test(k))
          ) {
            reasons.push(
              `manifest.json screens[${JSON.stringify(screenName)}].params: expected string[] of valid param keys`,
            );
          }
        }
        if (entry?.search !== undefined) {
          if (
            !Array.isArray(entry.search) ||
            !entry.search.every((k: any) => typeof k === 'string' && /^[A-Za-z0-9_.-]+$/.test(k))
          ) {
            reasons.push(
              `manifest.json screens[${JSON.stringify(screenName)}].search: expected string[] of valid search keys`,
            );
          }
        }
        if (entry?.group !== undefined && entry?.group !== null) {
          if (
            typeof entry.group !== 'string' ||
            !SCREEN_ID_RE.test(entry.group) ||
            !manifest.groups ||
            typeof manifest.groups !== 'object' ||
            !Object.hasOwn(manifest.groups, entry.group)
          ) {
            reasons.push(
              `manifest.json screens[${JSON.stringify(screenName)}].group: unknown or invalid group ${JSON.stringify(entry.group)}`,
            );
          }
        }
      }
      if (manifest.groups !== undefined && manifest.groups !== null) {
        if (typeof manifest.groups !== 'object' || Array.isArray(manifest.groups)) {
          reasons.push('manifest.json groups: expected an object mapping group names to { default }');
        } else {
          const groupNames = Object.keys(manifest.groups);
          if (!groupNames.length) {
            reasons.push('manifest.json groups: expected at least one declared group');
          }
          if (
            typeof manifest.defaultGroup !== 'string' ||
            !SCREEN_ID_RE.test(manifest.defaultGroup) ||
            !Object.hasOwn(manifest.groups, manifest.defaultGroup)
          ) {
            reasons.push(
              `manifest.json defaultGroup: expected one of the declared groups (${groupNames.join(', ')}), got ${JSON.stringify(manifest.defaultGroup)}`,
            );
          }
          for (const [gName, gMeta] of Object.entries<any>(manifest.groups)) {
            if (!SCREEN_ID_RE.test(gName)) {
              reasons.push(`manifest.json groups[${JSON.stringify(gName)}]: invalid group id`);
              continue;
            }
            const gDef = gMeta?.default;
            if (typeof gDef !== 'string' || !Object.hasOwn(manifest.screens, gDef)) {
              reasons.push(
                `manifest.json groups[${JSON.stringify(gName)}].default: expected a declared screen, got ${JSON.stringify(gDef)}`,
              );
              continue;
            }
            const defGroup = manifest.screens[gDef]?.group;
            if (defGroup !== undefined && defGroup !== null && defGroup !== gName) {
              reasons.push(
                `manifest.json groups[${JSON.stringify(gName)}].default: screen ${JSON.stringify(gDef)} belongs to group ${JSON.stringify(defGroup)}`,
              );
            }
          }
        }
      }
    }
  }
  const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const STORAGE_SLOT_RE = /\$\{(?:(?:enc|json):)?storage:/;
  const hasDynOrigin = (tpl: string): boolean => {
    if (tpl.startsWith('${')) return true;
    const sep = tpl.indexOf('://');
    if (sep < 0) return tpl.includes('${');
    if (tpl.slice(0, sep).includes('${')) return true;
    const after = tpl.slice(sep + 3);
    const end = after.search(/[/?#]/);
    return (end < 0 ? after : after.slice(0, end)).includes('${');
  };
  const validatePrefetchArray = (arr: unknown, label: string) => {
    if (arr === undefined) return;
    if (!Array.isArray(arr)) {
      reasons.push(`${label}: expected an array of prefetch descriptors`);
      return;
    }
    if (arr.length > 4) {
      reasons.push(`${label}: at most 4 prefetches allowed (got ${arr.length})`);
    }
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i] as any;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        reasons.push(`${label}[${i}]: expected an object`);
        continue;
      }
      if (item.method !== 'GET' && item.method !== 'HEAD' && item.method !== 'POST') {
        reasons.push(`${label}[${i}].method: expected GET, HEAD, or POST, got ${JSON.stringify(item.method)}`);
      }
      if (typeof item.url !== 'string' || !item.url || /[\r\n\0]/.test(item.url)) {
        reasons.push(`${label}[${i}].url: invalid prefetch URL`);
      }
      if (item.body !== undefined && item.body !== null) {
        if (typeof item.body !== 'string' || item.body.includes('\0') || Buffer.byteLength(item.body, 'utf8') > 65536) {
          reasons.push(`${label}[${i}].body: expected UTF-8 string <= 64 KiB without NUL bytes`);
        } else if (item.method !== 'POST' && item.body.length > 0) {
          reasons.push(`${label}[${i}].body: request body is only allowed on POST prefetches`);
        }
      }
      let usesStorage = typeof item.url === 'string' && STORAGE_SLOT_RE.test(item.url);
      let hasDynamicAuthHeader = false;
      const AUTH_HDRS = new Set([
        'authorization',
        'cookie',
        'proxy-authorization',
        'auth',
        'x-api-key',
        'x-auth-token',
      ]);
      if (typeof item.body === 'string' && STORAGE_SLOT_RE.test(item.body)) usesStorage = true;
      if (item.headers !== undefined) {
        if (!item.headers || typeof item.headers !== 'object' || Array.isArray(item.headers)) {
          reasons.push(`${label}[${i}].headers: expected a string map`);
        } else {
          for (const [k, v] of Object.entries(item.headers)) {
            if (!HEADER_NAME_RE.test(k) || typeof v !== 'string' || /[\r\n\0]/.test(v)) {
              reasons.push(`${label}[${i}].headers[${JSON.stringify(k)}]: invalid header name or value`);
            } else {
              if (STORAGE_SLOT_RE.test(v)) usesStorage = true;
              if (AUTH_HDRS.has(k.trim().toLowerCase()) && v.includes('${')) hasDynamicAuthHeader = true;
            }
          }
        }
      }
      if (item.require !== undefined) {
        if (
          !Array.isArray(item.require) ||
          item.require.some((r: unknown) => typeof r !== 'string' || !r.includes(':'))
        ) {
          reasons.push(`${label}[${i}].require: expected an array of "<kind>:<key>" strings`);
        } else if (item.require.some((r: string) => r.startsWith('storage:'))) {
          usesStorage = true;
        }
      }
      if (
        item.credentials !== undefined &&
        item.credentials !== 'omit' &&
        item.credentials !== 'same-origin' &&
        item.credentials !== 'include'
      ) {
        reasons.push(`${label}[${i}].credentials: expected omit, same-origin, or include`);
      }
      if (
        item.ttlMs !== undefined &&
        (typeof item.ttlMs !== 'number' || !Number.isFinite(item.ttlMs) || item.ttlMs <= 0)
      ) {
        reasons.push(`${label}[${i}].ttlMs: expected a positive finite number`);
      }
      if (
        typeof item.url === 'string' &&
        hasDynOrigin(item.url) &&
        (usesStorage || hasDynamicAuthHeader || item.credentials === 'include')
      ) {
        reasons.push(
          `${label}[${i}]: dynamic URL origin cannot combine with storage slots, dynamic auth headers, or credentials: "include"`,
        );
      }
    }
  };
  validatePrefetchArray(manifest?.frame?.prefetch, 'manifest.json frame.prefetch');
  validatePrefetchArray(manifest?.prefetch, 'manifest.json prefetch');
  if (manifest?.prefetchTokenRefresh !== undefined) {
    const tr = manifest.prefetchTokenRefresh as any;
    if (!tr || typeof tr !== 'object' || Array.isArray(tr)) {
      reasons.push('manifest.json prefetchTokenRefresh: expected an object');
    } else {
      if (typeof tr.url !== 'string' || !tr.url || /[\r\n\0]/.test(tr.url) || hasDynOrigin(tr.url)) {
        reasons.push('manifest.json prefetchTokenRefresh.url: expected a static prefetch URL');
      }
      if (tr.method !== undefined && tr.method !== 'GET' && tr.method !== 'POST') {
        reasons.push('manifest.json prefetchTokenRefresh.method: expected GET or POST');
      }
      if (tr.when !== undefined && tr.when !== 'on401' && tr.when !== 'always') {
        reasons.push('manifest.json prefetchTokenRefresh.when: expected on401 or always');
      }
      if (tr.onFailure !== undefined && tr.onFailure !== 'useStoredHeaders' && tr.onFailure !== 'skip') {
        reasons.push('manifest.json prefetchTokenRefresh.onFailure: expected useStoredHeaders or skip');
      }
      if (!Array.isArray(tr.mappings) || tr.mappings.length === 0 || tr.mappings.length > 4) {
        reasons.push('manifest.json prefetchTokenRefresh.mappings: expected a non-empty array of at most 4 mappings');
      }
    }
  }
  if (manifest?.screens && typeof manifest.screens === 'object' && !Array.isArray(manifest.screens)) {
    for (const [sName, sEntry] of Object.entries<any>(manifest.screens)) {
      validatePrefetchArray(sEntry?.prefetch, `manifest.json screens[${JSON.stringify(sName)}].prefetch`);
    }
  }
  let identity: bigint | undefined, fullHash: bigint | undefined, bakedHash: bigint | undefined;
  for (const name of frames) {
    const frame = join(dir, name);
    if (!existsSync(frame)) {
      if (!Object.hasOwn(files, name) && (name !== defaultFile || manifest?.frame))
        reasons.push(`${name}: declared in manifest.json but missing`);
      continue;
    }
    if (name === defaultFile && !files[name] && !manifest?.frame) {
      reasons.push(`${name} is not part of this manifest.json's build`);
    }
    const baked = bakedHbcHash(readFileSync(frame));
    if (baked === null) {
      reasons.push(`${name} has an invalid baked frame header: rebuild the bundle with \`bake build\``);
    } else if (
      baked !== 0n &&
      existsSync(hbc) &&
      baked !== (identity ??= hbcIdentity(hbc)) &&
      baked !== (fullHash ??= fnv1a64(readFileSync(hbc))) &&
      baked !== (bakedHash ??= computeHbcIdentity(readFileSync(hbc)))
    ) {
      reasons.push(
        `${name} was baked from another app.hbc: the device would not show it (ship the app.hbc and ${name} of one build)`,
      );
    }
  }
  return reasons;
}
