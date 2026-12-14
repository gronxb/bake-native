import type { IncomingMessage, ServerResponse } from 'node:http';

export interface RozenitePanelManifest {
  name: string;
  source: string;
}

export interface RozenitePluginManifest {
  name: string;
  panels: RozenitePanelManifest[];
}

export interface DiscoveredRozenitePlugin {
  name: string;
  slug: string;
  packageRoot: string;
  distDir: string;
  manifest: RozenitePluginManifest;
}

export interface RozenitePluginOptions {
  /** Enable or disable Rozenite plugin discovery and hosting (default: `true`). */
  enabled?: boolean;
  /** Explicit allow-list of Rozenite plugin package names (disables auto-discovery when set). */
  include?: readonly string[];
  /** Package names excluded from Rozenite auto-discovery. */
  exclude?: readonly string[];
  /** Plugin package names whose panel iframes are destroyed on tab hide/switch. */
  destroyOnDetachPlugins?: readonly string[];
  /** Panel layout inside Chrome DevTools: `'sidebar'` (one Rozenite tab) or `'tabs'` (top-level tabs). */
  pluginDisplay?: 'sidebar' | 'tabs';
}

export interface EmbedderRozenitePanel {
  pluginName: string;
  pluginSlug: string;
  panelName: string;
  url: string;
}

export interface RozeniteHost {
  readonly plugins: DiscoveredRozenitePlugin[];
  readonly panels: EmbedderRozenitePanel[];
  readonly pluginDisplay: 'sidebar' | 'tabs';
  readonly destroyOnDetachPlugins: string[];
  readonly officialMiddlewareLoaded: boolean;
  handleRequest(req: IncomingMessage, res: ServerResponse, pathname: string): boolean;
  dispose(): Promise<void>;
}

export declare function toDevToolsViewId(pluginSlug: string, index: number): string;
export declare function discoverRozenitePlugins(
  projectRoot: string,
  options?: RozenitePluginOptions,
): DiscoveredRozenitePlugin[];
export declare function resolvePluginAssetPath(distDir: string, relativeUrlPath: string): string | null;
export declare function createRozeniteHost(
  projectRoot: string,
  options?: RozenitePluginOptions & { runtimeVersion?: string },
): Promise<RozeniteHost>;
export declare function renderRozeniteEmbedderScript(options: {
  mountPath?: string;
  panels: readonly EmbedderRozenitePanel[];
  pluginDisplay?: 'sidebar' | 'tabs';
  destroyOnDetachPlugins?: readonly string[];
}): string;
export declare function renderNativeRozenitePreamble(): string;
export declare function renderWebRozenitePreamble(): string;

/** Returns a `BakePlugin` enabling Rozenite DevTools plugins during `bake dev`. */
export declare function pluginRozenite(options?: RozenitePluginOptions): {
  readonly name: string;
  readonly apply: 'dev';
  configureDevTools(api: any, ctx: any): Promise<void>;
};
