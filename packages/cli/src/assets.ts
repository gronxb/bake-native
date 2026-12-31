// Image assets of `bake build`.
//
// Every image an app names by a relative path becomes a bundle asset: copied to
// dist/<target>/assets/<name>.<hash8>.<ext> (content hash), listed in manifest.json (`assets`:
// natural size, format, bytes, sha256) and referenced by its asset URL:
//   - native targets: `asset://<name>.<hash8>.<ext>` (hosts read it from the bundle's assets/;
//     the core knows its natural size from the manifest, so the first screen reserves its box)
//   - web: `./assets/<name>.<hash8>.<ext>` next to index.html (`<img src>` strings in
//     components); imports and CSS url() on the web stay Vite's own hashed assets.
// Sources: `<img src="./a.png">` and `<video poster="./a.png">` in components (.tsrx / .jsx /
// .tsx), `url(./a.png)` in CSS and <style> blocks, and `import a from './a.png'` (native: the
// module's default export is the asset URL). Formats: PNG, JPEG, WebP, GIF (the first frame is
// drawn) and SVG, recognised by their bytes; anything else, a missing file or a path outside the
// project is a build error.
// Media: `<video src="./clip.mp4">` and `import clip from './clip.mp4'` become assets the same way
// (MP4 / M4V / MOV, what every platform player decodes; listed without a size), played by the
// host from the bundle's assets/ (bake_document::media).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { svgDataSource, svgHasText, svgImageTextMessage } from '@bake-native/core/host';

/** [start, end) of each `@font-face { ... }` block of a stylesheet (strings and comments skipped). */
function fontFaceSpans(css: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /@font-face\s*\{/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    let depth = 0,
      i = m.index + m[0].length - 1,
      quote = '';
    for (; i < css.length; i++) {
      const c = css[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === '/' && css[i + 1] === '*') {
        const e = css.indexOf('*/', i + 2);
        i = e < 0 ? css.length : e + 1;
      } else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
    }
    out.push([m.index, i + 1]);
    re.lastIndex = i + 1;
  }
  return out;
}

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
/** Image files `bake build` refuses (named so the error says why). */
const OTHER_IMAGE = /\.(avif|bmp|ico|tiff?|heic|heif|jxl|apng)(\?.*)?$/i;
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i;
/** Video files every native player decodes (H.264 / HEVC / AAC in an MP4 or QuickTime file). */
export const MEDIA_FILE = /\.(mp4|m4v|mov)(\?.*)?$/i;
/** Video files `bake build` refuses: not every platform player decodes them. */
const OTHER_MEDIA = /\.(webm|ogv|ogg|mkv|avi|wmv|flv|3gp)(\?.*)?$/i;

/** A `data:` URI of an SVG, in a string or an unquoted url(). */
const DATA_SVG = /(["'`])(data:image\/svg\+xml(?:\\.|(?!\1)[^\\])*)\1|url\(\s*(data:image\/svg\+xml[^"')\s]*)\s*\)/gi;

/** The format of an encoded image from its bytes, or null. */
export function imageFormat(b: Buffer): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  const head = b.toString('utf8', 0, Math.min(b.length, 4096));
  if (/<svg[\s>]/.test(head)) return 'svg';
  return null;
}

/** Natural size (CSS px) of an encoded image, as the core sniffs it (bake-core image.rs). */
export function imageSize(b: Buffer, format: string | null = imageFormat(b)): { width: number; height: number } | null {
  switch (format) {
    case 'png':
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    case 'gif':
      return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    case 'webp': {
      const kind = b.toString('latin1', 12, 16);
      if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') {
        const v = b.readUInt32LE(21);
        return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 };
      }
      if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
      return null;
    }
    case 'jpeg': {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1];
        if (marker === 0xff) {
          i++;
          continue;
        }
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
          return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
      return null;
    }
    case 'svg':
      return svgSize(b.toString('utf8'));
    default:
      return null;
  }
}

