import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hasMemberTag, namesEveryComponent, valueTags } from './jsx-tags.ts';

describe('the names that JSX takes its types from', () => {
  test('components and tags after a keyword, but no members and no type arguments', () => {
    const code = `const a = useState<State>(0); return <Row><b /><ui.Card /><UI.Text /></Row>; const f = () => {return<Tight />};`;
    assert.deepEqual([...valueTags(code)], ['Row', 'Tight']);
  });

  test('a member is found, and a member type argument is none', () => {
    assert.equal(hasMemberTag('const a = <ui.Card />;'), true);
    assert.equal(hasMemberTag('const a = useState<React.Ref>(null); const b = <Row />;'), false);
  });
});

describe('a file whose text names every component', () => {
  for (const [name, code] of Object.entries({
    'an import': `import { Row } from './Row'; export const A = () => <Row />;`,
    'an import over several lines': `import {\n  Cell,\n  Row,\n} from './Row';\nexport const A = () => <Row />;`,
    'a function, also below its use': `export const A = () => <Row />; function Row() { return null; }`,
    'a class': `class Row extends Component {} export const A = () => <Row />;`,
    'memo with an inner name': `import { memo } from 'react';\nconst Row = memo(function Row() { return null; });\nexport const A = () => <Row />;`,
    'the name in a string, a path and a text': `import { Row } from './Row'; const t = 'Row'; export const A = () => <Row>Row</Row>;`,
    'no component at all': `export const a = useRef<View>(null);`,
  }))
    test(name, () => assert.equal(namesEveryComponent(code), true));
});

describe('a file that has to be parsed', () => {
  for (const [name, code] of Object.entries({
    'a factory': `const Row = make('view'); export const A = () => <Row />;`,
    'a destructured hook result': `import { useRow } from './Row'; export const A = () => { const { Row } = useRow(); return <Row />; };`,
    'a table': `const Row = rows[kind]; export const A = () => <Row />;`,
    'a prop': `export const A = ({ Row }) => <Row />;`,
    'a renamed prop': `export const A = ({ as: Row }) => <Row />;`,
    'a prop that hides an import': `import { Row } from './Row'; export const A = ({ Row }) => <Row />;`,
    'a constant that hides a function': `function Row() {} export const A = () => { const Row = pick(); return <Row />; };`,
    'a memo that is not from React': `import { memo } from './memo'; const Row = memo(make()); export const A = () => <Row />;`,
    'a binding right after a comment': `import { Row } from './Row'; export const A = () => { const /* own */Row = make(); return <Row />; };`,
    'a later assignment': `import { Row } from './Row'; let Cell; Cell = Row; export const A = () => <Cell />;`,
  }))
    test(name, () => assert.equal(namesEveryComponent(code), false));
});
