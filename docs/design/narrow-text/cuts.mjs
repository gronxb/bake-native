// Where Chromium cuts a single word that ends in "…", for native/rust/crates/bake-core/tests/cut_words.rs.
//   node docs/design/narrow-text/cuts.mjs > native/rust/crates/bake-core/tests/cut_words.tsv
// The DOM does not tell the cut. The text has a highlight, which paints behind the letters that stay and not behind "…":
// the pixels tell how wide it is. Lines of the output, with tabs between the fields:
//   chromium <version>
//   pair <two characters, or one at the end of a text> <advance of the first beside the second, em>     normal digits
//   pair-tabular <the same>                                                                             tabular-nums
//   alone, alone-tabular <a character> <its advance with nothing beside it, em>
//   rows <device scale> <letter-spacing, px> <normal | tabular> <letters that stay in each of the 500 addresses>
//   text <text> <advance of each UTF-16 unit, em: 0 inside a glyph group>
//   cut <text number> <device scale> <box, px>:<UTF-16 units that stay> …
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const repo = new URL('../../../', import.meta.url);
const { chromium } = createRequire(new URL('tests/e2e/package.json', repo))('playwright');
const font = readFileSync(new URL('tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf', repo)).toString('base64');

const [BOX, FONT, ROWS] = [280, 15, 500];
// The addresses of `benchmarks/text-mount`: every word is on one row only.
const word = (k) => {
  let [rest, text] = [(k * 7919) % 160000, ''];
  for (let i = 0; i < 4; i++, rest = Math.floor(rest / 20)) text += 'bdgkmnpsvz'[(rest % 20) >> 1] + 'ae'[rest % 2];
  return text + ['', 'n', 'ns'][k % 3];
};
const addresses = Array.from({ length: ROWS }, (_, row) => {
  const [host, ...path] = Array.from({ length: 8 }, (_, i) => word(row * 9 + i));
  return `R${String(row).padStart(4, '0')},${host}.com/${path.join('/')}`;
});
// Kerning, ligatures ("ffi", "ffl", "fi", "fl", "ff"), marks on a letter, and emoji of one and of several characters.
const texts = [
  'AVAVATaToYaWaVAToLTAVA',
  'officefiveflatwaffleofffice',
  'e\u0301a\u0300o\u0302ze\u0301n\u0303u\u0308mo\u0302e\u0301',
  // A word joiner on each side of an emoji: no line may break there, so it is one word.
  'ab😀cd👩‍👩‍👧ef👍🏽ij'.replace(/\p{RGI_Emoji}/gv, (emoji) => `\u2060${emoji}\u2060`),
  '1171,11.74/7171.1117',
];
const GROUPS = /ffi|ffl|fi|fl|ff|\P{M}\p{M}+/gu;

const css = `
@font-face { font-family: Probe; src: url(data:font/ttf;base64,${font}) }
body { margin: 0; font-family: Probe }
.big { font-size: 1000px; white-space: pre; position: absolute }
.row { height: 20px; line-height: 20px; font-size: ${FONT}px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: transparent }
::highlight(kept) { background-color: rgb(0 0 255); color: transparent }`;

