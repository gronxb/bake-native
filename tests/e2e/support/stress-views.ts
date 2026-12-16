// Shared by the stress-views specs under scenarios/ and platform/.
import type { Fixtures } from '../scenarios.ts';

export async function stageBox(screen: Fixtures['screen']) {
  const box = await screen.getByTestId('stage').boundingBox();
  if (!box) throw new Error('Stress stage is not visible');
  return box;
}

// The stage captures drags, so only swipe in the gutter beside it.
export function gutter(box: Awaited<ReturnType<typeof stageBox>>) {
  const x = box.x / 2;
  return { top: { x, y: box.y }, bottom: { x, y: box.y + box.width * 0.85 } };
}

// An Android accessibility snapshot during Auto can take over 20 s with 2,400 animated views.
export const underLoad = { timeout: 60000 };
