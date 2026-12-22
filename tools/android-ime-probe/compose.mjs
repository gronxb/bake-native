// Reads a uiautomator dump from stdin for compose.sh.
//   centers               "x y,x y" of the first two text fields
//   texts <first> <second> OK or BAD for the text of the first two fields. An empty field may show its hint.
import { readFileSync } from 'node:fs';

const [mode, ...want] = process.argv.slice(2);
const hints = ['Message', 'Name'];
const attribute = (node, name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '';
const fields = (readFileSync(0, 'utf8').match(/<node [^>]*>/g) ?? [])
  .filter((node) => attribute(node, 'class') === 'android.widget.EditText')
  .slice(0, 2);
if (fields.length < 2) {
  console.log('BAD: the screen does not have two fields');
  process.exit(mode === 'centers' ? 1 : 0);
}
if (mode === 'centers') {
  const center = (node) => {
    const [left, top, right, bottom] = attribute(node, 'bounds').match(/\d+/g).map(Number);
    return `${(left + right) >> 1} ${(top + bottom) >> 1}`;
  };
  console.log(fields.map(center).join(','));
} else {
  fields.forEach((node, i) => {
    const text = attribute(node, 'text');
    const ok = text === want[i] || (want[i] === '' && text === hints[i]);
    console.log(`${ok ? 'OK' : 'BAD'} screen, field ${hints[i]}: want '${want[i]}' got '${text}'`);
  });
}
