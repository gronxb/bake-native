// node look.mjs prepare <app dir> [no-dark]     two logos and app.splash in bake.config.ts
// node look.mjs android <repo> <serial> <app id> <light|dark> <out dir>
// node look.mjs raw <file.rgb> <width> <height> <light|dark>     rgb24 frames, for iOS
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const SPLASH = { light: [255, 224, 138], dark: [32, 16, 72] };
const LOGO = { light: [0, 60, 200], dark: [200, 0, 120] };
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function png(width, height, pixel) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(pixel(x, y), y * (width * 3 + 1) + 1 + x * 3);
  const magic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([magic, chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** Shares of a frame's pixels: light ones, and those near each color. */
export function shares(f) {
  const count = { light: 0, splashlight: 0, splashdark: 0, logolight: 0, logodark: 0 };
  let all = 0;
  for (let y = 0; y < f.height; y += 2)
    for (let x = 0; x < f.width; x += 2) {
      const i = y * f.stride + x * 3;
      const [r, g, b] = [f.data[i], f.data[i + 1], f.data[i + 2]];
      all++;
      if (0.2126 * r + 0.7152 * g + 0.0722 * b > 100) count.light++;
      for (const s of ['light', 'dark']) {
        const near = (c) => Math.max(Math.abs(r - c[0]), Math.abs(g - c[1]), Math.abs(b - c[2])) < 28;
        if (near(SPLASH[s])) count['splash' + s]++;
        if (near(LOGO[s])) count['logo' + s]++;
      }
    }
  return Object.fromEntries(Object.entries(count).map(([k, v]) => [k, v / all]));
}

/** `frames[0]` is the home screen before the launch. Returns the faults; none means green. */
export function judge(frames, scheme) {
  const other = scheme === 'dark' ? 'light' : 'dark';
  const list = frames.map(shares);
  const most = (key) => Math.max(0, ...list.slice(1).map((s) => s[key]));
  const faults = [];
  if (list.length < 3) faults.push(`only ${list.length} frames`);
  if (most('splash' + scheme) < 0.5) faults.push(`the ${scheme} launch color never fills half the screen`);
  if (most('logo' + scheme) < 0.01) faults.push(`the ${scheme} logo is never seen`);
  if (most('splash' + other) > 0.3) faults.push(`the ${other} launch color is seen`);
  if (most('logo' + other) > 0.01) faults.push(`the ${other} logo is seen`);
  if (scheme === 'dark')
    list.forEach((s, i) => i && s.light > list[0].light + 0.1 && faults.push(`frame ${i} is light: ${s.light.toFixed(2)} of it`));
  return { list, faults };
}

function report(frames, scheme, out) {
  const { list, faults } = judge(frames, scheme);
  console.table(list.map((s, i) => ({ ms: Math.round((frames[i].at ?? 0) - (frames[0].at ?? 0)), ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, +v.toFixed(3)])) })));
  if (out) {
    mkdirSync(out, { recursive: true });
    frames.slice(0, 60).forEach((f, i) =>
      writeFileSync(join(out, `${scheme}-${String(i).padStart(2, '0')}.png`), png(f.width, f.height, (x, y) => f.data.subarray(y * f.stride + x * 3, y * f.stride + x * 3 + 3))),
    );
  }
  console.log(faults.length ? `RED (${scheme})\n  ${faults.join('\n  ')}` : `GREEN (${scheme}), ${frames.length} frames`);
  process.exitCode = faults.length ? 1 : 0;
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'prepare') {
  const [dir, noDark] = args;
  mkdirSync(join(dir, 'assets'), { recursive: true });
  for (const s of ['light', 'dark']) writeFileSync(join(dir, `assets/splash-${s}.png`), png(432, 432, () => LOGO[s]));
  const file = join(dir, 'bake.config.ts');
  const config = readFileSync(file, 'utf8').replace(/\n {4}splash: .*\n/, '\n');
  const dark = noDark ? '' : `, dark: { image: './assets/splash-dark.png', backgroundColor: '${hex(SPLASH.dark)}' }`;
  const next = config.replace(/\n {2}app: \{\n/, (m) => `${m}    splash: { image: './assets/splash-light.png', backgroundColor: '${hex(SPLASH.light)}'${dark} },\n`);
  if (next === config) throw new Error('no app block in bake.config.ts');
  writeFileSync(file, next);
} else if (mode === 'android') {
  const [repo, serial, id, scheme, out] = args;
  const { record } = await import(pathToFileURL(join(repo, 'tests/e2e/android-brownfield/screen-frames.ts')).href);
  const shell = (...a) => execFileSync('adb', ['-s', serial, 'shell', ...a], { encoding: 'utf8' }).trim();
  const sdk = +shell('getprop', 'ro.build.version.sdk');
  const activity = shell('cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', id).split('\n').pop().trim();
  if (!activity.includes('/')) throw new Error(`${id} is not installed`);
  const before = /night mode: (\w+)/i.exec(shell('cmd', 'uimode', 'night'))?.[1];
  if (!before) throw new Error('cannot read the night mode, nothing changed');
  console.log(`night mode before: ${before}`);
  try {
    shell('cmd', 'uimode', 'night', scheme === 'dark' ? 'yes' : 'no');
    shell('am', 'force-stop', id);
    shell('input', 'keyevent', 'HOME');
    await sleep(2500);
    const rec = record(serial);
    await rec.started;
    await sleep(500);
    // As from the home screen: the shell's own launch may leave the icon out of the system splash screen.
    shell('am', 'start', ...(sdk >= 33 ? ['--splashscreen-show-icon'] : []), '-n', activity);
    await sleep(5000);
    report(await rec.stop(), scheme, out);
  } finally {
    shell('cmd', 'uimode', 'night', before);
    console.log(`night mode after: ${shell('cmd', 'uimode', 'night')}`);
  }
} else if (mode === 'raw') {
  const [file, w, h, scheme] = [args[0], +args[1], +args[2], args[3]];
  const all = readFileSync(file);
  const size = w * h * 3;
  const frames = Array.from({ length: Math.floor(all.length / size) }, (_, i) => ({ width: w, height: h, stride: w * 3, data: all.subarray(i * size, (i + 1) * size) }));
  // Drops a frame that is the same as the one before it.
  report(frames.filter((f, i) => !i || !f.data.equals(frames[i - 1].data)), scheme, `${file}.frames`);
}
