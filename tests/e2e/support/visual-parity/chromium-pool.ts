// Shared per-worker static HTTP server (serving the repository root) and Playwright Chromium pool
// keyed by device scale factor, plus on-demand `dist/web` build for examples not yet built.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { serve } from '../../../parity/lib/serve.ts';
import { chromiumArgs, NO_TEXT_CSS } from '../../parity5/web.ts';
import type { CssMask, Size } from './geometry.ts';
import type { Rgba, TextBox } from './text-aa.ts';

const execFileAsync = promisify(execFile);

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '../../../..');
const BAKE_CLI = path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'bake.js');

/**
 * Invalidate every element's paint once (transparent outline: no layout, no pixels) and restore so
 * photos decoded after initial tile rasterization produce deterministic rounded-clip edges
 * (same technique as `tests/e2e/parity5/web.ts` `REPAINT_ALL`).
 */
const FULL_REPAINT_CSS = '*, *::before, *::after { outline: 1px solid transparent !important; }';

export interface CssBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ChromiumCaptureOptions {
  /** Catalog example directory relative to repo root (e.g. `tests/images`). */
  readonly example: string;
  /** Web path served from repo root (e.g. `/tests/images/dist/web/`). */
  readonly webPath: string;
  /** Initial viewport width and height in CSS px. */
  readonly initialViewport: Size;
  /** Device scale factor matching the native capture. */
  readonly scale: number;
  /** Color scheme matching the native capture. */
  readonly colorScheme: 'light' | 'dark';
  /** Reference CSS (Geist font-face + mobile font-smoothing) injected after load. */
  readonly injectCss: string;
  /** Output path for the reference screenshot PNG. */
  readonly outPng: string;
  /** Optional output path for a no-glyph reference PNG (`NO_TEXT_CSS`) for text AA verification. */
  readonly outNoTextPng?: string;
  /**
   * Optional target-OS `system-ui` font replacement when Chromium runs on a host whose `system-ui`
   * differs from the native target:
   * - `'windows-segoe'`: probes once per worker whether host Windows resolves `system-ui` to a
   *   non-Segoe locale font (e.g. Malgun Gothic on Korean Windows) and maps it to `"Segoe UI"`,
   *   matching `bake-text-windows/src/font.rs` and English Windows CI.
   * - `'android-roboto'`: Chromium runs on Windows/macOS/Linux rather than Android, so maps
   *   `system-ui` to `"Roboto", Arial, Helvetica, sans-serif` (Roboto or its metric-compatible
   *   sans-serif equivalent) to match Android's system font.
   */
  readonly systemUiNormalization?: 'windows-segoe' | 'android-roboto';
  /**
   * Optional CSS selector for the top alignment landmark. When provided alongside
   * `resolveFinalViewport`, the page measures its `getBoundingClientRect().top` and resizes the
   * viewport before taking the screenshot — all in a single navigation.
   */
  readonly landmarkSelector?: string;
  /** Optional callback that turns the measured landmark top (CSS px) into the final viewport size. */
  readonly resolveFinalViewport?: (landmarkWebTopCss: number) => Size;
  /** Optional CSS selectors whose visible rects should be masked (e.g. live animated APNG). */
  readonly maskSelectors?: readonly string[];
}

export interface ChromiumCaptureResult {
  readonly viewportCss: Size;
  readonly landmarkWebTopCss: number | undefined;
  /** Viewport rects (CSS px) of `<img>` and `background-image: url(...)` boxes for `imageAllow`. */
  readonly imageBoxes: readonly CssBox[];
  /** Viewport rects + computed colors of visible text elements for `evaluateTextAa`. */
  readonly textBoxes: readonly TextBox[];
  /** Masks resolved from `maskSelectors` (CSS px relative to viewport). */
  readonly selectorMasks: readonly CssMask[];
}

async function waitForPageReady(page: Page): Promise<void> {
  await page.waitForFunction(() => (document.getElementById('root')?.children.length ?? 0) > 0, null, {
    timeout: 15000,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        [...document.images]
          .filter((img) => {
            if (img.loading !== 'lazy') return true;
            const r = img.getBoundingClientRect();
            return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
          })
          .map((img) => img.decode().catch(() => {})),
      ),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]),
  );
  await page.evaluate(async (css) => {
    const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    await frames();
    style.remove();
    await frames();
  }, FULL_REPAINT_CSS);
}

