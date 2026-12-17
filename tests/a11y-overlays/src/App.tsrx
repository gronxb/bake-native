import { useEffect, useLayoutEffect, useRef, useState } from 'octane';

// Overlay semantics & interaction accessibility, one screen (tests/e2e/a11y-overlays): every role,
// state, focus trap, roving focus and live-region contract here must read the same in Chromium's
// accessibility tree and on each native host.
// - A modal dialog (role="dialog" + aria-modal="true") with no focus code of its own on native:
//   the core moves focus to its first enabled button when it opens, traps Tab / Shift+Tab inside
//   (skipping disabled buttons) and returns focus to the trigger when it closes (button or
//   CloseWatcher Escape / Android Back). On the web, where the browser does not do that for an
//   ARIA modal, the same moves are made here (web only), as a focus scope would.
// - A menu button (aria-haspopup="menu" + aria-expanded + aria-controls) with roving ArrowDown /
//   ArrowUp / Home / End focus across enabled menuitems, Enter / Space activation, and CloseWatcher
//   dismissal restoring aria-expanded="false" and focus to the trigger.
// - A disclosure button (aria-expanded + aria-controls) toggling a region panel.
// - Native radios (Size), ARIA radiogroup (Plan) with roving arrow keys skipping a disabled item,
//   ARIA checkbox (Notifications) and ARIA switch (Compact view).
// - Tabs (role="tablist" / role="tab" with aria-selected / role="tabpanel") with roving arrow keys
//   skipping a disabled tab.
// - A polite live status region (role="status" aria-live="polite") announcing user interactions.
// - A listbox with aria-activedescendant, a table, a calendar grid (aria-selected gridcells), and
//   a tooltip.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const SIZES = ['Small', 'Medium', 'Large'];
const ENABLED_PLANS = ['Free', 'Pro', 'Enterprise'];
const ENABLED_TABS = ['Overview', 'Activity', 'Settings'];
const ENABLED_MENU_ITEMS = ['Copy', 'Paste'];
const TAB_PANELS = {
  Overview: 'Overview panel',
  Activity: 'Activity panel',
  Settings: 'Settings panel',
};
const FRUITS = ['Apple', 'Pear', 'Plum'];

function nextRovingId(enabled, currentId, key, horizontal) {
  if (!enabled.length) return null;
  const idx = enabled.indexOf(currentId);
  const nextKeys = horizontal ? ['ArrowRight', 'ArrowDown'] : ['ArrowDown'];
  const prevKeys = horizontal ? ['ArrowLeft', 'ArrowUp'] : ['ArrowUp'];
  if (key === 'Home') return enabled[0];
  if (key === 'End') return enabled[enabled.length - 1];
  if (nextKeys.includes(key)) return enabled[(idx + 1) % enabled.length];
  if (prevKeys.includes(key)) return enabled[(idx <= 0 ? enabled.length : idx) - 1];
  return null;
}

