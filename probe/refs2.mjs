const app = (body, view, imp) => `import { ${imp} } from '@bake-native/octane';\nimport { useRef } from 'octane';\n\nexport function App() @{\n  const box = useRef(null);\n${body}\n  ${view}\n}\n`, C = [];
const V = (n, b, v, i) => C.push({ name: n, targets: ['web'], files: { 'src/App.tsrx': app(b, v, i) } }), go = (s) => `  const go = () => { ${s} };`;
for (const [P, x] of [['ScrollView', 'sv'], ['TextInput', 'ti'], ['Canvas', 'cv'], ['Image', 'im'], ['Pressable', 'pr'], ['Text', 'tx'], ['View', 'vw']]) {
  const el = (r) => (P === 'TextInput' || P === 'Image' ? `<View><${P} ${r} /><View onClick={go}>a</View></View>` : `<View><${P} ${r}><Text>t</Text></${P}><View onClick={go}>a</View></View>`).replace(/<Canvas ([^>]*)>.*<\/Canvas>/, '<Canvas $1 />');
  const i = [...new Set(['View', 'Text', P])].join(', ');
  V(x + '-member', go('console.log(box.current.innerHTML);'), el('ref={box}'), i);
  V(x + '-write', go('box.current.scrollTop = 3;'), el('ref={box}'), i);
  V(x + '-listen', go("box.current.addEventListener('wheelish', () => {});"), el('ref={box}'), i);
}
V('canvas-ctx', go("box.current.getContext('webgl');"), '<View><canvas ref={box} /><View onClick={go}>a</View></View>', 'View');
V('active', go('console.log(document.activeElement.innerHTML);'), '<View onClick={go}>a</View>', 'View');
V('owner', '  const go = (e) => { console.log(e.currentTarget.ownerDocument.body); };', '<View onClick={go}>a</View>', 'View');
V('target', '  const go = (e) => { console.log(e.target.innerHTML); };', '<View onClick={go}>a</View>', 'View');
V('guard', go("if (import.meta.env.BAKE_TARGET === 'web') box.current.scrollTop = 1;"), '<View ref={box} onClick={go}>a</View>', 'View');
console.log(JSON.stringify(C));
