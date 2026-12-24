// `pnpm e2e:web` builds every catalog example, but no CI job runs it. A native build does not see a
// component that only the web version of an example imports, so its CSS is checked here.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'vitest';
import { load } from '../../examples/brownfield-catalog.ts';
import { check, repo } from './fixtures.ts';

const AT_ONCE = 4;

test('every catalog example passes the check of the web target', async () => {
  const examples: string[] = [...new Set<string>(load().rows.map((row: { example: string }) => row.example))];
  assert.ok(examples.length > 50, `only ${examples.length} examples`);
  const refused: string[] = [];
  const queue = examples.values();
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (const example of queue) {
        const { web } = await check(join(repo, example), ['web']);
        if (!web?.ok) refused.push(`${example}: ${JSON.stringify(web?.errors?.length ? web.errors : web)}`);
      }
    }),
  );
  assert.deepEqual(refused, []);
}, 300_000);
