import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { InlineConfig, UserConfig } from 'vite';
import type { PlainFileNotice } from './plugins/package-files.ts';

/** Vite build keys managed exclusively by BakeNative. */
export const MANAGED_VITE_BUILD_KEYS = [
  'lib',
  'outDir',
  'write',
  'watch',
  'ssr',
  'rollupOptions',
  'rolldownOptions',
] as const;

export type ManagedViteBuildKey = (typeof MANAGED_VITE_BUILD_KEYS)[number];

/** User-facing `vite` options accepted in `bake.config.ts`. */
export type BakeViteOptions = Omit<UserConfig, 'root' | 'build'> & {
  /** Forwarded by Bake's defineConfig and consumed before merging Vite options. */
  reactNativeCompat?: boolean;
  build?: Omit<NonNullable<UserConfig['build']>, ManagedViteBuildKey>;
};

/** Minimal PostCSS interface shared with CSS lowering. */
export type PostcssModule = Record<'parse' | 'stringify' | 'rule' | 'decl' | 'comment', (...args: any[]) => any>;

/** Generic bundler build/dev invocation contract exposed by `@bake-native/bundler-vite`. */
export interface ViteBundlerTools {
  parseAst: (code: string) => any;
  build: (base?: InlineConfig) => Promise<any>;
  createServer: (base?: InlineConfig) => Promise<any>;
}

/** A compiled JS chunk emitted by a bundler build. */
export interface BundlerChunkOutput {
  type: 'chunk';
  fileName: string;
  code: string;
  [key: string]: any;
}

/** A non-JS asset (e.g. CSS) emitted by a bundler build. */
export interface BundlerAssetOutput {
  type: 'asset';
  fileName: string;
  source: string | Uint8Array;
  [key: string]: any;
}

/** A single chunk or asset emitted by a bundler build. */
export type BundlerOutput = BundlerChunkOutput | BundlerAssetOutput;

/** Parameters for building the web production bundle. */
export interface WebBuildParams {
  root: string;
  /** The absolute path of the app's public folder (`resolvePublicDir`), or false. */
  publicDir: string | false;
  outDir: string;
  isReact: boolean;
  sourcemap?: boolean | 'hidden';
  plugins: any[];
  define: Record<string, string>;
  /** Whether a module, by its id, has to run before the code of the app (the web side of a native module). */
  loadFirst?: (id: string) => boolean;
}

/** Parameters for building a native (Hermes) production or dev-HMR bundle. */
export interface NativeBuildParams {
  root: string;
  entryFile: string;
  /** The module with the renderer's `mount`, as the entry imports it: its packages are the runtime. */
  rendererEntry: string;
  /** Target platform (`'ios' | 'android' | 'mac' | 'windows' | 'web'`). Non-web targets enable `'bake-native'`. */
  target?: string;
  isReact: boolean;
  hmr: boolean;
  refreshEntryFile?: string;
  /** Whether the runtime gets a file of its own in every app, not only in one with an `import()`. */
  resumableVendorSplit?: boolean;
  plugins: any[];
  define: Record<string, string>;
  /** Called once for each package that has a file for browsers where a native target takes its plain one. */
  onPlainFile?: (notice: PlainFileNotice) => void;
  realpath?: (path: string) => string;
}

/** Parameters for building an independent native Web Worker IIFE bundle. */
export interface WorkerBuildParams {
  root: string;
  entryPath: string;
  stem: string;
  /** Target platform (`'ios' | 'android' | 'mac' | 'windows' | 'web'`). Non-web targets enable `'bake-native'`. */
  target?: string;
  define: Record<string, string>;
  plugins?: any[];
}

/** Parameters for configuring the web dev server. */
export interface WebDevServerParams {
  root: string;
  projectRoot: string;
  /** The absolute path of the app's public folder (`resolvePublicDir`), or false. */
  publicDir: string | false;
  cacheDir: string;
  isReact: boolean;
  define: Record<string, string>;
  plugins: any[];
  refreshPluginFactory?: ((options: Record<string, any>) => any) | undefined;
  httpServer: Server;
  fsAllow: string[];
  onHotUpdateHandled: () => void;
}

/** Tracked HMR broadcast counters during a single dev release round. */
export interface HotSendStats {
  updates: number;
  reload: boolean;
}

/** Result of walking the dev server module graph from entry URLs. */
export interface DevModuleWalkResult {
  errors: any[];
  ids: Set<string>;
}

/** High-level wrapper over the Vite client dev server used by `bake dev`. */
export interface WebDevServerSession {
  transformIndexHtml(url: string, html: string): Promise<string>;
  handleMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): void;
  transformModule(url: string): Promise<any>;
  getModuleByUrl(url: string): Promise<any>;
  walkModules(entryUrls: readonly string[]): Promise<DevModuleWalkResult>;
  onFileChange(file: string): void;
  /** The module id that an import leads to, or null. */
  resolveImport(source: string, importer: string): Promise<string | null>;
  /** The files with an `import.meta.glob` whose pattern matches `file`, which came or went. */
  globImporters(file: string, exists: boolean): Promise<string[]>;
  /** The stylesheet files the server has compiled. */
  stylesheets(): string[];
  /** Whether a module that the server has compiled depends on `file`. */
  isImported(file: string): boolean;
  invalidateAll(): void;
  invalidateModuleById(id: string): { invalidated: boolean; file?: string };
  sendHot(eventOrPayload: any, data?: any): void;
  onHot(event: string, listener: (data: any, client: any) => void): void;
  resetHotStats(): void;
  getHotStats(): HotSendStats;
  emitFileChange(file: string): void;
  /**
   * Tells the server that `file` was added, changed or removed, when it is in the public folder.
   * Returns whether it is. The server lists that folder once, when it starts.
   */
  updatePublicFile(file: string): boolean;
  reload(): void;
  close(): Promise<void>;
}

/** Rule parsed from `tsconfig.json#compilerOptions.paths`. */
export interface TsconfigPathRule {
  prefix: string;
  suffix: string;
  exact: boolean;
  targets: string[];
}

/** Collector holding diagnostic findings accumulated by a bundler plugin. */
export interface FindingCollector<T> {
  errors: T[];
}

/** Where the imports of the app led to (`createImportLedger`). */
export interface ImportLedger {
  plugin: {
    name: string;
    enforce: 'pre';
    resolveId: {
      order: 'pre';
      handler(this: any, source: string, importer: string | undefined, options?: any): Promise<any>;
    };
  };
  /** Asks every import again. Returns the files with an import that leads to another file now. */
  changed(ask: (source: string, importer: string) => Promise<string | null>): Promise<Set<string>>;
  /** Forgets the imports of a file whose text changed, or all of them. */
  forget(file?: string): void;
}

/** Per-module finding ledger for incremental dev server checks. */
export interface FindingLedger<T> {
  of(ids: Iterable<string>): T[];
  /** The files with a finding. */
  files(): string[];
  reset: {
    name: string;
    enforce: 'pre';
    load(id: string): null;
  };
  wrap<P extends Record<string, any> | null | undefined | false>(plugin: P): P;
}
