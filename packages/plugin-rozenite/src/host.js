// Zero-dependency Rozenite HTTP asset host (with optional `@rozenite/middleware` interop).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { discoverRozenitePlugins, resolvePluginAssetPath } from './discovery.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

export async function createRozeniteHost(projectRoot, options = {}) {
  const plugins = discoverRozenitePlugins(projectRoot, options);
  const destroyOnDetachPlugins = [...(options.destroyOnDetachPlugins ?? [])];
  const pluginDisplay = options.pluginDisplay ?? 'sidebar';
  const runtimeVersion = options.runtimeVersion ?? '0.0.0';

  let officialInstance = null;
  if (options.enabled !== false) {
    try {
      const req = createRequire(join(projectRoot, 'package.json'));
      const middlewareEntry = req.resolve('@rozenite/middleware', { paths: [projectRoot] });
      const mod = await import(pathToFileURL(middlewareEntry).href);
      if (typeof mod?.initializeRozenite === 'function') {
        officialInstance = await mod.initializeRozenite(
          {
            projectRoot,
            integration: 'lynx',
            ...(options.include ? { include: [...options.include] } : {}),
            ...(options.exclude ? { exclude: [...options.exclude] } : {}),
            destroyOnDetachPlugins,
            pluginDisplay,
            logLevel: 'warn',
          },
          runtimeVersion,
        );
      }
    } catch {
      officialInstance = null;
    }
  }

  const pluginBySlug = new Map(plugins.map((p) => [p.slug, p]));
  const panels = plugins.flatMap((plugin) =>
    plugin.manifest.panels.map((panel) => ({
      pluginName: plugin.name,
      pluginSlug: plugin.slug,
      panelName: panel.name,
      url: `/rozenite/plugins/${plugin.slug}/${panel.source.replace(/^\.?\//, '')}`,
    })),
  );

  return {
    plugins,
    panels,
    pluginDisplay,
    destroyOnDetachPlugins,
    officialMiddlewareLoaded: officialInstance !== null,
    handleRequest(req, res, pathname) {
      if (
        officialInstance &&
        (pathname === '/rozenite' ||
          pathname.startsWith('/rozenite/') ||
          pathname === '/agent' ||
          pathname.startsWith('/agent/'))
      ) {
        officialInstance.middleware(req, res, () => {
          if (!res.writableEnded) res.writeHead(404).end('Not found');
        });
        return true;
      }

      if (pathname !== '/rozenite' && !pathname.startsWith('/rozenite/')) {
        return false;
      }

      const sub = pathname === '/rozenite' ? '/app/config' : pathname.slice('/rozenite'.length);

      if (sub === '/app/config') {
        const body = JSON.stringify({
          installedPlugins: plugins.map((p) => p.name),
          destroyOnDetachPlugins,
          runtimeVersion,
          hostIntegration: 'bakenative',
          pluginDisplay,
          plugins: plugins.map((p) => ({
            name: p.name,
            slug: p.slug,
            panels: p.manifest.panels.map((panel) => ({
              name: panel.name,
              source: panel.source,
              url: `/rozenite/plugins/${p.slug}/${panel.source.replace(/^\.?\//, '')}`,
            })),
          })),
        });
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(body);
        return true;
      }

      if (sub.startsWith('/plugins/')) {
        const rest = sub.slice('/plugins/'.length);
        const slash = rest.indexOf('/');
        if (slash <= 0) {
          res.writeHead(404).end('Plugin not found');
          return true;
        }
        const slug = rest.slice(0, slash);
        const assetRel = rest.slice(slash + 1);
        const plugin = pluginBySlug.get(slug);
        if (!plugin) {
          res.writeHead(404).end('Plugin not found');
          return true;
        }
        const assetPath = resolvePluginAssetPath(plugin.distDir, assetRel);
        if (!assetPath) {
          res.writeHead(403).end('Forbidden');
          return true;
        }
        let body;
        try {
          body = readFileSync(assetPath);
        } catch {
          res.writeHead(404).end('Not found');
          return true;
        }
        const ext = extname(assetPath).toLowerCase();
        res.writeHead(200, {
          'content-type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        res.end(body);
        return true;
      }

      res.writeHead(404).end('Not found');
      return true;
    },
    async dispose() {
      await officialInstance?.dispose?.().catch(() => {});
    },
  };
}
