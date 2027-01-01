// one `<style>` is allowed by a comment, an equal one is not: the second must still be refused
import { writeFileSync } from 'node:fs'; const C = [], c = (n, pre, use = '') => `${n === 'App' ? 'export ' : ''}function ${n}() @{\n  <>\n    <view class="a">${use}</view>\n${pre}    <style>.a { float: left; }</style>\n  </>\n}\n`, al = '    // bake-allow css-property -- not drawn\n', al2 = '    {/* bake-allow css-property -- not drawn */}\n';
const add = (name, t, want) => C.push({ name, targets: ['web', 'ios'], files: { 'src/App.tsrx': t }, want });
add('allow-first', c('In', al2) + c('App', '', '<In />'), ['src/App.tsrx:12:20']); add('allow-second', c('In', '') + c('App', al2, '<In />'), ['src/App.tsrx:4:20']); add('allow-both', c('In', al2) + c('App', al2, '<In />'), []); add('allow-one', c('App', al2), []);
writeFileSync(process.argv[2], JSON.stringify(C));
