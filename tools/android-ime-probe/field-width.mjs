// For field-width.sh.
//   read             stdin: a uiautomator dump. "<name> <width in px>" for each field and ruler of tests/field-width
//   check <file>     do the widths follow the font?
//   compare <a> <b>  the same widths in two files?
import { readFileSync } from 'node:fs';

const FONTS = ['sans', 'bold', 'mono'];
const NAMES = [
  ...FONTS.flatMap((f) => [`ruler-${f}`, `empty-8-${f}`, `korean-8-${f}`, `korean-30-${f}`]),
  'default-sans',
  'fixed',
];

export function read(dump) {
  const widths = new Map();
  for (const [node] of dump.matchAll(/<node [^>]*>/g)) {
    const id = / resource-id="(?:[^"]*[/:])?([^"]*)"/.exec(node)?.[1];
    const box = / bounds="\[(-?\d+),-?\d+\]\[(-?\d+),-?\d+\]"/.exec(node);
    if (NAMES.includes(id) && box) widths.set(id, box[2] - box[1]);
  }
  return widths;
}

export function check(widths) {
  const missing = NAMES.filter((name) => !widths.has(name));
  if (missing.length) return [`not on the screen: ${missing.join(', ')}`];
  const w = (name) => widths.get(name);
  const wrong = [];
  for (const f of FONTS) {
    if (w(`empty-8-${f}`) !== w(`korean-8-${f}`)) wrong.push(`${f}: Korean text changes the width`);
    // 22 characters more: 22 times the advance of 'x', which is used rounded when that is wider. The ruler is 30 of them.
    const x = w(`ruler-${f}`) / 30;
    const more = w(`korean-30-${f}`) - w(`korean-8-${f}`);
    // Whole pixels of three boxes; an 'x' near half a pixel may round either way.
    const near = [x - 1 / 30, x, x + 1 / 30].some((v) => Math.abs(more - 22 * Math.max(v, Math.round(v))) <= 2);
    if (!near) wrong.push(`${f}: 22 characters are ${more} px, but an 'x' is ${x.toFixed(2)} px`);
  }
  if (w('korean-30-mono') === w('korean-30-sans')) wrong.push('the font does not change the width');
  return wrong;
}

export function compare(a, b) {
  return NAMES.filter((name) => a.get(name) !== b.get(name)).map(
    (name) => `${name}: ${a.get(name)} and ${b.get(name)}`,
  );
}

const load = (file) =>
  new Map(
    readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => [line.split(' ')[0], Number(line.split(' ')[1])]),
  );

const [mode, a, b] = process.argv.slice(2);
if (mode === 'read') for (const [name, width] of read(readFileSync(0, 'utf8'))) console.log(name, width);
if (mode === 'check' || mode === 'compare') {
  const wrong = mode === 'check' ? check(load(a)) : compare(load(a), load(b));
  const good =
    mode === 'check'
      ? 'PASS: the widths follow the font, and Korean text does not change them'
      : `PASS: ${NAMES.length} widths are the same`;
  console.log(wrong.length ? wrong.map((line) => `FAIL ${line}`).join('\n') : good);
  process.exitCode = wrong.length ? 1 : 0;
}
