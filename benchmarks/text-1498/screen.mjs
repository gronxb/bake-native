// screen.mjs <checkout> <pages> <name>... : the first screen of each page has all its texts, and each text and row has the rules of its class.
// A <style> of Octane belongs to its component. Without its rules a page measures something else, and nobody sees it in the times.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROWS } from './page/rows.ts';

/** The first fault of a decoded first screen, or undefined. `page`: "text-<kind>". */
export function fault(page, { nodes, css }) {
  const kind = page.slice('text-'.length);
  const rules = [...css.matchAll(/^\s*((?:\.[\w-]+)+)\s*\{/gm)].map(([, selector]) => selector.slice(1).split('.'));
  const styled = ({ classList }, name) =>
    rules.some((rule) => rule.includes(name) && rule.every((one) => classList.includes(one)));
  const texts = nodes.filter(({ tag, text }) => tag === 'Text' && text);
  if (texts.length !== ROWS[kind]) return `${page}: ${texts.length} texts in the first screen, not ${ROWS[kind]}`;
  const name = kind === 'price' ? 'price' : 'text';
  for (const text of texts) {
    if (!styled(text, name)) return `${page}: "${text.text.slice(0, 20)}" does not get the rule of .${name}`;
    if (!styled(nodes[text.parent], 'row')) return `${page}: "${text.text.slice(0, 20)}" is in no .row`;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [checkout, pages, ...names] = process.argv.slice(2);
  if (!names.length) throw new Error('usage: screen.mjs <checkout> <pages> <name>...');
  const { decodeBaked } = await import(
    pathToFileURL(resolve(checkout, 'packages/core/src/signal/baked-decode.js')).href
  );
  const faults = names
    .map((name) => fault(name, decodeBaked(readFileSync(join(pages, name, 'frame.baked')))))
    .filter(Boolean);
  for (const line of faults) console.error(line);
  if (faults.length) process.exit(1);
}
