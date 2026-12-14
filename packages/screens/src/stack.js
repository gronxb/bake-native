import { scopedDriver } from './tab-driver.js';
import { host, NativeModuleRegistry } from '@bake-native/core';

// Native view IDs are opaque. Never reuse an ID for a later visit to the same history entry.
let sequence = 0;
export function transitionId() {
  return sequence;
}

// The caller owns the desired screens. Native views can lag behind by one transition.
// Keep an outgoing view mounted until the host confirms removal, including interactive back.
export function createScreenHost(initial, stackId) {
  const containerId = stackId && 'bn-tab-' + stackId;
  const base = (screen) => ({ id: stackId ? 'bn-root-' + stackId : 'bn-screen-0', screen });
  let pages = [base(initial[0])];
  let desired = [];
  let driver, publish, dismiss, dismissedKey;
  let pending = null;
  let ready = !stackId;
  let retry;
  function activate(selected) {
    if (!driver || !stackId) return;
    if (retry !== undefined) cancelAnimationFrame(retry);
    retry = undefined;
    const accepted = driver.activate(selected);
    ready = selected && accepted !== false;
    if (selected && !ready) {
      retry = requestAnimationFrame(() => activate(true));
    } else if (ready && desired.length) sync();
  }
  const top = () => pages[pages.length - 1];

  function retryTransition() {
    if (!stackId || retry !== undefined) return;
    retry = requestAnimationFrame(() => {
      retry = undefined;
      sync();
    });
  }

  function sync() {
    if (pending || !ready) return;
    const mismatch = pages.findIndex((page, i) => page.screen?.key !== desired[i]?.key);
    if (mismatch !== -1 && pages.length > 1) {
      pending = 'pop';
      if (driver.pop() === false && stackId) {
        pending = null;
        retryTransition();
      }
      return;
    }
    if (mismatch === 0) {
      pages = [base(desired[0])];
      publish(pages);
    }
    const screen = desired[pages.length];
    if (!screen || screen.key === dismissedKey) return;
    const id = 'bn-screen-' + ++sequence;
    const context = screen.hideTabBar ? { ...(screen.context ?? {}), hideTabBar: true } : (screen.context ?? {});
    if (driver.push(id, screen.template ?? 'default', { context, params: {} }) === false) return retryTransition();
    pending = 'push';
    pages = [...pages, { id, screen }];
    publish(pages);
  }

  return {
    containerId,
    initial: pages,
    activate,
    connect(setPages) {
      publish = setPages;
      const screenDriver = NativeModuleRegistry.get('BakeNativeScreen');
      if (!screenDriver) return;
      driver = stackId ? scopedDriver(screenDriver, stackId) : screenDriver;
      const entered = host.on('BakeNativeScreen.entered', (id) => {
        if (pending !== 'push' || id !== top()?.id) return;
        pending = null;
        sync();
      });
      const popped = host.on('BakeNativeScreen.popped', (id) => {
        if (id !== top()?.id) return;
        const key = top().screen.key;
        // An entry can be cancelled after the router has already replaced or removed it.
        const requested = pending === 'pop' || !desired.some((screen) => screen.key === key);
        // The router can render its previous history while resolving the new location.
        if (!requested) dismissedKey = key;
        pending = null;
        pages = pages.slice(0, -1);
        publish(pages);
        if (requested) sync();
        else dismiss(key);
      });
      return () => {
        entered();
        popped();
        if (retry !== undefined) cancelAnimationFrame(retry);
        driver.reset();
      };
    },
    update(screens, onDismiss) {
      dismiss = onDismiss;
      if (!driver) {
        if (pages.length !== screens.length || pages.some((p, i) => p.screen?.key !== screens[i].key)) {
          pages = screens.map((screen, i) => (i === 0 ? base(screen) : { id: 'bn-screen-web-' + screen.key, screen }));
          publish(pages);
        }
        return;
      }
      for (const [i, page] of pages.entries()) {
        if (page.screen?.key === screens[i]?.key) page.screen = screens[i];
      }
      desired = screens;
      if (dismissedKey !== undefined && !screens.some((s) => s.key === dismissedKey)) dismissedKey = undefined;
      sync();
    },
    slots(current, screens) {
      // A root replacement has no exit animation. Render it in the same pass,
      // even when a launch-group switch is the event that wakes the router.
      if (current.length === 1 && screens.length === 1) {
        return [{ id: current[0].id, screen: screens[0], hidden: false }];
      }
      return current.map(({ id, screen }, i) => ({
        id,
        screen: screens[i]?.key === screen?.key ? screens[i] : screen,
        hidden: !driver && i !== current.length - 1,
      }));
    },
  };
}
