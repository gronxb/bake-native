import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { cn } from './src/lib/utils';
import { buttonVariants } from './src/components/ui/button-variants';
import { Button as WebButton } from './src/components/ui/button';
import { Button as NativeButton } from './src/components/ui/button.native';
import { PaginationLink as NativePaginationLink } from './src/components/ui/pagination.native';

const DIRECTIONS = ['flex-row', 'flex-col', 'flex-row-reverse', 'flex-col-reverse'] as const;

function classesOf(value: string): string[] {
  return value.trim().split(/\s+/).filter(Boolean);
}

function renderedClasses(html: string): string[] {
  const match = html.match(/class="([^"]+)"/);
  expect(match, `expected a class attribute in ${html}`).not.toBeNull();
  return classesOf(match![1]);
}

test('cn lets the later flex direction win in every order', () => {
  expect(classesOf(cn('flex-row', 'flex-col'))).toEqual(['flex-col']);
  expect(classesOf(cn('flex-col', 'flex-row'))).toEqual(['flex-row']);

  for (const first of DIRECTIONS) {
    for (const second of DIRECTIONS) {
      const merged = classesOf(cn('flex', first, second));
      expect(merged).toContain(second);
      for (const dir of DIRECTIONS) {
        if (dir !== second) expect(merged).not.toContain(dir);
      }
    }
  }
});

test('cn strips base flex-row when buttonVariants receives a caller flex-col override', () => {
  const viaSingleArg = classesOf(cn(buttonVariants({ variant: 'link', className: 'flex-col' })));
  expect(viaSingleArg).toContain('flex-col');
  expect(viaSingleArg).not.toContain('flex-row');

  const viaTwoArgs = classesOf(cn(buttonVariants({ variant: 'link' }), 'flex-col'));
  expect(viaTwoArgs).toContain('flex-col');
  expect(viaTwoArgs).not.toContain('flex-row');
});

test('both web and native Button and native PaginationLink let caller flex-col override base flex-row', () => {
  const caller = 'h-auto flex-col items-start gap-0 p-0 text-sm font-semibold text-foreground';
  for (const el of [
    <WebButton variant="link" className={caller}>
      Bloom identity
    </WebButton>,
    <NativeButton variant="link" className={caller}>
      Bloom identity
    </NativeButton>,
    <NativePaginationLink className="flex-col">1</NativePaginationLink>,
  ]) {
    const tokens = renderedClasses(renderToStaticMarkup(el));
    expect(tokens).toContain('flex-col');
    expect(tokens).not.toContain('flex-row');
  }
});
