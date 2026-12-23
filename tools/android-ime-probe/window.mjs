// For window.sh.
//   bounds <name>    stdin: a uiautomator dump. "left top right bottom" of the text field
//   keyboard         stdin: dumpsys window windows. The keyboard's top edge on the screen, or ?
//   table <prefix>   the numbers of all pages, and what our keyboard API said
import { readFileSync } from 'node:fs';

const [mode, value] = process.argv.slice(2);
if (mode === 'bounds') {
  const attribute = (node, name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1];
  const field = (readFileSync(0, 'utf8').match(/<node [^>]*>/g) ?? []).find(
    (node) =>
      attribute(node, 'class') === 'android.widget.EditText' &&
      (['text', 'content-desc', 'hint'].some((key) => attribute(node, key) === value) ||
        // Stays when there is text, on every version.
        attribute(node, 'resource-id')?.endsWith(`field-${value.toLowerCase()}`)),
  );
  if (field) console.log(attribute(field, 'bounds').match(/\d+/g).join(' '));
} else if (mode === 'keyboard') {
  // The keyboard's window can be as high as the screen: what it gives away as content is above its keys.
  const windows = readFileSync(0, 'utf8').split(/\n(?= *Window #)/);
  const own = windows.find((text) => /^ *Window #\d+ Window\{[^}]*InputMethod\}/.test(text)) ?? '';
  const frame = /\bm?[Ff]rame=\[(-?\d+),(-?\d+)\]\[/.exec(own);
  const given = /mGivenContentInsets=\[(-?\d+),(-?\d+)\]/.exec(own);
  console.log(frame ? Number(frame[2]) + Number(given?.[2] ?? 0) : '?');
} else {
  console.log(
    '| Window | Page | Field closed | Field open | Keyboard from | Field visible | Page height | Told to the page |',
  );
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  let failed = false;
  for (const kind of ['fits', 'edge']) {
    for (const page of ['react-keyboard-plain', 'react-keyboard', ...(kind === 'fits' ? ['react-offset-card'] : [])]) {
      const lines = readFileSync(`${value}-${kind}-${page}.txt`, 'utf8').split('\n');
      const of = (name) => (lines.find((line) => line.startsWith(name + ' ')) ?? '').slice(name.length + 1);
      const [, top, , bottom] = of('open').split(' ').map(Number);
      const keyboard = Number(of('keyboard'));
      // The bounds are those of the part on the screen, so only the closed field has its full height.
      const [, closedTop, , closedBottom] = of('closed').split(' ').map(Number);
      const visible = of('open') ? Math.max(0, Math.min(bottom, keyboard) - top) : 0;
      const heights = lines
        .filter((line) => line.startsWith('page height'))
        .map((line) => /height=(\d+)/.exec(line)[1]);
      const events = lines.map((line) => /KB (start|end) (\w+) height=(\d+) visible=(\w+)/.exec(line)).filter(Boolean);
      const moves = lines.filter((line) => line.includes('KB move')).length;
      if (!of('shown').includes('true') || lines.some((line) => /FATAL|Exception/.test(line))) failed = true;
      console.log(
        `| ${kind} | ${page} | ${of('closed')} | ${of('open')} | ${of('keyboard')} | ${Number.isFinite(visible) ? `${visible} of ${closedBottom - closedTop} px` : 'look at the picture'} | ${heights.join(', ') || 'no change'} | ${page === 'react-keyboard' ? `${events.map((e) => `${e[2]} ${e[3]} ${e[4]}`).join(', ') || 'nothing'}; ${moves} moves` : '-'} |`,
      );
    }
    console.log(`\nPlain Android form, ${kind}:`);
    const form = readFileSync(`${value}-form-${kind}.txt`, 'utf8').split('\n');
    console.log(form.filter((line) => /^==|open settled|back settled|resized|scrolled/.test(line)).join('\n') + '\n');
  }
  if (failed) {
    console.log('FAIL: the keyboard was not open in one of the pages, or the app crashed. The table proves nothing.');
    process.exitCode = 1;
  }
}
