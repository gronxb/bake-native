import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { comparePixels, compareRects, DEFAULTS } from './verify-compare.ts';

declare const document: any;
declare const getComputedStyle: any;
declare const Node: any;
declare const matchMedia: any;

const sizes: Record<string, [number, number]> = { phone: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
const variants = [
  { scheme: 'light', fontScale: 1, name: 'light' },
  { scheme: 'dark', fontScale: 1, name: 'dark' },
  { scheme: 'light', fontScale: 2, name: 'large-text' },
];
const controls = new Set([
  'button',
  'link',
  'checkbox',
  'combobox',
  'listbox',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'textbox',
]);
const platformRoles = new Set(['swiftUI', 'control', 'sheet', 'header', 'nativeView']);

async function loadAppDependency(require: NodeRequire, name: string): Promise<any> {
  let url: string;
  try {
    url = pathToFileURL(require.resolve(name)).href;
  } catch (cause) {
    throw new Error(`Install ${name} in the test app for capture verification.`, { cause });
  }
  const dependency = await import(url);
  return dependency.default ?? dependency;
}

// Runs in Chromium. Element-child paths match the inspect layout_dump contract.
function measureWeb() {
  const nodes: any[] = [];
  const skip = new Set(['style', 'script', 'template', 'link', 'meta', 'title']);
  const canvas = document.createElement('canvas').getContext('2d');
  const rgba = (color: string) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return (
      '#' +
      [...canvas.getImageData(0, 0, 1, 1).data].map((value: number) => value.toString(16).padStart(2, '0')).join('')
    );
  };
  function walk(parent: any, prefix: string) {
    let index = 0;
    for (const el of parent.children) {
      if (skip.has(el.localName)) continue;
      const path = prefix + index++;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const style = getComputedStyle(el);
      const { x, y, width, height } = el.getBoundingClientRect();
      const text = [...el.childNodes]
        .filter((node: any) => node.nodeType === Node.TEXT_NODE)
        .map((node: any) => node.textContent)
        .join('')
        .trim();
      const overflow = Math.max(
        ['hidden', 'clip'].includes(style.overflowX) ? el.scrollWidth - el.clientWidth : 0,
        ['hidden', 'clip'].includes(style.overflowY) ? el.scrollHeight - el.clientHeight : 0,
      );
      const background =
        style.backgroundImage !== 'none' || Number(style.opacity) !== 1 ? null : rgba(style.backgroundColor);
      nodes.push({
        path,
        tag: el.localName,
        rect: [x, y, width, height],
        text,
        overflow,
        background,
        color: rgba(style.color),
        fontSize: parseFloat(style.fontSize),
        fontWeight: Number(style.fontWeight),
      });
      walk(el, path + '/');
    }
  }
  walk(document.getElementById('root'), '');
  return {
    nodes,
    canvasBackground: [document.body, document.documentElement].map((el: any) => {
      const style = getComputedStyle(el);
      return style.backgroundImage === 'none' ? rgba(style.backgroundColor) : null;
    }),
    documentWidth: document.documentElement.scrollWidth,
    darkCanvas:
      getComputedStyle(document.documentElement).colorScheme.split(' ').includes('dark') &&
      matchMedia('(prefers-color-scheme: dark)').matches,
  };
}

async function webCapture(browser: any, url: string, { width, height, scale, scheme, fontScale, png, touch }: any) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    colorScheme: scheme,
    reducedMotion: 'reduce',
    hasTouch: touch,
  });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error: any) => errors.push(error.message));
    const cdp = await context.newCDPSession(page);
    if (fontScale !== 1)
      await cdp.send('Page.setFontSizes', {
        fontSizes: { standard: Math.round(16 * fontScale), fixed: Math.round(13 * fontScale) },
      });
    const response = await page.goto(url);
    if (!response?.ok()) throw new Error(`Chromium could not load ${url} (HTTP ${response?.status()}).`);
    await page.waitForFunction(() => document.getElementById('root')?.children.length > 0, null, { timeout: 15000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.images]
          .filter((image: any) => image.loading !== 'lazy')
          .map((image: any) => image.decode().catch(() => {})),
      );
    });
    await page.screenshot({ path: png, animations: 'disabled', caret: 'hide', scale: 'device' });
    if (errors.length) throw new Error(errors.join('\n'));
    const dump = await page.evaluate(measureWeb);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const a11y = nodes
      .filter((node: any) => !node.ignored)
      .map((node: any) => ({
        role: node.role?.value,
        name: node.name?.value,
        id: node.backendDOMNodeId,
      }));
    return { ...dump, a11y };
  } finally {
    await context.close();
  }
}

