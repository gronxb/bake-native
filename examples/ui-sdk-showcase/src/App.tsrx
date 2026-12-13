import { useEffect, useLayoutEffect, useRef, useState } from 'octane';
import { attrs } from '@ui-sdk/core/renderer';
import { Popup, useAnchorName } from './anchor.tsrx';
import { DATA, DEPLOYS, INCIDENTS, LOGS, RANGES, SERVICES, STRATEGIES, TEAM } from './data.ts';
import { searchField } from './search-field.ts';
import { part, watch } from './sdk.ts';
import { busy, checklist, choice, disclosureGroup, gauge, menu, onOff, overlay, pager, range as rangePrimitive, toaster } from './primitives.ts';

// Relay: a release dashboard whose behaviors are UI SDK primitives (definePrimitive from
// @ui-sdk/core, src/primitives.ts and src/search-field.ts) on a small Octane adapter (src/sdk.ts):
// the range picker and the views are a `choice`, the error overlay and the alerts are `onOff`,
// the release checklist is a `checklist`, the budget is a `gauge`, the service filter is the
// README's search field. Styling is plain CSS, responsive by width with @media (src/styles.css).
// The overlays are primitives too: `overlay` (the deploy dialog, the rollback alert, the service
// sheet, the command palette), `menu` (a deploy row's actions, anchored to its trigger),
// `toaster`; the incidents are a `disclosureGroup` (an accordion), the canary share a `range`
// (a slider), the log table a `pager` with a `busy` skeleton, and the log level filter a `choice`
// behind a <select>. Overlays are popovers in the top layer next to what opens them (anchor.tsrx);
// a press outside or Escape closes them.
// Some controls with element children (the chart's columns, the Errors chip, switches, checklist
// rows) are <div role=… tabindex="0">, written before the Rust core drew a <button>'s element
// content; the filter's Clear button (an icon and a label, shown once something is typed) is a
// <button> with element children.

const range = choice({ id: 'range', defaultValue: '7d' });
const views = choice({ id: 'views', defaultValue: 'services' });
const errorsOverlay = onOff({ id: 'errors' });
const alertPage = onOff({ id: 'alert-page', defaultOn: true });
const alertDigest = onOff({ id: 'alert-digest', defaultOn: true });
const alertRollback = onOff({ id: 'alert-rollback' });
const release = checklist({ id: 'release', defaultDone: ['tests', 'canary'] });
const CHECKS = [
  { key: 'tests', label: 'Integration tests pass', note: '412 of 412' },
  { key: 'canary', label: 'Canary healthy for 30 min', note: 'eu-west-1 at 5%' },
  { key: 'notes', label: 'Release notes reviewed', note: 'Waiting on Jae' },
];
const budget = gauge({ id: 'budget', value: 6840, max: 10000 });
const filter = searchField({ id: 'filter' });

const VIEWS = [
  { value: 'services', label: 'Services' },
  { value: 'deploys', label: 'Deploys' },
  { value: 'oncall', label: 'On call' },
];

const ALERTS = [
  { key: 'page', label: 'Page on-call', note: 'Error rate over 1% for 5 min', instance: alertPage },
  { key: 'digest', label: 'Daily digest', note: 'Summary in #releases at 09:00', instance: alertDigest },
  { key: 'rollback', label: 'Auto-rollback', note: 'Revert when the canary fails', instance: alertRollback },
];

const modal = overlay({ id: 'modal' });
const rowMenu = menu({ id: 'row-menu' });
const toasts = toaster({ id: 'toasts' });
const incidents = disclosureGroup({ id: 'incidents', defaultOpen: 'inc-42' });
const canary = rangePrimitive({ id: 'canary', value: 5, min: 1, max: 50 });
const strategy = choice({ id: 'strategy', defaultValue: 'canary' });
const logPager = pager({ id: 'logs', pages: 3 });
const logBusy = busy({ id: 'log-busy' });
const level = choice({ id: 'level', defaultValue: 'all' });
const palette = searchField({ id: 'palette' });
const LOG_PAGE = 4;

const INSTANCES = [range, views, errorsOverlay, alertPage, alertDigest, alertRollback, release, budget, filter, modal, rowMenu, toasts, incidents, canary, strategy, logPager, logBusy, level, palette];

const WEB = import.meta.env.BAKE_TARGET === 'web';

const COSTS = [
  { name: 'Compute', amount: '$4,120', share: 60 },
  { name: 'Storage', amount: '$1,580', share: 23 },
  { name: 'Egress', amount: '$1,140', share: 17 },
];

let nextDeploy = 6;

