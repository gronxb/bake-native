import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './src/components/ui/table';
import { Textarea } from './src/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from './src/components/ui/native-select.web';
import { Label } from './src/components/ui/label.web';

test('table slots keep the accessible hierarchy and cell content', () => {
  const html = renderToStaticMarkup(
    <Table aria-label="Report">
      <TableHeader>
        <TableRow>
          <TableHead>Hours</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell id="total">29</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
  expect(html).toContain('aria-label="Report"');
  expect(html).toContain('id="total"');
  expect(html).toContain('>29<');
  expect(Array.from(html.matchAll(/role="([^"]+)"/g), (m) => m[1])).toEqual([
    'table',
    'rowgroup',
    'row',
    'columnheader',
    'rowgroup',
    'row',
    'cell',
  ]);
});

test('browser labels still target the multiline field and selection control', () => {
  const html = renderToStaticMarkup(
    <>
      <Label htmlFor="draft">Display name</Label>
      <Textarea id="draft" aria-label="Draft" defaultValue="Studio" />
      <NativeSelect id="color" aria-label="Color" defaultValue="Mint">
        <NativeSelectOption>Mint</NativeSelectOption>
      </NativeSelect>
    </>,
  );
  expect(html).toContain('for="draft"');
  expect(html).toContain('id="draft"');
  expect(html).toContain('aria-label="Draft"');
  expect(html).toContain('>Studio<');
  expect(html).toContain('aria-label="Color"');
  expect(html).toContain('selected="">Mint<');
});