async function collectVisualBoxes(
  page: Page,
  maskSelectors: readonly string[],
): Promise<{ imageBoxes: CssBox[]; textBoxes: TextBox[]; selectorMasks: CssMask[] }> {
  return page.evaluate(
    (selectors) => {
      const imageBoxes: { x: number; y: number; width: number; height: number }[] = [];
      const textBoxes: {
        x: number;
        y: number;
        width: number;
        height: number;
        color: [number, number, number, number];
      }[] = [];
      const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const colorCache = new Map<string, [number, number, number, number]>();

      const parseRgba = (raw: string): [number, number, number, number] => {
        const cached = colorCache.get(raw);
        if (cached) return cached;
        let rgba: [number, number, number, number] = [0, 0, 0, 255];
        const m = raw.match(/rgba?\(([^)]+)\)/);
        if (m) {
          const parts = m[1].split(/[ ,/]+/).filter(Boolean);
          const r = Math.round(Number(parts[0] ?? 0));
          const g = Math.round(Number(parts[1] ?? 0));
          const b = Math.round(Number(parts[2] ?? 0));
          const aRaw = parts[3] ?? '1';
          const a = aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
          rgba = [r, g, b, Math.round(Math.max(0, Math.min(1, a)) * 255)];
        } else if (canvas) {
          canvas.clearRect(0, 0, 1, 1);
          canvas.fillStyle = raw;
          canvas.fillRect(0, 0, 1, 1);
          const d = canvas.getImageData(0, 0, 1, 1).data;
          rgba = [d[0], d[1], d[2], d[3]];
        }
        colorCache.set(raw, rgba);
        return rgba;
      };

      const SKIP = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE', 'SVG']);
      const visibleClipRect = (el: Element): { left: number; top: number; right: number; bottom: number } | null => {
        const r = el.getBoundingClientRect();
        let left = Math.max(0, r.left);
        let top = Math.max(0, r.top);
        let right = Math.min(window.innerWidth, r.right);
        let bottom = Math.min(window.innerHeight, r.bottom);
        if (right <= left || bottom <= top) return null;

        let cur: Element | null = el;
        while (cur) {
          const cs = getComputedStyle(cur);
          if (cs.position === 'fixed') break;
          const parent = cur.parentElement;
          if (!parent || parent === document.documentElement) break;
          const pcs = getComputedStyle(parent);
          if (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible') {
            const pr = parent.getBoundingClientRect();
            const cl = pr.left + parent.clientLeft;
            const ct = pr.top + parent.clientTop;
            left = Math.max(left, cl);
            top = Math.max(top, ct);
            right = Math.min(right, cl + parent.clientWidth);
            bottom = Math.min(bottom, ct + parent.clientHeight);
            if (right <= left || bottom <= top) return null;
          }
          cur = parent;
        }
        return { left, top, right, bottom };
      };

      for (const el of document.querySelectorAll('*')) {
        const tag = el.tagName;
        if (SKIP.has(tag)) continue;
        const vis = visibleClipRect(el);
        if (!vis) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;

        const isImg = tag === 'IMG';
        const isBgImg = !isImg && /url\(/.test(cs.backgroundImage);
        if (isImg || isBgImg) {
          imageBoxes.push({
            x: vis.left,
            y: vis.top,
            width: vis.right - vis.left,
            height: vis.bottom - vis.top,
          });
        }

        let hasDirectText = false;
        for (const child of el.childNodes) {
          if (child.nodeType === 3 && (child.textContent ?? '').trim().length > 0) {
            hasDirectText = true;
            break;
          }
        }
        if (hasDirectText) {
          const color = parseRgba(cs.color);
          const opacity = parseFloat(cs.opacity);
          const alpha = Number.isFinite(opacity) ? Math.round(color[3] * Math.max(0, Math.min(1, opacity))) : color[3];
          textBoxes.push({
            x: vis.left,
            y: vis.top,
            width: vis.right - vis.left,
            height: vis.bottom - vis.top,
            color: [color[0], color[1], color[2], alpha],
          });
        }
      }

      const selectorMasks: { id: string; rect: [number, number, number, number] }[] = [];
      for (const sel of selectors) {
        let idx = 0;
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
          selectorMasks.push({
            id: idx === 0 ? sel : `${sel}#${idx}`,
            rect: [r.left, r.top, r.width, r.height],
          });
          idx++;
        }
      }

      return { imageBoxes, textBoxes, selectorMasks };
    },
    [...maskSelectors],
  ) as Promise<{ imageBoxes: CssBox[]; textBoxes: TextBox[]; selectorMasks: CssMask[] }>;
}

