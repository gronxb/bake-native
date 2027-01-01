// Do letters of one shape have the same coverage in black, red, green, blue and the own colour? On white, per pixel, in levels of 255.
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
const CHROMIUM_ARGS = ['--force-color-profile=srgb', '--disable-lcd-text', '--hide-scrollbars', '--disable-partial-raster'];
for (const extra of process.argv[2] ? [[process.argv[2]]] : [[], ['--text-contrast=1', '--text-gamma=2.2'], ['--text-contrast=0.5', '--text-gamma=1.4']]) {
  const b = await chromium.launch({ args: [...CHROMIUM_ARGS, ...extra] });
  const pg = await b.newPage({ viewport: { width: 400, height: 60 } });
  const cov = async (color: string, c: number) => {
    await pg.setContent(`<body style="margin:0;background:white"><p style="margin:10px;font:18px/26px Arial;color:${color};white-space:nowrap">Text behind a panel that blurs</p>`);
    const d = PNG.sync.read(await pg.screenshot()).data, out = [];
    for (let i = c; i < d.length; i += 4) out.push(255 - d[i]);
    return out;
  };
  const black = await cov('#000', 1);
  for (const [name, color, c] of [['red', '#f00', 1], ['green', '#0f0', 0], ['blue', '#00f', 1]] as const) {
    const o = await cov(color, c), diff = o.map((v, i) => Math.abs(v - black[i]));
    console.log(extra.join(' ') || 'default', name, 'largest difference from black', Math.max(...diff), 'pixels over 12:', diff.filter((v) => v > 12).length);
  }
  await b.close();
}
