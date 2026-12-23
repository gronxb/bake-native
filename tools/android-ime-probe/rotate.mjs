// For rotate.sh.
//   read <page> <rotation> <dpi>   stdin: a uiautomator dump. One line of what the page says about its size, or nothing in another rotation
//   place <name>                   stdin: a uiautomator dump. "x y" of the middle of the node with that text or description
//   judge <base.txt> <head.txt>    lines "<page> | <rotation> | <reading>": a table, then PASS, FAIL or CANNOT ANSWER
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const attribute = (node, name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1];
const nodesOf = (xml) => xml.match(/<node [^>]*>/g) ?? [];
const named = (xml, name) =>
  nodesOf(xml).find((node) => attribute(node, 'text') === name || attribute(node, 'content-desc') === name);
const boundsOf = (node) => attribute(node, 'bounds').match(/-?\d+/g).map(Number);

export function read(xml, page, rotation, dpi) {
  if (/<hierarchy rotation="(\d)"/.exec(xml)?.[1] !== String(rotation)) return '';
  if (page === 'card') return named(xml, 'Measure card target') ? 'shown' : '';
  const texts = nodesOf(xml).flatMap((node) => [attribute(node, 'text'), attribute(node, 'content-desc')]);
  const value = (pattern) => texts.map((text) => pattern.exec(text ?? '')?.[1]).find((found) => found !== undefined);
  if (page === 'header-viewport') {
    const of = (name) => value(new RegExp(`^${name}: (\\w+)$`)) ?? '-';
    return `winH=${of('winH')} pageH=${of('pageH')} match=${of('match')}`;
  }
  if (page === 'visual-viewport') {
    return `size=${value(/^vv size: (\d+x\d+)$/) ?? '-'} kb=${value(/^vv kb: (\d+)$/) ?? '-'}`;
  }
  const target = named(xml, 'Measure card target');
  const measured = value(/^CardMeasure (-?[\d.]+(?:,-?[\d.]+){3})$/);
  if (!target || !measured) return 'place=-';
  const [left, top, right, bottom] = boundsOf(target);
  const [x, y, width, height] = measured.split(',').map((n) => (Number(n) * dpi) / 160);
  const off = Math.max(...[x - left, y - top, x + width - right, y + height - bottom].map(Math.abs));
  // One pixel: a dump has whole pixels.
  return `place=${left},${top},${right},${bottom} ${off <= 1 ? 'measured=same' : `measured=${off.toFixed(1)}px-off`}`;
}

export function parse(text) {
  const pages = new Map();
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const [page, rotation, reading] = line.split(' | ');
    (pages.get(page) ?? pages.set(page, []).get(page)).push({ rotation, reading });
  }
  return pages;
}

/** What each page must say, whatever the other build says. Unreadable values are `cannot`. */
export function check(pages) {
  const wrong = [];
  const cannot = [];
  const expected = [
    'header-viewport',
    'visual-viewport',
    'visual-viewport+keyboard',
    'visual-viewport:fitted',
    'visual-viewport:fitted+keyboard',
    'offset-card',
  ];
  for (const page of expected) {
    const steps = pages.get(page) ?? [];
    if (steps.map((step) => step.rotation).join() !== '0,1,0,3,0') {
      cannot.push(`${page}: not every rotation was read`);
      continue;
    }
    for (const { rotation, reading } of steps) {
      // In landscape the header page is higher than the screen, and its values can be outside it.
      if (
        /^unsettled/.test(reading) ||
        (/=-(?: |$)/.test(reading) && !(page === 'header-viewport' && rotation !== '0'))
      )
        cannot.push(`${page}, rotation ${rotation}: ${reading}`);
      if (/match=no|px-off/.test(reading)) wrong.push(`${page}, rotation ${rotation}: ${reading}`);
    }
    const [first, left, second, right, last] = steps.map((step) => step.reading);
    if (page.startsWith('visual-viewport')) {
      const width = (reading) => Number(/size=(\d+)x/.exec(reading)?.[1]);
      const kb = (reading) => Number(/kb=(\d+)/.exec(reading)?.[1]);
      for (const turned of [left, right])
        if (!(width(turned) > width(first))) wrong.push(`${page}: not wider in landscape: ${first} -> ${turned}`);
      if (page.endsWith('+keyboard') && !(kb(first) >= 120))
        cannot.push(`${page}: no open keyboard at the start: ${first}`);
      if (!page.endsWith('+keyboard') && steps.some((step) => kb(step.reading) > 2))
        wrong.push(`${page}: a keyboard is reported while it is closed`);
    }
    // The system may close the keyboard when the device turns. Then the page is as it was without one.
    const closed = page.endsWith('+keyboard') ? pages.get(page.replace('+keyboard', ''))?.[0]?.reading : undefined;
    for (const back of [second, last])
      if (back !== first && back !== closed)
        wrong.push(`${page}: not the same after turning back: ${first} -> ${back}`);
  }
  return { wrong, cannot };
}

export function judge(base, head) {
  const lines = ['| Page | Rotation | Base | This change | Same |', '| --- | --- | --- | --- | --- |'];
  let different = 0;
  for (const page of new Set([...base.keys(), ...head.keys()])) {
    const [a, b] = [base.get(page) ?? [], head.get(page) ?? []];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const same = a[i]?.reading === b[i]?.reading && a[i]?.rotation === b[i]?.rotation;
      if (!same) different++;
      lines.push(
        `| ${page} | ${(b[i] ?? a[i]).rotation} | ${a[i]?.reading ?? '-'} | ${b[i]?.reading ?? '-'} | ${same ? 'yes' : '**no**'} |`,
      );
    }
  }
  const [onBase, onHead] = [check(base), check(head)];
  for (const text of onHead.wrong)
    lines.push(`wrong${onBase.wrong.includes(text) ? ', also on the base' : ''}: ${text}`);
  for (const [side, { cannot }] of [
    ['base', onBase],
    ['this change', onHead],
  ])
    for (const text of cannot) lines.push(`cannot read, ${side}: ${text}`);
  const status = onHead.wrong.length || different ? 1 : onBase.cannot.length || onHead.cannot.length ? 2 : 0;
  lines.push(
    [
      'PASS: every page is right and says the same as on the base',
      `FAIL: ${onHead.wrong.length} wrong, ${different} different from the base`,
      'CANNOT ANSWER',
    ][status],
  );
  return { lines, status };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'read') console.log(read(readFileSync(0, 'utf8'), args[0], args[1], Number(args[2])));
  else if (mode === 'place') {
    const node = named(readFileSync(0, 'utf8'), args[0]);
    if (node) {
      const [left, top, right, bottom] = boundsOf(node);
      console.log(Math.round((left + right) / 2), Math.round((top + bottom) / 2));
    }
  } else {
    const { lines, status } = judge(...args.map((file) => parse(readFileSync(file, 'utf8'))));
    console.log(lines.join('\n'));
    process.exitCode = status;
  }
}
