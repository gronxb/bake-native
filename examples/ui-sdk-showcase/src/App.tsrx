import { KeyboardAwareScrollView, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { Picker } from '@bake-native/octane/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'octane';
import { attrs } from '@ui-sdk/core/renderer';
import { Popup } from './anchor.tsrx';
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
// behind a Picker. Modal surfaces share the same dismissal behavior.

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
  const onQuery = (text) => { setTyped(text); (filter as any).api.set(text); };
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

  <View class="root" onKeyDown={onKey}>
  {/* Keep the service count below the filter reachable along with Clear. */}
  <KeyboardAwareScrollView style={{ height: '100dvh' }} bottomOffset={64}>
  <View accessibilityRole="main" class="page">
    <View accessibilityRole="banner" class="top">
      <View class="brand">
        <View class="mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 17l6-6 4 4 6-8" />
          </svg>
        </View>
        <View class="brand-text">
          <View class="brand-name">Relay</View>
          <View class="brand-sub">Production · acme.dev</View>
        </View>
      </View>
      <View class="top-actions">
      <Pressable class="cmd" accessibilityRole="button" accessibilityLabel="Search commands" onPress={() => { setPaletteQuery(''); (palette as any).api.set(''); (modal as any).api.show('palette'); }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <Text class="cmd-label">Search</Text>
        <Text class="kbd">⌘K</Text>
      </Pressable>
      <View class="seg" accessibilityRole="radiogroup" accessibilityLabel="Range">
        @for (const r of rangeItems; key r.value) {
          <Pressable class={r.checked ? 'seg-item seg-on' : 'seg-item'} accessibilityRole="radio" accessibilityState={{ checked: r.checked }} onPress={r.onPress}>
            <Text class={r.checked ? 'seg-label seg-label-on' : 'seg-label'}>{r.label}</Text>
          </Pressable>
        }
      </View>
      </View>
    </View>

    <View class="kpis">
      @for (const k of data.kpis; key k.key) {
        <KpiCard kpi={k} />
      }
    </View>

    <View class="grid">
      <View class="card chart">
        <View class="card-head">
          <View class="card-titles">
            <View class="card-title">Traffic</View>
            <View class="card-sub">{'Requests per ' + bucket + ', in thousands'}</View>
          </View>
          <Pressable class={showErrors ? 'chip chip-on' : 'chip'} accessibilityRole="button"  aria-pressed={showErrors ? 'true' : 'false'} onPress={errorsPress}>
            <View class={showErrors ? 'chip-dot chip-dot-on' : 'chip-dot'} />
            <Text class="chip-label">Errors</Text>
          </Pressable>
        </View>
        <View class="readout">
          <Text class="readout-value">{pts[sel].requests + 'k'}</Text>
          <Text class="readout-label">{pts[sel].label}</Text>
          @if (showErrors) {
            <Text class="readout-errors">{pts[sel].errors + ' errors'}</Text>
          }
        </View>
        <View class="plot">
          @for (const p of pts.map((p, i) => ({ ...p, i })); key p.key) {
            <Pressable class="col" accessibilityRole="button" accessibilityLabel={p.label + ': ' + p.requests + 'k requests'} onPress={() => setPicked(p.i)}>
              <View class={p.i === sel ? 'bar bar-on' : 'bar'} style={{ height: Math.round((p.requests / peak) * 100) + '%' }}>
                <View class="bar-err" style={{ height: showErrors ? Math.round((p.errors / 14) * 40) + '%' : '0%' }} />
              </View>
            </Pressable>
          }
        </View>
        <View class="axis">
          <Text class="axis-label">{pts[0].label}</Text>
          <Text class="axis-label">{pts[Math.floor(pts.length / 2)].label}</Text>
          <Text class="axis-label">{pts[pts.length - 1].label}</Text>
        </View>
      </View>

      <View class="card budget">
        <View class="card-head">
          <View class="card-titles">
            <View class="card-title" nativeID="budget-label">Compute budget</View>
            <View class="card-sub">November · resets Dec 1</View>
          </View>
        </View>
        <View class="kpi-figure">
          <Text class="kpi-value">$6,840</Text>
          <Text class="kpi-unit">of $10,000</Text>
        </View>
        <View class="meter" accessibilityRole="meter" aria-valuemin={Number(meter['aria-valuemin'])} aria-valuemax={Number(meter['aria-valuemax'])} aria-valuenow={Number(meter['aria-valuenow'])} aria-valuetext={meter['aria-valuetext']} aria-labelledby="budget-label">
          <View class="meter-fill" style={{ width: budgetPct + '%' }} />
          <View class="meter-mark" />
        </View>
        <View class="meter-legend">
          <Text class="muted">{meter['aria-valuetext'] + ' used'}</Text>
          <Text class="muted">Alert at 85%</Text>
        </View>
        <View class="split">
          @for (const c of COSTS; key c.name) {
            <View class="split-row">
              <Text class="split-name">{c.name}</Text>
              <View class="split-track">
                <View class="split-fill" style={{ width: c.share + '%' }} />
              </View>
              <Text class="split-value">{c.amount}</Text>
            </View>
          }
        </View>
        <View class="note">
          <View class="note-title">On track</View>
          <View class="note-body">At this pace November ends near $9,120, under the limit.</View>
        </View>
      </View>

      <View class="card views">
        <View class="tabs" accessibilityRole="tablist">
          @for (const v of viewItems; key v.value) {
            <Pressable class={v.selected ? 'tab tab-on' : 'tab'} accessibilityRole="tab" nativeID={v.id} accessibilityState={{ selected: v.selected }} onPress={v.onPress}>
              <Text class={v.selected ? 'tab-label tab-label-on' : 'tab-label'}>{v.label}</Text>
            </Pressable>
          }
        </View>
        <View class="panel" accessibilityRole="tabpanel" aria-labelledby={'views-' + view}>
          @if (view === 'services') {
            <>
            <View class="panel-head">
              <View class="search">
                <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <TextInput class="search-input" accessibilityLabel="Filter services" placeholder="Filter services" value={typed} onChangeText={onQuery} />
                {/* Inserted beside the focused field by the first keystroke, which must stay typed
                    (tests/e2e/ui-sdk-showcase). */}
                @if (clearQuery.present) {
                  <Pressable class="link" onPress={clearQuery.onPress}>
                    <svg class="link-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                    <Text>Clear</Text>
                  </Pressable>
                }
              </View>
              <View class="muted small">{unhealthy + ' of ' + SERVICES.length + ' need attention'}</View>
            </View>
            @if (services.length === 0) {
              <View class="empty">
                <View class="empty-title">{'No service matches “' + query + '”'}</View>
                <View class="empty-body">Names are lowercase, like checkout-api.</View>
                <Pressable class="button button-quiet" onPress={clearQuery.onPress}>Show all services</Pressable>
              </View>
            } @else {
              <View class="rows">
                @for (const s of services; key s.name) {
                  <Pressable class="row row-button" accessibilityRole="button" accessibilityLabel={'Open ' + s.name} onPress={() => (modal as any).api.show('service', s.name)}>
                    <View class={s.healthy ? 'status' : 'status status-bad'} />
                    <View class="row-main">
                      <View class="row-title">{s.name}</View>
                      <View class="row-sub">{s.region + ' · ' + s.version}</View>
                    </View>
                    <View class={s.healthy ? 'row-meta' : 'row-meta row-meta-bad'}>{s.healthy ? s.latency : s.latency + ' · slow'}</View>
                  </Pressable>
                }
              </View>
            }
            </>
          } @else if (view === 'deploys') {
            <>
            <View class="panel-head">
              <View class="muted small">{building ? 'A deploy is in progress' : 'Last deploy 12 min ago'}</View>
              <Pressable class={building ? 'button button-busy' : 'button button-primary'} disabled={building} onPress={() => (modal as any).api.show('deploy')}>
                <Text class="button-label">{building ? 'Deploying…' : 'Deploy checkout-api v413'}</Text>
              </Pressable>
            </View>
            <View class="rows">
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
            </View>
            </>
          } @else {
            <View class="rows">
              @for (const t of TEAM; key t.name) {
                <View class="row">
                  <View class="avatar">{t.initials}</View>
                  <View class="row-main">
                    <View class="row-title">{t.name}</View>
                    <View class="row-sub">{t.role}</View>
                  </View>
                </View>
              }
            </View>
          }
        </View>
      </View>

      <View class="card settings">
        <View class="card-head">
          <View class="card-titles">
            <View class="card-title">Alerts</View>
            <View class="card-sub">Where Relay reaches the team</View>
          </View>
        </View>
        <View class="rows">
          @for (const a of alerts; key a.key) {
            <AlertRow alert={a} />
          }
        </View>
        <View class="divider" />
        <View class="card-head">
          <View class="card-titles">
            <View class="card-title">Release checklist</View>
            <View class="card-sub">{doneCount + ' of ' + checks.length + ' done'}</View>
          </View>
        </View>
        <View class="rows">
          @for (const c of checks; key c.key) {
            <Pressable class="row row-button" accessibilityRole="checkbox" accessibilityState={{ checked: c.done }} onPress={c.onPress}>
              <View class={c.done ? 'box box-on' : 'box'}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </View>
              <View class="row-main">
                <View class={c.done ? 'row-title row-title-done' : 'row-title'}>{c.label}</View>
                <View class="row-sub">{c.note}</View>
              </View>
            </Pressable>
          }
        </View>
        @if (shipped) {
          <View class="note">
            <View class="note-title">Release 2026.11.28 is out</View>
            <View class="note-body">Rolling to every region over the next 20 minutes.</View>
          </View>
        } @else {
          <Pressable class={ready ? 'button button-primary button-wide' : 'button button-wide'} disabled={!ready} onPress={() => setShipped(true)}>
            <Text class="button-label">{ready ? 'Ship release 2026.11.28' : 'Finish the checklist to ship'}</Text>
          </Pressable>
        }
      </View>
      <View class="card incidents">
        <View class="card-head">
          <View class="card-titles">
            <View class="card-title">Incidents</View>
            <View class="card-sub">1 open · 2 resolved this week</View>
          </View>
        </View>
        <View class="rows">
          @for (const inc of incidentItems; key inc.key) {
            <IncidentItem incident={inc} />
          }
        </View>
      </View>

      <View class="card logs">
        <View class="card-head">
          <View class="card-titles">
            <View class="card-title">Logs</View>
            <View class="card-sub">{loadingLogs ? 'Loading page ' + logPage + '…' : logs.length + (logs.length === 1 ? ' event today' : ' events today')}</View>
          </View>
          <Picker accessibilityLabel="Level" selectedValue={levelValue} onValueChange={(v) => { (level as any).api.select(v); (logPager as any).api.setPages(Math.ceil(LOGS.filter((l) => v === 'all' || l.level === v).length / LOG_PAGE)); }}>
              <Picker.Item value="all" label="All levels" />
              <Picker.Item value="info" label="Info" />
              <Picker.Item value="warn" label="Warnings" />
              <Picker.Item value="error" label="Errors" />
            </Picker>
        </View>
        <View class="table" accessibilityRole="table" accessibilityLabel="Logs" accessibilityState={{ busy: loadingLogs }}>
          <View class="tr th" accessibilityRole="row">
            <View class="td" accessibilityRole="columnheader">Time</View>
            <View class="td td-svc" accessibilityRole="columnheader">Service</View>
            <View class="td" accessibilityRole="columnheader">Message</View>
          </View>
          @for (const l of logRows; key l.key) {
            <View class="tr" accessibilityRole="row">
              <View class="td td-time" accessibilityRole="cell"><Text class={loadingLogs ? 'skeleton skeleton-short' : 'cell-text'}>{loadingLogs ? '' : l.time}</Text></View>
              <View class="td td-svc" accessibilityRole="cell"><Text class={loadingLogs ? 'skeleton' : 'cell-text'}>{loadingLogs ? '' : l.service}</Text></View>
              <View class="td" accessibilityRole="cell"><Text class={loadingLogs ? 'skeleton skeleton-long' : l.level === 'error' ? 'cell-text cell-bad' : l.level === 'warn' ? 'cell-text cell-warn' : 'cell-text'}>{loadingLogs ? '' : l.message}</Text></View>
            </View>
          }
        </View>
        <View accessibilityRole="navigation" class="pager" accessibilityLabel="pagination">
          <Pressable class="pager-item" disabled={logPage <= 1} onPress={loadAfter(prevPage.onPress)}>Previous</Pressable>
          @for (const n of Array.from({ length: logPages }, (_, i) => i + 1); key n) {
            <Pressable class={n === logPage ? 'pager-item pager-on' : 'pager-item'} aria-current={pageOf(n).aria['aria-current']} onPress={loadAfter(pageOf(n).onPress)}>{String(n)}</Pressable>
          }
          <Pressable class="pager-item" disabled={logPage >= logPages} onPress={loadAfter(nextPage.onPress)}>Next</Pressable>
        </View>
      </View>
    </View>
  </View>
  </KeyboardAwareScrollView>

  <Popup open={shown('deploy')} onClose={part(modal, 'scrim').onPress} class="dialog" role="dialog" modal aria-labelledby="deploy-title">
    @if (shown('deploy')) {
      <>
      <View class="dialog-title" nativeID="deploy-title">Deploy checkout-api v413</View>
      <View class="muted">Choose how traffic moves to the new version.</View>
      <View class="choices" accessibilityRole="radiogroup" accessibilityLabel="Strategy">
        @for (const st of strategyItems; key st.value) {
          <Pressable class={st.checked ? 'choice choice-on' : 'choice'} accessibilityRole="radio" accessibilityState={{ checked: st.checked }} onPress={st.onPress}>
            <View class={st.checked ? 'radio radio-on' : 'radio'}>
              <View class={st.checked ? 'radio-dot' : 'radio-dot radio-dot-off'} />
            </View>
            <View class="row-main">
              <View class="choice-title">{st.label}</View>
              <View class="row-sub">{st.note}</View>
            </View>
          </Pressable>
        }
      </View>
      @if (strategyValue === 'canary') {
        <View class="field">
          <View class="field-head">
            <Text class="field-label" nativeID="canary-label">Canary traffic</Text>
            <Text class="muted">{canaryState.value + '%'}</Text>
          </View>
          <RangeSlider instance={canary} aria={canaryAria} labelledby="canary-label" />
        </View>
      }
      <View class="dialog-actions">
        <Pressable class="button button-quiet" onPress={dismiss}><Text class="button-label">Cancel</Text></Pressable>
        <Pressable class="button button-primary" onPress={() => { dismiss(); deployNext(); notify({ title: 'Deploy queued', body: strategyValue === 'canary' ? 'checkout-api v413 to ' + canaryState.value + '% first' : 'checkout-api v413, ' + strategyValue }); }}><Text class="button-label">Deploy</Text></Pressable>
      </View>
      </>
    }
  </Popup>

  <Popup open={shown('rollback')} onClose={part(modal, 'scrim').onPress} class="dialog dialog-narrow" role="alertdialog" modal aria-labelledby="rollback-title" aria-describedby="rollback-desc">
    @if (shown('rollback') && rollbackDeploy) {
      <>
      <View class="dialog-title" nativeID="rollback-title">{'Roll back ' + rollbackDeploy.service + '?'}</View>
      <View class="muted" nativeID="rollback-desc">Traffic returns to the previous version in every region. The deploy stays in the history.</View>
      <View class="dialog-actions">
        <Pressable class="button button-quiet" onPress={dismiss}><Text class="button-label">Cancel</Text></Pressable>
        <Pressable class="button button-danger" onPress={() => { const d = rollbackDeploy; dismiss(); setDeploys((list) => list.map((x) => (x.id === d.id ? { ...x, status: 'rolled back' } : x))); notify({ title: d.service + ' rolled back', body: 'Every region is on the previous version.', tone: 'bad' }); }}><Text class="button-label">Roll back</Text></Pressable>
      </View>
      </>
    }
  </Popup>

  <Popup open={shown('service')} onClose={part(modal, 'scrim').onPress} class="sheet" role="dialog" modal aria-labelledby="sheet-title">
    @if (shown('service') && sheetService) {
      <>
      <View class="sheet-handle" />
      <View class="card-head">
        <View class="card-titles">
          <View class="dialog-title" nativeID="sheet-title">{sheetService.name}</View>
          <View class="muted">{sheetService.region + ' · ' + sheetService.version}</View>
        </View>
        <Pressable class="icon-button" accessibilityRole="button" accessibilityLabel="Close" onPress={part(modal, 'close').onPress}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
        </Pressable>
      </View>
      <View class="facts">
        <View class="fact"><View class="row-sub">p95 latency</View><View class={sheetService.healthy ? 'fact-value' : 'fact-value fact-bad'}>{sheetService.latency}</View></View>
        <View class="fact"><View class="row-sub">Status</View><View class={sheetService.healthy ? 'fact-value' : 'fact-value fact-bad'}>{sheetService.healthy ? 'Healthy' : 'Degraded'}</View></View>
        <View class="fact"><View class="row-sub">Instances</View><View class="fact-value">{sheetService.healthy ? '6 of 6' : '4 of 6'}</View></View>
      </View>
      <View class="note">
        <View class="note-title">{sheetService.healthy ? 'No open incidents' : 'Incident inc-42 is open'}</View>
        <View class="note-body">{sheetService.healthy ? 'Last deploy went out without errors.' : 'A cold cache after v57 sends resizes to origin.'}</View>
      </View>
      <View class="dialog-actions">
        <Pressable class="button button-quiet" onPress={dismiss}><Text class="button-label">Close</Text></Pressable>
        <Pressable class="button button-primary" onPress={() => { const n = sheetService.name; dismiss(); notify({ title: 'Restarting ' + n, body: 'Instances cycle one at a time.' }); }}><Text class="button-label">Restart</Text></Pressable>
      </View>
      </>
    }
  </Popup>

  <Popup open={shown('palette')} onClose={part(modal, 'scrim').onPress} class="dialog palette palette-top" role="dialog" modal aria-label="Command palette">
    @if (shown('palette')) {
      <>
      <View class="palette-field">
        <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <TextInput
          class="search-input"
          accessibilityLabel="Search commands"
          placeholder="Search views, services, actions"
          value={paletteQuery}
          onChangeText={(text) => { setPaletteQuery(text); (palette as any).api.set(text); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && commands[0]) { dismiss(); commands[0].run(); } }}
        />
      </View>
      <View class="palette-list" accessibilityRole="listbox" accessibilityLabel="Commands">
        @for (const c of commands; key c.id) {
          <Pressable class={c.id === commands[0].id ? 'palette-item selected' : 'palette-item'} accessibilityRole="option" accessibilityState={{ selected: c.id === commands[0].id }} onPress={() => { dismiss(); c.run(); }}>
            <Text class={c.id === commands[0].id ? 'palette-label palette-label-on' : 'palette-label'}>{c.label}</Text>
          </Pressable>
        }
      </View>
      <View class={commands.length === 0 ? 'palette-empty' : 'palette-empty link-hidden'}>No command matches.</View>
      </>
    }
  </Popup>

  <Popup manual open={(toasts as any).get().toasts.length > 0} raise={(toasts as any).get().toasts.at(-1)?.id ?? 0} class="toaster" role={region.role} aria-live={region['aria-live']}>
    @for (const t of (toasts as any).get().toasts; key t.id) {
      <View class="toast">
        <View class={t.tone === 'bad' ? 'toast-dot toast-dot-bad' : 'toast-dot'} />
        <View class="row-main">
          <View class="toast-title">{t.title}</View>
          <View class="row-sub">{t.body ?? ''}</View>
        </View>
      </View>
    }
  </Popup>
  </View>
}

