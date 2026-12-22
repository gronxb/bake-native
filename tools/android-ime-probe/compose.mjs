// For compose.sh.
//   center <field>           stdin: a uiautomator dump. "x y" of the field, or nothing if it is not on the screen
//   fields                   stdin: a uiautomator dump. All text fields in it, for a failure
//   text <field> <want>      stdin: a uiautomator dump. OK or BAD for the field's text
//   same <android> <app>     compares what the keyboard read back after each call in the two logs
import { readFileSync } from 'node:fs';

const [mode, ...rest] = process.argv.slice(2);
const attribute = (node, name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '';
const readFields = () =>
  (readFileSync(0, 'utf8').match(/<node [^>]*>/g) ?? []).filter(
    (node) => attribute(node, 'class') === 'android.widget.EditText',
  );

/** By name only, never by order: a field that is not on the screen is not in the dump. The test ID stays when there is text. */
const find = (fields, name) =>
  fields.find(
    (node) =>
      ['content-desc', 'hint', 'text'].some((key) => attribute(node, key) === name) ||
      attribute(node, 'resource-id').endsWith(`field-${name.toLowerCase()}`),
  );

/** `calls` of each field: what was called and what the field had then. The first word is the verdict. */
function calls(file) {
  const byField = new Map();
  let list = [];
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const field = /^== (?:android|bakenative) (\w+)$/.exec(line)?.[1];
    if (field) byField.set(field, (list = []));
    const call = /^(?:OK|BAD|SAME\?) (.*?): want .* got (.*)$/.exec(line);
    if (call) list.push(`${call[1]} -> ${call[2]}`);
  }
  return byField;
}

if (mode === 'center') {
  const node = find(readFields(), rest[0]);
  if (node) {
    const [left, top, right, bottom] = attribute(node, 'bounds').match(/\d+/g).map(Number);
    console.log(`${(left + right) >> 1} ${(top + bottom) >> 1}`);
  }
} else if (mode === 'fields') {
  const names = ['content-desc', 'hint', 'text', 'resource-id', 'bounds'];
  const fields = readFields().map((node) => names.map((key) => `${key}='${attribute(node, key)}'`).join(' '));
  console.log(`Text fields on the screen: ${fields.join('; ') || 'none'}`);
} else if (mode === 'text') {
  const node = find(readFields(), rest[0]);
  const text = node ? attribute(node, 'text') : `nothing: field ${rest[0]} was not found`;
  console.log(`${text === rest[1] ? 'OK' : 'BAD'} screen, ${rest[0]}: want '${rest[1]}' got '${text}'`);
} else {
  const [android, app] = rest.map(calls);
  let differences = 0;
  let compared = 0;
  for (const [field, wanted] of android) {
    const got = app.get(field) ?? [];
    for (let i = 0; i < Math.max(wanted.length, got.length); i++) {
      compared++;
      if (wanted[i] === got[i]) continue;
      differences++;
      console.log(
        `DIFFERENT ${field}, call ${i + 1}: android ${wanted[i] ?? 'nothing'} | bakenative ${got[i] ?? 'nothing'}`,
      );
    }
  }
  console.log(`${compared} calls compared, ${differences} different`);
  if (differences || !compared) process.exitCode = 1;
}
