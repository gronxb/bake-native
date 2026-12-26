// Capture the original visit for deferred transitions. A later tab selection
// changes the active driver, but should not redirect a pending image's release.
let active;

export function activeTabDriver() {
  return active;
}

export function scopedDriver(driver, id) {
  let visit;
  const send = (action, key = '', template = '', args = {}) => driver.stack(id, action, { key, template, ...args });
  const scoped = {
    activate(selected) {
      if (selected) active = scoped;
      else if (active === scoped) active = undefined;
      return send(selected ? 'activate' : 'deactivate');
    },
    push(key, template, args) {
      const result = send('push', key, template, args);
      if (result !== false) visit = key;
      return result;
    },
    replace(key, template, args) {
      const result = send('replace', key, template, args);
      if (result !== false) visit = key;
      return result;
    },
    pop: () => send('pop'),
    preventDismiss: (key, on) => send('preventDismiss', key, '', { on }),
    beside: () => send('beside'),
    reset() {
      if (active === scoped) active = undefined;
      visit = undefined;
      send('reset');
    },
    hold() {
      const key = visit;
      if (key) send('postponeEnterTransition', key);
      return () => {
        if (key && key === visit) send('startPostponedEnterTransition', key);
      };
    },
    release: () => send('startPostponedEnterTransition', visit),
  };
  return scoped;
}
