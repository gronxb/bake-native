// Chromium's boxes for an image inside running text. The core lays out the same cases in tests/inline_image.rs.
// Command: PW=<path of playwright-core> node inline-image-chromium.cjs (writes inline-image-chromium.json beside it).
// Font: Geist Mono as FixtureMono, whose advances tests/support/mono.rs has. A picture has its own size in `img`.
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require(process.env.PW);
const font = readFileSync(join(__dirname, '../../../../../../packages/core/fonts/GeistMono-Variable.ttf')).toString('base64');

const text = (value) => ({ text: value });
const img = (css, size = [40, 20]) => ({ img: size, css });
const span = (css, ...children) => ({ css, children });
const icon = () => img('width:16px;height:16px');
const CASES = {
  icon: ['', text('A'), icon(), text('B')],
  'icon alone': ['', icon()],
  'icon first': ['', icon(), text(' B')],
  'two icons': ['', text('A'), icon(), icon(), text('B')],
  'higher than the line': ['', text('A'), img('width:16px;height:40px'), text('B')],
  'normal line height': ['line-height:normal', text('A'), img('width:16px;height:16px'), text('B')],
  margins: ['', text('A'), img('width:16px;height:16px;margin:3px 6px 5px 4px'), text('B')],
  'negative bottom margin': ['', text('A'), img('width:16px;height:16px;margin-bottom:-3px'), text('B')],
  'own size': ['', text('A'), img(''), text('B')],
  'width only': ['', text('A'), img('width:20px'), text('B')],
  'height only': ['', text('A'), img('height:10px'), text('B')],
  'width in percent': ['', text('A'), img('width:10%'), text('B')],
  'max width': ['', text('A'), img('max-width:30px'), text('B')],
  'max width in percent': ['width:100px', text('A'), img('max-width:20%'), text('B')],
  'min width': ['', text('A'), img('min-width:60px'), text('B')],
  'max height': ['', text('A'), img('max-height:10px'), text('B')],
  'aspect ratio': ['', text('A'), img('width:30px;aspect-ratio:1'), text('B')],
  'moved by position relative': ['', text('A'), img('width:16px;height:16px;position:relative;top:3px;left:2px'), text('B')],
  'wraps after a space': ['width:60px', text('AAAA '), img('width:20px;height:16px'), text('B')],
  'wraps without a space': ['width:60px', text('AAAAA'), img('width:20px;height:16px'), text('B')],
  'text after it wraps': ['width:60px', img('width:40px;height:16px'), text('AAA')],
  'wider than the line': ['width:30px', text('A '), img('width:40px;height:16px'), text('B')],
  nowrap: ['width:60px;white-space:nowrap', text('AAAAA'), img('width:20px;height:16px'), text('B')],
  centered: ['text-align:center', text('A'), icon(), text('B')],
  'in a link': ['', text('A '), span('', icon(), text(' link')), text(' B')],
  'in a link with padding': ['', text('A '), span('padding:2px 4px;border:1px solid', icon(), text('x')), text(' B')],
  'in a chip': ['', text('A '), span('display:inline-block;padding:2px 6px', icon(), text('chip')), text(' B')],
  'alone in a chip': ['', text('A '), span('display:inline-block;padding:2px 6px', icon()), text(' B')],
  'percent in a chip with a width': ['', span('display:inline-block;width:80px', img('width:50%'))],
  'percent in a chip with a width and padding': ['', span('display:inline-block;box-sizing:border-box;width:80px;padding:0 10px', img('width:50%'))],
  'percent in a chip in percent': ['', span('display:inline-block;width:50%', img('width:50%'))],
  'no width: width': ['', span('display:inline-block', img('width:50%'))],
  'no width: max width': ['', span('display:inline-block', img('max-width:50%'))],
  'no width: padding': ['', span('display:inline-block', img('padding:0 10%'))],
  'no width: margin': ['', span('display:inline-block', img('margin-left:10%'))],
  'no width: beside a text': ['', span('display:inline-block;padding:0 6px', img('width:50%'), text('chip'))],
  'no width: in a box with a width': ['', span('display:inline-block;width:80px', span('display:inline-block', img('width:50%')))],
  'no width: in two boxes': ['', span('display:inline-block', text('AB'), span('display:inline-block;padding:0 6px', img('width:50%')))],
  'two limits and a padding': ['', img('box-sizing:border-box;padding:0 10px;max-width:36px;max-height:10px')],
  'in a link in a chip': ['', text('A '), span('display:inline-block;padding:2px 6px', span('', icon(), text('x'))), text(' B')],
  'right to left, at the end': ['direction:rtl', text('AB '), icon()],
  'right to left, between words': ['direction:rtl', text('AB '), icon(), text(' CD')],
  'right to left, two at the end': ['direction:rtl', text('AB '), icon(), img('width:24px;height:10px')],
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 800 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><style>@font-face{font-family:FixtureMono;src:url(data:font/ttf;base64,${font});font-weight:100 900}
    body{margin:0} img{display:inline-block} .line{display:block;font:16px/24px FixtureMono;width:300px}</style><body>`);
  const cases = await page.evaluate(async (CASES) => {
    await document.fonts.load('16px FixtureMono');
    const picture = ([w, h]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      return canvas.toDataURL();
    };
    const out = [];
    for (const [name, [css, ...children]] of Object.entries(CASES)) {
      const line = document.createElement('div');
      line.className = 'line';
      line.style.cssText = css;
      const nodes = [];
      const add = async (parent, node) => {
        const el = node.text !== undefined ? document.createTextNode(node.text) : document.createElement(node.img ? 'img' : 'span');
        if (node.text === undefined) el.style.cssText = node.css;
        if (node.img) {
          el.src = picture(node.img);
          await el.decode();
        }
        parent.append(el);
        nodes.push([node, el]);
        for (const child of node.children ?? []) await add(el, child);
      };
      for (const child of children) await add(line, child);
      document.body.replaceChildren(line);
      const origin = line.getBoundingClientRect();
      const box = (r) => [r.left - origin.left, r.top - origin.top, r.width, r.height];
      for (const [node, el] of nodes) {
        const range = document.createRange();
        range.selectNode(el);
        node.box = box((node.text === undefined ? el : range).getBoundingClientRect());
      }
      out.push({ name, css, size: [origin.width, origin.height], children });
    }
    return out;
  }, CASES);
  const lines = cases.map((c) => '  ' + JSON.stringify(c)).join(',\n');
  writeFileSync(join(__dirname, 'inline-image-chromium.json'), `{"version":"${browser.version()}","cases":[\n${lines}\n]}\n`);
  await browser.close();
})();
