import { expect, test, type Screen } from 'e2e';
import { openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { categories, groups, title, type Demo } from '../../../../examples/react-shadcn-base/src/gallery/catalog';

const web = {
  ...only(
    ['web'],
    'exhaustive pass over every gallery demo and action, kept to Chromium; gallery.e2e.ts under scenarios/ is the walk every host runs',
  ),
  tags: scenarioTags('react-shadcn-base'),
  timeout: 120000,
};
const byText = (text: string) => (screen: Screen) => screen.getByText(text);
const byRole = (role: Parameters<Screen['getByRole']>[0], name?: string) => (screen: Screen) =>
  name === undefined ? screen.getByRole(role) : screen.getByRole(role, name);

// Check the demo itself, independently of its gallery title and navigation controls.
const examples: Record<Demo, ReturnType<typeof byText>> = {
  button: byText('Approve design'),
  'button-group': byText('Add seat'),
  toggle: byRole('button', 'Favorite'),
  'toggle-group': byText('Aligned left'),
  checkbox: byRole('checkbox', 'Include source'),
  switch: byRole('switch', 'Notifications'),
  'radio-group': byRole('radio', 'Public'),
  slider: byRole('slider'),
  progress: byText('Upload next'),
  input: byRole('textbox', 'Draft'),
  'input-group': byText('@'),
  field: byText('Workspace'),
  label: byText('Display name'),
  'input-otp': byText('Enter four digits'),
  textarea: byRole('textbox', 'Draft'),
  'native-select': byRole('combobox', 'Color'),
  select: byText('Coral'),
  combobox: byRole('combobox', 'Palette'),
  tabs: byText('Three pending'),
  breadcrumb: byText('Assets'),
  pagination: byText('Page 1 of 3'),
  'navigation-menu': byText('Base UI docs'),
  sidebar: byText('Archive'),
  direction: byText('Left to right'),
  'scroll-area': byText('Revision 1'),
  dialog: byText('Show details'),
  'alert-dialog': byText('Archive file'),
  popover: byText('Storage'),
  drawer: byText('Open queue'),
  sheet: byText('Browse files'),
  'dropdown-menu': byText('Actions'),
  'context-menu': byText('Right-click to duplicate'),
  menubar: byText('File'),
  'hover-card': byText('Mira Lee'),
  tooltip: byRole('button', 'Mark as read'),
  toast: byText('Export palette'),
  accordion: byText('Privacy'),
  collapsible: byText('Versions'),
  alert: byText('Reconnect to save edits.'),
  avatar: byText('MI'),
  badge: byText('Approved'),
  card: byText('Mosaic Plus'),
  'aspect-ratio': byText('Landscape'),
  empty: byText('No pending files'),
  item: byText('Updated by Mira'),
  separator: byText('Engineering'),
  kbd: byText('Ctrl'),
  skeleton: byText('Finish loading'),
  spinner: byRole('status'),
  table: byRole('cell', 'Mon'),
  chart: (screen) => screen.getByText('Mon').first(),
  calendar: byText('December 2026'),
  carousel: byText('Coral'),
  resizable: byText('Sky'),
  command: byRole('option', 'Lilac'),
  questionnaire: byRole('radio', 'Mint'),
  attachment: byText('studio.svg'),
  bubble: byText('Mint works for Bloom'),
  'code-block': byText("const accent = '#b3efb5';"),
  marker: byText('New since yesterday'),
  message: byText('Ready for handoff'),
  'message-scroller': byText('Reply 1'),
  trace: byText('Review complete'),
};
for (const group of categories) {
  test('Gallery renders each ' + group + ' demo', web, async ({ app, platform, screen }) => {
    await openScenario({ app, platform }, 'react-shadcn-base');
    await screen.getByRole('button', 'Components').tap();
    await screen.getByRole('button', group).tap();
    const items = groups[group];
    await screen.getByRole('button', title(items[0])).tap();
    for (const [index, id] of items.entries()) {
      if (index) await screen.getByRole('button', 'Next').tap();
      await expect(screen.getByRole('heading', title(id))).toBeVisible();
      await expect(examples[id](screen)).toBeVisible();
    }
    await expect(screen.getByRole('button', 'Next')).toBeDisabled();
  });
}

test(
  'Gallery finds components across sections and recovers from an empty search',
  web,
  async ({ app, platform, screen }) => {
    await openScenario({ app, platform }, 'react-shadcn-base');
    await screen.getByRole('button', 'Components').tap();
    const search = screen.getByRole('textbox', 'Find component');
    await search.fill('unknown');
    await screen.getByText('No components found').waitFor();
    await search.fill('input');
    await screen.getByRole('button', 'Input OTP').tap();
    await screen.getByRole('button', 'All components').tap();
    await expect(search).toHaveValue('input');
    await expect(screen.getByRole('button', 'Input Group')).toBeVisible();
    await expect(screen.getByRole('button', 'Input')).toBeVisible();
    await expect(screen.getByRole('button', 'Checkbox')).not.toBeVisible();
  },
);

const actions: Partial<Record<Demo, [string, string]>> = {
  'button-group': ['Add seat', 'Seats: 1'],
  toggle: ['Favorite', 'In favorites'],
  'toggle-group': ['Center', 'Aligned center'],
  slider: ['Maximum', 'Quality 100%'],
  breadcrumb: ['Home', 'Browse assets'],
  direction: ['Reverse direction', 'Right to left'],
  sidebar: ['Archive', 'Viewing Archive'],
  popover: ['Storage', '12 GB free'],
  sheet: ['Browse files', 'File library'],
  drawer: ['Open queue', 'Review queue'],
  toast: ['Export palette', 'Export ready'],
  collapsible: ['Versions', 'Revision three'],
  'aspect-ratio': ['Resize image', 'Square'],
  skeleton: ['Finish loading', 'Preview ready'],
  spinner: ['Finish loading', 'Preview ready'],
  chart: ['Change week', 'Week 2 total: 29 hours'],
};
for (const group of categories) {
  for (const id of groups[group]) {
    const action = actions[id];
    if (!action) continue;
    const [name, outcome] = action;
    test('Gallery ' + title(id) + ' responds to ' + name, web, async ({ app, platform, screen }) => {
      await openScenario({ app, platform }, 'react-shadcn-base');
      await screen.getByRole('button', 'Components').tap();
      await screen.getByRole('button', group).tap();
      await screen.getByRole('button', title(id)).tap();
      await screen.getByRole('button', name).tap();
      await expect(screen.getByText(outcome)).toBeVisible();
    });
  }
}
