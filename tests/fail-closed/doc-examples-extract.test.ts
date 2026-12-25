import assert from 'node:assert/strict';
import { test } from 'vitest';
import { companionFiles, componentOf, docExamples } from './doc-examples.ts';

const PAGE = `# Page

\`\`\`tsx title="Row.tsx"
export function Row() { return null; }
\`\`\`

<FrameworkTabs label="Code">
<FrameworkTab value="React">

\`\`\`tsx title="App.tsx"
import { Row } from './Row'; // [!code ++]
export default function App() { return <Row />; }
\`\`\`

</FrameworkTab>
<FrameworkTab value="Octane">

\`\`\`tsrx title="App.tsrx"
export function App() @{ <text>Hi</text> }
\`\`\`

</FrameworkTab>
</FrameworkTabs>

- In a list:

  \`\`\`tsx
  import { Text } from '@bake-native/octane';
  \`\`\`

\`\`\`jsx title="button.jsx"
export const Button = () => <pressable />;
\`\`\`

\`\`\`ts
const notMarkup = 1;
\`\`\`
`;

const found = (framework: 'react' | 'octane') =>
  docExamples('page.mdx', PAGE, framework).map(({ line, first }) => [line, first]);

test('a reader of one framework gets its examples, each with its line on the page', () => {
  assert.deepEqual(found('react'), [
    [4, 'export function Row() { return null; }'],
    [11, "import { Row } from './Row'; // [!code ++]"],
    [32, 'export const Button = () => <pressable />;'],
  ]);
  assert.deepEqual(found('octane'), [
    [4, 'export function Row() { return null; }'],
    [19, 'export function App() @{ <text>Hi</text> }'],
    [28, "import { Text } from '@bake-native/octane';"],
  ]);
});

test('an example loses its docs marks and takes the files it imports from the same page', () => {
  const app = docExamples('page.mdx', PAGE, 'react')[1]!;
  assert.equal(app.code, "import { Row } from './Row';\nexport default function App() { return <Row />; }\n");
  assert.deepEqual(companionFiles(app, PAGE, 'react'), { 'Row.tsx': 'export function Row() { return null; }\n' });
});

test('the component of an example, by how it is exported', () => {
  assert.deepEqual(componentOf('export default function App() {}'), { name: 'App', how: 'default' });
  assert.deepEqual(componentOf('export const Row = () => null;'), { name: 'Row', how: 'named' });
  assert.deepEqual(componentOf('export class Panel extends Component {}'), { name: 'Panel', how: 'named' });
  assert.deepEqual(componentOf('const a = 1;\nfunction Card() {}'), { name: 'Card', how: 'local' });
  assert.equal(componentOf('<Text>Hi</Text>'), null);
});