async function rewriteSystemUiFamily(page: Page, replacement: string): Promise<void> {
  await page.evaluate((rep) => {
    const replaceToken = (val: string): string =>
      val.replace(/\b(?:system-ui|-apple-system|BlinkMacSystemFont)\b/gi, rep);
    const walkRules = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) {
          const ff = rule.style.getPropertyValue('font-family');
          if (ff && /\b(?:system-ui|-apple-system|BlinkMacSystemFont)\b/i.test(ff)) {
            rule.style.setProperty('font-family', replaceToken(ff), rule.style.getPropertyPriority('font-family'));
          }
          const font = rule.style.getPropertyValue('font');
          if (font && /\b(?:system-ui|-apple-system|BlinkMacSystemFont)\b/i.test(font)) {
            rule.style.setProperty('font', replaceToken(font), rule.style.getPropertyPriority('font'));
          }
        } else if ('cssRules' in rule && rule.cssRules) {
          walkRules(rule.cssRules as CSSRuleList);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        walkRules(sheet.cssRules);
      } catch {
        // Cross-origin stylesheet — ignore.
      }
    }
    for (const el of document.querySelectorAll<HTMLElement>('[style]')) {
      const ff = el.style.getPropertyValue('font-family');
      if (ff && /\b(?:system-ui|-apple-system|BlinkMacSystemFont)\b/i.test(ff)) {
        el.style.setProperty('font-family', replaceToken(ff), el.style.getPropertyPriority('font-family'));
      }
    }
  }, replacement);
}

export class ChromiumParityPool {
  private serverPromise: Promise<{ url: string; close: () => Promise<unknown> }> | null = null;
  private readonly browsers = new Map<string, Promise<Browser>>();
  private readonly builtExamples = new Map<string, Promise<void>>();
  private cachedAndroidScale: number | undefined;
  private windowsSystemUiNeedsSegoe: boolean | undefined;

  getAndroidScale(): number | undefined {
    return this.cachedAndroidScale;
  }

  setAndroidScale(scale: number): void {
    this.cachedAndroidScale = scale;
  }

  private async getServer(): Promise<{ url: string; close: () => Promise<unknown> }> {
    if (!this.serverPromise) {
      this.serverPromise = serve(REPO_ROOT);
    }
    return this.serverPromise;
  }

  private async getBrowser(scale: number): Promise<Browser> {
    const key = scale.toFixed(4);
    let promise = this.browsers.get(key);
    if (!promise) {
      promise = chromium.launch({ args: chromiumArgs(scale) });
      this.browsers.set(key, promise);
    }
    return promise;
  }

