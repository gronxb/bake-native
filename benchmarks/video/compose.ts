/**
 * Mechanically composes 4 physical-device benchmark recordings into a single crisp
 * 1920x1080 4-way side-by-side comparison MP4 + JPG poster.
 *
 * Panels are ordered #1 -> #4 directly from the ranked benchmark measurements in `latest.json`,
 * with rank badges, measured metrics, and `updatedAt` date rendered cleanly on a studio backdrop.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '../..');

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE =
  process.env.FFPROBE ||
  (process.env.FFMPEG
    ? join(dirname(process.env.FFMPEG), basename(process.env.FFMPEG).replace(/ffmpeg/i, 'ffprobe'))
    : 'ffprobe');

const CANVAS_W = 1920;
const CANVAS_H = 1080;

const ARM_COLORS = {
  'bakenative-react': { accent: '#10b981', pillBg: 'rgba(16, 185, 129, 0.18)', pillText: '#6ee7b7' },
  'bakenative-octane': { accent: '#06b6d4', pillBg: 'rgba(6, 182, 212, 0.18)', pillText: '#67e8f9' },
  'nitro-ui': { accent: '#f59e0b', pillBg: 'rgba(245, 158, 11, 0.18)', pillText: '#fcd34d' },
  'react-native': { accent: '#94a3b8', pillBg: 'rgba(148, 163, 184, 0.18)', pillText: '#cbd5e1' },
};

function escHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function probeVideo(file) {
  const out = execFileSync(
    FFPROBE,
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height:format=duration',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0] ?? {};
  return {
    width: Number(stream.width ?? 1080),
    height: Number(stream.height ?? 2340),
    duration: Number(parsed.format?.duration ?? 5),
  };
}

/**
 * Renders an HTML document to a 1920x1080 PNG using repo Playwright Chromium, falling back to
 * system Chrome/Edge `--headless --screenshot` when Playwright browsers aren't installed.
 */
async function renderHtmlToPng(html, outPng, workDir) {
  const htmlPath = join(workDir, 'backdrop.html');
  writeFileSync(htmlPath, html, 'utf8');

  // 1. Try Playwright from repo node_modules
  try {
    const tries = [];
    if (process.env.PLAYWRIGHT_PATH) tries.push(resolve(process.env.PLAYWRIGHT_PATH));
    for (const from of [REPO, join(REPO, 'tests', 'e2e')]) {
      try {
        tries.push(dirname(createRequire(join(from, 'package.json')).resolve('playwright/package.json')));
      } catch {}
    }
    const store = join(REPO, 'node_modules', '.pnpm');
    if (existsSync(store)) {
      for (const d of readdirSync(store)
        .filter((x) => /^playwright@/.test(x))
        .sort()
        .reverse()) {
        tries.push(join(store, d, 'node_modules', 'playwright'));
      }
    }
    const pwDir = tries.find((d) => existsSync(join(d, 'package.json')));
    if (pwDir) {
      const pw = createRequire(join(pwDir, 'package.json'))(pwDir);
      const browser = await pw.chromium.launch(
        process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
      );
      try {
        const page = await browser.newPage({ viewport: { width: CANVAS_W, height: CANVAS_H }, deviceScaleFactor: 1 });
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
        await page.screenshot({ path: outPng, type: 'png' });
        return;
      } finally {
        await browser.close();
      }
    }
  } catch {}

  // 2. Fallback: system Chrome or Edge headless screenshot (macOS / Windows / Linux)
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'google-chrome',
    'chromium',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (bin.includes('/') || bin.includes('\\')) {
      if (!existsSync(bin)) continue;
    }
    try {
      execFileSync(
        bin,
        [
          '--headless=new',
          '--disable-gpu',
          '--hide-scrollbars',
          '--force-device-scale-factor=1',
          `--window-size=${CANVAS_W},${CANVAS_H}`,
          `--screenshot=${outPng}`,
          pathToFileURL(htmlPath).href,
        ],
        { stdio: 'ignore', timeout: 30_000 },
      );
      if (existsSync(outPng)) return;
    } catch {}
  }

  throw new Error('Could not render video backdrop PNG: neither Playwright Chromium nor Chrome/Edge was available.');
}

