// classes.mjs <checkout> <pages> <name>... : each row and text in the first screen of a page has the rules of its classes.
// A <style> of Octane belongs to its component: `.row.tsrx-1` does not match a row that has only the class `row`.
// Without its rules a row has no padding and an address is not cut, and the times of the page say nothing.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The classes a text of this page must have. The update page has wrapped texts. */
const wanted = (page) => (/^text-wrapped-/.test(page) ? ['text'] : ['text', 'cut']);

/** The first fault of a decoded first screen, or undefined. */
export function fault(page, { nodes, css }) {
  const rules = [...css.matchAll(/^\s*((?:\.[\w-]+)+)\s*\{/gm)].map(([, selector]) => selector.slice(1).split('.'));
  const missing = ({ classList }, names) =>
    names.find((name) => !rules.some((rule) => rule.includes(name) && rule.every((one) => classList.includes(one))));
  const texts = nodes.filter(({ tag, text }) => tag === 'Text' && /^R\d/.test(text ?? ''));
  if (texts.length < 10) return `${page}: only ${texts.length} rows in the first screen`;
  for (const text of texts) {
    const row = nodes[text.parent];
    const name = missing(row, ['row']) ?? missing(text, wanted(page));
    if (name) return `${page}: the row "${text.text.slice(0, 20)}" does not get the rule of .${name}`;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [checkout, pages, ...names] = process.argv.slice(2);
  if (!names.length) throw new Error('usage: classes.mjs <checkout> <pages> <name>...');
  const decoder = pathToFileURL(resolve(checkout, 'packages/core/src/signal/baked-decode.js')).href;
  const { decodeBaked } = await import(decoder);
  const faults = names.map((name) => fault(name, decodeBaked(readFileSync(join(pages, name, 'frame.baked')))));
  for (const line of faults) if (line) console.error(line);
  if (faults.some(Boolean)) process.exit(1);
}
