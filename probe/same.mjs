// Octane: equal or similar `<style>` bodies in several components. want: places of each bad declaration, from the mark «
import { writeFileSync } from 'node:fs'; const C = []; const add = (name, files) => { const want = []; const F = {}; for (let [f, t] of Object.entries(files)) { let i; while ((i = t.indexOf('«')) >= 0) { const b = t.slice(0, i); want.push(`${f}:${b.split('\n').length}:${i - b.lastIndexOf('\n')}`); t = b + t.slice(i + 1); } F[f] = t; } C.push({ name, targets: ['web', 'ios'], files: F, want }); };
const comp = (n, css, ex = n === 'App', use = '') => `${ex ? 'export ' : ''}function ${n}() @{\n  <>\n    <view class="a"><text class="b">a</text>${use}</view>\n    <style>${css}</style>\n  </>\n}\n`, bad = '.a { «float: left; }', ml = '\n      .a {\n        color: red;\n        «float: left;\n      }\n    ';
add('equal-two', { 'src/App.tsrx': comp('In', bad) + '\n' + comp('App', bad, true, '<In />') });
add('equal-three', { 'src/App.tsrx': comp('In', bad) + comp('Ib', bad) + comp('App', bad, true, '<In /><Ib />') });
add('equal-many-lines', { 'src/App.tsrx': comp('In', ml) + '\n\n' + comp('App', ml, true, '<In />') });
add('equal-after-other', { 'src/App.tsrx': comp('In', '.a { color: red; }') + comp('Ib', bad) + comp('App', bad, true, '<In /><Ib />') });
add('equal-not-space', { 'src/App.tsrx': comp('In', bad) + comp('App', '\n      .a {\n        «float: left;\n      }\n', true, '<In />') });
add('different', { 'src/App.tsrx': comp('In', bad) + comp('App', '.b { «float: right; }', true, '<In />') });
add('equal-selector-primitive', { 'src/App.tsrx': comp('In', '«view { color: red; }') + comp('App', '«view { color: red; }', true, '<In />') });
add('equal-two-files', { 'src/In.tsrx': comp('In', bad, true), 'src/App.tsrx': `import { In } from './In.tsrx';\n` + comp('App', bad, true, '<In />') });
add('first-in-comment', { 'src/App.tsrx': '/* <style>.a { float: left; }</style> */\n' + comp('App', bad) });
add('first-good-in-text', { 'src/App.tsrx': `const s = '<style>.a { float: left; }</style>';\nvoid s;\n` + comp('App', bad) });
add('equal-unused-in', { 'src/App.tsrx': comp('In', '.zz { «float: left; }') + comp('App', '.zz { «float: left; }', true, '<In />') });
writeFileSync(process.argv[2], JSON.stringify(C)); console.log(C.length);