function buildRoundedMask(maskPng, w, h, radius) {
  const expr = `if(gt(abs(X-${w}/2)\\,${w}/2-${radius})*gt(abs(Y-${h}/2)\\,${h}/2-${radius})\\,if(lte(hypot(abs(X-${w}/2)-(${w}/2-${radius})\\,abs(Y-${h}/2)-(${h}/2-${radius}))\\,${radius})\\,255\\,0)\\,255)`;
  execFileSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=white:s=${w}x${h}:d=1`,
      '-frames:v',
      '1',
      '-vf',
      `format=gray,geq=lum='${expr}'`,
      maskPng,
    ],
    { stdio: 'inherit' },
  );
}

const HOME_LEAD_SEC = 0.25;

/**
 * Detects the exact frame where the phone leaves its calm pre-launch Home Screen using
 * 60 fps grayscale pixel-diff against the calm baseline (frame 2), so Cold Start 4-way
 * videos start on the exact same Home Screen and launch in frame-locked unison.
 */
function detectLaunchOnsetSec(clipPath) {
  try {
    const fps = 60;
    const w = 96;
    const h = 192;
    const scanDur = 2.3;
    const buf = execFileSync(
      FFMPEG,
      [
        '-v',
        'error',
        '-i',
        clipPath,
        '-t',
        scanDur.toFixed(3),
        '-vf',
        `fps=${fps},scale=${w}:${h},format=gray`,
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    const frameSize = w * h;
    const numFrames = Math.floor(buf.length / frameSize);
    if (numFrames >= 10) {
      const baseOff = 2 * frameSize;
      for (let f = 4; f < numFrames; f++) {
        const off = f * frameSize;
        let sum = 0;
        for (let i = 0; i < frameSize; i++) sum += Math.abs(buf[off + i] - buf[baseOff + i]);
        if (sum / frameSize >= 2.0) {
          return f / fps;
        }
      }
    }
  } catch {}
  throw new Error(`No launch transition detected in ${clipPath}. Re-record from a still Home Screen.`);
}

/**
 * Composes 4 ranked benchmark clips side-by-side into a crisp 1920x1080 H.264 MP4 + JPG poster.
 *
 * @param {object} opts
 * @param {string} opts.title          Header left title (e.g. "A · 20 Hz CoinList — Galaxy A18 (90 Hz)")
 * @param {string} opts.subtitle       Sub-header pill (e.g. "5,000 rows · 20 Hz live quotes · ranked #1 → #4")
 * @param {string} opts.updatedAt      YYYY-MM-DD date from latest.json
 * @param {Array<{id:string, rank:number, shortName:string, statLine:string, clipPath:string, trimStartSec?:number}>} opts.panels
 * @param {string} opts.outMp4
 * @param {string} opts.outPoster
 * @param {'steady'|'launch'} [opts.alignMode='steady']
 * @param {'ios'|'android'} [opts.platform]
 * @param {number} [opts.durationSec=6]
 * @param {number} [opts.fps=60]
 * @param {number} [opts.slowFactor=1]  >1 slows playback (e.g. 2.0 for 0.5x cold-start slow-mo)
 */
export async function composeFourWayVideo({
  title,
  subtitle,
  updatedAt,
  panels,
  outMp4,
  outPoster,
  alignMode = 'steady',
  platform = undefined,
  durationSec = 6,
  fps = 60,
  slowFactor = 1,
}) {
  if (!panels || panels.length === 0 || panels.length > 4) {
    throw new Error(`composeFourWayVideo expects 1..4 panels, got ${panels?.length ?? 0}`);
  }

  mkdirSync(dirname(outMp4), { recursive: true });
  mkdirSync(dirname(outPoster), { recursive: true });
  const workDir = resolve(REPO, `benchmarks/.cache/compose-${Date.now()}-${Math.floor(Math.random() * 1000)}`);
  mkdirSync(workDir, { recursive: true });

  try {
    const firstProbe = probeVideo(panels[0].clipPath);
    const aspect = firstProbe.width / Math.max(1, firstProbe.height);

    // Layout 4 portrait phone slots cleanly inside 1920x1080.
    const slotH = 740;
    const slotW = Math.round((slotH * aspect) / 2) * 2; // even width for yuv420p
    const n = panels.length;
    const gap = Math.min(72, Math.floor((CANVAS_W - 140 - n * slotW) / Math.max(1, n - 1)));
    const totalW = n * slotW + (n - 1) * gap;
    const startX = Math.round((CANVAS_W - totalW) / 2);
    const slotY = 232;
    const radius = 32;

    const slots = panels.map((p, idx) => ({
      ...p,
      x: startX + idx * (slotW + gap),
      y: slotY,
      w: slotW,
      h: slotH,
    }));

    // 1. Render studio dark backdrop with header, #1..#4 rank badges, metric pills, bezels, and date.
    const cardsHtml = slots
      .map((s) => {
        const colors = ARM_COLORS[s.id] ?? ARM_COLORS['react-native'];
        const isFirst = s.rank === 1;
        const border = isFirst ? `2px solid ${colors.accent}` : '1px solid rgba(255,255,255,0.12)';
        const glow = isFirst ? `0 0 38px ${colors.pillBg}` : '0 16px 40px rgba(0,0,0,0.45)';
        return `
          <div class="col" style="left:${s.x}px; width:${s.w}px;">
            <div class="rank-row">
              <span class="rank-pill" style="background:${isFirst ? colors.pillBg : 'rgba(255,255,255,0.08)'}; color:${isFirst ? colors.pillText : '#cbd5e1'}; border:1px solid ${isFirst ? colors.accent : 'rgba(255,255,255,0.12)'};">
                #${s.rank}
              </span>
              <span class="arm-name" style="color:${isFirst ? '#ffffff' : '#e2e8f0'};">${escHtml(s.shortName)}</span>
            </div>
            <div class="stat-pill">${escHtml(s.statLine)}</div>
          </div>
          <div class="bezel" style="left:${s.x - 6}px; top:${s.y - 6}px; width:${s.w + 12}px; height:${s.h + 12}px; border:${border}; box-shadow:${glow}; border-radius:${radius + 6}px;"></div>
        `;
      })
      .join('\n');

    const backdropHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: ${CANVAS_W}px;
    height: ${CANVAS_H}px;
    position: relative;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Inter, sans-serif;
    -webkit-font-smoothing: antialiased;
    background: radial-gradient(circle at 20% 0%, #162033 0%, #0b0f17 55%, #070a10 100%);
    color: #f8fafc;
  }
  .topbar {
    position: absolute;
    left: 64px;
    right: 64px;
    top: 34px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .title {
    font-size: 32px;
    font-weight: 700;
    letter-spacing: -0.6px;
    color: #f8fafc;
  }
  .subtitle {
    margin-top: 4px;
    font-size: 16px;
    color: #94a3b8;
  }
  .date-badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(16, 185, 129, 0.4);
    color: #6ee7b7;
    font-size: 15px;
    font-weight: 600;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #10b981;
  }
  .col {
    position: absolute;
    top: 122px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .rank-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .rank-pill {
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.2px;
  }
  .arm-name {
    font-size: 21px;
    font-weight: 700;
    letter-spacing: -0.3px;
    white-space: nowrap;
  }
  .stat-pill {
    padding: 5px 12px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.09);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 14px;
    font-weight: 600;
    color: #cbd5e1;
    white-space: pre;
    text-align: center;
  }
  .bezel {
    position: absolute;
    background: #05070b;
  }
  .footer {
    position: absolute;
    left: 64px;
    right: 64px;
    bottom: 26px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 15px;
    color: #64748b;
  }
  .footer strong {
    color: #94a3b8;
    font-weight: 600;
  }
</style>
</head>
<body>
  <div class="topbar">
    <div>
      <div class="title">${escHtml(title)}</div>
      <div class="subtitle">${escHtml(subtitle)}</div>
    </div>
    <div class="date-badge"><span class="dot"></span>Updated ${escHtml(updatedAt)}</div>
  </div>
  ${cardsHtml}
  <div class="footer">
    <span><strong>Bake Native Signal Engine</strong> · Real physical device recordings ranked mechanically (#1 → #4)</span>
    <span>${slowFactor > 1 ? `${(1 / slowFactor).toFixed(2).replace(/\.?0+$/, '')}× slow-mo · synced at launch` : `${fps} fps real-time`} · latest.json</span>
  </div>
</body>
</html>`;

    const backdropPng = join(workDir, 'backdrop.png');
    const maskPng = join(workDir, 'mask.png');
    await renderHtmlToPng(backdropHtml, backdropPng, workDir);
    buildRoundedMask(maskPng, slotW, slotH, radius);

    // 2. Build ffmpeg filtergraph:
    //    Input 0: backdrop.png (looped)
    //    Input 1: mask.png
    //    Inputs 2..2+n-1: each ranked panel MP4 trimmed + scaled + rounded-alpha overlaid onto backdrop
    const still = ['-loop', '1', '-framerate', String(fps), '-i'];
    const ffArgs = ['-v', 'error', '-y', ...still, backdropPng, ...still, maskPng];
    const filterParts = [];
    let prev = '[0:v]';

    // iOS zooms out of the Home Screen before showing the app. Blur the same
    // lead-in on every panel, in source time, without moving the launch point.
    const homeEnd = HOME_LEAD_SEC + (platform === 'ios' ? 0.1 : 0);
    const privacy = alignMode === 'launch' ? `,gblur=sigma=34:enable='lt(t,${homeEnd * slowFactor})'` : '';
    slots.forEach((s, i) => {
      const inIdx = i + 2;
      const info = probeVideo(s.clipPath);
      let startSec = s.trimStartSec;
      if (startSec == null) {
        if (alignMode === 'launch') {
          startSec = Math.max(0, detectLaunchOnsetSec(s.clipPath) - HOME_LEAD_SEC);
        } else {
          // Steady-state motion: skip initial launch/warm-up so all 4 panels show live scrolling/bouncing.
          const maxTrim = Math.max(0, info.duration - durationSec - 0.2);
          startSec = Math.min(2.2, maxTrim);
        }
      }
      // Match the detector's 60 Hz timeline. Seeking first loses the still Home
      // screen on variable-rate Android recordings with sparse opening frames.
      ffArgs.push('-i', s.clipPath);
      const startFrame = Math.round(startSec * 60);
      const timing = `fps=60:start_time=0,trim=start_frame=${startFrame},setpts=${slowFactor}*(PTS-STARTPTS),fps=${fps}:start_time=0`;
      // Scale-to-fill slotW x slotH cleanly, apply rounded corner alpha mask, freeze last frame if shorter.
      filterParts.push(
        `[${inIdx}:v]${timing},scale=${slotW}:${slotH}:force_original_aspect_ratio=increase,crop=${slotW}:${slotH}${privacy},tpad=stop_mode=clone:stop_duration=4,format=rgba[raw${i}]`,
      );
      filterParts.push(`[raw${i}][1:v]alphamerge[vid${i}]`);
      const next = i === slots.length - 1 ? '[outv]' : `[bg${i}]`;
      filterParts.push(`${prev}[vid${i}]overlay=${s.x}:${s.y}:shortest=0${next}`);
      prev = next;
    });

    const outDuration = Number((durationSec * slowFactor).toFixed(2));
    ffArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[outv]',
      '-t',
      String(outDuration),
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '23',
      '-maxrate',
      '4M',
      '-bufsize',
      '8M',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-movflags',
      '+faststart',
      '-an',
      outMp4,
    );

    execFileSync(FFMPEG, ffArgs, { stdio: 'inherit' });

    // 3. Extract a crisp poster frame (around 45% through the clip where motion/storefront is visible).
    const posterAt = Math.min(outDuration - 0.2, Math.max(0.5, outDuration * 0.45));
    execFileSync(
      FFMPEG,
      ['-v', 'error', '-y', '-ss', posterAt.toFixed(2), '-i', outMp4, '-frames:v', '1', '-q:v', '3', outPoster],
      { stdio: 'inherit' },
    );

    return {
      outMp4,
      outPoster,
      durationSec: outDuration,
      order: slots.map((s) => s.id),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
