// yardstick.mjs <serial> <folder with yardstick.apk> <device name>: the measuring part of `arms.sh <serial> 3`.
// Keeps yardstick-<api>.json, so the second of the two devices prints the comparison. No verdict for BakeNative's own times.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const [, , serial, folder, device] = process.argv;
const STARTS = 15;
const LOW = 4; // the 4th smallest to the 4th largest of 15: at least 95 % by the binomial distribution
const ID = 'com.bakenative.arm.yardstick';
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const api = +adb('shell', 'getprop', 'ro.build.version.sdk');

adb('install', '-r', `${folder}/yardstick.apk`);
const compiled = adb('shell', 'cmd', 'package', 'compile', '-m', 'speed', '-f', ID).trim();
if (!compiled.includes('Success')) throw new Error(compiled);
const starts = [];
let texts;
for (let n = 0; n < STARTS; n++) {
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-n', `${ID}/com.bakenative.consumer.MainActivity`);
  let log = '';
  for (let i = 0; i < 240 && !log.includes('ARM done'); i++) {
    await sleep(500);
    log = adb('logcat', '-d', '-v', 'raw', '-s', 'TextArms:*', 'AndroidRuntime:E');
    if (/ARM FAILED|FATAL/.test(log)) throw new Error(log);
  }
  if (!log.includes('ARM done')) throw new Error('no result after two minutes');
  adb('shell', 'am', 'force-stop', ID);
  starts.push(Object.fromEntries([...log.matchAll(/^ARM (.+) = ([\d.E-]+)/gm)].map((m) => [m[1], +m[2]])));
  texts = log.match(/^TEXT .*/gm);
}

const sorted = (values) => values.sort((a, b) => a - b);
const middle = (values) => sorted(values)[STARTS >> 1];
const rows = [...new Set(Object.keys(starts[0]).map((key) => key.split('/')[0]))];
const ratios = {};
console.log(
  `\n${device}, API ${api}, ${STARTS} starts, µs for one text; ratio = BakeNative / plain Android, median [95 %]\n${texts.join('\n')}\n`,
);
console.log(
  '| Row | BakeNative | StaticLayout | TextView | Ratio to StaticLayout | Ratio to TextView |\n| --- | --- | --- | --- | --- | --- |',
);
for (const row of rows) {
  const time = (way) => middle(starts.map((s) => s[`${row}/${way}`])).toFixed(1);
  const ratio = (way) => {
    const all = sorted(starts.map((s) => s[`${row}/bakenative`] / s[`${row}/${way}`]));
    ratios[`${row}, ${way}`] = all[STARTS >> 1];
    return `${all[STARTS >> 1].toFixed(2)} [${all[LOW - 1].toFixed(2)}, ${all[STARTS - LOW].toFixed(2)}]`;
  };
  console.log(
    `| ${row} | ${time('bakenative')} | ${time('StaticLayout')} | ${time('TextView')} | ${ratio('StaticLayout')} | ${ratio('TextView')} |`,
  );
}
fs.writeFileSync(`${folder}/yardstick-${api}.json`, JSON.stringify({ device, api, ratios, starts }, null, 1));
const read = (level) => {
  const file = `${folder}/yardstick-${level}.json`;
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).ratios : undefined;
};
const [old, reference] = [read(28), read(34)];
if (!old || !reference)
  console.log('\nRun it on the other device too (API 28 and 34) for the comparison of the ratios.');
else {
  console.log('\n| Ratio | API 28 | API 34 | 28 / 34 | |\n| --- | --- | --- | --- | --- |');
  for (const key of Object.keys(old)) {
    const by = old[key] / reference[key];
    console.log(
      `| ${key} | ${old[key].toFixed(2)} | ${reference[key].toFixed(2)} | ${by.toFixed(2)} | ${by > 1.5 ? 'over 1.5: file an issue' : 'ok'} |`,
    );
  }
}