function DeployRow(props) @{
  const d = props.deploy;
  const anchor = useRef(null);
  const measure = (e) => {
    const rect = e.currentTarget?.getBoundingClientRect?.();
    if (rect) anchor.current = rect;
  };
  <View class="row">
    <View class="avatar">{d.author.slice(0, 1)}</View>
    <View class="row-main">
      <View class="row-title">{d.service}</View>
      <View class="row-sub">{d.author + ' · ' + d.when}</View>
    </View>
    <View class={d.status === 'rolled back' ? 'pill pill-bad' : d.status === 'live' ? 'pill' : 'pill pill-busy'}>{d.status}</View>
    <Pressable class="icon-button" onLayout={(e) => { anchor.current = e.nativeEvent.layout; }}
      onPointerDown={measure} onFocus={measure} onPress={props.onMenu} accessibilityRole="button" accessibilityLabel={'Actions for ' + d.service + ' deploy'} aria-haspopup="menu" accessibilityState={{ expanded: props.expanded === "true" }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
    </Pressable>
    <Popup anchor={anchor} open={props.open} onClose={props.onClose} class="menu" role="menu" aria-label="Deploy actions">
      <Pressable class="menu-item" accessibilityRole="menuitem" onPress={props.onView}>View service</Pressable>
      <Pressable class="menu-item" accessibilityRole="menuitem" onPress={props.onCopy}>Copy deploy id</Pressable>
      <View class="menu-sep" accessibilityRole="separator" />
      <Pressable class={d.status === 'live' ? 'menu-item menu-item-bad' : 'menu-item menu-item-off'} accessibilityRole="menuitem" accessibilityState={{ disabled: !(d.status === 'live') }} onPress={props.onRollback}>Roll back…</Pressable>
    </Popup>
  </View>
}

// Keep a closing incident mounted while its measured height animates to zero.

function IncidentItem(props) @{
  const inc = props.incident;
  const [mounted, setMounted] = useState(inc.open);
  const [mountedOpen, setMountedOpen] = useState(inc.open);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (inc.open) setMounted(true);
    else setMountedOpen(false);
  }, [inc.open]);
  const closing = !inc.open && mounted;
  <View class="incident">
    <Pressable class="row row-button" accessibilityRole="button" accessibilityState={{ expanded: inc.expanded === "true" }} nativeID={inc.key + '-trigger'} onPress={inc.onPress}>
      <View class={inc.severity === 'SEV1' ? 'sev sev-1' : inc.severity === 'SEV2' ? 'sev sev-2' : 'sev'}>{inc.severity}</View>
      <View class="row-main">
        <View class="row-title">{inc.title}</View>
        <View class="row-sub">{inc.service + ' · ' + inc.when}</View>
      </View>
      <svg class={inc.open ? 'chev chev-open' : 'chev'} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </Pressable>
    @if (inc.open || mounted) {
      <View
        class={closing ? 'incident-clip closing' : mountedOpen ? 'incident-clip' : 'incident-clip opening'}
        style={{ height: height || undefined }}
        onAnimationEnd={(e) => { if (!inc.open && e.animationName === 'incident-close') setMounted(false); }}
      >
        <View class="incident-body" accessibilityRole="region" aria-labelledby={inc.key + '-trigger'} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
          <View class="note-body">{inc.summary}</View>
          @for (const st of inc.steps; key st) {
            <View class="step">
              <View class="step-dot" />
              <Text class="row-sub">{st}</Text>
            </View>
          }
        </View>
      </View>
    }
  </View>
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
  <View
    class="slider"
    accessibilityRole="slider"
    aria-labelledby={props.labelledby}
    aria-valuemin={Number(props.aria['aria-valuemin'])}
    aria-valuemax={Number(props.aria['aria-valuemax'])}
    aria-valuenow={Number(props.aria['aria-valuenow'])}
    aria-valuetext={props.aria['aria-valuetext']}
    onLayout={({ nativeEvent: { layout: e } }) => {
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
    <View class="slider-track">
      <View class="slider-fill" style={{ width: pct + '%' }} />
    </View>
    <View class="slider-thumb" style={{ left: pct + '%' }} />
  </View>
}

function KpiCard(props) @{
  const k = props.kpi;
  <View class="card kpi">
    <View class="kpi-label">{k.label}</View>
    <View class="kpi-figure">
      <Text class="kpi-value">{k.value}</Text>
      <Text class="kpi-unit">{k.unit}</Text>
    </View>
    <View class="kpi-foot">
      <Text class={k.good ? 'delta' : 'delta delta-bad'}>{k.delta}</Text>
      <View class="spark">
        @for (const b of k.spark.map((v, i) => ({ v, i })); key b.i) {
          <View class="spark-bar" style={{ height: b.v + '%' }} />
        }
      </View>
    </View>
  </View>
}

function AlertRow(props) @{
  const a = props.alert;
  <View class="row">
    <View class="row-main">
      <View class="row-title">{a.label}</View>
      <View class="row-sub">{a.note}</View>
    </View>
    <Pressable class={a.on ? 'switch switch-on' : 'switch'} accessibilityRole="switch" accessibilityState={{ checked: a.on }} accessibilityLabel={a.label} onPress={a.onPress}>
      <View class={a.on ? 'thumb thumb-on' : 'thumb'} />
    </Pressable>
  </View>
}
