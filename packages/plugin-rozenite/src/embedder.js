// Browser-side embedder script injected into Chromium DevTools `js_app.html` via BakeDevToolsApi.
// Fixes all adversarial review findings:
//   - Strict Chromium `isExtendedKebabCase` view IDs (never crashes on scoped `@rozenite/*` slugs)
//   - Safe early + late ViewManager/InspectorView panel registration (no async boot race)
//   - Re-initializes Rozenite domain on `Runtime.executionContextCreated` (survives full app reload)
//   - Single-mount iframe lifecycle honoring `pluginDisplay` (`sidebar` vs `tabs`) & `destroyOnDetachPlugins`
//   - Strict `ev.origin === location.origin` AND `ev.source` membership verification on postMessage
import { toDevToolsViewId } from './discovery.js';

export function renderRozeniteEmbedderScript(options) {
  const mountPath = (options.mountPath ?? '/devtools').replace(/\/+$/, '') || '/devtools';
  const pluginDisplay = options.pluginDisplay === 'tabs' ? 'tabs' : 'sidebar';
  const destroyOnDetach = [...(options.destroyOnDetachPlugins ?? [])];
  const panels = (options.panels ?? []).map((p, index) => ({
    ...p,
    viewId: toDevToolsViewId(p.pluginSlug, index),
  }));

  return `(async function () {
  'use strict';
  const MOUNT = ${JSON.stringify(mountPath)};
  const PLUGIN_DISPLAY = ${JSON.stringify(pluginDisplay)};
  const DESTROY_ON_DETACH = new Set(${JSON.stringify(destroyOnDetach)});
  const INITIAL_PANELS = ${JSON.stringify(panels)};
  const BINDING_NAME = '__CHROME_DEVTOOLS_FRONTEND_BINDING__';

  let UI;
  let SDK;
  try {
    [UI, SDK] = await Promise.all([
      import(MOUNT + '/ui/legacy/legacy.js'),
      import(MOUNT + '/core/sdk/sdk.js'),
    ]);
  } catch (err) {
    console.warn('[BakeNative Rozenite] Failed to load DevTools modules:', err);
    return;
  }

  const pluginFrames = new Set();
  const observedTargets = new WeakSet();

  function getActiveTarget() {
    try {
      const tm = SDK.TargetManager.TargetManager.instance();
      return tm.primaryPageTarget() || tm.rootTarget() || (tm.targets && tm.targets()[0]) || null;
    } catch {
      return null;
    }
  }

  function initDomainOnTarget(target) {
    if (!target || !target.runtimeAgent) return;
    const runtimeAgent = target.runtimeAgent();
    void runtimeAgent.invoke_addBinding({ name: BINDING_NAME }).catch(() => {});
    void runtimeAgent
      .invoke_evaluate({
        expression:
          'globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ && globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__.initializeDomain("rozenite")',
      })
      .catch(() => {});
  }

  function wireTarget(target) {
    if (!target || observedTargets.has(target)) return;
    observedTargets.add(target);
    try {
      const runtimeModel = target.model(SDK.RuntimeModel.RuntimeModel);
      if (runtimeModel && SDK.RuntimeModel.Events) {
        if (SDK.RuntimeModel.Events.BindingCalled) {
          runtimeModel.addEventListener(SDK.RuntimeModel.Events.BindingCalled, (event) => {
            const data = event && event.data;
            if (!data || data.name !== BINDING_NAME) return;
            let parsed;
            try {
              parsed = JSON.parse(data.payload);
            } catch {
              return;
            }
            if (!parsed || parsed.domain !== 'rozenite') return;
            for (const frame of pluginFrames) {
              if (!frame.isConnected) {
                pluginFrames.delete(frame);
                continue;
              }
              try {
                frame.contentWindow && frame.contentWindow.postMessage(parsed.message, location.origin);
              } catch {}
            }
          });
        }
        // Re-bind and re-initialize domain whenever the app reloads its JS VM.
        if (SDK.RuntimeModel.Events.ExecutionContextCreated) {
          runtimeModel.addEventListener(SDK.RuntimeModel.Events.ExecutionContextCreated, () => {
            initDomainOnTarget(target);
          });
        }
      }
      initDomainOnTarget(target);
    } catch {}
  }

  try {
    const tm = SDK.TargetManager.TargetManager.instance();
    tm.observeTargets({
      targetAdded(target) {
        wireTarget(target);
      },
      targetRemoved() {},
    });
    const existing = getActiveTarget();
    if (existing) wireTarget(existing);
  } catch {}

  function isKnownPluginWindow(source) {
    if (!source) return false;
    for (const frame of pluginFrames) {
      if (!frame.isConnected) {
        pluginFrames.delete(frame);
        continue;
      }
      if (frame.contentWindow === source) return true;
    }
    return false;
  }

  // Bridge verified Rozenite plugin iframe postMessage -> active DevTools CDP session.
  window.addEventListener('message', (ev) => {
    if (ev.origin !== location.origin || !isKnownPluginWindow(ev.source)) return;
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    let inner = null;
    if (data.type === 'rozenite-message' && data.payload && typeof data.payload === 'object') {
      inner = data.payload;
    } else if (data.type === 'rozenite:message' || data.domain === 'rozenite') {
      inner = data.message ?? data.payload ?? data;
    } else if (typeof data.pluginId === 'string' && 'type' in data) {
      inner = data;
    }
    if (!inner) return;
    const target = getActiveTarget();
    if (!target || !target.runtimeAgent) return;
    wireTarget(target);
    const expr =
      'globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ && globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__.sendMessage("rozenite", ' +
      JSON.stringify(JSON.stringify(inner)) +
      ')';
    void target.runtimeAgent().invoke_evaluate({ expression: expr }).catch(() => {});
  });

  function mountSinglePluginWidget(panel) {
    class RozenitePluginWidget extends UI.Widget.VBox {
      constructor() {
        super();
        this._iframe = null;
        this.element.style.display = 'flex';
        this.element.style.flex = '1';
        this.contentElement.style.cssText = 'display:flex;flex:1;overflow:hidden;';
      }
      wasShown() {
        super.wasShown();
        if (!this._iframe) {
          const iframe = document.createElement('iframe');
          iframe.src = panel.url;
          iframe.style.cssText = 'border:0;width:100%;height:100%;flex:1;background:transparent;';
          iframe.dataset.rozenitePlugin = panel.pluginName;
          iframe.dataset.rozenitePanel = panel.panelName;
          this.contentElement.appendChild(iframe);
          this._iframe = iframe;
          pluginFrames.add(iframe);
        }
        const t = getActiveTarget();
        if (t) wireTarget(t);
      }
      willHide() {
        super.willHide();
        if (this._iframe && DESTROY_ON_DETACH.has(panel.pluginName)) {
          pluginFrames.delete(this._iframe);
          this._iframe.remove();
          this._iframe = null;
        }
      }
    }
    return new RozenitePluginWidget();
  }

  class RozeniteHubWidget extends UI.Widget.VBox {
    constructor() {
      super();
      this._ownedFrames = [];
      this.contentElement.style.cssText =
        'display:flex;flex-direction:column;flex:1;height:100%;overflow:hidden;font-family:var(--default-font-family,system-ui,sans-serif);color:var(--sys-color-on-surface,#e4e4e7);background:var(--sys-color-cdt-base-container,#202124);';
      this._render(INITIAL_PANELS);
    }

    _clearOwnedFrames() {
      for (const f of this._ownedFrames) {
        pluginFrames.delete(f);
      }
      this._ownedFrames = [];
    }

    _render(panels) {
      this._clearOwnedFrames();
      this.contentElement.textContent = '';

      const bar = document.createElement('div');
      bar.style.cssText =
        'display:flex;align-items:center;gap:8px;padding:6px 12px;border-bottom:1px solid var(--sys-color-divider,#3c4043);flex-shrink:0;';

      const title = document.createElement('span');
      title.textContent = 'Rozenite';
      title.style.cssText = 'font-weight:600;font-size:12px;';
      bar.appendChild(title);

      const badge = document.createElement('span');
      badge.textContent = panels.length + (panels.length === 1 ? ' plugin panel' : ' plugin panels');
      badge.style.cssText =
        'font-size:11px;padding:1px 7px;border-radius:999px;background:var(--sys-color-tonal-container,#2d3748);color:var(--sys-color-on-tonal-container,#93c5fd);';
      bar.appendChild(badge);

      const reloadBtn = document.createElement('button');
      reloadBtn.textContent = 'Reload App';
      reloadBtn.style.cssText =
        'margin-left:auto;cursor:pointer;padding:3px 9px;border-radius:4px;border:1px solid var(--sys-color-outline,#5f6368);background:transparent;color:inherit;font-size:11px;';
      reloadBtn.onclick = () => {
        fetch('/__bake/reload', { method: 'POST' }).catch(() => {});
      };
      bar.appendChild(reloadBtn);
      this.contentElement.appendChild(bar);

      if (panels.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:24px;max-width:640px;line-height:1.6;font-size:13px;';
        const heading = document.createElement('div');
        heading.textContent = 'No Rozenite plugins detected in this project.';
        heading.style.cssText = 'font-weight:600;margin-bottom:8px;';
        const desc = document.createElement('div');
        desc.textContent =
          'Install any @rozenite/* plugin (with dist/rozenite.json) in your app and restart bake dev to mount its panel here:';
        desc.style.cssText = 'opacity:0.85;margin-bottom:12px;';
        const code = document.createElement('pre');
        code.textContent = 'pnpm add -D @rozenite/controls-plugin';
        code.style.cssText =
          'padding:10px 12px;border-radius:6px;background:rgba(128,128,128,0.12);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;margin:0;';
        empty.append(heading, desc, code);
        this.contentElement.appendChild(empty);
        return;
      }

      const body = document.createElement('div');
      body.style.cssText = 'display:flex;flex:1;min-height:0;';

      const sidebar = document.createElement('div');
      sidebar.style.cssText =
        'width:190px;border-right:1px solid var(--sys-color-divider,#3c4043);padding:8px;display:flex;flex-direction:column;gap:4px;overflow-y:auto;flex-shrink:0;';

      const stage = document.createElement('div');
      stage.style.cssText = 'flex:1;display:flex;min-width:0;min-height:0;position:relative;';

      const items = [];
      for (let i = 0; i < panels.length; i++) {
        const panel = panels[i];
        const btn = document.createElement('button');
        btn.textContent = panel.panelName;
        btn.title = panel.pluginName;
        btn.style.cssText =
          'text-align:left;cursor:pointer;padding:6px 8px;border-radius:4px;border:1px solid transparent;background:transparent;color:inherit;font-size:12px;';
        sidebar.appendChild(btn);
        items.push({ panel, btn, iframe: null });
      }

      const activate = (idx) => {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const on = i === idx;
          if (on && !item.iframe) {
            const iframe = document.createElement('iframe');
            iframe.src = item.panel.url;
            iframe.dataset.rozenitePlugin = item.panel.pluginName;
            iframe.dataset.rozenitePanel = item.panel.panelName;
            iframe.style.cssText = 'border:0;width:100%;height:100%;flex:1;display:block;background:transparent;';
            stage.appendChild(iframe);
            item.iframe = iframe;
            this._ownedFrames.push(iframe);
            pluginFrames.add(iframe);
          } else if (item.iframe) {
            if (!on && DESTROY_ON_DETACH.has(item.panel.pluginName)) {
              pluginFrames.delete(item.iframe);
              this._ownedFrames = this._ownedFrames.filter((f) => f !== item.iframe);
              item.iframe.remove();
              item.iframe = null;
            } else {
              item.iframe.style.display = on ? 'block' : 'none';
            }
          }
          item.btn.style.background = on ? 'rgba(138,180,248,0.16)' : 'transparent';
          item.btn.style.fontWeight = on ? '600' : '400';
        }
        const t = getActiveTarget();
        if (t) wireTarget(t);
      };
      items.forEach((item, idx) => {
        item.btn.onclick = () => activate(idx);
      });
      activate(0);

      if (panels.length === 1) {
        sidebar.style.display = 'none';
      }
      body.append(sidebar, stage);
      this.contentElement.appendChild(body);
    }
  }

  function registerPanelSafe(spec) {
    UI.ViewManager.registerViewExtension(spec);
    // If ViewManager & InspectorView already booted before our dynamic import settled,
    // also mount the panel into the live InspectorView so it never goes missing.
    try {
      const iv = UI.InspectorView.InspectorView.instance({ forceNew: false });
      if (iv && typeof iv.hasPanel === 'function' && !iv.hasPanel(spec.id)) {
        const view = new UI.View.SimpleView(spec.title(), false, spec.id);
        spec.loadView().then((widget) => {
          widget.show(view.contentElement);
        });
        iv.addPanel(view);
      }
    } catch {}
  }

  if (PLUGIN_DISPLAY === 'tabs' && INITIAL_PANELS.length > 0) {
    INITIAL_PANELS.forEach((panel, index) => {
      registerPanelSafe({
        location: 'panel',
        id: panel.viewId,
        title: () => panel.panelName,
        commandPrompt: () => 'Show ' + panel.panelName,
        order: 200 + index,
        loadView: async () => mountSinglePluginWidget(panel),
      });
    });
  } else {
    registerPanelSafe({
      location: 'panel',
      id: 'rozenite',
      title: () => 'Rozenite',
      commandPrompt: () => 'Show Rozenite',
      order: 200,
      loadView: async () => new RozeniteHubWidget(),
    });
  }
})();
`;
}
