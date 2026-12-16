import { join } from 'node:path';
import { expect, test } from 'e2e';
import { out } from '../parity5/variants.ts';

// UI Automation on the Windows host (pipeline.windows.config.ts, target `windows-a11y`, run on the
// PC): the desktop host (bake-host-gpui's bakenative-app.exe) shows an a11y variant
// (parity5/screens/A11y.tsrx; app-controls-sheet: the Controls screen with its sheet open); the
// engine reads the window's UIA tree (COM IUIAutomation, control view, as Narrator reads it) and
// drives the nodes' patterns.
//   - the tree: control types, names (accname: aria-labelledby, aria-label, a wrapping label,
//     placeholder, content), AutomationId from data-testid, AriaRole, HelpText from
//     aria-describedby, heading level, landmark type, live setting, patterns;
//   - the patterns: Invoke, Toggle (aria-pressed button, checkbox), ExpandCollapse (aria-expanded
//     button), SelectionItem (tabs), RangeValue (range inputs), Value (select, text field),
//     SetFocus.
// The events the host raises (focus changed, property changed, LiveRegionChanged, notification)
// are not checked here: the client that listened for them (bakenative-uia-check) went with the
// host it was built for.
// Build: node tests/e2e/parity5/build.ts --targets web,windows (the variants) and
// node tests/e2e/prepare.ts windows --only app-starter (the desktop host and the probe).

/** Opens `variant` in the desktop host at the phone size, with nothing kept from earlier launches. */
async function open(app: any, variant: string) {
  const query = new URLSearchParams({
    bundle: join(out, 'variants', variant, 'dist/windows'),
    width: '390',
    height: '844',
    'fresh-state': '',
  });
  await app.open(`a11y?${query}`);
}

const opts = { platforms: ['windows-a11y'], timeout: 120000, video: 'off' } as const;

test('UIA tree: roles, names, AutomationIds, landmarks, live region (app-a11y)', opts, async ({ app, screen }: any) => {
  await open(app, 'app-a11y');
  const heading = screen.getByRole('heading', { name: 'Accessibility', level: 2 });
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveAttribute('controlType', 'Text');
  // Landmarks: a region named by aria-labelledby (custom landmark), main, navigation.
  await expect(screen.getByRole('region', { name: 'Form' })).toHaveAttribute('landmark', '80000');
  await expect(screen.getByRole('region', { name: 'Form' })).toHaveAttribute('controlType', 'Group');
  await expect(screen.getByRole('main')).toHaveAttribute('landmark', '80002');
  await expect(screen.getByRole('navigation', { name: 'Demos' })).toHaveAttribute('landmark', '80003');
  // Fields: AutomationId = data-testid; names from aria-labelledby, a wrapping label, the placeholder.
  const email = screen.getByTestId('email');
  await expect(email).toHaveAccessibleName('Email');
  await expect(email).toHaveAttribute('controlType', 'Edit');
  const remember = screen.getByTestId('remember');
  await expect(remember).toHaveAccessibleName('Remember me');
  await expect(remember).toHaveAttribute('controlType', 'CheckBox');
  await expect(remember).toHaveAttribute('patterns', /(^|,)Toggle(,|$)/);
  await expect(screen.getByTestId('search')).toHaveAccessibleName('Search tasks');
  await expect(screen.getByTestId('search')).toHaveAttribute('controlType', 'Edit');
  // select: ComboBox with ExpandCollapse, Selection and Value; range: Slider with RangeValue.
  const size = screen.getByTestId('size');
  await expect(size).toHaveAccessibleName('Size');
  await expect(size).toHaveAttribute('controlType', 'ComboBox');
  for (const p of ['ExpandCollapse', 'Selection', 'Value'])
    await expect(size).toHaveAttribute('patterns', new RegExp(`(^|,)${p}(,|$)`));
  const volume = screen.getByTestId('volume');
  await expect(volume).toHaveAccessibleName('Volume');
  await expect(volume).toHaveAttribute('controlType', 'Slider');
  await expect(volume).toHaveAttribute('patterns', /(^|,)RangeValue(,|$)/);
  // Tabs: a named tab list, tabs with SelectionItem.
  await expect(screen.getByRole('tablist', { name: 'Views' })).toHaveAttribute('controlType', 'Tab');
  await expect(screen.getByTestId('tab-one')).toHaveAttribute('controlType', 'TabItem');
  await expect(screen.getByTestId('tab-one')).toHaveAttribute('patterns', /(^|,)SelectionItem(,|$)/);
  // Buttons: toggle (Toggle, HelpText from aria-describedby), disclosure (ExpandCollapse + Invoke), plain (Invoke).
  const bold = screen.getByTestId('bold');
  await expect(bold).toHaveAccessibleName('Bold');
  await expect(bold).toHaveAttribute('patterns', /(^|,)Toggle(,|$)/);
  await expect(bold).toHaveAttribute('hint', 'Toggles bold text');
  const more = screen.getByTestId('more');
  await expect(more).toHaveAccessibleName('More options');
  await expect(more).toHaveAttribute('patterns', /(^|,)ExpandCollapse(,|$)/);
  await expect(more).toHaveAttribute('patterns', /(^|,)Invoke(,|$)/);
  await expect(screen.getByTestId('add')).toHaveAccessibleName('Add item');
  await expect(screen.getByTestId('add')).toHaveAttribute('patterns', 'Invoke');
  // The live region, the list.
  await expect(screen.getByTestId('status')).toHaveAttribute('live', 'polite');
  await expect(screen.getByRole('list', { name: 'Items' })).toHaveAttribute('ariaRole', 'list');
  await expect(screen.getByRole('listitem').first()).toHaveAttribute('ariaRole', 'listitem');
});

