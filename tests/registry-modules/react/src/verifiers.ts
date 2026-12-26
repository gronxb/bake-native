import { Platform } from '@bake-native/core';
import { ActivityResult } from '../native/activity-result/ActivityResult.native';
import { AppInfo } from '../native/app-info/AppInfo.native';
import { Audio } from '../native/audio/Audio.native';
import { Biometrics } from '../native/biometrics/Biometrics.native';
import { Clipboard } from '../native/clipboard/Clipboard.native';
import { Crypto } from '../native/crypto/Crypto.native';
import { FileSystem } from '../native/file-system/FileSystem.native';
import { Haptics } from '../native/haptics/Haptics.native';
import { Hinge } from '../native/hinge/Hinge.native';
import { Lifecycle } from '../native/lifecycle/Lifecycle.native';
import { Linking } from '../native/linking/Linking.native';
import { Location } from '../native/location/Location.native';
import { Network } from '../native/network/Network.native';
import { Notifications } from '../native/notifications/Notifications.native';
import { Permissions } from '../native/permissions/Permissions.native';
import { ScreenUtils } from '../native/screen-utils/ScreenUtils.native';
import { SecureStorage } from '../native/secure-storage/SecureStorage.native';
import { Share } from '../native/share/Share.native';
import { Sqlite } from '../native/sqlite/Sqlite.native';
import { StoreReview } from '../native/store-review/StoreReview.native';
import { folderProblem } from './app-folders.ts';

export type ModuleSlug =
  | 'app-info'
  | 'store-review'
  | 'secure-storage'
  | 'linking'
  | 'clipboard'
  | 'haptics'
  | 'share'
  | 'permissions'
  | 'activity-result'
  | 'file-system'
  | 'lifecycle'
  | 'biometrics'
  | 'network'
  | 'notifications'
  | 'location'
  | 'audio'
  | 'screen-utils'
  | 'hinge'
  | 'crypto'
  | 'sqlite';

export interface ModuleEntry {
  slug: ModuleSlug;
  title: string;
  category: string;
}

export interface ModuleCategory {
  id: string;
  label: string;
  modules: ModuleEntry[];
}

export const MODULE_CATEGORIES: ModuleCategory[] = [
  {
    id: 'system',
    label: 'System (7)',
    modules: [
      { slug: 'app-info', title: 'AppInfo', category: 'System' },
      { slug: 'store-review', title: 'StoreReview', category: 'System' },
      { slug: 'secure-storage', title: 'SecureStorage', category: 'System' },
      { slug: 'linking', title: 'Linking', category: 'System' },
      { slug: 'clipboard', title: 'Clipboard', category: 'System' },
      { slug: 'haptics', title: 'Haptics', category: 'System' },
      { slug: 'share', title: 'Share', category: 'System' },
    ],
  },
  {
    id: 'behavior-primitives',
    label: 'Behavior Primitives (4)',
    modules: [
      { slug: 'permissions', title: 'Permissions', category: 'Behavior Primitives' },
      { slug: 'activity-result', title: 'ActivityResult', category: 'Behavior Primitives' },
      { slug: 'file-system', title: 'FileSystem', category: 'Behavior Primitives' },
      { slug: 'lifecycle', title: 'Lifecycle', category: 'Behavior Primitives' },
    ],
  },
  {
    id: 'device-hardware',
    label: 'Device & Hardware (7)',
    modules: [
      { slug: 'biometrics', title: 'Biometrics', category: 'Device & Hardware' },
      { slug: 'network', title: 'Network', category: 'Device & Hardware' },
      { slug: 'notifications', title: 'Notifications', category: 'Device & Hardware' },
      { slug: 'location', title: 'Location', category: 'Device & Hardware' },
      { slug: 'audio', title: 'Audio', category: 'Device & Hardware' },
      { slug: 'screen-utils', title: 'ScreenUtils', category: 'Device & Hardware' },
      { slug: 'hinge', title: 'Hinge', category: 'Device & Hardware' },
    ],
  },
  {
    id: 'storage-security',
    label: 'Storage & Security (2)',
    modules: [
      { slug: 'crypto', title: 'Crypto', category: 'Storage & Security' },
      { slug: 'sqlite', title: 'Sqlite', category: 'Storage & Security' },
    ],
  },
];

