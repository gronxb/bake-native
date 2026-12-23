import { KeyboardAwareScrollView, Pressable, Text, TextInput, View } from '@bake-native/react';
import { Picker } from '@bake-native/react/ui';
import { useEffect, useState } from 'react';
import { attrs } from '@ui-sdk/core/renderer';
import { Overlays } from './Overlays';
import { DeployRow, IncidentItem, KpiCard } from './Widgets';
import { DATA, DEPLOYS, INCIDENTS, LOGS, RANGES, SERVICES, STRATEGIES, TEAM } from '../../src/data.ts';
import { part, watch } from '../../src/sdk.ts';
import {
  range,
  views,
  errorsOverlay,
  release,
  CHECKS,
  budget,
  filter,
  VIEWS,
  ALERTS,
  modal,
  rowMenu,
  toasts,
  incidents,
  canary,
  strategy,
  logPager,
  logBusy,
  level,
  palette,
  LOG_PAGE,
  INSTANCES,
} from './dashboard';
import '../../src/styles.css';

// The React version of examples/ui-sdk-showcase (src/App.tsrx), on the same primitives, adapter
// (src/sdk.ts: framework-free, a component subscribes with `watch` from an effect) and stylesheet.
// Relay: a release dashboard whose behaviors are UI SDK primitives (definePrimitive from
// @ui-sdk/core, src/primitives.ts and src/search-field.ts) on a small adapter (src/sdk.ts):
// the range picker and the views are a `choice`, the error overlay and the alerts are `onOff`,
// the release checklist is a `checklist`, the budget is a `gauge`, the service filter is the
// README's search field. Styling is plain CSS, responsive by width with @media (src/styles.css).
// The overlays are primitives too: `overlay` (the deploy dialog, the rollback alert, the service
// sheet, the command palette), `menu` (a deploy row's actions, anchored to its trigger),
// `toaster`; the incidents are a `disclosureGroup` (an accordion), the canary share a `range`
// (a slider), the log table a `pager` with a `busy` skeleton, and the log level filter a `choice`
// behind a Picker. Modal surfaces share the same dismissal behavior.

const WEB = import.meta.env.BAKE_TARGET === 'web';

const COSTS = [
  { name: 'Compute', amount: '$4,120', share: 60 },
  { name: 'Storage', amount: '$1,580', share: 23 },
  { name: 'Egress', amount: '$1,140', share: 17 },
];

let nextDeploy = 6;