test(
  'UIA patterns: Invoke, Toggle, ExpandCollapse, SelectionItem, RangeValue, Value, SetFocus (app-a11y)',
  opts,
  async ({ app, screen }: any) => {
    await open(app, 'app-a11y');
    // Toggle: the aria-pressed button and the checkbox.
    await screen.getByTestId('bold').check();
    await expect(screen.getByRole('button', { name: 'Bold', pressed: true })).toHaveCount(1);
    await screen.getByTestId('remember').check();
    await expect(screen.getByTestId('remember')).toBeChecked();
    // ExpandCollapse: the disclosure button shows its panel.
    await screen.getByTestId('more').check();
    await expect(screen.getByTestId('more')).toBeExpanded();
    await expect(screen.getByTestId('more-panel')).toBeAttached();
    // SelectionItem: tab Two selected, One not.
    await screen.getByTestId('tab-two').selectOption('Two');
    await expect(screen.getByRole('tab', { name: 'Two', selected: true })).toHaveCount(1);
    await expect(screen.getByRole('tab', { name: 'One', selected: false })).toHaveCount(1);
    // RangeValue and Value.
    await screen.getByTestId('volume').fill('7');
    await expect(screen.getByTestId('volume')).toHaveValue('7');
    await expect(screen.getByTestId('size')).toHaveValue('Small');
    await screen.getByTestId('email').fill('a@b.c');
    await expect(screen.getByTestId('email')).toHaveValue('a@b.c');
    // SetFocus.
    await screen.getByTestId('tab-one').focus();
    await expect(screen.getByTestId('tab-one')).toBeFocused();
    // Invoke: the live region's text changes.
    await screen.getByTestId('add').tap();
    await expect(screen.getByText('1 items')).toBeAttached();
  },
);

test("UIA RangeValue of the sheet's Rating slider is 4 (app-controls-sheet)", opts, async ({ app, screen }: any) => {
  await open(app, 'app-controls-sheet');
  const rating = screen.getByRole('slider', { name: 'Rating' });
  await expect(rating).toHaveAttribute('patterns', /(^|,)RangeValue(,|$)/);
  await expect(rating).toHaveValue('4');
  await expect(rating).toHaveAttribute('min', '1');
  await expect(rating).toHaveAttribute('max', '5');
});
