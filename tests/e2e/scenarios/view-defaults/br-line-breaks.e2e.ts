import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from '../../support/scroll.ts';

type Box = { x: number; y: number; width: number; height: number };

const tags = scenarioTags('view-defaults-react');

async function cssUnit(screen: Screen): Promise<number> {
  return (await screen.getByTestId('view-stage').boundingBox()).width / 100;
}

async function box(screen: Screen, testid: string, unit: number): Promise<Box> {
  const b = await screen.getByTestId(testid).boundingBox();
  return { x: b.x / unit, y: b.y / unit, width: b.width / unit, height: b.height / unit };
}

test(
  'trailing <br> and pre-wrap wrapped text + <br><br> match Chromium line heights without extra blank lines',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Line breaks');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('br-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('br:ready')).toBeVisible();

    // 1. <p>Hello</p> vs <p>Hello<br /></p> -> exact same 1-line height (20px)
    const hello = await box(screen, 'br-hello', unit);
    const helloTrail = await box(screen, 'br-hello-trail', unit);
    expect(Math.abs(hello.height - 20), `Hello is 1 line (20px): ${JSON.stringify(hello)}`).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(helloTrail.height - hello.height),
      `<p>Hello<br /></p> matches <p>Hello</p> (no trailing blank line): ${JSON.stringify({ hello, helloTrail })}`,
    ).toBeLessThanOrEqual(1.5);

    // 2. <p>Line 1<br />Line 2</p> vs <p>Line 1<br />Line 2<br /></p> -> exact same 2-line height (40px)
    const twoLines = await box(screen, 'br-two-lines', unit);
    const twoLinesTrail = await box(screen, 'br-two-lines-trail', unit);
    expect(
      Math.abs(twoLines.height - 40),
      `Line 1<br />Line 2 is 2 lines (40px): ${JSON.stringify(twoLines)}`,
    ).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(twoLinesTrail.height - twoLines.height),
      `trailing <br /> after Line 2 adds no blank line: ${JSON.stringify({ twoLines, twoLinesTrail })}`,
    ).toBeLessThanOrEqual(1.5);

    // 3. Sole <p><br /></p> -> 1 line (20px); double trailing <p>Hello<br /><br /></p> -> 2 lines (40px, NOT 60px)
    const sole = await box(screen, 'br-sole', unit);
    const doubleTrail = await box(screen, 'br-double-trail', unit);
    expect(
      Math.abs(sole.height - 20),
      `sole <p><br /></p> is 1 line (20px): ${JSON.stringify(sole)}`,
    ).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(doubleTrail.height - 40),
      `<p>Hello<br /><br /></p> is 2 lines (40px, not 60px): ${JSON.stringify(doubleTrail)}`,
    ).toBeLessThanOrEqual(1.5);

    // 4 & 5. white-space: pre-wrap wrapped text + <br /><br /> + After, trailing <br /><br />, and \n<br /><br />After
    const pwRef = await box(screen, 'br-pw-ref', unit);
    const pwBr2After = await box(screen, 'br-pw-br2-after', unit);
    const pwBr2Trail = await box(screen, 'br-pw-br2-trail', unit);
    const pwNlBr2After = await box(screen, 'br-pw-nl-br2-after', unit);

    expect(
      pwRef.height,
      `pre-wrap reference text wraps to >= 2 lines (>= 40px): ${JSON.stringify(pwRef)}`,
    ).toBeGreaterThanOrEqual(38.5);
    // Wrapped text (N lines) + <br /><br /> + After = N + 2 lines (1 blank line + After, NOT N + 3!)
    expect(
      Math.abs(pwBr2After.height - (pwRef.height + 40)),
      `pre-wrap wrapped + <br /><br /> + After adds exactly 2 lines (40px, not 60px): ${JSON.stringify({ pwRef, pwBr2After })}`,
    ).toBeLessThanOrEqual(1.5);
    // Wrapped text (N lines) + trailing <br /><br /> = N + 1 lines (1 blank line, NOT N + 2!)
    expect(
      Math.abs(pwBr2Trail.height - (pwRef.height + 20)),
      `pre-wrap wrapped + trailing <br /><br /> adds exactly 1 line (20px, not 40px): ${JSON.stringify({ pwRef, pwBr2Trail })}`,
    ).toBeLessThanOrEqual(1.5);
    // Wrapped text + explicit \n + <br /><br /> + After = N + 3 lines (2 blank lines + After)
    expect(
      Math.abs(pwNlBr2After.height - (pwRef.height + 60)),
      `pre-wrap wrapped\\n + <br /><br /> + After adds exactly 3 lines (60px): ${JSON.stringify({ pwRef, pwNlBr2After })}`,
    ).toBeLessThanOrEqual(1.5);

    await app.screenshot('br-line-breaks');
  },
);
