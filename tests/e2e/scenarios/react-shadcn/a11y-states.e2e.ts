import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import {
  expectExpanded,
  expectLiveStatus,
  expectSwitchChecked,
  switchControl,
  tabControl,
} from '../../support/a11y.ts';
import { backToIndex, control, openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn: common five-platform A11y state transitions on real Radix/shadcn widgets
// (aria-selected on Tabs, aria-checked on Radio Group / Checkbox / Switch, aria-expanded on
// Accordion, and role="status" announcements).

test(
  'shadcn Tabs, Radio Group, Checkbox, Switch and Accordion report A11y states and status updates',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], timeout: 240000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');

    // 1. Accordion disclosure: aria-expanded transitions across triggers.
    await openComponent(screen, platform, 'Accordion');
    const question = (name: string, id: string) =>
      platform === 'ios' ? screen.getByTestId(id) : screen.getByRole('button', name);
    const shipping = question('What are your shipping options?', 'shipping-trigger');
    const returns = question('What is your return policy?', 'returns-trigger');
    await expectExpanded(shipping, platform, true);
    await expectExpanded(returns, platform, false);
    await returns.tap();
    await expectExpanded(returns, platform, true);
    await expectExpanded(shipping, platform, false);
    await expect(screen.getByText(/Returns are accepted within 30 days/).first()).toBeVisible();
    await returns.tap();
    await expectExpanded(returns, platform, false);
    await expect(screen.getByText(/Returns are accepted within 30 days/)).toBeHidden();
    await backToIndex(screen, platform);

    // 2. Checkbox: aria-checked transitions + status announcement.
    await openComponent(screen, platform, 'Checkbox');
    const terms = control(screen, platform, 'checkbox', 'Accept terms and conditions');
    await expect(terms).not.toBeChecked();
    await expectLiveStatus(screen, platform, 'Terms not accepted');
    await terms.tap();
    await expect(terms).toBeChecked();
    await expectLiveStatus(screen, platform, 'Terms accepted');
    await terms.tap();
    await expect(terms).not.toBeChecked();
    await expectLiveStatus(screen, platform, 'Terms not accepted');
    await backToIndex(screen, platform);

    // 3. Radio Group: aria-checked exclusivity + status announcement.
    await openComponent(screen, platform, 'Radio Group');
    const comfortable = control(screen, platform, 'radio', 'comfortable');
    const compact = control(screen, platform, 'radio', 'compact');
    await expect(comfortable).toBeChecked();
    await expect(compact).not.toBeChecked();
    await expectLiveStatus(screen, platform, 'Density: comfortable');
    await compact.tap();
    await expect(compact).toBeChecked();
    await expect(comfortable).not.toBeChecked();
    await expectLiveStatus(screen, platform, 'Density: compact');
    await backToIndex(screen, platform);

    // 4. Switch: aria-checked transitions + status announcement.
    await openComponent(screen, platform, 'Switch');
    const airplane = switchControl(screen, platform, 'Airplane Mode');
    await expectSwitchChecked(airplane, platform, false);
    await expectLiveStatus(screen, platform, 'Airplane mode off');
    await airplane.tap();
    await expectSwitchChecked(airplane, platform, true);
    await expectLiveStatus(screen, platform, 'Airplane mode on');
    await airplane.tap();
    await expectSwitchChecked(airplane, platform, false);
    await expectLiveStatus(screen, platform, 'Airplane mode off');
    await backToIndex(screen, platform);

    // 5. Tabs: aria-selected transitions across tab triggers.
    await openComponent(screen, platform, 'Tabs');
    const account = tabControl(screen, platform, 'Account');
    const password = tabControl(screen, platform, 'Password');
    await expect(account).toBeSelected();
    await expect(password).not.toBeSelected();
    await password.tap();
    await expect(password).toBeSelected();
    await expect(account).not.toBeSelected();
    await expect(screen.getByText('Change your password here.')).toBeVisible();
    await account.tap();
    await expect(account).toBeSelected();
    await expect(password).not.toBeSelected();
  },
);
