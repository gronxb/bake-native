import { pathToFileURL } from 'node:url';
const m = await import(pathToFileURL(process.argv[2] + '/packages/cli/src/baked-style-format.ts'));
for (const v of [0, 1, 2, 2.25, 2.5, 3, 4, 9]) console.log(v, m.formatStyleValue({ name: 'textAlign', unit: 0, value: v }));
