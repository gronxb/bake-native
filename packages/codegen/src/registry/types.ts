import { createHash } from 'node:crypto';

export const REGISTRY_FORMAT = 2;
export const LOCK_FORMAT = 1;
export const LOCK_FILE = 'bake-modules.json';
export const LEGACY_LOCK_FILE = 'oct-modules.json'; // bake-legacy-name
/** Where modules go in an app: native/<name>/. */
export const MODULES_DIR = 'native';
/** native/<name> names that are not modules (native/views holds the app's native view specs). */
export const RESERVED_MODULE_DIRS = new Set(['views', 'generated']);
/** The official registry's alias (bake.config.ts `registries` adds others). */
export const OFFICIAL = 'bakenative';
/** The official registry when bake does not run from a checkout: this repository's registry/, which the docs site serves (docs/scripts/copy-registry.ts). */
export const OFFICIAL_URL = 'https://bake-native.com/r/bake';
export const NATIVE_TARGETS = ['ios', 'android', 'mac', 'windows'];
export const ALL_TARGETS = ['web', ...NATIVE_TARGETS];

export const MODULE_SLUG = /^[a-z][a-z0-9-]*$/;
export const REGISTRY_VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export type RegistryKind = 'module' | 'view';

export type ModuleFileRole = 'spec' | 'client' | 'impl' | 'test' | 'doc';

export interface ClassifiedFile {
  role: ModuleFileRole;
  platforms: string[];
}

export interface ModuleFile extends ClassifiedFile {
  path: string;
}

export interface RegistryIndexFile extends ModuleFile {
  sha256: string;
}

export interface RegistryItemFile extends RegistryIndexFile {
  content: string;
}

export interface ModuleMeta {
  $schema?: string;
  name: string;
  version: string;
  description: string;
  kind?: RegistryKind;
  bake?: string;
  oct?: string; // bake-legacy-name
  dependencies?: string[];
  /** By version: what the author of an app has to do or know when an upgrade reaches it. */
  upgradeNotes?: Record<string, string>;
}

export interface RegistryItem {
  format: number;
  name: string;
  module: string;
  kind?: RegistryKind;
  version: string;
  description: string;
  bake?: string;
  oct?: string; // bake-legacy-name
  dependencies: string[];
  upgradeNotes?: Record<string, string>;
  platforms: string[];
  files: RegistryItemFile[];
  sha256?: string;
}

export interface RegistryIndexVersion {
  module: string;
  kind?: RegistryKind;
  description: string;
  bake?: string;
  dependencies: string[];
  platforms: string[];
  files: RegistryIndexFile[];
  sha256: string;
}

export interface RegistryIndexModule {
  latest: string;
  description: string;
  versions: Record<string, RegistryIndexVersion>;
}

export interface RegistryIndex {
  $comment?: string;
  format: number;
  name?: string;
  modules: Record<string, RegistryIndexModule>;
}

export type RegistryLocation = string | { url: string; headers?: Record<string, string> };

export interface OpenRegistryEntry extends RegistryIndexVersion {
  name: string;
  version: string;
  latest: string;
}

export interface OpenedRegistry {
  base: string;
  label: string;
  index: RegistryIndex;
  entry(name: string, version?: string): OpenRegistryEntry;
  item(name: string, version?: string): Promise<RegistryItem & { sha256: string }>;
}

export interface LockEntry {
  registry: string;
  module: string;
  kind?: RegistryKind;
  version: string;
  sha256?: string;
  files: Record<string, string>;
}

export interface ModulesLock {
  $comment?: string;
  format: number;
  modules: Record<string, LockEntry>;
}

export interface AppModule {
  name: string;
  module: string;
  kind: RegistryKind;
  dir: string;
  files: ModuleFile[];
  platforms: string[];
}

export const sha256 = (text: string): string => createHash('sha256').update(normalize(text)).digest('hex');

/** Text as the registry stores and hashes it: LF line ends (a CRLF checkout is the same file). */
export const normalize = (text: unknown): string => String(text).replace(/\r\n/g, '\n');