const browser = await chromium.launch();
try {
  const open = async (scale) => {
    const page = await browser.newPage({ viewport: { width: 700, height: 800 }, deviceScaleFactor: scale });
    await page.setContent(`<style>${css}</style>`);
    await page.evaluate(() => document.fonts.load('15px Probe'));
    return page;
  };
  /** The advance in em of each part of `text`, as its whole text is shaped. `parts`: their lengths. */
  const advances = (page, text, parts, tabular) =>
    page.evaluate(
      ({ text, parts, tabular }) => {
        const box = document.createElement('span');
        [box.className, box.textContent] = ['big', text];
        box.style.fontVariantNumeric = tabular ? 'tabular-nums' : 'normal';
        document.body.append(box);
        const range = document.createRange();
        let at = 0;
        const ends = [0, ...parts].map((length) => {
          range.setStart(box.firstChild, 0);
          range.setEnd(box.firstChild, (at += length));
          return at ? range.getBoundingClientRect().width : 0;
        });
        box.remove();
        return parts.map((_, i) => (ends[i + 1] - ends[i]) / 1000);
      },
      { text, parts, tabular },
    );
  /** How many UTF-16 units of each text stay. `ends`: where each unit of it ends, px. */
  const kept = async (page, rows, scale) => {
    await page.evaluate((rows) => {
      document.body.replaceChildren(
        ...rows.map(({ text, width, spacing, tabular }) => {
          const row = document.createElement('div');
          [row.className, row.textContent] = ['row', text];
          Object.assign(row.style, {
            width: `${width}px`,
            letterSpacing: `${spacing}px`,
            fontVariantNumeric: tabular ? 'tabular-nums' : 'normal',
          });
          return row;
        }),
      );
      const ranges = [...document.body.children].map((row) => {
        const range = document.createRange();
        range.selectNodeContents(row);
        return range;
      });
      CSS.highlights.set('kept', new Highlight(...ranges));
    }, rows);
    const wide = await page.evaluate(
      async (source) => {
        const image = new Image();
        image.src = source;
        await image.decode();
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        return [...document.body.children].map((row) => {
          const { top } = row.getBoundingClientRect();
          const line = context.getImageData(
            0,
            Math.round((top + scrollY + 10) * devicePixelRatio),
            image.width,
            1,
          ).data;
          let width = 0;
          while (width < image.width && line[4 * width] < 128) width++;
          return width;
        });
      },
      `data:image/png;base64,${(await page.screenshot({ fullPage: true })).toString('base64')}`,
    );
    return wide.map((pixels, i) => {
      const { ends, text } = rows[i];
      const near = [...new Set(ends)]
        .map((end) => [Math.abs(end * scale - pixels), ends.indexOf(end)])
        .sort((a, b) => a[0] - b[0]);
      // The highlight ends up to 1 CSS px after the letter. The next letter is far from there.
      if (near[0][0] > 2.5 || near[1][0] < 2 * near[0][0])
        throw new Error(`${text}: no letter ends at ${pixels} device px: ${near.slice(0, 2)}`);
      // A character without a width of its own belongs to the one before it.
      let n = near[0][1];
      while (n + 1 < ends.length && ends[n + 1] === ends[n]) n++;
      return n;
    });
  };
  const endsOf = (units, spacing, clusters) => {
    let x = 0;
    return [0, ...units.map((em, i) => (x += em * FONT + (clusters[i] ? spacing : 0)))];
  };

  const first = await open(1);
  console.log(['chromium', browser.version()].join('\t'));
  const pairs = {};
  for (const [name, tabular] of [
    ['pair', false],
    ['pair-tabular', true],
  ]) {
    const all = (pairs[name] = new Map());
    for (const text of addresses) {
      const each = await advances(first, text, Array(text.length).fill(1), tabular);
      each.forEach((em, i) => {
        const pair = text.slice(i, i + 2);
        const known = all.get(pair);
        if (known !== undefined && Math.abs(known - em) > 0.0001)
          throw new Error(`${pair} is ${known} and ${em} em wide`);
        if (known === undefined) all.set(pair, em);
      });
    }
    for (const [pair, em] of [...all].sort()) console.log([name, pair, em.toFixed(5)].join('\t'));
    for (const c of [...new Set(addresses.join(''))].sort())
      console.log(
        [name.replace('pair', 'alone'), c, (await advances(first, c, [1], tabular))[0].toFixed(5)].join('\t'),
      );
  }
  const special = [];
  for (const [n, text] of texts.entries()) {
    const clusters = [...new Intl.Segmenter('en').segment(text)].map((s) => s.segment);
    const joined = [];
    for (const part of text.match(new RegExp(`${GROUPS.source}|.`, 'gsu'))) joined.push(part);
    // Emoji of several characters: `GROUPS` does not know them, the segmenter does.
    const parts = n === 3 ? clusters : joined;
    const each = await advances(
      first,
      text,
      parts.map((p) => p.length),
      false,
    );
    const units = parts.flatMap((part, i) => [each[i], ...Array(part.length - 1).fill(0)]);
    special.push({ text, units });
    console.log(['text', text, units.map((em) => em.toFixed(5)).join(' ')].join('\t'));
  }
  await first.close();

  for (const scale of [1, 2.625, 3]) {
    const page = await open(scale);
    for (const [spacing, tabular] of [
      [0, false],
      [0.5, false],
      [-0.25, false],
      [0, true],
    ]) {
      const pair = pairs[tabular ? 'pair-tabular' : 'pair'];
      const rows = addresses.map((text) => {
        const units = [...text].map((_, i) => pair.get(text.slice(i, i + 2)));
        return {
          text,
          width: BOX,
          spacing,
          tabular,
          ends: endsOf(
            units,
            spacing,
            units.map(() => true),
          ),
        };
      });
      console.log(
        ['rows', scale, spacing, tabular ? 'tabular' : 'normal', (await kept(page, rows, scale)).join(' ')].join('\t'),
      );
    }
    for (const [n, { text, units }] of special.entries()) {
      const full = units.reduce((sum, em) => sum + em * FONT, 0);
      const boxes = Array.from({ length: Math.floor((full - 24) / 1.5) }, (_, i) => 22 + i * 1.5);
      const rows = boxes.map((width) => ({ text, width, spacing: 0, tabular: false, ends: endsOf(units, 0, []) }));
      const cuts = await kept(page, rows, scale);
      console.log(['cut', n, scale, boxes.map((box, i) => `${box}:${cuts[i]}`).join(' ')].join('\t'));
    }
    await page.close();
  }
} finally {
  await browser.close();
}
