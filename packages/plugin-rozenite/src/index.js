// Public entrypoint for @bake-native/plugin-rozenite (zero runtime dependencies).
import { discoverRozenitePlugins, resolvePluginAssetPath, toDevToolsViewId } from './discovery.js';
import { renderRozeniteEmbedderScript } from './embedder.js';
import { createRozeniteHost } from './host.js';
import { renderNativeRozenitePreamble, renderWebRozenitePreamble } from './preambles.js';

export {
  createRozeniteHost,
  discoverRozenitePlugins,
  renderNativeRozenitePreamble,
  renderRozeniteEmbedderScript,
  renderWebRozenitePreamble,
  resolvePluginAssetPath,
  toDevToolsViewId,
};

/**
 * BakePlugin enabling Rozenite DevTools plugins in `bake dev` (inert in production `bake build`).
 *
 * ```ts
 * // bake.config.ts
 * import { defineConfig } from 'bake-native';
 * import { pluginRozenite } from '@bake-native/plugin-rozenite';
 *
 * export default defineConfig({
 *   plugins: [pluginRozenite()],
 * });
 * ```
 */
export function pluginRozenite(options = {}) {
  return {
    name: 'bake:plugin-rozenite',
    apply: 'dev',
    async configureDevTools(api, ctx) {
      if (options.enabled === false) return;
      const host = await createRozeniteHost(ctx.root, {
        ...options,
        runtimeVersion: ctx.runtimeVersion,
      });
      api.addMiddleware((req, res, pathname) => host.handleRequest(req, res, pathname));
      api.addEmbedderScript(() =>
        renderRozeniteEmbedderScript({
          mountPath: api.mountPath,
          panels: host.panels,
          pluginDisplay: host.pluginDisplay,
          destroyOnDetachPlugins: host.destroyOnDetachPlugins,
        }),
      );
      api.addNativeDevPreamble(() => renderNativeRozenitePreamble());
      api.addWebDevPreamble(() => renderWebRozenitePreamble());
      api.addDevOnlyModulePattern(/(?:^~?|\/)node_modules\/@rozenite\/[^/]+\//);
      api.onClose(() => host.dispose());
    },
  };
}
