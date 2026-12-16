import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb } from '../../support/platform.ts';
import { backToIndex, openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the component gallery's index (src/gallery.tsx COMPONENTS, in its order):
// every entry opens its component's page, and the page's back button returns to the index.
const COMPONENTS = [
  'Accordion',
  'Alert',
  'Alert Dialog',
  'Aspect Ratio',
  'Avatar',
  'Badge',
  'Breadcrumb',
  'Button',
  'Button Group',
  'Calendar',
  'Card',
  'Carousel',
  'Chart',
  'Checkbox',
  'Collapsible',
  'Command',
  'Context Menu',
  'Dialog',
  'Drawer',
  'Dropdown Menu',
  'Empty',
  'Field',
  'Hover Card',
  'Input',
  'Input OTP',
  'Item',
  'Kbd',
  'Label',
  'Menubar',
  'Native Select',
  'Navigation Menu',
  'Pagination',
  'Popover',
  'Progress',
  'Radio Group',
  'Resizable',
  'Scroll Area',
  'Select',
  'Separator',
  'Sheet',
  'Skeleton',
  'Slider',
  'Sonner',
  'Spinner',
  'Switch',
  'Table',
  'Tabs',
  'Textarea',
  'Toggle',
  'Toggle Group',
  'Tooltip',
];

test(
  'every component opens its page and goes back to the index',
  { tags: scenarioTags('react-shadcn'), timeout: 600000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    // Only a browser's tree holds the whole list at once; a device and a desktop window hold what
    // is on screen, and openComponent scrolls the index down to each entry in turn.
    if (isWeb(platform)) await expect(screen.getByRole('list').getByRole('button')).toHaveCount(COMPONENTS.length);
    for (const title of COMPONENTS) {
      await openComponent(screen, platform, title);
      // The page is headed by the component's title.
      await expect(screen.getByText(title, { exact: true }).first()).toBeVisible();
      await backToIndex(screen, platform);
    }
  },
);