export function App() @{
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState('none');
  const [status, setStatus] = useState('Ready');
  const [size, setSize] = useState('Medium');
  const [plan, setPlan] = useState('Free');
  const [menu, setMenu] = useState(false);
  const [details, setDetails] = useState(false);
  const [notify, setNotify] = useState(false);
  const [compact, setCompact] = useState(false);
  const [tab, setTab] = useState('Overview');
  const [active, setActive] = useState(0);
  const [day, setDay] = useState(0);

  const content = useRef(null);
  const trigger = useRef(null);
  const menuTrigger = useRef(null);
  const menuCopy = useRef(null);
  const menuPaste = useRef(null);
  const planFree = useRef(null);
  const planPro = useRef(null);
  const planEnterprise = useRef(null);
  const tabOverview = useRef(null);
  const tabActivity = useRef(null);
  const tabSettings = useRef(null);

  const menuItemRefs = { Copy: menuCopy, Paste: menuPaste };
  const planRefs = { Free: planFree, Pro: planPro, Enterprise: planEnterprise };
  const tabRefs = { Overview: tabOverview, Activity: tabActivity, Settings: tabSettings };

  // Web-only modal focus scope (native bake-core owns aria-modal auto-focus, Tab trap & restore).
  useLayoutEffect(() => {
    if (!WEB || !open) return undefined;
    const back =
      document.activeElement && document.activeElement !== document.body ? document.activeElement : trigger.current;
    content.current?.querySelector('button:not(:disabled)')?.focus();
    const onKeyDown = (e) => {
      if (e.key !== 'Tab' || !content.current) return;
      const buttons = [...content.current.querySelectorAll('button:not(:disabled)')];
      if (!buttons.length) return;
      const idx = buttons.indexOf(document.activeElement);
      e.preventDefault();
      const next = e.shiftKey
        ? buttons[(idx <= 0 ? buttons.length : idx) - 1]
        : buttons[(idx + 1) % buttons.length];
      next?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      back?.focus?.();
    };
  }, [open]);

  // CloseWatcher for modal dialog (Escape on web/desktop, Back on Android).
  useEffect(() => {
    if (!open || typeof CloseWatcher !== 'function') return undefined;
    const watcher = new CloseWatcher();
    watcher.onclose = () => {
      setOpen(false);
      setStatus('Dialog dismissed');
    };
    return () => watcher.destroy();
  }, [open]);

  // Menu focus entry, restoration on close, and CloseWatcher dismissal.
  useLayoutEffect(() => {
    if (!menu) return undefined;
    menuCopy.current?.focus?.();
    return () => {
      menuTrigger.current?.focus?.();
    };
  }, [menu]);

  useEffect(() => {
    if (!menu || typeof CloseWatcher !== 'function') return undefined;
    const watcher = new CloseWatcher();
    watcher.onclose = () => {
      setMenu(false);
      setStatus('Menu dismissed');
    };
    return () => watcher.destroy();
  }, [menu]);

  const chooseMenuItem = (id) => {
    setMenu(false);
    setStatus('Action: ' + id);
  };

  const toggleDetails = () => {
    const next = !details;
    setDetails(next);
    setStatus(next ? 'Details: expanded' : 'Details: collapsed');
  };

  const toggleNotify = () => {
    const next = !notify;
    setNotify(next);
    setStatus(next ? 'Notifications: on' : 'Notifications: off');
  };

  const toggleCompact = () => {
    const next = !compact;
    setCompact(next);
    setStatus(next ? 'Compact view: on' : 'Compact view: off');
  };

  const selectPlan = (id, moveFocus) => {
    setPlan(id);
    setStatus('Plan: ' + id);
    if (moveFocus) planRefs[id]?.current?.focus?.();
  };

  const selectTab = (id, moveFocus) => {
    setTab(id);
    setStatus('Tab: ' + id);
    if (moveFocus) tabRefs[id]?.current?.focus?.();
  };

  const onMenuKeyDown = (itemId, e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      chooseMenuItem(itemId);
      return;
    }
    const next = nextRovingId(ENABLED_MENU_ITEMS, itemId, e.key, false);
    if (next) {
      e.preventDefault();
      menuItemRefs[next]?.current?.focus?.();
    }
  };

  const onPlanKeyDown = (planId, e) => {
    const next = nextRovingId(ENABLED_PLANS, planId, e.key, true);
    if (next) {
      e.preventDefault();
      selectPlan(next, true);
    }
  };

  const onTabKeyDown = (tabId, e) => {
    const next = nextRovingId(ENABLED_TABS, tabId, e.key, true);
    if (next) {
      e.preventDefault();
      selectTab(next, true);
    }
  };

  const activeTabPanel = TAB_PANELS[tab] ?? 'Overview panel';

  <>
    <style>
      .page { display: flex; flex-direction: column; gap: 8px; padding: 12px; font-family: var(--font-sans, system-ui); font-size: 13px; }
      .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
      .meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; font-size: 12px; }
      .b { padding: 4px 10px; border: 1px solid #888; border-radius: 6px; background: #f2f2f2; }
      .scrim { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.4); }
      .dialog { display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 12px; background: white; width: 260px; }
      .menu { display: flex; flex-direction: column; border: 1px solid #888; border-radius: 6px; padding: 4px; width: 160px; background: white; }
      .item { padding: 4px 8px; }
      .panel { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; }
      .opt { padding: 3px 8px; }
      .opt-on { background: #dbeafe; }
      .table { display: flex; flex-direction: column; }
      .tr { display: grid; grid-template-columns: 1fr 1fr; }
      .cal { display: flex; flex-direction: column; gap: 2px; }
      .tr7 { display: grid; grid-template-columns: 44px 44px 44px; }
      .tip { padding: 3px 8px; border-radius: 4px; background: #111; color: white; font-size: 12px; }
      .radio { display: flex; gap: 4px; align-items: center; }
      .aria-radio { padding: 3px 8px; border: 1px solid #888; border-radius: 999px; }
      .aria-radio-on { background: #2563eb; color: white; }
      .aria-disabled { opacity: 0.45; }
      .toggle { padding: 3px 8px; border: 1px solid #888; border-radius: 6px; background: #f8fafc; }
      .toggle-on { background: #dcfce7; border-color: #16a34a; }
      .tabs { display: flex; flex-direction: column; gap: 4px; }
      .tab { padding: 4px 8px; border: 1px solid #888; border-radius: 6px; background: #f2f2f2; }
      .tab-on { background: #111; color: white; }
    </style>
    <main class="page">
      <div class="meta">
        <div data-testid="focus-line">{'focus: ' + focus}</div>
        <div role="status" aria-live="polite" data-testid="live-status">{status}</div>
      </div>
      <div class="row">
        <button class="b" ref={trigger} aria-haspopup="dialog" onFocus={() => setFocus('Open dialog')} onClick={() => setOpen(true)}>Open dialog</button>
        <button
          class="b"
          ref={menuTrigger}
          aria-haspopup="menu"
          aria-expanded={menu ? 'true' : 'false'}
          aria-controls="actions"
          onFocus={() => setFocus('Actions')}
          onClick={() => setMenu(!menu)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && !menu) {
              e.preventDefault();
              setMenu(true);
            }
          }}
        >Actions</button>
        <button
          class="b"
          aria-expanded={details ? 'true' : 'false'}
          aria-controls="details-panel"
          onFocus={() => setFocus('Details')}
          onClick={toggleDetails}
        >Details</button>
      </div>
      @if (details) {
        <div class="panel" id="details-panel" role="region" aria-label="Details">Keyboard and overlay details</div>
      }
      @if (menu) {
        <div class="menu" role="menu" id="actions" aria-label="Actions">
          <div class="item" role="menuitem" tabindex="-1" ref={menuCopy} onFocus={() => setFocus('Copy')} onClick={() => chooseMenuItem('Copy')} onKeyDown={(e) => onMenuKeyDown('Copy', e)}>Copy</div>
          <div class="item" role="menuitem" tabindex="-1" ref={menuPaste} onFocus={() => setFocus('Paste')} onClick={() => chooseMenuItem('Paste')} onKeyDown={(e) => onMenuKeyDown('Paste', e)}>Paste</div>
          <div class="item aria-disabled" role="menuitem" tabindex="-1" aria-disabled="true">Delete</div>
        </div>
      }
      <div class="row" role="group" aria-label="Size">
        @for (const s of SIZES; key s) {
          <label class="radio">
            <input type="radio" name="size" value={s} checked={size === s} onChange={() => { setSize(s); setStatus('Size: ' + s); }} />
            {s}
          </label>
        }
      </div>
      <div class="row" role="radiogroup" aria-label="Plan">
        <div class={plan === 'Free' ? 'aria-radio aria-radio-on' : 'aria-radio'} role="radio" tabindex={plan === 'Free' ? '0' : '-1'} aria-checked={plan === 'Free' ? 'true' : 'false'} ref={planFree} onFocus={() => setFocus('Free')} onClick={() => selectPlan('Free', false)} onKeyDown={(e) => onPlanKeyDown('Free', e)}>Free</div>
        <div class={plan === 'Pro' ? 'aria-radio aria-radio-on' : 'aria-radio'} role="radio" tabindex={plan === 'Pro' ? '0' : '-1'} aria-checked={plan === 'Pro' ? 'true' : 'false'} ref={planPro} onFocus={() => setFocus('Pro')} onClick={() => selectPlan('Pro', false)} onKeyDown={(e) => onPlanKeyDown('Pro', e)}>Pro</div>
        <div class="aria-radio aria-disabled" role="radio" tabindex="-1" aria-checked="false" aria-disabled="true">Legacy</div>
        <div class={plan === 'Enterprise' ? 'aria-radio aria-radio-on' : 'aria-radio'} role="radio" tabindex={plan === 'Enterprise' ? '0' : '-1'} aria-checked={plan === 'Enterprise' ? 'true' : 'false'} ref={planEnterprise} onFocus={() => setFocus('Enterprise')} onClick={() => selectPlan('Enterprise', false)} onKeyDown={(e) => onPlanKeyDown('Enterprise', e)}>Enterprise</div>
      </div>
      <div class="row">
        <div
          class={notify ? 'toggle toggle-on' : 'toggle'}
          role="checkbox"
          tabindex="0"
          aria-checked={notify ? 'true' : 'false'}
          onFocus={() => setFocus('Notifications')}
          onClick={toggleNotify}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              toggleNotify();
            }
          }}
        >Notifications</div>
        <div
          class={compact ? 'toggle toggle-on' : 'toggle'}
          role="switch"
          tabindex="0"
          aria-checked={compact ? 'true' : 'false'}
          onFocus={() => setFocus('Compact view')}
          onClick={toggleCompact}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              toggleCompact();
            }
          }}
        >Compact view</div>
      </div>
      <div class="tabs">
        <div class="row" role="tablist" aria-label="Sections">
          <button class={tab === 'Overview' ? 'tab tab-on' : 'tab'} role="tab" tabindex={tab === 'Overview' ? '0' : '-1'} aria-selected={tab === 'Overview' ? 'true' : 'false'} ref={tabOverview} onFocus={() => setFocus('Overview')} onClick={() => selectTab('Overview', false)} onKeyDown={(e) => onTabKeyDown('Overview', e)}>Overview</button>
          <button class={tab === 'Activity' ? 'tab tab-on' : 'tab'} role="tab" tabindex={tab === 'Activity' ? '0' : '-1'} aria-selected={tab === 'Activity' ? 'true' : 'false'} ref={tabActivity} onFocus={() => setFocus('Activity')} onClick={() => selectTab('Activity', false)} onKeyDown={(e) => onTabKeyDown('Activity', e)}>Activity</button>
          <button class="tab aria-disabled" role="tab" tabindex="-1" aria-selected="false" disabled={true}>Archived</button>
          <button class={tab === 'Settings' ? 'tab tab-on' : 'tab'} role="tab" tabindex={tab === 'Settings' ? '0' : '-1'} aria-selected={tab === 'Settings' ? 'true' : 'false'} ref={tabSettings} onFocus={() => setFocus('Settings')} onClick={() => selectTab('Settings', false)} onKeyDown={(e) => onTabKeyDown('Settings', e)}>Settings</button>
        </div>
        <div class="panel" role="tabpanel">{activeTabPanel}</div>
      </div>
      <div
        role="listbox"
        aria-label="Fruit"
        tabindex="0"
        aria-activedescendant={'fruit-' + active}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            const next = Math.min(active + 1, 2);
            setActive(next);
            setStatus('Fruit: ' + FRUITS[next]);
          }
          if (e.key === 'ArrowUp') {
            const next = Math.max(active - 1, 0);
            setActive(next);
            setStatus('Fruit: ' + FRUITS[next]);
          }
        }}
      >
        @for (const [i, f] of FRUITS.entries(); key f) {
          <div class={i === active ? 'opt opt-on' : 'opt'} role="option" id={'fruit-' + i} aria-selected={i === active ? 'true' : 'false'} onClick={() => { setActive(i); setStatus('Fruit: ' + f); }}>{f}</div>
        }
      </div>
      <div class="table" role="table" aria-label="People">
        <div class="tr" role="row"><div role="columnheader">Name</div><div role="columnheader">Role</div></div>
        <div class="tr" role="row"><div role="cell">Kai</div><div role="cell">Owner</div></div>
      </div>
      <div data-testid="picked-line">{'picked: ' + (day ? 'November ' + day : 'none')}</div>
      <div class="cal" role="grid" aria-label="November 2026">
        <div class="tr7" role="row">
          <div role="columnheader" aria-label="Sunday">Su</div>
          <div role="columnheader" aria-label="Monday">Mo</div>
          <div role="columnheader" aria-label="Tuesday">Tu</div>
        </div>
        <div class="tr7" role="row">
          <div role="gridcell"></div>
          <div role="gridcell" aria-selected={day === 1 ? 'true' : 'false'}><button class="b" aria-label="November 1" onClick={() => { setDay(1); setStatus('Picked: November 1'); }}>1</button></div>
          <div role="gridcell" aria-selected={day === 2 ? 'true' : 'false'}><button class="b" aria-label="November 2" onClick={() => { setDay(2); setStatus('Picked: November 2'); }}>2</button></div>
        </div>
      </div>
      <div class="row">
        <div class="tip" role="tooltip">Saves the file</div>
      </div>
    </main>
    @if (open) {
      <div class="scrim">
        <div class="dialog" role="dialog" aria-modal="true" aria-label="Invite" ref={content}>
          <div>Invite a teammate</div>
          <div data-testid="dialog-focus-line">{'dialog focus: ' + focus}</div>
          <button class="b" onFocus={() => setFocus('Cancel')} onClick={() => { setOpen(false); setStatus('Dialog cancelled'); }}>Cancel</button>
          <button class="b aria-disabled" disabled={true}>Archive</button>
          <button class="b" onFocus={() => setFocus('Send')} onClick={() => { setOpen(false); setStatus('Invite sent'); }}>Send</button>
        </div>
      </div>
    }
  </>
}
