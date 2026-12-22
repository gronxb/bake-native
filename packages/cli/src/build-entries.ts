import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { appModules, parseModuleSpec, webSpec } from '@bake-native/codegen';
import { coreSource as here } from './toolchain.js';
import { sha256 } from './native-chunks.ts';
import { octaneRenderer } from './build-bundle.ts';
import { BUILD_FAVICON_FILE, withFavicon } from './web-favicon.ts';

// ---------------------------------------------------------------- project

/** Writes `file` only when its content differs, through a rename: builds of the same root for
 *  different targets run in parallel (pnpm check) and must never read a half-written entry. */
function writeEntry(file: string, content: string | Buffer): void {
  if (
    existsSync(file) &&
    (typeof content === 'string' ? readFileSync(file, 'utf8') === content : readFileSync(file).equals(content))
  )
    return;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

/** Stage app-owned fonts under URL-safe names. Both renderers then use the usual CSS asset pipeline. */
function configuredFontStyles(gen: string, settings: any[]): string[] {
  return settings.map((face: any) => {
    if (typeof face === 'string') return join(here, '..', 'fonts', face + '.css');
    const bytes = face.read();
    const ext = extname(face.file).toLowerCase();
    const stem = basename(face.file, extname(face.file)).replace(/[^a-z0-9_-]/gi, '_') || 'font';
    const asset = stem + ext;
    const dir = join(gen, 'fonts', sha256(bytes).slice(0, 16));
    mkdirSync(dir, { recursive: true });
    writeEntry(join(dir, asset), bytes);
    const css = `@font-face { font-family: ${JSON.stringify(face.family)}; src: url("./${asset}"); font-weight: ${face.weight}; font-style: ${face.style}; }\n`;
    const sheet = join(dir, `${sha256(css).slice(0, 16)}.css`);
    writeEntry(sheet, css);
    return sheet;
  });
}

/**
 * Generated entries live in <root>/.bake; the entry is src/App.{js,tsx,tsrx} (+ src/styles.css). `styles`
 * (`bake build --style`) are global stylesheets loaded between the control baseline and the app's
 * own CSS: package specifiers or absolute paths.
 */
export function prepare(
  root: string,
  styles: string[] = [],
  locales: string[] = [],
  renderer?: string,
  fontSettings: any[] = [],
  adapterStyles: string[] = [],
  screens?: {
    names: string[];
    defaultScreen: string;
    entries: { name: string; entry?: string; default: boolean }[];
    allHaveEntries: boolean;
  },
  /** The app icon (bake.config.ts `app.icon`, an absolute PNG path): the web page's favicon. */
  webIcon?: string,
): string {
  const react = renderer === 'react';
  const plain = renderer === 'vanilla';
  const source = react ? 'src/App.tsx' : 'src/App.tsrx';
  const gen = join(root, '.bake');
  mkdirSync(gen, { recursive: true });
  // Control baseline first (same on every target), then --style sheets, then the app's global CSS.
  const sheets = [
    ...[...configuredFontStyles(gen, fontSettings), ...styles].map((s) => `import ${JSON.stringify(s)};`),
    existsSync(join(root, 'src/styles.css')) ? `import '../src/styles.css';` : '',
  ];
  const controls = `import ${JSON.stringify(join(here, 'controls.css'))};`;
  // The adapter's own stylesheets come before the app's, on every target (React: the defaults of
  // View and Text, which the app's rules override).
  const css = [controls, ...adapterStyles.map((s) => `import ${JSON.stringify(s)};`), ...sheets].join('\n');
  const hasScreenEntries = Boolean(screens?.entries.some((s) => s.entry));
  let entryImports: string;
  let pickComponent: string;
  if (hasScreenEntries && screens) {
    const screenRuntimeImport = `import { screen as __bakeScreen } from ${JSON.stringify(join(here, 'screen.js'))};`;
    const uniqueEntries = new Map<string, string>();
    const importLines = [screenRuntimeImport];
    if (!screens.allHaveEntries) {
      importLines.push(`import * as __bakeApp from '../${source}';`);
    }
    let idx = 0;
    for (const s of screens.entries) {
      if (s.entry && !uniqueEntries.has(s.entry)) {
        const varName = `__bakeScreenMod_${idx++}`;
        uniqueEntries.set(s.entry, varName);
        importLines.push(`import * as ${varName} from ${JSON.stringify(`../${s.entry}`)};`);
      }
    }
    entryImports = importLines.join('\n');
    const pickFn = react
      ? `const __bakePick = (mod, label) => { const c = mod.default ?? mod.App ?? Object.values(mod).find((v) => typeof v === 'function'); if (!c) throw new Error(label + ' must export a component'); return c; };`
      : `const __bakePick = (mod, label) => { const c = mod.App ?? mod.default ?? Object.values(mod).find((v) => typeof v === 'function'); if (!c) throw new Error(label + ' must export a component'); return c; };`;
    const mapEntries = screens.entries.map((s) => {
      const modRef = s.entry ? uniqueEntries.get(s.entry)! : '__bakeApp';
      const label = s.entry ?? source;
      return `  ${JSON.stringify(s.name)}: __bakePick(${modRef}, ${JSON.stringify(label)}),`;
    });
    pickComponent = [
      pickFn,
      `const __bakeScreenEntries = {\n${mapEntries.join('\n')}\n};`,
      `const __bakeActiveScreen = __bakeScreen();`,
      `const C = __bakeScreenEntries[__bakeActiveScreen] ?? __bakeScreenEntries[${JSON.stringify(screens.defaultScreen)}];`,
    ].join('\n');
  } else {
    const screenRuntimeImport = `import { __resolveRegisteredScreen as __bakeResolveRegisteredScreen } from ${JSON.stringify(join(here, 'screen.js'))};`;
    entryImports = [screenRuntimeImport, `import * as App from '../${source}';`].join('\n');
    const pick = react
      ? [
          `const __bakeExplicitApp = App.App ?? App.default;`,
          `const C = __bakeExplicitApp ?? __bakeResolveRegisteredScreen()?.Component;`,
          `if (!C) throw new Error('${source} must export a component (App or default) or call registerScreen(...)');`,
        ].join('\n')
      : [
          `const __bakeExplicitApp = App.App ?? App.default ?? Object.values(App).find((v) => typeof v === 'function');`,
          `const C = __bakeExplicitApp ?? __bakeResolveRegisteredScreen()?.Component;`,
          `if (!C) throw new Error('${source} must export a component (App or default) or call registerScreen(...)');`,
        ].join('\n');
    pickComponent = pick;
  }
  writeEntry(
    join(gen, 'native-entry.js'),
    plain
      ? [css, "import '../src/App.js';"].join('\n')
      : [
          css,
          entryImports,
          `import { mount } from ${JSON.stringify(react ? '@bake-native/react/renderer' : octaneRenderer)};`,
          pickComponent,
          `mount(C);`,
        ].join('\n'),
  );
  // The web implementations of the app's modules (native/<name>/*.web.ts register themselves with
  // registerWebModule) load before the app.
  // Each one's spec glue (<Name>Spec.js) checks the arguments of its calls as the hosts do.
  const webModules = appModules(root).flatMap((m: any) => {
    if (m.kind === 'view') return [];
    const impls = m.files.filter((f: any) => f.role === 'impl' && f.platforms.includes('web'));
    const spec = m.files.find((f: any) => f.role === 'spec');
    const glue: string[] = [];
    if (impls.length && spec) {
      const parsed = parseModuleSpec(readFileSync(join(m.dir, spec.path), 'utf8'), `native/${m.name}/${spec.path}`);
      mkdirSync(join(gen, 'native/web'), { recursive: true });
      writeEntry(
        join(gen, `native/web/${parsed.name}Spec.js`),
        webSpec(parsed, { source: `native/${m.name}/${spec.path}` }),
      );
      glue.push(`import ${JSON.stringify(`./native/web/${parsed.name}Spec.js`)};`);
    }
    return [...glue, ...impls.map((f: any) => `import ${JSON.stringify(`../native/${m.name}/${f.path}`)};`)];
  });
  const webDirection = locales.length
    ? [
        `import { dir } from ${JSON.stringify(join(here, 'locale.js'))};`,
        `if (!document.documentElement.hasAttribute('dir')) document.documentElement.dir = dir();`,
      ]
    : [];
  writeEntry(
    join(gen, 'web-entry.js'),
    plain
      ? [css, ...webModules, ...webDirection, "import '../src/App.js';"].join('\n')
      : [
          css,
          ...webModules,
          entryImports,
          react
            ? `import { createElement } from 'react'; import { createRoot } from 'react-dom/client';`
            : `import { createRoot } from 'octane';`,
          pickComponent,
          ...webDirection,
          `const __bakeRoot = createRoot(document.getElementById('root'));`,
          react
            ? `const __bakeRender = () => __bakeRoot.render(createElement(C, globalThis.__bakeInitialProps || null));`
            : `const __bakeRender = () => __bakeRoot.render(C, globalThis.__bakeInitialProps || {});`,
          // bake dev: the dev client renders the app again once a render error has unmounted it and
          // new JavaScript ran (dev-web-client.ts). Set before the first render, which can throw too.
          `if (import.meta.hot) { window.__bakeRenderApp = __bakeRender; window.dispatchEvent(new Event('bake:render')); }`,
          `__bakeRender();`,
        ].join('\n'),
  );
  // The app icon as the page's favicon: next to index.html, so the bundler hashes and emits it.
  const favicon = join(gen, BUILD_FAVICON_FILE);
  if (webIcon) copyFileSync(webIcon, favicon);
  else rmSync(favicon, { force: true });
  writeEntry(
    join(gen, 'index.html'),
    withFavicon(
      `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="root"></div><script type="module" src="./web-entry.js"></script></body></html>
`,
      webIcon && './' + BUILD_FAVICON_FILE,
    ),
  );
  return gen;
}