export const ALL_MODULES: ModuleEntry[] = MODULE_CATEGORIES.flatMap((c) => c.modules);

const MODULE_SLUG_SET = new Set<ModuleSlug>(ALL_MODULES.map((m) => m.slug));

export function createInitialResults(): Record<ModuleSlug, string> {
  const out = {} as Record<ModuleSlug, string>;
  for (const m of ALL_MODULES) {
    out[m.slug] = `${m.slug}: idle`;
  }
  return out;
}

export function normalizeModuleSlug(raw: unknown): ModuleSlug | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'all') return null;
  return MODULE_SLUG_SET.has(trimmed as ModuleSlug) ? (trimmed as ModuleSlug) : null;
}

export function resolveInitialModule(propModule?: string): ModuleSlug | null {
  if (typeof propModule === 'string' && propModule.trim().length > 0) {
    return normalizeModuleSlug(propModule);
  }
  if (import.meta.env.BAKE_TARGET === 'web') {
    const search = globalThis.location?.search ?? '';
    if (search) {
      return normalizeModuleSlug(new URLSearchParams(search).get('module'));
    }
  } else {
    const init = (globalThis as { __bakeInitialProps?: { module?: unknown } }).__bakeInitialProps;
    return normalizeModuleSlug(init?.module);
  }
  return null;
}

function errorCode(e: unknown): string | undefined {
  return (e as { code?: string } | null)?.code;
}

function errorMessage(e: unknown): string {
  const code = errorCode(e);
  const msg = e instanceof Error ? e.message : String(e);
  return code ? `${code} ${msg}` : msg;
}

async function expectRejectCode(fn: () => Promise<unknown>, expectedCode: string, label: string): Promise<void> {
  let caught: unknown = null;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  if (!caught) {
    throw new Error(`${label} resolved (expected ${expectedCode})`);
  }
  const code = errorCode(caught);
  if (code !== expectedCode) {
    throw new Error(`${label} rejected with ${code ?? 'unknown'} (expected ${expectedCode})`);
  }
}

const VALID_PERMISSION_STATES = new Set(['granted', 'denied', 'undetermined', 'restricted', 'limited']);
const VALID_LIFECYCLE_STATES = new Set(['active', 'inactive', 'background']);
const VALID_NETWORK_TYPES = new Set(['none', 'wifi', 'cellular', 'ethernet', 'other', 'unknown']);
const VALID_ORIENTATIONS = new Set(['portrait', 'portraitUpsideDown', 'landscapeLeft', 'landscapeRight', 'unknown']);
const HELLO_SHA256 = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';

export interface VerifyOutcome {
  ok: boolean;
  text: string;
}

