// Where Chromium draws "…" under a line clamp, read from the pixels: the DOM does not tell it.
//   node probes/532/ellipsis.mjs     prints, for each case of widths.html, what each line shows
// A line is compared with every text it could show, drawn in the same font in a box that clips: the whole line, the
// whole line and "…", and each shorter start with "…". Exactly one look has to fit, otherwise the line says so.
import { chromium } from 'playwright';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 800 }, deviceScaleFactor: 1 });
  await page.goto(new URL('widths.html', import.meta.url).href);
  const shot = await page.screenshot({ fullPage: true });
  const results = await page.evaluate(
    async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [image.width, image.height];
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const pixels = (element, line = 0) => {
        const { left, top, width } = element.getBoundingClientRect();
        return context.getImageData(left + scrollX, top + scrollY + 12 * line, width, 12).data.join();
      };
      return [...document.querySelectorAll('#ellipsis .box')].map((box) => {
        const lines = Array.from({ length: Number(box.dataset.lines) }, (_, n) => {
          const drawn = pixels(box.firstChild, n);
          const same = [...box.querySelectorAll(`[data-line="${n}"]`)].filter((one) => pixels(one) === drawn);
          // "extraordinary" and "extraordinary…" look the same: both are clipped before their end.
          const texts = same.map((one) => one.textContent);
          return texts.length === 2 && texts[1] === `${texts[0]}…`
            ? texts[0]
            : texts.length === 1
              ? texts[0]
              : { unclear: texts };
        });
        return { name: box.dataset.name, height: box.firstChild.getBoundingClientRect().height, lines };
      });
    },
    `data:image/png;base64,${shot.toString('base64')}`,
  );
  console.log(JSON.stringify({ chromium: browser.version(), results }, null, 1));
} finally {
  await browser.close();
}
