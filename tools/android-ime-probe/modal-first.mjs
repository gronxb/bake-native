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
    const stamped = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    const lines = stamped.map((line) => line.replace(/^@\d+ /, ''));
    const times = stamped.map((line) => Number(/^@(\d+) /.exec(line)?.[1]));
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
    // Other windows are drawn too, so a first frame is only compared with later ones of the same window.
    const others = draws.filter(({ i, m }) => m[1] !== 'page' && i < typing);
    const modal = others.filter(({ m }) => m[1] === others.at(-1).m[1]);
    if (typing < 0 || !modal.length || lines.some((line) => /FATAL|Exception/.test(line))) {
      failed = true;
      console.log('FAIL: no modal window was drawn, or the app crashed.');
      continue;
    }
    // Every time below counts from the modal's first frame, on the clock of the log.
    const since = (i) => times[i] - times[modal[0].i];
    console.log('Modal, before anything is typed:');
    for (const { i, m } of others) console.log(`  ${m[1]} ${since(i)} ms, draw ${m[2]}: ${m[4]}`);
    const [first, last] = [modal[0].m, modal.at(-1).m];
    if (first[2] !== '1') console.log('  The first draw of this window was missed.');
    console.log(
      `DRAWN: the first frame of ${first[1]} ${first[4] === last[4] ? 'is already the final one' : 'is NOT the final one'}.`,
    );
    const told = (from, to) =>
      lines
        .map((line, i) =>
          i >= from && i < to && line.includes('MODAL') ? `${since(i)} ms ${line.replace(/.*MODAL /, '')}` : '',
        )
        .filter(Boolean)
        .join(', ') || 'nothing';
    console.log(
      `ON THE SCREEN before typing: ${(lines.find((line) => line.startsWith('text ')) ?? 'text not found').slice(5)}`,
    );
    console.log(`TOLD by onLayout before typing: ${told(0, typing)}`);
    console.log(`TOLD by onLayout after typing: ${told(typing, lines.length)}`);
  }
  if (failed) process.exitCode = 1;
}