export function App() @{
  const [, setVersion] = useState(0);
  // Subscribe before the host replays the press that woke the baked screen.
  useLayoutEffect(() => watch(INSTANCES, () => setVersion((v) => v + 1)), []);
  const [picked, setPicked] = useState(-1);
  const [deploys, setDeploys] = useState(DEPLOYS);
  const [shipped, setShipped] = useState(false);
  // What the field shows, in Octane state; typing also goes to the primitive's api, whose store
  // holds the query the list filters by.
  const [typed, setTyped] = useState('');

  const rangeValue = (range as any).get().value ?? '7d';
  const data = DATA[rangeValue];
  const pts = data.points;
  const peak = Math.max(...pts.map((p) => p.requests));
  const sel = picked >= 0 && picked < pts.length ? picked : pts.length - 1;
  const showErrors = part(errorsOverlay, 'root').aria['aria-pressed'] === 'true';
  const errorsPress = part(errorsOverlay, 'root').onPress;
  const bucket = rangeValue === '24h' ? 'two hours' : rangeValue === '7d' ? 'day' : 'two days';

  const rangeItems = RANGES.map((r) => {
    const p = part(range, 'item', { value: r.value });
    return { ...r, checked: p.aria['aria-checked'] === 'true', onPress: () => { setPicked(-1); p.onPress(); } };
  });
  const viewItems = VIEWS.map((v) => {
    const p = part(views, 'item', { value: v.value });
    return { ...v, id: 'views-' + v.value, selected: p.aria['aria-selected'] === 'true', onPress: p.onPress };
  });
  const view = (views as any).get().value ?? 'services';

  const query = String(attrs(filter.part('input')).value ?? '');
  const onQuery = (e) => { setTyped(e.target.value); (filter as any).api.set(e.target.value); };
  const clearPart = part(filter, 'clear');
  const clearQuery = { present: clearPart.present, onPress: () => { setTyped(''); clearPart.onPress(); } };
  const services = SERVICES.filter((s) => s.name.includes(query.trim().toLowerCase()));
  const unhealthy = SERVICES.filter((s) => !s.healthy).length;

  const alerts = ALERTS.map((a) => {
    const p = part(a.instance, 'root');
    return { ...a, on: p.aria['aria-checked'] === 'true', onPress: p.onPress };
  });
  const checks = CHECKS.map((c) => {
    const p = part(release, 'item', { value: c.key });
    return { ...c, done: p.aria['aria-checked'] === 'true', onPress: () => { setShipped(false); p.onPress(); } };
  });
  const doneCount = checks.filter((c) => c.done).length;
  const ready = doneCount === checks.length;

  const meter = part(budget, 'root').aria;
  const budgetPct = Math.round((Number(meter['aria-valuenow']) / Number(meter['aria-valuemax'])) * 100);
  const building = deploys.some((d) => d.status === 'queued' || d.status === 'building');

  const notify = (t) => {
    const id = (toasts as any).api.push(t);
    setTimeout(() => (toasts as any).api.dismiss(id), 4000);
  };
  const m = (modal as any).get();
  const dismiss = () => {
    (modal as any).api.dismiss();
    (rowMenu as any).api.close();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') dismiss();
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      setPaletteQuery('');
      (palette as any).api.set('');
      (modal as any).api.show('palette');
    }
  };
  // The web may have nothing focused, so the window listens; on native keydown bubbles to the root.
  useEffect(() => {
    if (!WEB) return;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [paletteQuery, setPaletteQuery] = useState('');
  const menuState = (rowMenu as any).get();
  const strategyValue = (strategy as any).get().value;
  const strategyItems = STRATEGIES.map((st) => {
    const p = part(strategy, 'item', { value: st.value });
    return { ...st, checked: p.aria['aria-checked'] === 'true', onPress: p.onPress };
  });
  const canaryState = (canary as any).get();
  const canaryAria = part(canary, 'thumb').aria;
  const incidentItems = INCIDENTS.map((inc) => {
    const t = part(incidents, 'trigger', { value: inc.key });
    return { ...inc, open: part(incidents, 'panel', { value: inc.key }).present, expanded: t.aria['aria-expanded'], onPress: t.onPress };
  });
  const pagerState = (logPager as any).get();
  const loadingLogs = (logBusy as any).get().busy;
  const levelValue = (level as any).get().value;
  const logs = LOGS.filter((l) => levelValue === 'all' || l.level === levelValue);
  const logPages = pagerState.pages;
  const logPage = pagerState.page;
  const logRows = logs.slice((logPage - 1) * LOG_PAGE, logPage * LOG_PAGE);
  // Each modal surface renders while the overlay primitive's content slot for it is present.
  const shown = (kind) => part(modal, 'content', { value: kind }).present;
  const region = part(toasts, 'region').aria;
  const logsBusy = part(logBusy, 'root').aria['data-busy'];
  const pageOf = (n) => part(logPager, 'page', { value: String(n) });
  const prevPage = part(logPager, 'prev');
  const nextPage = part(logPager, 'next');
  const loadAfter = (press) => () => {
    press();
    (logBusy as any).api.start();
    setTimeout(() => (logBusy as any).api.finish(), 600);
  };
  const sheetService = SERVICES.find((x) => x.name === m.key);
  const rollbackDeploy = deploys.find((d) => d.id === m.key);
  const pq = paletteQuery.trim().toLowerCase();
  const commands = [
    ...VIEWS.map((v) => ({ id: 'view-' + v.value, label: 'Show ' + v.label, run: () => part(views, 'item', { value: v.value }).onPress() })),
    { id: 'deploy', label: 'Deploy checkout-api v413', run: () => (modal as any).api.show('deploy') },
    ...SERVICES.map((x) => ({ id: 'svc-' + x.name, label: 'Open ' + x.name, run: () => (modal as any).api.show('service', x.name) })),
  ].filter((c) => !pq || c.label.toLowerCase().includes(pq));

  const deployNext = () => {
    const id = 'd' + nextDeploy++;
    setDeploys((list) => [{ id, service: 'checkout-api', author: 'You', when: 'Just now', status: 'queued' }, ...list]);
    setTimeout(() => setDeploys((list) => list.map((d) => (d.id === id ? { ...d, status: 'building' } : d))), 900);
    setTimeout(() => setDeploys((list) => list.map((d) => (d.id === id ? { ...d, status: 'live' } : d))), 2600);
  };

  <div class="root" onKeyDown={onKey}>
  <main class="page">
    <header class="top">
      <div class="brand">
        <div class="mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 17l6-6 4 4 6-8" />
          </svg>
        </div>
        <div class="brand-text">
          <div class="brand-name">Relay</div>
          <div class="brand-sub">Production · acme.dev</div>
        </div>
      </div>
      <div class="top-actions">
      <div class="cmd" role="button" tabindex="0" aria-label="Search commands" onClick={() => { setPaletteQuery(''); (palette as any).api.set(''); (modal as any).api.show('palette'); }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <span class="cmd-label">Search</span>
        <span class="kbd">⌘K</span>
      </div>
      <div class="seg" role="radiogroup" aria-label="Range">
        @for (const r of rangeItems; key r.value) {
          <button class={r.checked ? 'seg-item seg-on' : 'seg-item'} role="radio" aria-checked={r.checked ? 'true' : 'false'} onClick={r.onPress}>
            <span class={r.checked ? 'seg-label seg-label-on' : 'seg-label'}>{r.label}</span>
          </button>
        }
      </div>
      </div>
    </header>

    <section class="kpis">
      @for (const k of data.kpis; key k.key) {
        <KpiCard kpi={k} />
      }
    </section>

    <section class="grid">
      <div class="card chart">
        <div class="card-head">
          <div class="card-titles">
            <div class="card-title">Traffic</div>
            <div class="card-sub">{'Requests per ' + bucket + ', in thousands'}</div>
          </div>
          <div class={showErrors ? 'chip chip-on' : 'chip'} role="button" tabindex="0" aria-pressed={showErrors ? 'true' : 'false'} onClick={errorsPress}>
            <div class={showErrors ? 'chip-dot chip-dot-on' : 'chip-dot'} />
            <span class="chip-label">Errors</span>
          </div>
        </div>
        <div class="readout">
          <span class="readout-value">{pts[sel].requests + 'k'}</span>
          <span class="readout-label">{pts[sel].label}</span>
          @if (showErrors) {
            <span class="readout-errors">{pts[sel].errors + ' errors'}</span>
          }
        </div>
        <div class="plot">
          @for (const p of pts.map((p, i) => ({ ...p, i })); key p.key) {
            <div class="col" role="button" tabindex="0" aria-label={p.label + ': ' + p.requests + 'k requests'} onClick={() => setPicked(p.i)}>
              <div class={p.i === sel ? 'bar bar-on' : 'bar'} style={{ height: Math.round((p.requests / peak) * 100) + '%' }}>
                <div class="bar-err" style={{ height: showErrors ? Math.round((p.errors / 14) * 40) + '%' : '0%' }} />
              </div>
            </div>
          }
        </div>
        <div class="axis">
          <span class="axis-label">{pts[0].label}</span>
          <span class="axis-label">{pts[Math.floor(pts.length / 2)].label}</span>
          <span class="axis-label">{pts[pts.length - 1].label}</span>
        </div>
      </div>

      <div class="card budget">
        <div class="card-head">
          <div class="card-titles">
            <div class="card-title" id="budget-label">Compute budget</div>
            <div class="card-sub">November · resets Dec 1</div>
          </div>
        </div>
        <div class="kpi-figure">
          <span class="kpi-value">$6,840</span>
          <span class="kpi-unit">of $10,000</span>
        </div>
        <div class="meter" role="meter" aria-valuemin={meter['aria-valuemin']} aria-valuemax={meter['aria-valuemax']} aria-valuenow={meter['aria-valuenow']} aria-valuetext={meter['aria-valuetext']} aria-labelledby="budget-label">
          <div class="meter-fill" style={{ width: budgetPct + '%' }} />
          <div class="meter-mark" />
        </div>
        <div class="meter-legend">
          <span class="muted">{meter['aria-valuetext'] + ' used'}</span>
          <span class="muted">Alert at 85%</span>
        </div>
        <div class="split">
          @for (const c of COSTS; key c.name) {
            <div class="split-row">
              <span class="split-name">{c.name}</span>
              <div class="split-track">
                <div class="split-fill" style={{ width: c.share + '%' }} />
              </div>
              <span class="split-value">{c.amount}</span>
            </div>
          }
        </div>
        <div class="note">
          <div class="note-title">On track</div>
          <div class="note-body">At this pace November ends near $9,120, under the limit.</div>
        </div>
      </div>

      <div class="card views">
        <div class="tabs" role="tablist">
          @for (const v of viewItems; key v.value) {
            <button class={v.selected ? 'tab tab-on' : 'tab'} role="tab" id={v.id} aria-selected={v.selected ? 'true' : 'false'} onClick={v.onPress}>
              <span class={v.selected ? 'tab-label tab-label-on' : 'tab-label'}>{v.label}</span>
            </button>
          }
        </div>
        <div class="panel" role="tabpanel" aria-labelledby={'views-' + view}>
          @if (view === 'services') {
            <>
            <div class="panel-head">
              <div class="search">
                <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <input class="search-input" aria-label="Filter services" placeholder="Filter services" value={typed} onInput={onQuery} />
                {/* Inserted beside the focused field by the first keystroke, which must stay typed
                    (tests/e2e/ui-sdk-showcase). */}
                @if (clearQuery.present) {
                  <button class="link" onClick={clearQuery.onPress}>
                    <svg class="link-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                    <span>Clear</span>
                  </button>
                }
              </div>
              <div class="muted small">{unhealthy + ' of ' + SERVICES.length + ' need attention'}</div>
            </div>
            @if (services.length === 0) {
              <div class="empty">
                <div class="empty-title">{'No service matches “' + query + '”'}</div>
                <div class="empty-body">Names are lowercase, like checkout-api.</div>
                <button class="button button-quiet" onClick={clearQuery.onPress}>Show all services</button>
              </div>
            } @else {
              <div class="rows">
                @for (const s of services; key s.name) {
                  <div class="row row-button" role="button" tabindex="0" aria-label={'Open ' + s.name} onClick={() => (modal as any).api.show('service', s.name)}>
                    <div class={s.healthy ? 'status' : 'status status-bad'} />
                    <div class="row-main">
                      <div class="row-title">{s.name}</div>
                      <div class="row-sub">{s.region + ' · ' + s.version}</div>
                    </div>
                    <div class={s.healthy ? 'row-meta' : 'row-meta row-meta-bad'}>{s.healthy ? s.latency : s.latency + ' · slow'}</div>
                  </div>
                }
              </div>
            }
            </>
          } @else if (view === 'deploys') {
            <>
            <div class="panel-head">
              <div class="muted small">{building ? 'A deploy is in progress' : 'Last deploy 12 min ago'}</div>
              <button class={building ? 'button button-busy' : 'button button-primary'} disabled={building} onClick={() => (modal as any).api.show('deploy')}>
                <span class="button-label">{building ? 'Deploying…' : 'Deploy checkout-api v413'}</span>
              </button>
            </div>
            <div class="rows">
              @for (const d of deploys; key d.id) {
                <DeployRow
                  deploy={d}
                  open={menuState.key === d.id}
                  expanded={part(rowMenu, 'trigger', { value: d.id }).aria['aria-expanded']}
                  onMenu={() => (menuState.key === d.id ? (rowMenu as any).api.close() : (rowMenu as any).api.open(d.id))}
                  onClose={part(rowMenu, 'scrim').onPress}
                  onView={() => { (rowMenu as any).api.close(); (modal as any).api.show('service', d.service); }}
                  onCopy={() => { (rowMenu as any).api.close(); notify({ title: 'Deploy id copied', body: d.id + '-' + d.service }); }}
                  onRollback={() => { if (d.status !== 'live') return; (rowMenu as any).api.close(); (modal as any).api.show('rollback', d.id); }}
                />
              }
            </div>
            </>
          } @else {
            <div class="rows">
              @for (const t of TEAM; key t.name) {
                <div class="row">
                  <div class="avatar">{t.initials}</div>
                  <div class="row-main">
                    <div class="row-title">{t.name}</div>
                    <div class="row-sub">{t.role}</div>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      </div>

      <div class="card settings">
        <div class="card-head">
          <div class="card-titles">
            <div class="card-title">Alerts</div>
            <div class="card-sub">Where Relay reaches the team</div>
          </div>
        </div>
        <div class="rows">
          @for (const a of alerts; key a.key) {
            <div class="row">
              <div class="row-main">
                <div class="row-title">{a.label}</div>
                <div class="row-sub">{a.note}</div>
              </div>
              <div class={a.on ? 'switch switch-on' : 'switch'} role="switch" tabindex="0" aria-checked={a.on ? 'true' : 'false'} aria-label={a.label} onClick={a.onPress}>
                <div class={a.on ? 'thumb thumb-on' : 'thumb'} />
              </div>
            </div>
          }
        </div>
        <div class="divider" />
        <div class="card-head">
          <div class="card-titles">
            <div class="card-title">Release checklist</div>
            <div class="card-sub">{doneCount + ' of ' + checks.length + ' done'}</div>
          </div>
        </div>
        <div class="rows">
          @for (const c of checks; key c.key) {
            <div class="row row-button" role="checkbox" tabindex="0" aria-checked={c.done ? 'true' : 'false'} onClick={c.onPress}>
              <div class={c.done ? 'box box-on' : 'box'}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </div>
              <div class="row-main">
                <div class={c.done ? 'row-title row-title-done' : 'row-title'}>{c.label}</div>
                <div class="row-sub">{c.note}</div>
              </div>
            </div>
          }
        </div>
        @if (shipped) {
          <div class="note">
            <div class="note-title">Release 2026.11.28 is out</div>
            <div class="note-body">Rolling to every region over the next 20 minutes.</div>
          </div>
        } @else {
          <button class={ready ? 'button button-primary button-wide' : 'button button-wide'} disabled={!ready} onClick={() => setShipped(true)}>
            <span class="button-label">{ready ? 'Ship release 2026.11.28' : 'Finish the checklist to ship'}</span>
          </button>
        }
      </div>
      <div class="card incidents">
        <div class="card-head">
          <div class="card-titles">
            <div class="card-title">Incidents</div>
            <div class="card-sub">1 open · 2 resolved this week</div>
          </div>
        </div>
        <div class="rows">
          @for (const inc of incidentItems; key inc.key) {
            <IncidentItem incident={inc} />
          }
        </div>
      </div>

      <div class="card logs">
        <div class="card-head">
          <div class="card-titles">
            <div class="card-title">Logs</div>
            <div class="card-sub">{loadingLogs ? 'Loading page ' + logPage + '…' : logs.length + (logs.length === 1 ? ' event today' : ' events today')}</div>
          </div>
          <select class="select" aria-label="Level" value={levelValue} onChange={(e) => { const v = e.target.value; (level as any).api.select(v); (logPager as any).api.setPages(Math.ceil(LOGS.filter((l) => v === 'all' || l.level === v).length / LOG_PAGE)); }}>
              <option value="all">All levels</option>
              <option value="info">Info</option>
              <option value="warn">Warnings</option>
              <option value="error">Errors</option>
            </select>
        </div>
        <div class="table" role="table" aria-label="Logs" aria-busy={loadingLogs ? 'true' : 'false'} data-busy={logsBusy}>
          <div class="tr th" role="row">
            <div class="td" role="columnheader">Time</div>
            <div class="td td-svc" role="columnheader">Service</div>
            <div class="td" role="columnheader">Message</div>
          </div>
          @for (const l of logRows; key l.key) {
            <div class="tr" role="row">
              <div class="td td-time" role="cell"><span class={loadingLogs ? 'skeleton skeleton-short' : 'cell-text'}>{loadingLogs ? '' : l.time}</span></div>
              <div class="td td-svc" role="cell"><span class={loadingLogs ? 'skeleton' : 'cell-text'}>{loadingLogs ? '' : l.service}</span></div>
              <div class="td" role="cell"><span class={loadingLogs ? 'skeleton skeleton-long' : l.level === 'error' ? 'cell-text cell-bad' : l.level === 'warn' ? 'cell-text cell-warn' : 'cell-text'}>{loadingLogs ? '' : l.message}</span></div>
            </div>
          }
        </div>
        <nav class="pager" aria-label="pagination">
          <button class="pager-item" aria-disabled={prevPage.aria['aria-disabled']} disabled={logPage <= 1} onClick={loadAfter(prevPage.onPress)}>Previous</button>
          @for (const n of Array.from({ length: logPages }, (_, i) => i + 1); key n) {
            <button class={n === logPage ? 'pager-item pager-on' : 'pager-item'} aria-current={pageOf(n).aria['aria-current']} onClick={loadAfter(pageOf(n).onPress)}>{String(n)}</button>
          }
          <button class="pager-item" aria-disabled={nextPage.aria['aria-disabled']} disabled={logPage >= logPages} onClick={loadAfter(nextPage.onPress)}>Next</button>
        </nav>
      </div>
    </section>
  </main>

  <Popup open={shown('deploy')} onClose={part(modal, 'scrim').onPress} class="dialog" role="dialog" modal aria-labelledby="deploy-title">
    @if (shown('deploy')) {
      <>
      <div class="dialog-title" id="deploy-title">Deploy checkout-api v413</div>
      <div class="muted">Choose how traffic moves to the new version.</div>
      <div class="choices" role="radiogroup" aria-label="Strategy">
        @for (const st of strategyItems; key st.value) {
          <div class={st.checked ? 'choice choice-on' : 'choice'} role="radio" tabindex="0" aria-checked={st.checked ? 'true' : 'false'} onClick={st.onPress}>
            <div class={st.checked ? 'radio radio-on' : 'radio'}>
              <div class={st.checked ? 'radio-dot' : 'radio-dot radio-dot-off'} />
            </div>
            <div class="row-main">
              <div class="choice-title">{st.label}</div>
              <div class="row-sub">{st.note}</div>
            </div>
          </div>
        }
      </div>
      @if (strategyValue === 'canary') {
        <div class="field">
          <div class="field-head">
            <span class="field-label" id="canary-label">Canary traffic</span>
            <span class="muted">{canaryState.value + '%'}</span>
          </div>
          <RangeSlider instance={canary} aria={canaryAria} labelledby="canary-label" />
        </div>
      }
      <div class="dialog-actions">
        <button class="button button-quiet" onClick={dismiss}><span class="button-label">Cancel</span></button>
        <button class="button button-primary" onClick={() => { dismiss(); deployNext(); notify({ title: 'Deploy queued', body: strategyValue === 'canary' ? 'checkout-api v413 to ' + canaryState.value + '% first' : 'checkout-api v413, ' + strategyValue }); }}><span class="button-label">Deploy</span></button>
      </div>
      </>
    }
  </Popup>

  <Popup open={shown('rollback')} onClose={part(modal, 'scrim').onPress} class="dialog dialog-narrow" role="alertdialog" modal aria-labelledby="rollback-title" aria-describedby="rollback-desc">
    @if (shown('rollback') && rollbackDeploy) {
      <>
      <div class="dialog-title" id="rollback-title">{'Roll back ' + rollbackDeploy.service + '?'}</div>
      <div class="muted" id="rollback-desc">Traffic returns to the previous version in every region. The deploy stays in the history.</div>
      <div class="dialog-actions">
        <button class="button button-quiet" onClick={dismiss}><span class="button-label">Cancel</span></button>
        <button class="button button-danger" onClick={() => { const d = rollbackDeploy; dismiss(); setDeploys((list) => list.map((x) => (x.id === d.id ? { ...x, status: 'rolled back' } : x))); notify({ title: d.service + ' rolled back', body: 'Every region is on the previous version.', tone: 'bad' }); }}><span class="button-label">Roll back</span></button>
      </div>
      </>
    }
  </Popup>

  <Popup open={shown('service')} onClose={part(modal, 'scrim').onPress} class="sheet" role="dialog" modal aria-labelledby="sheet-title">
    @if (shown('service') && sheetService) {
      <>
      <div class="sheet-handle" />
      <div class="card-head">
        <div class="card-titles">
          <div class="dialog-title" id="sheet-title">{sheetService.name}</div>
          <div class="muted">{sheetService.region + ' · ' + sheetService.version}</div>
        </div>
        <div class="icon-button" role="button" tabindex="0" aria-label="Close" onClick={part(modal, 'close').onPress}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
        </div>
      </div>
      <div class="facts">
        <div class="fact"><div class="row-sub">p95 latency</div><div class={sheetService.healthy ? 'fact-value' : 'fact-value fact-bad'}>{sheetService.latency}</div></div>
        <div class="fact"><div class="row-sub">Status</div><div class={sheetService.healthy ? 'fact-value' : 'fact-value fact-bad'}>{sheetService.healthy ? 'Healthy' : 'Degraded'}</div></div>
        <div class="fact"><div class="row-sub">Instances</div><div class="fact-value">{sheetService.healthy ? '6 of 6' : '4 of 6'}</div></div>
      </div>
      <div class="note">
        <div class="note-title">{sheetService.healthy ? 'No open incidents' : 'Incident inc-42 is open'}</div>
        <div class="note-body">{sheetService.healthy ? 'Last deploy went out without errors.' : 'A cold cache after v57 sends resizes to origin.'}</div>
      </div>
      <div class="dialog-actions">
        <button class="button button-quiet" onClick={dismiss}><span class="button-label">Close</span></button>
        <button class="button button-primary" onClick={() => { const n = sheetService.name; dismiss(); notify({ title: 'Restarting ' + n, body: 'Instances cycle one at a time.' }); }}><span class="button-label">Restart</span></button>
      </div>
      </>
    }
  </Popup>

  <Popup open={shown('palette')} onClose={part(modal, 'scrim').onPress} class="dialog palette palette-top" role="dialog" modal aria-label="Command palette">
    @if (shown('palette')) {
      <>
      <div class="palette-field">
        <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          class="search-input"
          aria-label="Search commands"
          placeholder="Search views, services, actions"
          value={paletteQuery}
          onInput={(e) => { setPaletteQuery(e.target.value); (palette as any).api.set(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && commands[0]) { dismiss(); commands[0].run(); } }}
        />
      </div>
      <div class="palette-list" role="listbox" aria-label="Commands">
        @for (const c of commands; key c.id) {
          <div class="palette-item" role="option" tabindex="0" aria-selected={c.id === commands[0].id ? 'true' : 'false'} onClick={() => { dismiss(); c.run(); }}>
            <span class={c.id === commands[0].id ? 'palette-label palette-label-on' : 'palette-label'}>{c.label}</span>
          </div>
        }
      </div>
      <div class={commands.length === 0 ? 'palette-empty' : 'palette-empty link-hidden'}>No command matches.</div>
      </>
    }
  </Popup>


  <Popup manual open={(toasts as any).get().toasts.length > 0} raise={(toasts as any).get().toasts.at(-1)?.id ?? 0} class="toaster" role={region.role} aria-live={region['aria-live']}>
    @for (const t of (toasts as any).get().toasts; key t.id) {
      <div class="toast">
        <div class={t.tone === 'bad' ? 'toast-dot toast-dot-bad' : 'toast-dot'} />
        <div class="row-main">
          <div class="toast-title">{t.title}</div>
          <div class="row-sub">{t.body ?? ''}</div>
        </div>
      </div>
    }
  </Popup>
  </div>
}

function DeployRow(props) @{
  const d = props.deploy;
  const anchor = useAnchorName();
  const trigger = useRef(null);
  <div class="row">
    <div class="avatar">{d.author.slice(0, 1)}</div>
    <div class="row-main">
      <div class="row-title">{d.service}</div>
      <div class="row-sub">{d.author + ' · ' + d.when}</div>
    </div>
    <div class={d.status === 'rolled back' ? 'pill pill-bad' : d.status === 'live' ? 'pill' : 'pill pill-busy'}>{d.status}</div>
    <div class="anchor" ref={trigger} style={{ anchorName: anchor }} onClick={props.onMenu}>
      <div class="icon-button" role="button" tabindex="0" aria-label={'Actions for ' + d.service + ' deploy'} aria-haspopup="menu" aria-expanded={props.expanded}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
      </div>
    </div>
    <Popup open={props.open} onClose={props.onClose} source={trigger} class="menu" style={{ positionAnchor: anchor }} role="menu" aria-label="Deploy actions">
      <div class="menu-item" role="menuitem" tabindex="0" onClick={props.onView}>View service</div>
      <div class="menu-item" role="menuitem" tabindex="0" onClick={props.onCopy}>Copy deploy id</div>
      <div class="menu-sep" role="separator" />
      <div class={d.status === 'live' ? 'menu-item menu-item-bad' : 'menu-item menu-item-off'} role="menuitem" tabindex="0" aria-disabled={d.status === 'live' ? 'false' : 'true'} onClick={props.onRollback}>Roll back…</div>
    </Popup>
  </div>
}

// The incident body opens and closes with a height animation to its measured height (onLayout on
// native, getBoundingClientRect on the web), as shadcn's accordion-down / accordion-up; a closing
// body stays mounted until its animation ends (Radix Presence). The chevron turns with the
// `rotate` property.

function IncidentItem(props) @{
  const inc = props.incident;
  const [mounted, setMounted] = useState(inc.open);
  const [mountedOpen, setMountedOpen] = useState(inc.open);
  const [height, setHeight] = useState(0);
  const body = useRef(null);
  useEffect(() => {
    if (inc.open) setMounted(true);
    else setMountedOpen(false);
  }, [inc.open]);
  useLayoutEffect(() => {
    if (WEB && body.current) setHeight(body.current.getBoundingClientRect().height);
  }, [inc.open]);
  const closing = !inc.open && mounted;
  <div class="incident">
    <div class="row row-button" role="button" tabindex="0" aria-expanded={inc.expanded} id={inc.key + '-trigger'} onClick={inc.onPress}>
      <div class={inc.severity === 'SEV1' ? 'sev sev-1' : inc.severity === 'SEV2' ? 'sev sev-2' : 'sev'}>{inc.severity}</div>
      <div class="row-main">
        <div class="row-title">{inc.title}</div>
        <div class="row-sub">{inc.service + ' · ' + inc.when}</div>
      </div>
      <svg class={inc.open ? 'chev chev-open' : 'chev'} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </div>
    @if (inc.open || mounted) {
      <div
        class={closing ? 'incident-clip closing' : mountedOpen ? 'incident-clip' : 'incident-clip opening'}
        style={{ '--incident-height': height + 'px' }}
        onAnimationEnd={(e) => { if (!inc.open && e.animationName === 'incident-close') setMounted(false); }}
      >
        <div class="incident-body" role="region" aria-labelledby={inc.key + '-trigger'} ref={body} onLayout={WEB ? undefined : (e) => setHeight(e.height)}>
          <div class="note-body">{inc.summary}</div>
          @for (const st of inc.steps; key st) {
            <div class="step">
              <div class="step-dot" />
              <span class="row-sub">{st}</span>
            </div>
          }
        </div>
      </div>
    }
  </div>
}

// The canary share: the `range` primitive's value and ARIA on a pointer-driven track. The track's
// box comes from onLayout on native and getBoundingClientRect on the web; Arrow keys step it.
function RangeSlider(props) @{
  const st = (props.instance as any).get();
  const pct = ((st.value - st.min) / (st.max - st.min)) * 100;
  const box = useRef({ x: 0, width: 0 });
  // The pointer that pressed the track, until it lifts or is canceled: moves are followed by
  // pointer id, not by `buttons`.
  const drag = useRef(-1);
  const at = (e) => {
    if (WEB) {
      const r = e.currentTarget.getBoundingClientRect();
      box.current = { x: r.left + window.scrollX, width: r.width };
    }
    const { x, width } = box.current;
    if (width > 0) (props.instance as any).api.set(st.min + ((e.pageX - x) / width) * (st.max - st.min));
  };
  <div
    class="slider"
    role="slider"
    tabindex="0"
    aria-labelledby={props.labelledby}
    aria-valuemin={props.aria['aria-valuemin']}
    aria-valuemax={props.aria['aria-valuemax']}
    aria-valuenow={props.aria['aria-valuenow']}
    aria-valuetext={props.aria['aria-valuetext']}
    onLayout={(e) => {
      box.current = { x: e.x, width: e.width };
    }}
    onPointerDown={(e) => {
      drag.current = e.pointerId;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      at(e);
    }}
    onPointerMove={(e) => {
      if (e.pointerId === drag.current) at(e);
    }}
    onPointerUp={() => {
      drag.current = -1;
    }}
    onPointerCancel={() => {
      drag.current = -1;
    }}
    onKeyDown={(e) => {
      if (e.key === 'ArrowRight') (props.instance as any).api.set(st.value + st.step);
      if (e.key === 'ArrowLeft') (props.instance as any).api.set(st.value - st.step);
    }}
  >
    <div class="slider-track">
      <div class="slider-fill" style={{ width: pct + '%' }} />
    </div>
    <div class="slider-thumb" style={{ left: pct + '%' }} />
  </div>
}

function KpiCard(props) @{
  const k = props.kpi;
  <div class="card kpi">
    <div class="kpi-label">{k.label}</div>
    <div class="kpi-figure">
      <span class="kpi-value">{k.value}</span>
      <span class="kpi-unit">{k.unit}</span>
    </div>
    <div class="kpi-foot">
      <span class={k.good ? 'delta' : 'delta delta-bad'}>{k.delta}</span>
      <div class="spark">
        @for (const b of k.spark.map((v, i) => ({ v, i })); key b.i) {
          <div class="spark-bar" style={{ height: b.v + '%' }} />
        }
      </div>
    </div>
  </div>
}
