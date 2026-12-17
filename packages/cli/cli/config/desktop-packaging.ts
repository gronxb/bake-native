import {
  isValidMsixIdentityName,
  isValidMsixPublisher,
  type ResolvedMsixInstaller,
} from '../../src/desktop-signing.ts';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import { locate, resolveContainedRelativePath, validateNoSymlinksAndNonEmpty } from './source.ts';
import {
  type FailFn,
  type ResolvedDmgInstaller,
  type ResolvedNsisInstaller,
  type ResolvedResource,
  WIN_RESERVED_NAMES,
} from './types.ts';

const MAC_RESERVED_RESOURCES = new Set([
  'bundle',
  'shell.json',
  'bakenativepackage.json',
  'appicon.icns',
  'third_party_notices.txt',
  'third_party_notices.json',
]);

const WIN_RESERVED_RESOURCES = new Set([
  'bundle',
  'shell.json',
  'bakenativepackage.json',
  'uninstall.exe',
  'hermesvm.dll',
  'bakenative_hermes.dll',
  'msvcp140.dll',
  'vcruntime140.dll',
  'vcruntime140_1.dll',
  'third_party_notices.txt',
  'third_party_notices.json',
]);

const NSIS_HOOK_MACRO_RE = /!macro\s+NSIS_HOOK_(?:PREINSTALL|POSTINSTALL|PREUNINSTALL|POSTUNINSTALL)\b/;
const MSIX_VERSION_RE = /^\d+\.\d+\.\d+\.\d+$/;

