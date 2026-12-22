// For modal-first.sh.
//   place <name>          stdin: a uiautomator dump. "left top right bottom" of what has that text or description
//   report <file>...      what each run says
import { readFileSync } from 'node:fs';

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'place') {
  const attribute = (node, name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1];
  const node = (readFileSync(0, 'utf8').match(/<node [^>]*>/g) ?? []).find((node) =>
    ['content-desc', 'text', 'hint'].some((key) => attribute(node, key) === rest[0]),
  );
  if (node) console.log(attribute(node, 'bounds').match(/\d+/g).join(' '));
} else {
  let failed = false;
  for (const file of rest) {
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    console.log(`\n## ${file}`);
    const seen = [...new Set(lines.filter((line) => line.startsWith('seen')))];
    console.log(
      `Page's button as the accessibility tree has it: ${seen.map((line) => line.slice(5) || 'not there').join(' -> ')}`,
    );
    const typing = lines.indexOf('== typing');
    const draws = lines
      .map((line, i) => ({ i, m: /^(\S+) draw=(\d+) ms=(\d+) (.*)$/.exec(line) }))
      .filter(({ m }) => m);
    console.log('Page as it draws itself:');
    for (const { m } of draws.filter(({ m }) => m[1] === 'page')) console.log(`  ${m[3]} ms, draw ${m[2]}: ${m[4]}`);
    const modal = draws.filter(({ i, m }) => m[1] !== 'page' && i < typing);
    if (typing < 0 || !modal.length || lines.some((line) => /FATAL|Exception/.test(line))) {
      failed = true;
      console.log('FAIL: no modal window was drawn, or the app crashed.');
      continue;
    }
    console.log('Modal, before anything is typed:');
    for (const { m } of modal) console.log(`  ${m[1]} ${m[3]} ms, draw ${m[2]}: ${m[4]}`);
    const [first, last] = [modal[0].m, modal.at(-1).m];
    if (first[2] !== '1') console.log('  The first draw of this window was missed.');
    console.log(
      `DRAWN: the first frame ${first[4] === last[4] ? 'is already the final one' : 'is NOT the final one'}.`,
    );
    const told = (part) => part.filter((line) => line.includes('MODAL')).map((line) => line.replace(/.*MODAL /, ''));
    console.log(`TOLD by onLayout before typing: ${told(lines.slice(0, typing)).join(', ') || 'nothing'}`);
    console.log(`TOLD by onLayout after typing: ${told(lines.slice(typing)).join(', ') || 'nothing'}`);
  }
  if (failed) process.exitCode = 1;
}