export function App() {
  const [, setVersion] = useState(0);
  useEffect(() => watch(INSTANCES, () => setVersion((v) => v + 1)), []);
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
    return {
      ...r,
      checked: p.aria['aria-checked'] === 'true',
      onPress: () => {
        setPicked(-1);
        p.onPress();
      },
    };
  });
  const viewItems = VIEWS.map((v) => {
    const p = part(views, 'item', { value: v.value });
    return { ...v, id: 'views-' + v.value, selected: p.aria['aria-selected'] === 'true', onPress: p.onPress };
  });
  const view = (views as any).get().value ?? 'services';

  const query = String(attrs(filter.part('input')).value ?? '');
  // Each keystroke filters: React's onChange of a text field runs on every edit, on native as in
  // React DOM.
  const onQuery = (text: string) => {
    setTyped(text);
    (filter as any).api.set(text);
  };
  const clearPart = part(filter, 'clear');
  const clearQuery = {
    present: clearPart.present,
    onPress: () => {
      setTyped('');
      clearPart.onPress();
    },
  };
  const services = SERVICES.filter((s) => s.name.includes(query.trim().toLowerCase()));
  const unhealthy = SERVICES.filter((s) => !s.healthy).length;

  const alerts = ALERTS.map((a) => {
    const p = part(a.instance, 'root');
    return { ...a, on: p.aria['aria-checked'] === 'true', onPress: p.onPress };
  });
  const checks = CHECKS.map((c) => {
    const p = part(release, 'item', { value: c.key });
    return {
      ...c,
      done: p.aria['aria-checked'] === 'true',
      onPress: () => {
        setShipped(false);
        p.onPress();
      },
    };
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
  const onPalette = (text: string) => {
    setPaletteQuery(text);
    (palette as any).api.set(text);
  };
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
    return {
      ...inc,
      open: part(incidents, 'panel', { value: inc.key }).present,
      expanded: t.aria['aria-expanded'],
      onPress: t.onPress,
    };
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
    ...VIEWS.map((v) => ({
      id: 'view-' + v.value,
      label: 'Show ' + v.label,
      run: () => part(views, 'item', { value: v.value }).onPress(),
    })),
    { id: 'deploy', label: 'Deploy checkout-api v413', run: () => (modal as any).api.show('deploy') },
    ...SERVICES.map((x) => ({
      id: 'svc-' + x.name,
      label: 'Open ' + x.name,
      run: () => (modal as any).api.show('service', x.name),
    })),
  ].filter((c) => !pq || c.label.toLowerCase().includes(pq));

  const deployNext = () => {
    const id = 'd' + nextDeploy++;
    setDeploys((list) => [{ id, service: 'checkout-api', author: 'You', when: 'Just now', status: 'queued' }, ...list]);
    setTimeout(() => setDeploys((list) => list.map((d) => (d.id === id ? { ...d, status: 'building' } : d))), 900);
    setTimeout(() => setDeploys((list) => list.map((d) => (d.id === id ? { ...d, status: 'live' } : d))), 2600);
  };

  // Keep the service count below the filter reachable along with Clear.
  const dashboard = (
    <KeyboardAwareScrollView style={{ height: '100dvh' }} bottomOffset={64}>
      <View accessibilityRole="main" className="page">
        <View accessibilityRole="banner" className="top">
          <View className="brand">
            <View className="mark">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 17l6-6 4 4 6-8" />
              </svg>
            </View>
            <View className="brand-text">
              <View className="brand-name">Relay</View>
              <View className="brand-sub">Production · acme.dev</View>
            </View>
          </View>
          <View className="top-actions">
            <Pressable
              className="cmd"
              accessibilityRole="button"
              accessibilityLabel="Search commands"
              onPress={() => {
                setPaletteQuery('');
                (palette as any).api.set('');
                (modal as any).api.show('palette');
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <Text className="cmd-label">Search</Text>
              <Text className="kbd">⌘K</Text>
            </Pressable>
            <View className="seg" accessibilityRole="radiogroup" accessibilityLabel="Range">
              {rangeItems.map((r) => (
                <Pressable
                  key={r.value}
                  className={r.checked ? 'seg-item seg-on' : 'seg-item'}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: r.checked }}
                  onPress={r.onPress}
                >
                  <Text className={r.checked ? 'seg-label seg-label-on' : 'seg-label'}>{r.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>

        <View className="kpis">
          {data.kpis.map((k) => (
            <KpiCard key={k.key} kpi={k} />
          ))}
        </View>

        <View className="grid">
          <View className="card chart">
            <View className="card-head">
              <View className="card-titles">
                <View className="card-title">Traffic</View>
                <View className="card-sub">{'Requests per ' + bucket + ', in thousands'}</View>
              </View>
              <Pressable
                className={showErrors ? 'chip chip-on' : 'chip'}
                accessibilityRole="button"
                aria-pressed={showErrors ? 'true' : 'false'}
                onPress={errorsPress}
              >
                <View className={showErrors ? 'chip-dot chip-dot-on' : 'chip-dot'} />
                <Text className="chip-label">Errors</Text>
              </Pressable>
            </View>
            <View className="readout">
              <Text className="readout-value">{pts[sel].requests + 'k'}</Text>
              <Text className="readout-label">{pts[sel].label}</Text>
              {showErrors ? <Text className="readout-errors">{pts[sel].errors + ' errors'}</Text> : null}
            </View>
            <View className="plot">
              {pts
                .map((p, i) => ({ ...p, i }))
                .map((p) => (
                  <Pressable
                    key={p.key}
                    className="col"
                    accessibilityRole="button"
                    accessibilityLabel={p.label + ': ' + p.requests + 'k requests'}
                    onPress={() => setPicked(p.i)}
                  >
                    <View
                      className={p.i === sel ? 'bar bar-on' : 'bar'}
                      style={{ height: `${Math.round((p.requests / peak) * 100)}%` }}
                    >
                      <View
                        className="bar-err"
                        style={{ height: showErrors ? `${Math.round((p.errors / 14) * 40)}%` : '0%' }}
                      />
                    </View>
                  </Pressable>
                ))}
            </View>
            <View className="axis">
              <Text className="axis-label">{pts[0].label}</Text>
              <Text className="axis-label">{pts[Math.floor(pts.length / 2)].label}</Text>
              <Text className="axis-label">{pts[pts.length - 1].label}</Text>
            </View>
          </View>

          <View className="card budget">
            <View className="card-head">
              <View className="card-titles">
                <View className="card-title" nativeID="budget-label">
                  Compute budget
                </View>
                <View className="card-sub">November · resets Dec 1</View>
              </View>
            </View>
            <View className="kpi-figure">
              <Text className="kpi-value">$6,840</Text>
              <Text className="kpi-unit">of $10,000</Text>
            </View>
            <View
              className="meter"
              accessibilityRole="meter"
              aria-valuemin={Number(meter['aria-valuemin'])}
              aria-valuemax={Number(meter['aria-valuemax'])}
              aria-valuenow={Number(meter['aria-valuenow'])}
              aria-valuetext={meter['aria-valuetext']}
              aria-labelledby="budget-label"
            >
              <View className="meter-fill" style={{ width: `${budgetPct}%` }} />
              <View className="meter-mark" />
            </View>
            <View className="meter-legend">
              <Text className="muted">{meter['aria-valuetext'] + ' used'}</Text>
              <Text className="muted">Alert at 85%</Text>
            </View>
            <View className="split">
              {COSTS.map((c) => (
                <View key={c.name} className="split-row">
                  <Text className="split-name">{c.name}</Text>
                  <View className="split-track">
                    <View className="split-fill" style={{ width: `${c.share}%` }} />
                  </View>
                  <Text className="split-value">{c.amount}</Text>
                </View>
              ))}
            </View>
            <View className="note">
              <View className="note-title">On track</View>
              <View className="note-body">At this pace November ends near $9,120, under the limit.</View>
            </View>
          </View>

          <View className="card views">
            <View className="tabs" accessibilityRole="tablist">
              {viewItems.map((v) => (
                <Pressable
                  key={v.value}
                  className={v.selected ? 'tab tab-on' : 'tab'}
                  accessibilityRole="tab"
                  nativeID={v.id}
                  accessibilityState={{ selected: v.selected }}
                  onPress={v.onPress}
                >
                  <Text className={v.selected ? 'tab-label tab-label-on' : 'tab-label'}>{v.label}</Text>
                </Pressable>
              ))}
            </View>
            <View className="panel" accessibilityRole="tabpanel" aria-labelledby={'views-' + view}>
              {view === 'services' ? (
                <>
                  <View className="panel-head">
                    <View className="search">
                      <svg
                        className="search-icon"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      >
                        <circle cx="11" cy="11" r="7" />
                        <path d="M20 20l-3.5-3.5" />
                      </svg>
                      <TextInput
                        className="search-input"
                        accessibilityLabel="Filter services"
                        placeholder="Filter services"
                        value={typed}
                        onChangeText={onQuery}
                      />
                      {/* Inserted beside the focused field by the first keystroke, which must stay typed
                    (tests/e2e/ui-sdk-showcase). */}
                      {clearQuery.present ? (
                        <Pressable className="link" onPress={clearQuery.onPress}>
                          <svg
                            className="link-icon"
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                          >
                            <path d="M6 6l12 12M18 6L6 18" />
                          </svg>
                          <Text>Clear</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <View className="muted small">{unhealthy + ' of ' + SERVICES.length + ' need attention'}</View>
                  </View>
                  {services.length === 0 ? (
                    <View className="empty">
                      <View className="empty-title">{'No service matches “' + query + '”'}</View>
                      <View className="empty-body">Names are lowercase, like checkout-api.</View>
                      <Pressable className="button button-quiet" onPress={clearQuery.onPress}>
                        Show all services
                      </Pressable>
                    </View>
                  ) : (
                    <View className="rows">
                      {services.map((s) => (
                        <Pressable
                          key={s.name}
                          className="row row-button"
                          accessibilityRole="button"
                          accessibilityLabel={'Open ' + s.name}
                          onPress={() => (modal as any).api.show('service', s.name)}
                        >
                          <View className={s.healthy ? 'status' : 'status status-bad'} />
                          <View className="row-main">
                            <View className="row-title">{s.name}</View>
                            <View className="row-sub">{s.region + ' · ' + s.version}</View>
                          </View>
                          <View className={s.healthy ? 'row-meta' : 'row-meta row-meta-bad'}>
                            {s.healthy ? s.latency : s.latency + ' · slow'}
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  )}
                </>
              ) : view === 'deploys' ? (
                <>
                  <View className="panel-head">
                    <View className="muted small">
                      {building ? 'A deploy is in progress' : 'Last deploy 12 min ago'}
                    </View>
                    <Pressable
                      className={building ? 'button button-busy' : 'button button-primary'}
                      disabled={building}
                      onPress={() => (modal as any).api.show('deploy')}
                    >
                      <Text className="button-label">{building ? 'Deploying…' : 'Deploy checkout-api v413'}</Text>
                    </Pressable>
                  </View>
                  <View className="rows">
                    {deploys.map((d) => (
                      <DeployRow
                        key={d.id}
                        deploy={d}
                        open={menuState.key === d.id}
                        expanded={part(rowMenu, 'trigger', { value: d.id }).aria['aria-expanded']}
                        onMenu={() =>
                          menuState.key === d.id ? (rowMenu as any).api.close() : (rowMenu as any).api.open(d.id)
                        }
                        onClose={part(rowMenu, 'scrim').onPress}
                        onView={() => {
                          (rowMenu as any).api.close();
                          (modal as any).api.show('service', d.service);
                        }}
                        onCopy={() => {
                          (rowMenu as any).api.close();
                          notify({ title: 'Deploy id copied', body: d.id + '-' + d.service });
                        }}
                        onRollback={() => {
                          if (d.status !== 'live') return;
                          (rowMenu as any).api.close();
                          (modal as any).api.show('rollback', d.id);
                        }}
                      />
                    ))}
                  </View>
                </>
              ) : (
                <View className="rows">
                  {TEAM.map((t) => (
                    <View key={t.name} className="row">
                      <View className="avatar">{t.initials}</View>
                      <View className="row-main">
                        <View className="row-title">{t.name}</View>
                        <View className="row-sub">{t.role}</View>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>

          <View className="card settings">
            <View className="card-head">
              <View className="card-titles">
                <View className="card-title">Alerts</View>
                <View className="card-sub">Where Relay reaches the team</View>
              </View>
            </View>
            <View className="rows">
              {alerts.map((a) => (
                <View key={a.key} className="row">
                  <View className="row-main">
                    <View className="row-title">{a.label}</View>
                    <View className="row-sub">{a.note}</View>
                  </View>
                  <Pressable
                    className={a.on ? 'switch switch-on' : 'switch'}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: a.on }}
                    accessibilityLabel={a.label}
                    onPress={a.onPress}
                  >
                    <View className={a.on ? 'thumb thumb-on' : 'thumb'} />
                  </Pressable>
                </View>
              ))}
            </View>
            <View className="divider" />
            <View className="card-head">
              <View className="card-titles">
                <View className="card-title">Release checklist</View>
                <View className="card-sub">{doneCount + ' of ' + checks.length + ' done'}</View>
              </View>
            </View>
            <View className="rows">
              {checks.map((c) => (
                <Pressable
                  key={c.key}
                  className="row row-button"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: c.done }}
                  onPress={c.onPress}
                >
                  <View className={c.done ? 'box box-on' : 'box'}>
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </View>
                  <View className="row-main">
                    <View className={c.done ? 'row-title row-title-done' : 'row-title'}>{c.label}</View>
                    <View className="row-sub">{c.note}</View>
                  </View>
                </Pressable>
              ))}
            </View>
            {shipped ? (
              <View className="note">
                <View className="note-title">Release 2026.11.28 is out</View>
                <View className="note-body">Rolling to every region over the next 20 minutes.</View>
              </View>
            ) : (
              <Pressable
                className={ready ? 'button button-primary button-wide' : 'button button-wide'}
                disabled={!ready}
                onPress={() => setShipped(true)}
              >
                <Text className="button-label">
                  {ready ? 'Ship release 2026.11.28' : 'Finish the checklist to ship'}
                </Text>
              </Pressable>
            )}
          </View>
          <View className="card incidents">
            <View className="card-head">
              <View className="card-titles">
                <View className="card-title">Incidents</View>
                <View className="card-sub">1 open · 2 resolved this week</View>
              </View>
            </View>
            <View className="rows">
              {incidentItems.map((inc) => (
                <IncidentItem key={inc.key} incident={inc} />
              ))}
            </View>
          </View>

          <View className="card logs">
            <View className="card-head">
              <View className="card-titles">
                <View className="card-title">Logs</View>
                <View className="card-sub">
                  {loadingLogs
                    ? 'Loading page ' + logPage + '…'
                    : logs.length + (logs.length === 1 ? ' event today' : ' events today')}
                </View>
              </View>
              <Picker
                accessibilityLabel="Level"
                selectedValue={levelValue}
                onValueChange={(v) => {
                  (level as any).api.select(v);
                  (logPager as any).api.setPages(
                    Math.ceil(LOGS.filter((l) => v === 'all' || l.level === v).length / LOG_PAGE),
                  );
                }}
              >
                <Picker.Item value="all" label="All levels" />
                <Picker.Item value="info" label="Info" />
                <Picker.Item value="warn" label="Warnings" />
                <Picker.Item value="error" label="Errors" />
              </Picker>
            </View>
            <View
              className="table"
              accessibilityRole="table"
              accessibilityLabel="Logs"
              accessibilityState={{ busy: loadingLogs }}
            >
              <View className="tr th" accessibilityRole="row">
                <View className="td" accessibilityRole="columnheader">
                  Time
                </View>
                <View className="td td-svc" accessibilityRole="columnheader">
                  Service
                </View>
                <View className="td" accessibilityRole="columnheader">
                  Message
                </View>
              </View>
              {logRows.map((l) => (
                <View key={l.key} className="tr" accessibilityRole="row">
                  <View className="td td-time" accessibilityRole="cell">
                    <Text className={loadingLogs ? 'skeleton skeleton-short' : 'cell-text'}>
                      {loadingLogs ? '' : l.time}
                    </Text>
                  </View>
                  <View className="td td-svc" accessibilityRole="cell">
                    <Text className={loadingLogs ? 'skeleton' : 'cell-text'}>{loadingLogs ? '' : l.service}</Text>
                  </View>
                  <View className="td" accessibilityRole="cell">
                    <Text
                      className={
                        loadingLogs
                          ? 'skeleton skeleton-long'
                          : l.level === 'error'
                            ? 'cell-text cell-bad'
                            : l.level === 'warn'
                              ? 'cell-text cell-warn'
                              : 'cell-text'
                      }
                    >
                      {loadingLogs ? '' : l.message}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
            <View accessibilityRole="navigation" className="pager" accessibilityLabel="pagination">
              <Pressable className="pager-item" disabled={logPage <= 1} onPress={loadAfter(prevPage.onPress)}>
                Previous
              </Pressable>
              {Array.from({ length: logPages }, (_, i) => i + 1).map((n) => (
                <Pressable
                  key={n}
                  className={n === logPage ? 'pager-item pager-on' : 'pager-item'}
                  aria-current={pageOf(n).aria['aria-current']}
                  onPress={loadAfter(pageOf(n).onPress)}
                >
                  {String(n)}
                </Pressable>
              ))}
              <Pressable className="pager-item" disabled={logPage >= logPages} onPress={loadAfter(nextPage.onPress)}>
                Next
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </KeyboardAwareScrollView>
  );

  return (
    <View className="root system-font" onKeyDown={onKey}>
      {dashboard}
      <Overlays
        shown={shown}
        modal={modal}
        strategyItems={strategyItems}
        strategyValue={strategyValue}
        canaryState={canaryState}
        canary={canary}
        canaryAria={canaryAria}
        dismiss={dismiss}
        deployNext={deployNext}
        notify={notify}
        rollbackDeploy={rollbackDeploy}
        setDeploys={setDeploys}
        sheetService={sheetService}
        paletteQuery={paletteQuery}
        onPalette={onPalette}
        commands={commands}
        toasts={toasts}
        region={region}
      />
    </View>
  );
}