async function verifyModuleImpl(slug: ModuleSlug): Promise<string> {
  switch (slug) {
    case 'app-info': {
      const a = AppInfo;
      if (typeof a.osName !== 'string' || a.osName.length === 0) {
        throw new Error(`invalid osName: ${String(a.osName)}`);
      }
      if (typeof a.osVersion !== 'string') {
        throw new Error(`invalid osVersion: ${String(a.osVersion)}`);
      }
      void a.bundleId;
      void a.appVersion;
      void a.buildNumber;
      void a.deviceModel;
      void a.deviceName;
      return `app-info: pass os=${a.osName}`;
    }

    case 'clipboard': {
      try {
        await Clipboard.writeText('bake-e2e-clip');
        const got = await Clipboard.readText();
        if (got !== 'bake-e2e-clip') {
          throw new Error(`expected "bake-e2e-clip", got ${JSON.stringify(got)}`);
        }
        return 'clipboard: pass roundtrip=bake-e2e-clip';
      } catch (e) {
        const code = errorCode(e);
        if (code === 'E_PERMISSION' || code === 'E_UNAVAILABLE') {
          return `clipboard: pass gated=${code}`;
        }
        throw e;
      }
    }

    case 'haptics': {
      Haptics.impact('light');
      Haptics.notification('success');
      Haptics.selection();
      return import.meta.env.BAKE_TARGET === 'windows'
        ? 'haptics: pass unsupported-target=windows'
        : 'haptics: pass impact+notification+selection';
    }

    case 'linking': {
      const canOpen = await Linking.canOpenURL('https://bake-native.com/');
      if (typeof canOpen !== 'boolean') {
        throw new Error(`canOpenURL returned ${typeof canOpen}`);
      }
      const initial = await Linking.getInitialURL();
      if (initial !== null && typeof initial !== 'string') {
        throw new Error(`getInitialURL returned ${typeof initial}`);
      }
      const initialSync = Linking.getInitialURLSync();
      if (initialSync !== null && typeof initialSync !== 'string') {
        throw new Error(`getInitialURLSync returned ${typeof initialSync}`);
      }
      return `linking: pass canOpen=${canOpen} initial=${initial === null ? 'null' : 'string'}`;
    }

    case 'share': {
      await expectRejectCode(() => Share.share({}), 'E_ARGUMENT', 'Share.share({})');
      return 'share: pass empty=E_ARGUMENT';
    }

    case 'store-review': {
      const available = await StoreReview.isAvailable();
      if (typeof available !== 'boolean') {
        throw new Error(`isAvailable returned ${typeof available}`);
      }
      return `store-review: pass available=${available}`;
    }

    case 'secure-storage': {
      const key = 'bake-e2e-mod-check';
      const val = 'bake-secret-val';
      try {
        await SecureStorage.setItem(key, val);
        const asyncVal = await SecureStorage.getItem(key);
        const syncVal = SecureStorage.getItemSync(key);
        await SecureStorage.deleteItem(key);
        const afterDel = await SecureStorage.getItem(key);
        if (asyncVal !== val || syncVal !== val || afterDel !== null) {
          throw new Error(`roundtrip mismatch async=${asyncVal} sync=${syncVal} after=${afterDel}`);
        }
        return 'secure-storage: pass roundtrip=ok';
      } catch (e) {
        if (errorCode(e) === 'E_UNAVAILABLE') {
          return 'secure-storage: pass unavailable=E_UNAVAILABLE';
        }
        throw e;
      }
    }

    case 'permissions': {
      const st = await Permissions.status('camera');
      const ask = await Permissions.canAskAgain('camera');
      if (!VALID_PERMISSION_STATES.has(st)) {
        throw new Error(`unexpected permission state: ${String(st)}`);
      }
      if (typeof ask !== 'boolean') {
        throw new Error(`canAskAgain returned ${typeof ask}`);
      }
      const reported = st === 'restricted' ? 'unavailable' : st;
      return `permissions: pass camera=${reported} ask=${ask}`;
    }

    case 'activity-result': {
      await expectRejectCode(
        () => ActivityResult.pickMedia({ selectionLimit: 0 }),
        'E_ARGUMENT',
        'pickMedia(selectionLimit=0)',
      );
      await expectRejectCode(
        () => ActivityResult.pickMedia({ quality: 2 }),
        'E_ARGUMENT',
        'pickMedia(quality=2)',
      );
      await expectRejectCode(
        () => ActivityResult.openAuthSession('javascript:alert(1)', 'myapp://cb'),
        'E_ARGUMENT',
        'openAuthSession(javascript url)',
      );
      await expectRejectCode(
        () => ActivityResult.openAuthSession('https://example.com', 'javascript:evil'),
        'E_ARGUMENT',
        'openAuthSession(javascript redirect)',
      );
      return 'activity-result: pass validated=4/4';
    }

    case 'file-system': {
      const dir = `${FileSystem.cacheDirectory}bake-e2e-fs-check/`;
      const fileA = `${dir}a.txt`;
      const fileB = `${dir}b.txt`;
      const fileC = `${dir}c.txt`;
      await FileSystem.delete(dir, { idempotent: true });
      try {
        await FileSystem.makeDirectory(dir, { intermediates: true });
        await FileSystem.writeAsString(fileA, 'hello-bake-fs');
        const info = await FileSystem.getInfo(fileA);
        if (!info.exists || info.isDirectory) {
          throw new Error(`unexpected file info: ${JSON.stringify(info)}`);
        }
        const read = await FileSystem.readAsString(fileA);
        if (read !== 'hello-bake-fs') {
          throw new Error(`readAsString mismatch: ${JSON.stringify(read)}`);
        }
        await FileSystem.copy(fileA, fileB);
        await FileSystem.move(fileB, fileC);
        const entries = await FileSystem.readDirectory(dir);
        if (!entries.includes('a.txt') || !entries.includes('c.txt')) {
          throw new Error(`unexpected readDirectory entries: ${JSON.stringify(entries)}`);
        }
        await expectRejectCode(
          () => FileSystem.readDirectory(fileA),
          'E_ARGUMENT',
          'readDirectory(file)',
        );
      } finally {
        await FileSystem.delete(dir, { idempotent: true }).catch(() => {});
      }
      return 'file-system: pass crud+dir+err=ok';
    }

    case 'lifecycle': {
      const state = Lifecycle.getState();
      if (!VALID_LIFECYCLE_STATES.has(state)) {
        throw new Error(`unexpected lifecycle state: ${String(state)}`);
      }
      const stop = Lifecycle.onStateChange(() => {});
      if (typeof stop !== 'function') {
        throw new Error('onStateChange did not return unsubscribe function');
      }
      stop();
      return `lifecycle: pass state=${state} sub=ok`;
    }

    case 'biometrics': {
      const available = await Biometrics.isAvailable();
      const enrolled = await Biometrics.isEnrolled();
      const types = await Biometrics.supportedTypes();
      if (typeof available !== 'boolean' || typeof enrolled !== 'boolean') {
        throw new Error('isAvailable/isEnrolled must return booleans');
      }
      if (!Array.isArray(types) || (types as string[]).includes('none')) {
        throw new Error(`invalid supportedTypes: ${JSON.stringify(types)}`);
      }
      await expectRejectCode(
        () => Biometrics.authenticate({ promptMessage: '   ' }),
        'E_ARGUMENT',
        'authenticate(blank)',
      );
      return `biometrics: pass available=${available} types=${types.length} arg=E_ARGUMENT`;
    }

    case 'network': {
      const st = await Network.getState();
      if (typeof st.isConnected !== 'boolean' || typeof st.isInternetReachable !== 'boolean') {
        throw new Error(`invalid network booleans: ${JSON.stringify(st)}`);
      }
      if (!VALID_NETWORK_TYPES.has(st.connectionType)) {
        throw new Error(`unexpected connectionType: ${String(st.connectionType)}`);
      }
      const stop = Network.onChange(() => {});
      if (typeof stop !== 'function') {
        throw new Error('Network.onChange did not return unsubscribe function');
      }
      stop();
      return `network: pass connected=${st.isConnected} type=${st.connectionType}`;
    }

    case 'notifications': {
      await expectRejectCode(
        () => Notifications.scheduleLocal({ title: '  ' }),
        'E_ARGUMENT',
        'scheduleLocal(blank title)',
      );
      await expectRejectCode(
        () => Notifications.scheduleLocal({ title: 'ok', delaySeconds: -1 }),
        'E_ARGUMENT',
        'scheduleLocal(delaySeconds=-1)',
      );
      await expectRejectCode(
        () => Notifications.setBadgeCount(-1),
        'E_ARGUMENT',
        'setBadgeCount(-1)',
      );
      const badge = await Notifications.getBadgeCount();
      if (typeof badge !== 'number' || badge < 0) {
        throw new Error(`invalid badge count: ${String(badge)}`);
      }
      const stopRecv = Notifications.onReceive(() => {});
      const stopResp = Notifications.onResponse(() => {});
      stopRecv();
      stopResp();
      return `notifications: pass validated=3 pending=${badge}`;
    }

    case 'location': {
      await expectRejectCode(
        () => Location.configureWatch({ distanceInterval: -5 }),
        'E_ARGUMENT',
        'configureWatch(distanceInterval=-5)',
      );
      await expectRejectCode(
        () => Location.getCurrentPosition({ timeIntervalMs: -1 }),
        'E_ARGUMENT',
        'getCurrentPosition(timeIntervalMs=-1)',
      );
      await Location.configureWatch({ accuracy: 'balanced', distanceInterval: 10, timeIntervalMs: 1000 });
      const perm = await Permissions.status('location');
      const enabled = perm === 'granted';
      return `location: pass enabled=${enabled} arg=E_ARGUMENT`;
    }

    case 'audio': {
      await expectRejectCode(() => Audio.load(''), 'E_ARGUMENT', 'Audio.load("")');
      await expectRejectCode(() => Audio.seek(-1), 'E_ARGUMENT', 'Audio.seek(-1)');
      await expectRejectCode(() => Audio.setVolume(2), 'E_ARGUMENT', 'Audio.setVolume(2)');
      const status = await Audio.getStatus();
      if (typeof status.isLoaded !== 'boolean' || typeof status.isPlaying !== 'boolean') {
        throw new Error(`invalid audio status: ${JSON.stringify(status)}`);
      }
      await Audio.unload();
      const stop = Audio.onStatusUpdate(() => {});
      stop();
      return `audio: pass loaded=${status.isLoaded} arg=E_ARGUMENT unload=ok`;
    }

    case 'hinge': {
      const available = Hinge.isAvailable();
      const sample = Hinge.getState();
      const stop = Hinge.onChange(() => {});
      stop();
      if (typeof available !== 'boolean' || (sample !== null && (!available ||
          !Number.isFinite(sample.angle) || sample.angle < 0 || sample.angle > 180 ||
          !['unknown', 'closed', 'partiallyOpen', 'fullyOpen'].includes(sample.status)))) {
        throw new Error('Invalid hinge state');
      }
      return `hinge: pass available=${available}`;
    }

    case 'screen-utils': {
      await expectRejectCode(() => ScreenUtils.setBrightness(2), 'E_ARGUMENT', 'setBrightness(2)');
      await expectRejectCode(() => ScreenUtils.setBrightness(-0.1), 'E_ARGUMENT', 'setBrightness(-0.1)');
      try {
        const b = await ScreenUtils.getBrightness();
        if (typeof b !== 'number' || !Number.isFinite(b)) {
          throw new Error(`invalid brightness: ${String(b)}`);
        }
      } catch (e) {
        if (errorCode(e) !== 'E_UNAVAILABLE') throw e;
      }
      const orientation = await ScreenUtils.getOrientation();
      if (!VALID_ORIENTATIONS.has(orientation)) {
        throw new Error(`unexpected orientation: ${String(orientation)}`);
      }
      await ScreenUtils.setKeepAwake(false);
      const stop = ScreenUtils.onOrientationChange(() => {});
      stop();
      return `screen-utils: pass orientation=${orientation} arg=E_ARGUMENT`;
    }

    case 'crypto': {
      const digest = await Crypto.digestString('SHA-256', 'hello');
      if (digest !== HELLO_SHA256) {
        throw new Error(`SHA-256 mismatch: ${digest}`);
      }
      const sig = await Crypto.hmac({ algorithm: 'SHA-256', key: 'secret', data: 'hello' });
      if (!/^[0-9a-f]{64}$/.test(sig)) {
        throw new Error(`invalid HMAC hex: ${sig}`);
      }
      await expectRejectCode(
        () => Crypto.hmac({ algorithm: 'SHA-256', key: '', data: 'hello' }),
        'E_ARGUMENT',
        'Crypto.hmac(empty key)',
      );
      const r16 = await Crypto.randomBytes(16);
      if (!/^[0-9a-f]{32}$/.test(r16)) {
        throw new Error(`invalid randomBytes(16): length=${r16.length}`);
      }
      const variantNibble = (8 + (parseInt(r16.slice(16, 17), 16) & 3)).toString(16);
      const uuid = `${r16.slice(0, 8)}-${r16.slice(8, 12)}-4${r16.slice(13, 16)}-${variantNibble}${r16.slice(17, 20)}-${r16.slice(20, 32)}`;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid)) {
        throw new Error(`invalid uuid: ${uuid}`);
      }
      const r70k = await Crypto.randomBytes(70000);
      if (r70k.length !== 140000) {
        throw new Error(`invalid randomBytes(70000): length=${r70k.length}`);
      }
      await expectRejectCode(() => Crypto.randomBytes(0), 'E_ARGUMENT', 'Crypto.randomBytes(0)');
      return 'crypto: pass sha256+hmac+rand+uuid=ok';
    }

    case 'sqlite': {
      let db: string;
      try {
        db = await Sqlite.open(':memory:');
      } catch (e) {
        if (errorCode(e) === 'E_UNAVAILABLE') {
          return 'sqlite: pass unavailable=E_UNAVAILABLE';
        }
        throw e;
      }
      try {
        await Sqlite.execute(db, 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, note TEXT)');
        const ins = await Sqlite.execute(db, 'INSERT INTO items (name, note) VALUES (?, ?)', ['alpha', null]);
        if (ins.changes !== 1) {
          throw new Error(`expected changes=1, got ${ins.changes}`);
        }
        const q = await Sqlite.query(db, 'SELECT name, note FROM items WHERE name = ?', ['alpha']);
        if (
          q.columns.length !== 2 ||
          q.rows.length !== 1 ||
          q.rows[0]?.[0] !== 'alpha' ||
          q.rows[0]?.[1] !== null
        ) {
          throw new Error(`unexpected query result: ${JSON.stringify(q)}`);
        }
        await expectRejectCode(() => Sqlite.execute(db, '   '), 'E_ARGUMENT', 'Sqlite.execute(blank)');
        await Sqlite.executeBatch(db, [
          "INSERT INTO items (name, note) VALUES ('beta', 'ok')",
          "INSERT INTO items (name, note) VALUES ('gamma', 'ok')",
        ]);
        const cnt = await Sqlite.query(db, 'SELECT COUNT(*) FROM items');
        if (Number(cnt.rows[0]?.[0]) !== 3) {
          throw new Error(`expected count=3, got ${JSON.stringify(cnt.rows)}`);
        }
        await Sqlite.close(db);
        await Sqlite.close(db);
        return 'sqlite: pass crud+batch+close=ok';
      } finally {
        await Sqlite.close(db).catch(() => {});
      }
    }
  }
}

export async function runVerifier(slug: ModuleSlug): Promise<VerifyOutcome> {
  try {
    // Before the first write of any module: nothing here may touch a folder of the user.
    const { documentDirectory, cacheDirectory, tempDirectory } = FileSystem;
    const problem = folderProblem(Platform.OS, { documentDirectory, cacheDirectory, tempDirectory });
    if (problem) throw new Error(problem);
    const text = await verifyModuleImpl(slug);
    return { ok: true, text };
  } catch (e) {
    return { ok: false, text: `${slug}: fail ${errorMessage(e)}` };
  }
}
