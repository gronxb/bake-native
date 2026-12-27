// The lines and the min-content width of a narrow text whose parent says in its `style` how lines break.
// Command: PW=<path of playwright> node inline-parent.cjs. One browser per scale, started with --force-device-scale-factor.
const { chromium } = require(process.env.PW);
async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  // The parent has the three declarations of a <View>.
  await tab.setContent(`<!doctype html><style>body{margin:0}.red{color:red}
    .parent{display:flex;flex-direction:column;box-sizing:border-box;font:10px/12px "Courier New",monospace}</style><body>`);
  const rows = await tab.evaluate(() => {
    const own = document.createElement('span'); own.style.font = '10px "Courier New",monospace'; own.textContent = 'a'.repeat(100);
    document.body.append(own); const char = own.getBoundingClientRect().width / 100; own.remove();
    const values = [['', ''], ['overflow-wrap', 'anywhere'], ['word-break', 'break-all'], ['white-space', 'nowrap']];
    const read = (parent, child) => {
      parent.style.width = `${6.2 * char}px`;
      const lines = []; let top;
      const walk = document.createTreeWalker(child, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let i = 0; i < node.length; i++) {
        if (node.data[i] === ' ') { if (lines.length) lines[lines.length - 1] += ' '; continue; }
        const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
        const rect = range.getBoundingClientRect();
        if (rect.top !== top) { lines.push(''); top = rect.top; }
        lines[lines.length - 1] += node.data[i];
      }
      const high = child.getBoundingClientRect().height / 12;
      parent.style.width = 'min-content';
      const least = (parent.getBoundingClientRect().width / char).toFixed(2);
      return `${lines.map((line) => line.trim()).join(' / ')} (${high} lines high), min-content ${least} characters`;
    };
    return values.flatMap(([name, value]) => ['', 'red'].flatMap((cls) => [false, true].map((spans) => {
      const parent = document.createElement('div'); parent.className = 'parent';
      const child = document.createElement('div'); child.className = cls; parent.append(child); document.body.append(parent);
      child.innerHTML = spans ? '<span>ab extra</span><span>ordinary cd</span>' : 'ab extraordinary cd';
      if (name) parent.style.setProperty(name, value);
      const first = read(parent, child);
      // From this value to each other one and back.
      const changed = values.filter(([other]) => other !== name).map(([other, next]) => {
        if (name) parent.style.removeProperty(name);
        if (other) parent.style.setProperty(other, next);
        const between = read(parent, child);
        if (other) parent.style.removeProperty(other);
        if (name) parent.style.setProperty(name, value);
        return between !== first && read(parent, child) === first;
      });
      parent.remove();
      return `${name || 'nothing'} ${value}, child ${cls ? 'with' : 'without'} a class, ${spans ? 'two spans' : 'plain'}: ${first}; follows each change: ${changed.every(Boolean)}`;
    })));
  });
  const head = `Chromium ${browser.version()}, devicePixelRatio ${await tab.evaluate('devicePixelRatio')}`;
  await browser.close(); return [head, ...rows].join('\n');
}
Promise.all([1, 3].map(measure)).then((texts) => console.log(texts.join('\n\n')));
