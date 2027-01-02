// app.mjs <repo> <folder> <routes>: an Octane app with that many routes and the CSS of the shadcn example
import fs from 'node:fs'; import { join } from 'node:path';
const [, , repo, root, n] = process.argv; fs.mkdirSync(join(root, 'src'), { recursive: true }); fs.mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
for (const d of ['@bake-native/octane', '@bake-native/octane-router', '@bake-native/screens', '@bake-native/core', 'octane', 'vite']) { const to = join(root, 'node_modules', d); if (!fs.existsSync(to)) fs.symlinkSync(join(repo, 'node_modules', d), to); }
fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'routes', private: true, type: 'module', dependencies: { '@bake-native/octane': '*', '@bake-native/octane-router': '*', '@bake-native/screens': '*', octane: '*', vite: '*' } }));
fs.writeFileSync(join(root, 'bake.config.ts'), `export default { targets: ['ios','android'], compiler: { strong: true } };`);
fs.writeFileSync(join(root, 'src/styles.css'), Array.from({ length: 1200 }, (_, i) => `.c${i} { padding: ${i % 40}px; color: rgb(${i % 255} 0 0); } @media (min-width: ${300 + i}px) { .c${i} { margin: 2px; } }`).join('\n'));
const S = Array.from({ length: +n }, (_, i) => i);
fs.writeFileSync(join(root, 'src/App.tsrx'), `import { Text, View } from '@bake-native/octane';
import { createRouter, route, RouterProvider } from '@bake-native/octane-router';
import './styles.css';
${S.map(i => `export function S${i}() @{ <View className="c${i}">${Array.from({ length: 20 }, (_, k) => `<View className="c${(i * 7 + k) % 1200}"><Text>Row ${k}</Text></View>`).join('')}</View> }`).join('\n')}
const router = createRouter([${S.map(i => `route('/s${i}', { component: S${i} })`).join(', ')}]);
export function App() @{ <RouterProvider router={router} /> }`);