/** An SVG's natural size: width / height (px or unitless), else the viewBox ratio at 300 px wide. */
export function svgSize(text: string): { width: number; height: number } {
  const tag = /<svg\b[^>]*>/.exec(text)?.[0] ?? '';
  const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*(["'])(.*?)\\1`).exec(tag)?.[2];
  const px = (v: string | undefined) => {
    if (v == null) return null;
    const m = /^\s*([0-9.]+)(px)?\s*$/.exec(v);
    return m ? Number(m[1]) : null;
  };
  const w = px(attr('width')),
    h = px(attr('height'));
  const vb = (attr('viewBox') ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const ratio = vb.length === 4 && vb[2] > 0 && vb[3] > 0 ? vb[2] / vb[3] : null;
  if (w != null && h != null) return { width: w, height: h };
  if (w != null) return { width: w, height: ratio ? w / ratio : 150 };
  if (h != null) return { width: ratio ? h * ratio : 300, height: h };
  return ratio ? { width: 300, height: 300 / ratio } : { width: 300, height: 150 };
}

/**
 * The asset collector of one build: `plugin` (Vite) rewrites sources, `assets` lists what to
 * copy, `errors` the fail-closed findings ({ file, line, column, id, message }).
 */
export function imageAssets(root: string, target: string) {
  // Paths are compared as real paths: Vite hands importers by their real path (macOS: /var ->
  // /private/var), a caller may not, and either way an asset under a symlinked root is inside.
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  root = real(root);
  const assets = new Map<string, any>(); // absolute path -> entry
  const errors: any[] = [];
  const native = target !== 'web';
  const urlOf = (e: any) => (native ? `asset://${e.file}` : `./assets/${e.file}`);
  const where = (file: string, code: string, index: number) => {
    const before = code.slice(0, index);
    return {
      file: relative(root, real(file)).replaceAll('\\', '/'),
      line: before.split('\n').length,
      column: index - before.lastIndexOf('\n'),
    };
  };
  const fail = (loc: { file: string; line: number; column: number }, id: string, message: string) =>
    errors.push({ ...loc, id, subject: id, message });

  /** Refuses the SVG in `bytes` when it has text (image-svg-text). */
  function svgText(spec: string, bytes: Buffer, loc: { file: string; line: number; column: number }) {
    if (!svgHasText(bytes.toString('utf8'))) return false;
    fail(loc, 'image-svg-text', svgImageTextMessage(`\`${spec}\``));
    return true;
  }

  /** Refuses SVG text in the `data:` URIs `code` spells out. */
  function svgDataText(code: string, id: string) {
    if (!code.includes('data:image/svg+xml')) return;
    for (const m of code.matchAll(DATA_SVG)) {
      const xml = svgDataSource(m[2] ?? m[3]);
      if (xml && svgHasText(xml))
        fail(where(id, code, m.index), 'image-svg-text', svgImageTextMessage('in this `data:` URI'));
    }
  }

  /**
   * SVG text in the files a stylesheet names and Vite bundles: all of them on the web, those without ./ on native
   * (`rewrite` takes the others). A path that starts with an alias or `/` is not followed.
   */
  function svgTextInCss(css: string, id: string) {
    const files = /url\(\s*(["']?)((?![/#]|[a-z][\w+.-]*:)[^"')\s]+?\.svg)(?:[?#][^"')\s]*)?\1\s*\)/gi;
    for (const m of css.matchAll(files)) {
      if (native && m[2].startsWith('.')) continue;
      const abs = resolve(real(dirname(id)), m[2]);
      if (existsSync(abs)) svgText(m[2], readFileSync(abs), where(id, css, m.index));
    }
  }

  /** The asset for `spec` referenced from `importer`, or null (an error was recorded). */
  function add(spec: string, importer: string, loc: { file: string; line: number; column: number }) {
    const clean = spec.split(/[?#]/)[0];
    const abs = resolve(real(dirname(importer)), clean);
    if (assets.has(abs)) return assets.get(abs);
    const rel = relative(root, abs);
    if (rel.startsWith('..')) {
      fail(
        loc,
        'image-outside',
        `the image \`${spec}\` is outside the project: assets are copied from the project directory only. Instead: move it under ${relative(process.cwd(), root) || '.'} (image-outside).`,
      );
      return null;
    }
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      fail(
        loc,
        'image-missing',
        `the image \`${spec}\` does not exist (looked for ${rel.replaceAll('\\', '/')}). Instead: a path relative to the file that names it (image-missing).`,
      );
      return null;
    }
    const bytes = readFileSync(abs);
    const format = imageFormat(bytes);
    if (!format) {
      fail(
        loc,
        'image-format',
        `\`${spec}\` is not an image format native hosts decode (${extname(abs).slice(1) || 'no extension'}). Instead: PNG, JPEG, WebP, GIF (first frame) or SVG (image-format).`,
      );
      return null;
    }
    if (format === 'svg' && svgText(spec, bytes, loc)) return null;
    const size = imageSize(bytes, format);
    if (!size || !(size.width > 0) || !(size.height > 0)) {
      fail(
        loc,
        'image-format',
        `\`${spec}\` has no readable size (a truncated ${format}?). Instead: re-export the image (image-format).`,
      );
      return null;
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const ext = format === 'jpeg' ? (/\.jpe?g$/i.test(abs) ? extname(abs).slice(1).toLowerCase() : 'jpg') : format;
    const stem = basename(abs, extname(abs)).replace(/[^A-Za-z0-9_-]/g, '_') || 'image';
    const entry = {
      abs,
      file: `${stem}.${sha256.slice(0, 8)}.${ext}`,
      width: size.width,
      height: size.height,
      format,
      bytes: bytes.length,
      sha256,
    };
    assets.set(abs, entry);
    return entry;
  }

  /** The media asset for `spec` (a `<video src>`), or null (an error was recorded). */
  function addMedia(spec: string, importer: string, loc: { file: string; line: number; column: number }) {
    const clean = spec.split(/[?#]/)[0];
    const abs = resolve(real(dirname(importer)), clean);
    if (assets.has(abs)) return assets.get(abs);
    const rel = relative(root, abs);
    if (rel.startsWith('..')) {
      fail(
        loc,
        'video-outside',
        `the video \`${spec}\` is outside the project: assets are copied from the project directory only. Instead: move it under ${relative(process.cwd(), root) || '.'} (video-outside).`,
      );
      return null;
    }
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      fail(
        loc,
        'video-missing',
        `the video \`${spec}\` does not exist (looked for ${rel.replaceAll('\\', '/')}). Instead: a path relative to the file that names it (video-missing).`,
      );
      return null;
    }
    const bytes = readFileSync(abs);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const ext = extname(abs).slice(1).toLowerCase();
    const stem = basename(abs, extname(abs)).replace(/[^A-Za-z0-9_-]/g, '_') || 'video';
    const entry = { abs, file: `${stem}.${sha256.slice(0, 8)}.${ext}`, format: ext, bytes: bytes.length, sha256 };
    assets.set(abs, entry);
    return entry;
  }

  /** Rewrites relative image references in `code` (a component or a stylesheet of `id`). */
  function rewrite(code: string, id: string, css: boolean): string {
    let out = code;
    // url()s of @font-face rules are fonts (the font pipeline's and lint's), never images.
    const fonts = /@font-face/i.test(code) ? fontFaceSpans(code) : [];
    const replace = (re: RegExp, build: (m: any[], url: string) => string) => {
      out = out.replace(re, (...m: any[]) => {
        const index = m[m.length - 2];
        const spec = m[4];
        if (fonts.some(([a, b]) => a <= index && index < b)) return m[0];
        // Network images load at run time through the host's fetch transport and the core's
        // shared image cache, on every target: left as they are.
        if (/^https?:\/\//i.test(spec)) return m[0];
        if (!/^\.{1,2}\//.test(spec)) return m[0];
        // Fonts and other files keep their url() (only images become assets).
        if (!IMAGE_FILE.test(spec) && !OTHER_IMAGE.test(spec)) return m[0];
        const loc = where(id, code, index);
        if (OTHER_IMAGE.test(spec)) {
          fail(
            loc,
            'image-format',
            `\`${spec}\` is not an image format native hosts decode. Instead: PNG, JPEG, WebP, GIF (first frame) or SVG (image-format).`,
          );
          return m[0];
        }
        const e = add(spec, id, loc);
        return e ? build(m, urlOf(e)) : m[0];
      });
    };
    // url(./a.png) in CSS (and in <style> blocks / style strings of components).
    replace(/(url\(\s*)(["']?)()([^"')\s]+)\2(\s*\))/g, (m, url) => `${m[1]}"${url}"${m[5]}`);
    if (!css) {
      // Literal image sources and video posters in components and their host tags.
      replace(/(<Image\b[^>]*?\bsource\s*=\s*)(["'])()([^"']+)\2/g, (m, url) => `${m[1]}${m[2]}${url}${m[2]}`);
      replace(/(<(?:img|bake-image)\b[^>]*?\bsrc\s*=\s*)(["'])()([^"']+)\2/g, (m, url) => `${m[1]}${m[2]}${url}${m[2]}`);
      replace(/(<(?:video|bake-view-video)\b[^>]*?\bposter\s*=\s*)(["'])()([^"']+)\2/g, (m, url) => `${m[1]}${m[2]}${url}${m[2]}`);
      // <video ... src="./clip.mp4">
      out = out.replace(/(<(?:video|bake-view-video)\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/g, (m0, head, q, spec, index) => {
        if (!/^\.{1,2}\//.test(spec)) return m0;
        const loc = where(id, code, index);
        if (OTHER_MEDIA.test(spec) || !MEDIA_FILE.test(spec)) {
          fail(
            loc,
            'video-format',
            `\`${spec}\` is not a video every native player decodes. Instead: an MP4 (H.264 video, AAC audio), .mp4 / .m4v / .mov (video-format).`,
          );
          return m0;
        }
        const e = addMedia(spec, id, loc);
        return e ? `${head}${q}${urlOf(e)}${q}` : m0;
      });
    }
    return out;
  }

  const plugin = {
    name: 'bake-image-assets',
    enforce: 'pre',
    load(id: string) {
      // Native: an imported image is its asset URL (the web keeps Vite's own asset handling).
      if (id.startsWith('\0')) return null;
      const file = id.split('?')[0];
      if (!native) {
        if (/\.svg$/i.test(file) && existsSync(file))
          svgText(basename(file), readFileSync(file), {
            file: relative(root, real(file)).replaceAll('\\', '/'),
            line: 1,
            column: 1,
          });
        return null;
      }
      if (OTHER_IMAGE.test(file)) {
        fail(
          { file: relative(root, file).replaceAll('\\', '/'), line: 1, column: 1 },
          'image-format',
          `\`${basename(file)}\` is not an image format native hosts decode. Instead: PNG, JPEG, WebP, GIF (first frame) or SVG (image-format).`,
        );
        return 'export default "";';
      }
      if (MEDIA_FILE.test(file)) {
        const e = addMedia('./' + basename(file), file, {
          file: relative(root, file).replaceAll('\\', '/'),
          line: 1,
          column: 1,
        });
        return `export default ${JSON.stringify(e ? urlOf(e) : '')};`;
      }
      if (!IMAGE_FILE.test(file)) return null;
      const e = add('./' + basename(file), file, {
        file: relative(root, file).replaceAll('\\', '/'),
        line: 1,
        column: 1,
      });
      return `export default ${JSON.stringify(e ? urlOf(e) : '')};`;
    },
    transform(code: string, id: string) {
      const file = id.split('?')[0];
      // Installed packages; `bake dev` serves Vite's copy of them from .bake/vite.
      if (id.startsWith('\0') || /node_modules|[\\/]\.bake[\\/]vite[\\/]/.test(file)) return null;
      const css = /\.css$/.test(file);
      if (css || /\.[cm]?[jt]sx?$|\.tsrx$/.test(file)) svgDataText(code, file);
      if (css) svgTextInCss(code, file);
      if (css && !native) return null;
      if (!css && !/\.(tsrx|jsx|tsx)$/.test(file)) return null;
      if (!/url\(|<(?:img|Image|bake-image|video|bake-view-video)\b/.test(code)) return null;
      const next = rewrite(code, file, css);
      return next === code ? null : { code: next, map: null };
    },
  };

  /** Copies the assets into `outDir/assets`; returns the manifest's `assets` and `files` entries. */
  function emit(outDir: string) {
    const manifest: Record<string, any> = {};
    const files: Record<string, string> = {};
    if (!assets.size) return { manifest, files };
    mkdirSync(join(outDir, 'assets'), { recursive: true });
    for (const e of [...assets.values()].sort((a, b) => a.file.localeCompare(b.file))) {
      copyFileSync(e.abs, join(outDir, 'assets', e.file));
      // Media assets have no size here (the player reports it).
      manifest[e.file] = e.width
        ? { width: e.width, height: e.height, format: e.format, bytes: e.bytes, sha256: e.sha256 }
        : { format: e.format, bytes: e.bytes, sha256: e.sha256 };
      files[`assets/${e.file}`] = e.sha256;
    }
    return { manifest, files };
  }

  return { plugin, errors, emit, assets };
}