export function validateWindowsProductName(name: string, text: string, fail: FailFn): void {
  const where = locate(text, 'name') || locate(text, 'app');
  if (
    name.length > 64 ||
    /[\u0000-\u001f"`$<>:/\\|?*]/.test(name) ||
    /[.\s]$/.test(name) ||
    WIN_RESERVED_NAMES.test(name)
  ) {
    fail(
      where,
      `app.name "${name}" is not valid for a Windows NSIS installer (use 1-64 characters without ", \`, $, <>:/\\|?*, trailing dot/space, or Windows reserved names)`,
    );
  }
}

export function validateResources(
  raw: unknown,
  target: 'mac' | 'windows',
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedResource[] {
  if (raw === undefined) return [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.resources must be an object mapping destination paths to relative source paths`);
  }
  const reserved = target === 'mac' ? MAC_RESERVED_RESOURCES : WIN_RESERVED_RESOURCES;
  const seenLower = new Set<string>();
  const destList: string[] = [];
  const out: ResolvedResource[] = [];

  for (const [dest, srcRaw] of Object.entries(raw as Record<string, unknown>)) {
    const field = `${fieldPrefix}.resources[${JSON.stringify(dest)}]`;
    if (
      !dest ||
      dest.startsWith('/') ||
      dest.endsWith('/') ||
      dest.includes('\\') ||
      dest.startsWith('./') ||
      dest.includes('*')
    ) {
      fail(
        where,
        `${field}: destination key must be a clean relative path without leading "./", trailing "/", backslashes, or globs`,
      );
    }
    const segments = dest.split('/');
    for (const seg of segments) {
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(seg) || seg === '.' || seg === '..' || WIN_RESERVED_NAMES.test(seg)) {
        fail(where, `${field}: invalid destination segment "${seg}"`);
      }
    }
    const lower = dest.toLowerCase();
    if (seenLower.has(lower)) {
      fail(where, `${field}: duplicate destination path (case-insensitive collision)`);
    }
    const topLower = segments[0].toLowerCase();
    if (reserved.has(topLower) || reserved.has(lower)) {
      fail(where, `${field}: collides with a reserved ${target} bundle path "${segments[0]}"`);
    }
    for (const prev of destList) {
      const prevLower = prev.toLowerCase();
      if (lower.startsWith(`${prevLower}/`) || prevLower.startsWith(`${lower}/`)) {
        fail(where, `${field}: overlaps with resource destination "${prev}"`);
      }
    }
    seenLower.add(lower);
    destList.push(dest);

    const src = resolveContainedRelativePath(srcRaw, field, rootDir, where, fail, undefined, undefined, fs);
    const st = fs.lstatSync(src);
    if (st.isDirectory()) {
      validateNoSymlinksAndNonEmpty(src, field, where, fail, fs);
      out.push({ dest, src, isDir: true });
    } else if (st.isFile()) {
      out.push({ dest, src, isDir: false });
    } else {
      fail(where, `${field}: source must be a regular file or directory`);
    }
  }
  return out;
}

export function validatePoint(raw: unknown, field: string, where: string, fail: FailFn): [number, number] | undefined {
  if (raw === undefined) return undefined;
  if (
    !Array.isArray(raw) ||
    raw.length !== 2 ||
    !raw.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 8192)
  ) {
    fail(where, `${field} must be a [x, y] pair of numbers from 0 to 8192`);
  }
  return [Math.round(raw[0]), Math.round(raw[1])];
}

export function validateDmg(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedDmgInstaller | undefined {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) return { styled: false };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.dmg must be true, false, or an options object`);
  }
  const allowed = ['volumeName', 'background', 'window', 'iconSize', 'textSize', 'appPosition', 'applicationsPosition'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.dmg.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  let volumeName: string | undefined;
  if (obj.volumeName !== undefined) {
    if (typeof obj.volumeName !== 'string' || !/^(?!\s*$)[^\u0000-\u001f/:`$"]{1,64}$/.test(obj.volumeName)) {
      fail(where, `${fieldPrefix}.dmg.volumeName must be 1-64 characters without /, :, ", \`, or $`);
    }
    volumeName = obj.volumeName;
  }
  const background =
    obj.background === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.background,
          `${fieldPrefix}.dmg.background`,
          rootDir,
          where,
          fail,
          /\.(?:png|tiff?)$/i,
          'a relative .png or .tiff image path',
          fs,
        );
  let win: ResolvedDmgInstaller['window'];
  if (obj.window !== undefined) {
    if (obj.window === null || typeof obj.window !== 'object' || Array.isArray(obj.window)) {
      fail(where, `${fieldPrefix}.dmg.window must be { x?, y?, width, height }`);
    }
    const w = obj.window as Record<string, unknown>;
    for (const key of Object.keys(w)) {
      if (!['x', 'y', 'width', 'height'].includes(key)) {
        fail(where, `unknown key ${fieldPrefix}.dmg.window.${key}`);
      }
    }
    const width = w.width;
    const height = w.height;
    const x = w.x ?? 200;
    const y = w.y ?? 120;
    if (typeof width !== 'number' || !Number.isSafeInteger(width) || width < 200 || width > 4096) {
      fail(where, `${fieldPrefix}.dmg.window.width must be an integer from 200 to 4096`);
    }
    if (typeof height !== 'number' || !Number.isSafeInteger(height) || height < 150 || height > 4096) {
      fail(where, `${fieldPrefix}.dmg.window.height must be an integer from 150 to 4096`);
    }
    if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0 || x > 8192) {
      fail(where, `${fieldPrefix}.dmg.window.x must be an integer from 0 to 8192`);
    }
    if (typeof y !== 'number' || !Number.isSafeInteger(y) || y < 0 || y > 8192) {
      fail(where, `${fieldPrefix}.dmg.window.y must be an integer from 0 to 8192`);
    }
    win = { x, y, width, height };
  }
  let iconSize: number | undefined;
  if (obj.iconSize !== undefined) {
    if (
      typeof obj.iconSize !== 'number' ||
      !Number.isSafeInteger(obj.iconSize) ||
      obj.iconSize < 16 ||
      obj.iconSize > 512
    ) {
      fail(where, `${fieldPrefix}.dmg.iconSize must be an integer from 16 to 512`);
    }
    iconSize = obj.iconSize;
  }
  let textSize: number | undefined;
  if (obj.textSize !== undefined) {
    if (
      typeof obj.textSize !== 'number' ||
      !Number.isSafeInteger(obj.textSize) ||
      obj.textSize < 10 ||
      obj.textSize > 16
    ) {
      fail(where, `${fieldPrefix}.dmg.textSize must be an integer from 10 to 16`);
    }
    textSize = obj.textSize;
  }
  const appPosition = validatePoint(obj.appPosition, `${fieldPrefix}.dmg.appPosition`, where, fail);
  const applicationsPosition = validatePoint(
    obj.applicationsPosition,
    `${fieldPrefix}.dmg.applicationsPosition`,
    where,
    fail,
  );
  const styled = Boolean(
    background || win || iconSize !== undefined || textSize !== undefined || appPosition || applicationsPosition,
  );
  return { volumeName, background, window: win, iconSize, textSize, appPosition, applicationsPosition, styled };
}

export function validateNsis(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedNsisInstaller | undefined {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) return { mode: 'generated', installMode: 'perUser' };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.nsis must be true, false, or an options object`);
  }
  const allowed = ['installMode', 'hooks', 'script'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.nsis.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  if (obj.script !== undefined) {
    if (obj.installMode !== undefined || obj.hooks !== undefined) {
      fail(where, `${fieldPrefix}.nsis.script cannot be combined with installMode or hooks`);
    }
    const script = resolveContainedRelativePath(
      obj.script,
      `${fieldPrefix}.nsis.script`,
      rootDir,
      where,
      fail,
      /\.nsi$/i,
      'a relative .nsi script path',
      fs,
    );
    return { mode: 'script', script };
  }
  const installMode = obj.installMode ?? 'perUser';
  if (installMode !== 'perUser' && installMode !== 'perMachine') {
    fail(where, `${fieldPrefix}.nsis.installMode must be 'perUser' or 'perMachine'`);
  }
  let hooks: string | undefined;
  if (obj.hooks !== undefined) {
    hooks = resolveContainedRelativePath(
      obj.hooks,
      `${fieldPrefix}.nsis.hooks`,
      rootDir,
      where,
      fail,
      /\.nsh$/i,
      'a relative .nsh hooks file path',
      fs,
    );
    const body = fs.readFileSync(hooks, 'utf8');
    if (!NSIS_HOOK_MACRO_RE.test(body)) {
      fail(
        where,
        `${fieldPrefix}.nsis.hooks (${obj.hooks}) must define at least one of NSIS_HOOK_PREINSTALL, NSIS_HOOK_POSTINSTALL, NSIS_HOOK_PREUNINSTALL, or NSIS_HOOK_POSTUNINSTALL`,
      );
    }
  }
  return { mode: 'generated', installMode, hooks };
}

export function validateMsix(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedMsixInstaller | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.msix must be an options object with { publisher, ... }`);
  }
  const allowed = ['identityName', 'publisher', 'publisherDisplayName', 'logo', 'minVersion', 'maxVersionTested'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.msix.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  if (typeof obj.publisher !== 'string' || !isValidMsixPublisher(obj.publisher)) {
    fail(
      where,
      `${fieldPrefix}.msix.publisher must be an X.500 distinguished name matching your certificate (e.g. "CN=Example Studio")`,
    );
  }
  let identityName: string | undefined;
  if (obj.identityName !== undefined) {
    if (typeof obj.identityName !== 'string' || !isValidMsixIdentityName(obj.identityName)) {
      fail(where, `${fieldPrefix}.msix.identityName must be 3-50 ASCII letters, digits, dots, or hyphens`);
    }
    identityName = obj.identityName;
  }
  let publisherDisplayName: string | undefined;
  if (obj.publisherDisplayName !== undefined) {
    if (
      typeof obj.publisherDisplayName !== 'string' ||
      !obj.publisherDisplayName.trim() ||
      /[\u0000-\u001f]/.test(obj.publisherDisplayName)
    ) {
      fail(where, `${fieldPrefix}.msix.publisherDisplayName must be a non-empty single-line string`);
    }
    publisherDisplayName = obj.publisherDisplayName.trim();
  }
  const logo =
    obj.logo === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.logo,
          `${fieldPrefix}.msix.logo`,
          rootDir,
          where,
          fail,
          /\.png$/i,
          'a relative .png logo path',
          fs,
        );
  const minVersion = obj.minVersion === undefined ? '10.0.19041.0' : obj.minVersion;
  if (typeof minVersion !== 'string' || !MSIX_VERSION_RE.test(minVersion)) {
    fail(where, `${fieldPrefix}.msix.minVersion must be a 4-part Windows version such as '10.0.19041.0'`);
  }
  const maxVersionTested = obj.maxVersionTested === undefined ? '10.0.26100.0' : obj.maxVersionTested;
  if (typeof maxVersionTested !== 'string' || !MSIX_VERSION_RE.test(maxVersionTested)) {
    fail(where, `${fieldPrefix}.msix.maxVersionTested must be a 4-part Windows version such as '10.0.26100.0'`);
  }
  return {
    identityName,
    publisher: obj.publisher.trim(),
    publisherDisplayName,
    logo,
    minVersion,
    maxVersionTested,
  };
}
