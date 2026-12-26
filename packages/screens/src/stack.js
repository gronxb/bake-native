import { checkStacksBeside, claimStackId } from './stack-id.js';
import { scopedDriver } from './tab-driver.js';
import { host, NativeModuleRegistry } from '@bake-native/core';

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

// Native view IDs are opaque. Never reuse an ID for a later visit to the same history entry.
let sequence = 0;
export function transitionId() {
  return sequence;
}

function buildContext(screen) {
  const base = screen?.context && typeof screen.context === 'object' ? screen.context : {};
  const needsHide = screen?.hideTabBar && base.hideTabBar !== true;
  const needsReplace = screen?.replaceAnimation !== undefined;
  if (!needsHide && !needsReplace) return base;
  return {
    ...base,
    ...(needsHide ? { hideTabBar: true } : {}),
    ...(needsReplace ? { replaceAnimation: screen.replaceAnimation } : {}),
  };
}

// The caller owns the desired screens. Native views can lag behind by one transition.
// Keep an outgoing view mounted until the host confirms removal, including interactive back.
export function createScreenHost(initial, stackId) {
  const containerId = stackId && 'bn-tab-' + stackId;
  const base = (screen) => ({ id: stackId ? 'bn-root-' + stackId : 'bn-screen-0', screen });
  let pages = [base(initial[0])];
  let desired = [];
  let driver, publish, dismiss, dismissPrevented, dismissedKey;
  let pending = null;
  let replacingId = null;
  const retiredIds = new Set();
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
    } else if (ready) {
      checkStacksBeside(stackId, driver);
      if (desired.length) sync();
    }
  }
  const top = () => pages[pages.length - 1];

  // The host cannot ask once a gesture has begun, so it knows each pushed page that a native back must not remove.
  // The first page is not in here: back on it belongs to the host's own screen.
  function protect() {
    for (const page of pages.slice(1)) {
      const entry = desired.find((screen) => screen.key === page.screen.key);
      const prevents = entry?.preventDismiss === true;
      if (!entry || prevents === (page.prevents ?? false)) continue;
      page.prevents = prevents;
      driver.preventDismiss(page.id, prevents);
      if (IS_DEV && prevents && !dismissPrevented && !page.warned) {
        page.warned = true;
        console.warn(
          `ScreenStack: the screen "${entry.key}" has preventDismiss, but the stack has no onDismissPrevented. ` +
            'The user cannot leave this screen with a native back, and the app does not hear that they tried.',
        );
      }
    }
  }

  function retryTransition() {
    if (retry !== undefined) return;
    retry = requestAnimationFrame(() => {
      retry = undefined;
      sync();
    });
  }

  function sync() {
    if (pending || !ready) return;
    const mismatch = pages.findIndex((page, i) => page.screen?.key !== desired[i]?.key);
    if (mismatch !== -1 && pages.length > 1) {
      // Single-transition top replacement when only the top screen changed at the same depth.
      if (
        mismatch === pages.length - 1 &&
        desired.length === pages.length &&
        desired[mismatch] &&
        desired[mismatch].key !== dismissedKey &&
        typeof driver.replace === 'function'
      ) {
        const screen = desired[mismatch];
        const id = 'bn-screen-' + ++sequence;
        const context = buildContext(screen);
        if (driver.replace(id, screen.template ?? 'default', { context, params: {} }) === false) {
          return retryTransition();
        }
        replacingId = top()?.id ?? null;
        pending = 'replace';
        pages = [...pages, { id, screen }];
        protect();
        publish(pages);
        return;
      }
      pending = 'pop';
      if (driver.pop() === false) {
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
    const context = buildContext(screen);
    if (driver.push(id, screen.template ?? 'default', { context, params: {} }) === false) return retryTransition();
    pending = 'push';
    pages = [...pages, { id, screen }];
    protect();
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
      const releaseId = claimStackId(stackId);
      const entered = host.on('BakeNativeScreen.entered', (id) => {
        if ((pending !== 'push' && pending !== 'replace') || id !== top()?.id) return;
        const replaced = pending === 'replace' ? replacingId : null;
        pending = null;
        replacingId = null;
        if (replaced !== null) {
          retiredIds.add(replaced);
          pages = pages.filter((p) => p.id !== replaced);
          publish(pages);
        }
        sync();
      });
      const popped = host.on('BakeNativeScreen.popped', (id) => {
        // Ignore a late removal callback for an outgoing page already dropped on replace completion.
        if (retiredIds.delete(id)) return;
        // Native committed the atomic replace and removed the outgoing page while incoming is animating.
        if (pending === 'replace' && id === replacingId) {
          replacingId = null;
          pages = pages.filter((p) => p.id !== id);
          publish(pages);
          return;
        }
        if (id !== top()?.id) return;
        const key = top()?.screen?.key;
        if (key === undefined) {
          pending = null;
          replacingId = null;
          return;
        }
        // An entry can be cancelled after the router has already replaced or removed it.
        const requested = pending === 'pop' || !desired.some((screen) => screen.key === key);
        // The router can render its previous history while resolving the new location.
        if (!requested) dismissedKey = key;
        pending = null;
        replacingId = null;
        pages = pages.slice(0, -1);
        publish(pages);
        if (requested) sync();
        else dismiss(key);
      });
      const prevented = host.on('BakeNativeScreen.prevented', (id) => {
        const page = pages.find((p) => p.id === id);
        // The app can free or remove the page while the host's event is on its way.
        if (!page?.prevents || !desired.some((screen) => screen.key === page.screen.key)) return;
        dismissPrevented?.(page.screen.key);
      });
      return () => {
        releaseId();
        entered();
        popped();
        prevented();
        if (retry !== undefined) cancelAnimationFrame(retry);
        retry = undefined;
        replacingId = null;
        retiredIds.clear();
        pending = null;
        driver.reset();
      };
    },
    update(screens, onDismiss, onDismissPrevented) {
      dismiss = onDismiss;
      dismissPrevented = onDismissPrevented;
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
      protect();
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
        screen: screens[i]?.key === screen?.key ? screens[i] : (screens.find((s) => s.key === screen?.key) ?? screen),
        hidden: !driver && i !== current.length - 1,
      }));
    },
  };
}
