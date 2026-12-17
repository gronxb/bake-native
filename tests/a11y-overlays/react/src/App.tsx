import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import './styles.css';

// The React version of tests/a11y-overlays (src/App.tsrx): overlay semantics & interaction
// accessibility on one screen, every role, state, focus trap, roving focus and live-region
// contract here reads the same in Chromium's accessibility tree and on each native host.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const SIZES = ['Small', 'Medium', 'Large'];
const PLANS = [
  { id: 'Free', disabled: false },
  { id: 'Pro', disabled: false },
  { id: 'Legacy', disabled: true },
  { id: 'Enterprise', disabled: false },
];
const TABS = [
  { id: 'Overview', panel: 'Overview panel', disabled: false },
  { id: 'Activity', panel: 'Activity panel', disabled: false },
  { id: 'Archived', panel: 'Archived panel', disabled: true },
  { id: 'Settings', panel: 'Settings panel', disabled: false },
];
const MENU_ITEMS = [
  { id: 'Copy', disabled: false },
  { id: 'Paste', disabled: false },
  { id: 'Delete', disabled: true },
];
const FRUITS = ['Apple', 'Pear', 'Plum'];

function nextRovingId(
  items: readonly { id: string; disabled: boolean }[],
  currentId: string,
  key: string,
  horizontal: boolean,
): string | null {
  const enabled = items.filter((item) => !item.disabled).map((item) => item.id);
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

export default function App() {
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
  const content = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const planRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Web-only modal focus scope (native bake-core owns aria-modal auto-focus, Tab trap & restore).
  // Uses useEffect (not useLayoutEffect) so React DOM finishes unmounting the overlay before
  // cleanup restores focus and dispatches React's synthetic onFocus on the trigger.
  useEffect(() => {
    if (!WEB || !open) return undefined;
    const back =
      document.activeElement && document.activeElement !== document.body
        ? (document.activeElement as HTMLElement)
        : trigger.current;
    content.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Tab' || !content.current) return;
      const buttons = [...content.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      if (!buttons.length) return;
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      const next = e.shiftKey ? buttons[(idx <= 0 ? buttons.length : idx) - 1] : buttons[(idx + 1) % buttons.length];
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
  useEffect(() => {
    if (!menu) return undefined;
    menuItemRefs.current.Copy?.focus?.();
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

  const chooseMenuItem = (id: string) => {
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

  const selectPlan = (id: string, moveFocus: boolean) => {
    setPlan(id);
    setStatus('Plan: ' + id);
    if (moveFocus) planRefs.current[id]?.focus?.();
  };

  const selectTab = (id: string, moveFocus: boolean) => {
    setTab(id);
    setStatus('Tab: ' + id);
    if (moveFocus) tabRefs.current[id]?.focus?.();
  };

  const onMenuKeyDown = (itemId: string, e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      chooseMenuItem(itemId);
      return;
    }
    const next = nextRovingId(MENU_ITEMS, itemId, e.key, false);
    if (next) {
      e.preventDefault();
      menuItemRefs.current[next]?.focus?.();
    }
  };

  const onPlanKeyDown = (planId: string, e: KeyboardEvent<HTMLDivElement>) => {
    const next = nextRovingId(PLANS, planId, e.key, true);
    if (next) {
      e.preventDefault();
      selectPlan(next, true);
    }
  };

  const onTabKeyDown = (tabId: string, e: KeyboardEvent<HTMLButtonElement>) => {
    const next = nextRovingId(TABS, tabId, e.key, true);
    if (next) {
      e.preventDefault();
      selectTab(next, true);
    }
  };

  const activeTabPanel = TABS.find((t) => t.id === tab)?.panel ?? 'Overview panel';

  return (
    <>
      <main className="page">
        <div className="meta">
          <div data-testid="focus-line">{'focus: ' + focus}</div>
          <div role="status" aria-live="polite" data-testid="live-status">
            {status}
          </div>
        </div>
        <div className="row">
          <button
            className="b"
            ref={trigger}
            aria-haspopup="dialog"
            onFocus={() => setFocus('Open dialog')}
            onClick={() => setOpen(true)}
          >
            Open dialog
          </button>
          <button
            className="b"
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
          >
            Actions
          </button>
          <button
            className="b"
            aria-expanded={details ? 'true' : 'false'}
            aria-controls="details-panel"
            onFocus={() => setFocus('Details')}
            onClick={toggleDetails}
          >
            Details
          </button>
        </div>
        {details && (
          <div className="panel" id="details-panel" role="region" aria-label="Details">
            Keyboard and overlay details
          </div>
        )}
        {menu && (
          <div className="menu" role="menu" id="actions" aria-label="Actions">
            {MENU_ITEMS.map((m) => (
              <div
                className={m.disabled ? 'item aria-disabled' : 'item'}
                key={m.id}
                role="menuitem"
                tabIndex={-1}
                aria-disabled={m.disabled ? 'true' : undefined}
                ref={(el) => {
                  menuItemRefs.current[m.id] = el;
                }}
                onFocus={m.disabled ? undefined : () => setFocus(m.id)}
                onClick={m.disabled ? undefined : () => chooseMenuItem(m.id)}
                onKeyDown={m.disabled ? undefined : (e) => onMenuKeyDown(m.id, e)}
              >
                {m.id}
              </div>
            ))}
          </div>
        )}
        <div className="row" role="group" aria-label="Size">
          {SIZES.map((s) => (
            <label className="radio" key={s}>
              <input
                type="radio"
                name="size"
                value={s}
                checked={size === s}
                onChange={() => {
                  setSize(s);
                  setStatus('Size: ' + s);
                }}
              />
              {s}
            </label>
          ))}
        </div>
        <div className="row" role="radiogroup" aria-label="Plan">
          {PLANS.map((p) => (
            <div
              className={
                p.disabled ? 'aria-radio aria-disabled' : plan === p.id ? 'aria-radio aria-radio-on' : 'aria-radio'
              }
              key={p.id}
              role="radio"
              tabIndex={!p.disabled && plan === p.id ? 0 : -1}
              aria-checked={plan === p.id ? 'true' : 'false'}
              aria-disabled={p.disabled ? 'true' : undefined}
              ref={(el) => {
                planRefs.current[p.id] = el;
              }}
              onFocus={p.disabled ? undefined : () => setFocus(p.id)}
              onClick={p.disabled ? undefined : () => selectPlan(p.id, false)}
              onKeyDown={p.disabled ? undefined : (e) => onPlanKeyDown(p.id, e)}
            >
              {p.id}
            </div>
          ))}
        </div>
        <div className="row">
          <div
            className={notify ? 'toggle toggle-on' : 'toggle'}
            role="checkbox"
            tabIndex={0}
            aria-checked={notify ? 'true' : 'false'}
            onFocus={() => setFocus('Notifications')}
            onClick={toggleNotify}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                toggleNotify();
              }
            }}
          >
            Notifications
          </div>
          <div
            className={compact ? 'toggle toggle-on' : 'toggle'}
            role="switch"
            tabIndex={0}
            aria-checked={compact ? 'true' : 'false'}
            onFocus={() => setFocus('Compact view')}
            onClick={toggleCompact}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                toggleCompact();
              }
            }}
          >
            Compact view
          </div>
        </div>
        <div className="tabs">
          <div className="row" role="tablist" aria-label="Sections">
            {TABS.map((t) => (
              <button
                className={t.disabled ? 'tab aria-disabled' : tab === t.id ? 'tab tab-on' : 'tab'}
                key={t.id}
                role="tab"
                tabIndex={!t.disabled && tab === t.id ? 0 : -1}
                aria-selected={tab === t.id ? 'true' : 'false'}
                disabled={t.disabled}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                onFocus={t.disabled ? undefined : () => setFocus(t.id)}
                onClick={t.disabled ? undefined : () => selectTab(t.id, false)}
                onKeyDown={t.disabled ? undefined : (e) => onTabKeyDown(t.id, e)}
              >
                {t.id}
              </button>
            ))}
          </div>
          <div className="panel" role="tabpanel">
            {activeTabPanel}
          </div>
        </div>
        <div
          role="listbox"
          aria-label="Fruit"
          tabIndex={0}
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
          {FRUITS.map((f, i) => (
            <div
              className={i === active ? 'opt opt-on' : 'opt'}
              key={f}
              role="option"
              id={'fruit-' + i}
              aria-selected={i === active ? 'true' : 'false'}
              onClick={() => {
                setActive(i);
                setStatus('Fruit: ' + f);
              }}
            >
              {f}
            </div>
          ))}
        </div>
        <div className="table" role="table" aria-label="People">
          <div className="tr" role="row">
            <div role="columnheader">Name</div>
            <div role="columnheader">Role</div>
          </div>
          <div className="tr" role="row">
            <div role="cell">Kai</div>
            <div role="cell">Owner</div>
          </div>
        </div>
        <div data-testid="picked-line">{'picked: ' + (day ? 'November ' + day : 'none')}</div>
        <div className="cal" role="grid" aria-label="November 2026">
          <div className="tr7" role="row">
            <div role="columnheader" aria-label="Sunday">
              Su
            </div>
            <div role="columnheader" aria-label="Monday">
              Mo
            </div>
            <div role="columnheader" aria-label="Tuesday">
              Tu
            </div>
          </div>
          <div className="tr7" role="row">
            <div role="gridcell"></div>
            <div role="gridcell" aria-selected={day === 1 ? 'true' : 'false'}>
              <button
                className="b"
                aria-label="November 1"
                onClick={() => {
                  setDay(1);
                  setStatus('Picked: November 1');
                }}
              >
                1
              </button>
            </div>
            <div role="gridcell" aria-selected={day === 2 ? 'true' : 'false'}>
              <button
                className="b"
                aria-label="November 2"
                onClick={() => {
                  setDay(2);
                  setStatus('Picked: November 2');
                }}
              >
                2
              </button>
            </div>
          </div>
        </div>
        <div className="row">
          <div className="tip" role="tooltip">
            Saves the file
          </div>
        </div>
      </main>
      {open && (
        <div className="scrim">
          <div className="dialog" role="dialog" aria-modal="true" aria-label="Invite" ref={content}>
            <div>Invite a teammate</div>
            <div data-testid="dialog-focus-line">{'dialog focus: ' + focus}</div>
            <button
              className="b"
              onFocus={() => setFocus('Cancel')}
              onClick={() => {
                setOpen(false);
                setStatus('Dialog cancelled');
              }}
            >
              Cancel
            </button>
            <button className="b aria-disabled" disabled>
              Archive
            </button>
            <button
              className="b"
              onFocus={() => setFocus('Send')}
              onClick={() => {
                setOpen(false);
                setStatus('Invite sent');
              }}
            >
              Send
            </button>
          </div>
        </div>
      )}
    </>
  );
}
