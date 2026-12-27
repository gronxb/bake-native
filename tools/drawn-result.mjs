// Only for one hosted run, not for main: every result of the drawn line step, with the whole text of each failure.
// Red when a test of BakeTextDrawnLinesTests is not green, or when a test did not run. MinContentLinesTests may be red.
import { readFileSync } from 'node:fs';

const tests = [];
const texts = (node) => (node.children ?? []).flatMap((c) => [...(c.nodeType === 'Test Case' ? [] : [c.name]), ...texts(c)]);
const read = (node) => {
  if (node.nodeType === 'Test Case') tests.push({ id: node.nodeIdentifier ?? node.name, result: node.result, texts: texts(node) });
  else node.children?.forEach(read);
};
JSON.parse(readFileSync(process.argv[2], 'utf8')).testNodes.forEach(read);
for (const { id, result, texts } of tests) {
  console.log(`${result}: ${id}`);
  if (result !== 'Passed') for (const text of texts) console.log(`  ${text}`);
}
const of = (name) => tests.filter(({ id }) => id.startsWith(`${name}/`));
const [drawn, min] = [of('BakeTextDrawnLinesTests'), of('MinContentLinesTests')];
const green = (all) => all.filter(({ result }) => result === 'Passed').length;
console.log(`BakeTextDrawnLinesTests: ${green(drawn)} of ${drawn.length} passed, 8 expected`);
console.log(`MinContentLinesTests: ${min[0]?.result ?? 'DID NOT RUN'} (information)`);
process.exit(drawn.length === 8 && green(drawn) === 8 && min.length === 1 ? 0 : 1);