  /**
   * Probes once per worker whether Chromium on this Windows host resolves `system-ui` to a
   * non-Segoe locale font (e.g. Malgun Gothic on Korean Windows 11). On English Windows CI this
   * returns `false` and no stylesheet normalization is performed.
   */
  private async checkWindowsSystemUiNeedsSegoe(page: Page): Promise<boolean> {
    if (this.windowsSystemUiNeedsSegoe !== undefined) return this.windowsSystemUiNeedsSegoe;
    const cdp = await page.context().newCDPSession(page);
    try {
      await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.id = '__bake_parity_sysui_probe__';
        probe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;font-family:system-ui;font-size:16px;';
        probe.textContent = 'Ag';
        document.body.append(probe);
      });
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 1 });
      const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '#__bake_parity_sysui_probe__',
      });
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      const families = fonts.map((f) => f.familyName);
      this.windowsSystemUiNeedsSegoe = !families.some((f) => f.toLowerCase() === 'segoe ui');
      return this.windowsSystemUiNeedsSegoe;
    } finally {
      await page.evaluate(() => document.getElementById('__bake_parity_sysui_probe__')?.remove()).catch(() => {});
      await cdp.detach().catch(() => {});
    }
  }

  /**
   * Ensures `<example>/dist/web/index.html` exists so native E2E parity runs work even when
   * `node tests/e2e/prepare.ts web` has not been run beforehand.
   */
  async ensureWebBuild(example: string): Promise<void> {
    const indexHtml = path.join(REPO_ROOT, ...example.split('/'), 'dist', 'web', 'index.html');
    if (existsSync(indexHtml)) return;
    let pending = this.builtExamples.get(example);
    if (!pending) {
      const exampleRoot = path.join(REPO_ROOT, ...example.split('/'));
      pending = execFileAsync(process.execPath, [BAKE_CLI, 'build', '--root', exampleRoot, '--target', 'web'], {
        cwd: REPO_ROOT,
        env: { ...process.env, NODE_ENV: 'production' },
        maxBuffer: 16 * 1024 * 1024,
      }).then(() => {
        if (!existsSync(indexHtml)) {
          throw new Error(`bake build --target web did not produce ${indexHtml}`);
        }
      });
      this.builtExamples.set(example, pending);
    }
    await pending;
  }

  async captureReference(options: ChromiumCaptureOptions): Promise<ChromiumCaptureResult> {
    await this.ensureWebBuild(options.example);
    const [server, browser] = await Promise.all([this.getServer(), this.getBrowser(options.scale)]);
    const context = await browser.newContext({
      viewport: { width: options.initialViewport.width, height: options.initialViewport.height },
      deviceScaleFactor: options.scale,
      colorScheme: options.colorScheme,
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'UTC',
    });

    try {
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(String(err)));

      const cleanPath = options.webPath.replace(/^\/+/, '');
      const url = `${server.url}${cleanPath}`;
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => (document.getElementById('root')?.children.length ?? 0) > 0, null, {
        timeout: 15000,
      });

      if (options.injectCss) {
        await page.addStyleTag({ content: options.injectCss });
      }
      if (options.systemUiNormalization === 'windows-segoe' && (await this.checkWindowsSystemUiNeedsSegoe(page))) {
        await rewriteSystemUiFamily(page, '"Segoe UI"');
      } else if (options.systemUiNormalization === 'android-roboto') {
        await rewriteSystemUiFamily(page, '"Roboto", Arial, Helvetica, sans-serif');
      }
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.dispatchEvent(new Event('resize')));
      await page.evaluate(
        () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );

      let landmarkWebTopCss: number | undefined;
      let finalViewport = options.initialViewport;

      if (options.landmarkSelector) {
        const top = await page.evaluate((sel) => {
          const el = document.querySelector(sel);
          return el ? el.getBoundingClientRect().top : null;
        }, options.landmarkSelector);
        if (top === null) {
          throw new Error(`Visual parity landmark selector not found on web page: ${options.landmarkSelector}`);
        }
        landmarkWebTopCss = top;
        if (options.resolveFinalViewport) {
          finalViewport = options.resolveFinalViewport(top);
          if (
            finalViewport.width !== options.initialViewport.width ||
            finalViewport.height !== options.initialViewport.height
          ) {
            await page.setViewportSize(finalViewport);
            await page.evaluate(() => window.dispatchEvent(new Event('resize')));
          }
        }
      }

      await waitForPageReady(page);
      if (pageErrors.length > 0) {
        throw new Error(`Web reference page errors (${options.webPath}):\n${pageErrors.join('\n')}`);
      }

      const { imageBoxes, textBoxes, selectorMasks } = await collectVisualBoxes(page, options.maskSelectors ?? []);
      await page.screenshot({
        path: options.outPng,
        animations: 'disabled',
        caret: 'hide',
        scale: 'device',
      });

      if (options.outNoTextPng) {
        const hide = await page.addStyleTag({ content: NO_TEXT_CSS });
        await page.evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        await page.screenshot({
          path: options.outNoTextPng,
          animations: 'disabled',
          caret: 'hide',
          scale: 'device',
        });
        await hide.evaluate((el) => el.remove());
      }

      return { viewportCss: finalViewport, landmarkWebTopCss, imageBoxes, textBoxes, selectorMasks };
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    const closes: Promise<unknown>[] = [];
    for (const browserPromise of this.browsers.values()) {
      closes.push(browserPromise.then((browser) => browser.close()).catch(() => {}));
    }
    this.browsers.clear();
    if (this.serverPromise) {
      closes.push(this.serverPromise.then((server) => server.close()).catch(() => {}));
      this.serverPromise = null;
    }
    await Promise.all(closes);
  }
}

export type { Rgba, TextBox };