/**
 * The dump without what lies below a platform view. The view is masked as a whole and the web reference draws
 * a stand-in there, so its elements are not judged: neither against Chromium nor by the audits.
 */
function withoutPlatformContent(nodes: any[]): any[] {
  const platform = nodes.filter((node) => platformRoles.has(node.role)).map((node) => node.path + '/');
  return nodes.filter((node) => !platform.some((above) => node.path.startsWith(above)));
}

function flattenA11y(root: any): any[] {
  return [root, ...(root.children ?? []).flatMap(flattenA11y)];
}

async function nativeCapture(ask: (q: any) => Promise<any>, { scheme, fontScale, png }: any) {
  await ask({ query: 'prefer', scheme, font_scale: fontScale });
  const { width, height, scale, source } = await ask({ query: 'capture', path: png });
  const { nodes } = await ask({ query: 'layout_dump' });
  const { root } = await ask({ query: 'a11y' });
  const { canvasBackground } = await ask({ query: 'layout' });
  const errors = await ask({ query: 'errors' });
  if (errors.js_stopped || errors.count)
    throw new Error(errors.errors.map((entry: any) => entry.message).join('\n') || 'Native JavaScript stopped.');
  if (!root || !nodes?.length || ![width, height, scale].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('The native debug host did not provide a rendered root, layout and accessibility tree.');
  return {
    nodes: withoutPlatformContent(nodes),
    a11y: flattenA11y(root),
    canvasBackground: [canvasBackground ?? '#00000000'],
    width: Math.round(width / scale),
    height: Math.round(height / scale),
    scale,
    source,
  };
}

function luminance(channels: number[]): number {
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function paint(color: string | null | undefined, background: number[] | null): number[] | null {
  if (!color || !/^#[\da-f]{8}$/i.test(color)) return null;
  const [r, g, b, a] = color
    .slice(1)
    .match(/../g)!
    .map((part) => parseInt(part, 16) / 255);
  if (a === 1) return [r, g, b];
  return background?.map((base, i) => [r, g, b][i] * a + base * (1 - a)) ?? null;
}

function audit(dump: any, add: (check: string, message: string) => void) {
  for (const node of dump.a11y) {
    if (controls.has(node.role) && !node.name?.trim())
      add('a11y.name', `Unlabeled ${node.role}${node.testId || node.id ? ` (${node.testId || node.id})` : ''}.`);
  }
  const backgrounds = new Map<string, number[] | null>();
  const canvas = dump.canvasBackground.reduceRight(
    (base: number[] | null, color: string | null) => paint(color, base),
    dump.darkCanvas ? [0, 0, 0] : [1, 1, 1],
  );
  for (const node of dump.nodes) {
    const parent = node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '';
    const base = backgrounds.has(parent) ? (backgrounds.get(parent) ?? null) : canvas;
    const background = paint(node.background, base);
    backgrounds.set(node.path, background);
    if (!node.text?.trim() || !node.rect[2] || !node.rect[3] || !background || !node.fontSize) continue;
    const foreground = paint(node.color, background);
    if (!foreground) continue;
    const levels = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    const contrast = (levels[0] + 0.05) / (levels[1] + 0.05);
    const minimum = node.fontSize >= 24 || (node.fontWeight >= 700 && node.fontSize >= 18.67) ? 3 : 4.5;
    if (contrast < minimum)
      add('a11y.contrast', `<${node.tag}> at ${node.path} has ${contrast.toFixed(2)}:1 contrast (needs ${minimum}:1).`);
  }
}

function checkOverflow(base: any, large: any, width: number, add: (check: string, message: string) => void) {
  const nodes = new Map<string, any>(base.nodes.map((node: any) => [node.path, node]));
  if (large.documentWidth > Math.max(width, base.documentWidth) + 1)
    add(
      'text.overflow',
      `Document width grows from ${base.documentWidth}px to ${large.documentWidth}px at 2× text size.`,
    );
  const overflow = (node: any) => {
    if (node.overflow !== undefined) return node.overflow;
    const [x, , w, h] = node.rect;
    const lineHeight = parseFloat(node.lineHeight) || node.fontSize || 0;
    return Math.max(0, -x, x + w - width, lineHeight - h);
  };
  for (const node of large.nodes) {
    const previous = nodes.get(node.path);
    if (previous?.tag !== node.tag || (!node.text && node.overflow === undefined)) continue;
    if (overflow(previous) <= 1 && overflow(node) > 1)
      add(
        'text.overflow',
        `<${node.tag}> at ${node.path} newly overflows by ${overflow(node).toFixed(1)}px at 2× text size.`,
      );
  }
}

function compareCaptureParity(
  PNG: any,
  native: any,
  web: any,
  shot: any,
  ref: any,
  diff: string,
  add: (check: string, message: string) => void,
) {
  const ignored = native.nodes.filter((node: any) => platformRoles.has(node.role));
  const document = [shot.width, shot.height];
  const viewportNodes = (nodes: any[]) => ({
    document,
    nodes: nodes.filter(
      ({ path, rect: [x, y, w, h] }: any) =>
        w > 0 &&
        h > 0 &&
        x + w > 0 &&
        y + h > 0 &&
        x < shot.width &&
        y < shot.height &&
        !ignored.some((node: any) => path === node.path || path.startsWith(node.path + '/')),
    ),
  });
  const rects = compareRects(viewportNodes(native.nodes), viewportNodes(web.nodes), DEFAULTS);
  if (!rects.ok) {
    const first = rects.failed[0];
    add(
      'parity.rect',
      `${rects.failed.length} rect mismatch(es). First <${first.tag}> at ${first.path}: native ${JSON.stringify(first.native)}, Chromium ${JSON.stringify(first.web)}.`,
    );
  }
  const masks = ignored.map(({ path, rect }: any) => ({ id: path, rect }));
  const pixels = comparePixels(PNG, shot.png, ref.png, diff, shot.scale, DEFAULTS, masks);
  if (!pixels.pixels) throw new Error('No pixels left to compare after masking platform views.');
  if (!pixels.ok)
    add(
      'parity.pixel',
      `${pixels.diffPixels} differing pixels (${(100 * pixels.diffRatio).toFixed(2)}%), worst tile ${(100 * pixels.worstTile.ratio).toFixed(2)}%. Diff at ${diff}.`,
    );
  return { rects, pixels, diff };
}

export async function captureVerification({
  root,
  artifacts,
  bundle,
  targets,
  require,
  stage,
  findings,
  captures,
  connect,
}: any) {
  let chromium: any, server: any, browser: any, url: any;
  try {
    const ready = await stage('chromium', async () => {
      ({ chromium } = await loadAppDependency(require, 'playwright'));
      const { preview } = await loadAppDependency(require, 'vite');
      server = await preview({
        configFile: false,
        root,
        build: { outDir: join(bundle, 'web') },
        preview: { host: '127.0.0.1', port: 0 },
        logLevel: 'silent',
      });
      url = server.resolvedUrls?.local[0];
      if (!url) throw new Error('Vite preview did not report a local URL.');
      browser = await chromium.launch({
        args: ['--force-color-profile=srgb', '--disable-lcd-text', '--hide-scrollbars'],
      });
      return `Chromium ${browser.version()}`;
    });
    if (!ready) return;

    const finding = (cell: string) => (check: string, message: string) => findings.push({ check, cell, message });
    const shot = (cell: string, width: number, height: number, scale = 1) => ({
      cell,
      width,
      height,
      scale,
      png: join(artifacts, cell + '.png'),
      evidence: join(artifacts, cell + '.json'),
    });
    const save = async (capture: any, evidence: any) => {
      await writeFile(capture.evidence, JSON.stringify(evidence, null, 2));
      captures.push(capture);
    };
    if (targets.includes('web'))
      for (const [size, [width, height]] of Object.entries(sizes)) {
        await stage(`web/${size}`, async () => {
          let base: any;
          for (const variant of variants) {
            const capture = shot(`web-${size}-${variant.name}`, width, height);
            const dump = await webCapture(browser, url, { ...capture, ...variant });
            const add = finding(capture.cell);
            audit(dump, add);
            if (variant.fontScale === 1 && !base) base = dump;
            if (variant.fontScale !== 1) checkOverflow(base, dump, width, add);
            await save(capture, dump);
          }
          return 'Light, dark and 2× text captures';
        });
      }

    const native = targets.filter((target: string) => target !== 'web');
    if (!native.length) return;
    let open: any, PNG: any;
    if (
      !(await stage('native setup', async () => {
        const hook = join(root, 'bake.verify.ts');
        try {
          ({ default: open } = await import(pathToFileURL(hook).href));
        } catch (cause: any) {
          throw new Error(`Cannot load the app's native capture hook at ${hook}: ${cause.message}`, { cause });
        }
        if (typeof open !== 'function')
          throw new Error(`${hook} must export a default function that opens a debug host.`);
        ({ PNG } = await loadAppDependency(require, 'pngjs'));
        return hook;
      }))
    )
      return;

    for (const target of native)
      for (const size of target === 'mac' ? ['desktop'] : ['phone', 'tablet']) {
        await stage(`${target}/${size}`, async () => {
          const [width, height] = sizes[size];
          const host = await open({ target, size, width, height, bundle: join(bundle, target) });
          try {
            if (!Number.isInteger(host?.pid) || host.pid < 1 || typeof host.close !== 'function')
              throw new Error('The native capture hook must return { pid, close() }.');
            const client = await connect({
              target: target === 'mac' ? 'macos' : 'ios-sim',
              pid: host.pid,
              device: host.device,
              env: host.env,
            });
            const ask = async (query: any) => {
              const { status, reply } = await client.ask(query);
              if (status !== 0) throw new Error(`inspect ${query.query}: ${reply?.error ?? status}`);
              return reply;
            };
            let base: any;
            for (const variant of variants) {
              const capture = shot(`${target}-${size}-${variant.name}`, width, height);
              const dump = await nativeCapture(ask, { ...capture, ...variant });
              Object.assign(capture, { width: dump.width, height: dump.height, scale: dump.scale });
              const add = finding(capture.cell);
              audit(dump, add);
              if (variant.fontScale !== 1) checkOverflow(base, dump, dump.width, add);
              else if (!base) base = dump;
              const ref = shot(capture.cell + '-chromium', dump.width, dump.height, dump.scale);
              const reference = await webCapture(browser, url, { ...ref, ...variant, touch: target === 'ios' });
              await save(ref, reference);
              const comparison = compareCaptureParity(
                PNG,
                dump,
                reference,
                capture,
                ref,
                join(artifacts, capture.cell + '-diff.png'),
                add,
              );
              await save(capture, { ...dump, parity: comparison });
            }
          } finally {
            await host?.close?.();
          }
          return 'Light, dark and 2× text captures with Chromium comparisons';
        });
      }
  } finally {
    await stage('capture cleanup', async () => {
      try {
        await browser?.close();
      } finally {
        await server?.close();
      }
      return 'Capture resources closed';
    });
  }
}
