import { useState, useEffect } from 'octane';

// Tidewater Line: a fictional commuter rail line with an invented timetable.
// Minutes from the southern terminal for each station; express trains skip some stops.
const STATIONS = [
  { id: 'bayfront', name: 'Bayfront', local: 0, express: 0 },
  { id: 'mill', name: 'Mill Street', local: 4, express: -1 },
  { id: 'cedar', name: 'Cedar Park', local: 9, express: -1 },
  { id: 'quarry', name: 'Old Quarry', local: 13, express: 10 },
  { id: 'linden', name: 'Linden Ave', local: 18, express: -1 },
  { id: 'riverside', name: 'Riverside', local: 22, express: 17 },
  { id: 'fairhaven', name: 'Fairhaven', local: 27, express: -1 },
  { id: 'northgate', name: 'Northgate', local: 32, express: 25 },
];
const LOCAL_RUN = 32;
const EXPRESS_RUN = 25;
const DIRECTIONS = [
  { id: 'north', label: 'Northbound', terminal: 'Northgate' },
  { id: 'south', label: 'Southbound', terminal: 'Bayfront' },
];
const DAYS = [
  { id: 'weekday', label: 'Weekday' },
  { id: 'weekend', label: 'Weekend' },
];

// The simulated clock starts at a fixed time so the first frame is the same at build
// time and at launch; an interval advances it after mount.
const START_CLOCK = 7 * 3600 + 38 * 60;
const DAY_SECONDS = 24 * 3600;
const LIST_SIZE = 6;

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}
function hhmm(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
}
function hhmmss(seconds) {
  return hhmm(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
}

// Trips leave each terminal at the same minutes; numbers are odd northbound, even southbound.
function trips(day, dir) {
  const out = [];
  const parity = dir === 'north' ? 1 : 2;
  if (day === 'weekday') {
    let n = 0;
    for (let t = 330; t <= 1380; t += 30) {
      out.push({ origin: t, express: false, number: 100 + 2 * n + parity });
      n++;
    }
    let e = 0;
    for (const [from, to] of [[405, 555], [975, 1125]]) {
      for (let t = from; t <= to; t += 30) {
        out.push({ origin: t, express: true, number: 300 + 2 * e + parity });
        e++;
      }
    }
  } else {
    let n = 0;
    for (let t = 420; t <= 1340; t += 40) {
      out.push({ origin: t, express: false, number: 400 + 2 * n + parity });
      n++;
    }
  }
  return out.sort((a, b) => a.origin - b.origin);
}

// Departures from one station, with the remaining ride time to the terminal.
function departures(stationIndex, day, dir) {
  const st = STATIONS[stationIndex];
  const out = [];
  for (const trip of trips(day, dir)) {
    const run = trip.express ? EXPRESS_RUN : LOCAL_RUN;
    const fromSouth = trip.express ? st.express : st.local;
    if (fromSouth < 0) continue;
    const offset = dir === 'north' ? fromSouth : run - fromSouth;
    const ride = run - offset;
    if (ride === 0) continue;
    out.push({
      id: trip.number,
      number: trip.number,
      express: trip.express,
      minute: trip.origin + offset,
      ride,
    });
  }
  return out;
}

export function Transit() @{
  const [clock, setClock] = useState(START_CLOCK);
  const [fast, setFast, getFast] = useState(false);
  const [dir, setDir] = useState('north');
  const [day, setDay] = useState('weekday');
  const [station, setStation] = useState(3);

  useEffect(() => {
    const id = setInterval(() => {
      setClock((c) => (c + (getFast() ? 60 : 1)) % DAY_SECONDS);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const direction = dir === 'north' ? DIRECTIONS[0] : DIRECTIONS[1];
  const stationName = STATIONS[station].name;
  const all = departures(station, day, dir);
  const nextIndex = all.findIndex((d) => d.minute * 60 > clock);
  const next = nextIndex >= 0 ? all[nextIndex] : null;
  const firstShown = nextIndex > 0 ? nextIndex - 1 : nextIndex;
  const shown = nextIndex >= 0 ? all.slice(firstShown, firstShown + LIST_SIZE + (nextIndex > 0 ? 1 : 0)) : [];
  const left = next ? next.minute * 60 - clock : 0;
  const boarding = left < 60;
  const countdown = boarding ? String(left) : Math.floor(left / 60) + ':' + pad(left % 60);
  const atTerminal = all.length === 0;

  <>
    <style>
      .clock-box {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: var(--space-1);
      }
      .clock {
        width: 6rem;
        margin: 0;
        font-size: var(--text-lg);
        font-weight: 600;
        line-height: 28px;
        text-align: right;
      }
      .controls,
      .stations {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        gap: var(--space-1);
      }
      .control-group {
        flex: 1 1 14rem;
      }
      @supports not (-bake-native: true) {
        .controls {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
        }
        .stations {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(6.5rem, 1fr));
        }
        .station {
          display: block;
          width: 100%;
          cursor: pointer;
        }
        .list {
          list-style: none;
        }
      }
      .station {
        flex: 1 1 6.5rem;
        padding: 6px var(--space-1);
        border: 1px solid var(--border);
        border-radius: var(--radius-md);
        background-color: transparent;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        font-weight: 500;
        line-height: 20px;
        text-align: center;
      }
      .station-on {
        border-color: var(--accent);
        background-color: var(--accent-soft);
        color: var(--accent-text);
      }
      .hero {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        padding: var(--space-3);
      }
      .hero-top {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
      }
      .count {
        display: flex;
        flex-direction: row;
        align-items: flex-end;
        gap: 6px;
      }
      .count-num {
        margin: 0;
        font-size: var(--text-hero);
        font-weight: 700;
        line-height: 56px;
        letter-spacing: -0.03em;
      }
      .count-unit {
        margin: 0;
        padding-bottom: 4px;
        color: var(--text-secondary);
        font-size: var(--text-xl);
        font-weight: 600;
        line-height: 28px;
      }
      .hero-train {
        margin: 0;
        font-size: var(--text-md);
        font-weight: 600;
        line-height: 24px;
      }
      .facts {
        display: flex;
        flex-direction: row;
        gap: var(--space-2);
        padding-top: var(--space-2);
        border-top: 1px solid var(--border);
      }
      .fact {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .fact-value {
        margin: 0;
        font-size: var(--text-md);
        font-weight: 600;
        line-height: 24px;
      }
      .list {
        overflow: hidden;
        margin: 0;
        padding: 0;
      }
      .dep {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--space-1);
        padding: 12px var(--space-2) 12px 13px;
        border-left: 3px solid transparent;
        border-top: 1px solid var(--border);
      }
      .dep-first {
        border-top-color: transparent;
      }
      .dep-next {
        border-left-color: var(--accent);
        background-color: var(--accent-soft);
      }
      .dep-gone {
        opacity: 0.45;
      }
      .dep-time {
        flex: 0 0 4rem;
        margin: 0;
        font-size: var(--text-md);
        font-weight: 600;
        line-height: 24px;
      }
      .dep-time-next {
        color: var(--accent-text);
      }
      .dep-train {
        flex: 1;
        min-width: 0;
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
      }
      .dep-badge {
        flex: 0 0 4.5rem;
        flex-direction: row;
        display: flex;
      }
      .dep-ride {
        flex: 0 0 4rem;
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
        text-align: right;
      }
    </style>
    <main class="demo">
      <div class="demo-head">
        <div class="demo-heading">
          <h2 class="demo-title">Tidewater Line</h2>
          <p class="demo-sub">Bayfront to Northgate, 8 stations. Simulated timetable.</p>
        </div>
        <div class="clock-box">
          <p class="clock">{hhmmss(clock) as string}</p>
          <button
            class={fast ? 'chip chip-on' : 'chip'}
            aria-pressed={fast ? 'true' : 'false'}
            onClick={() => setFast(!fast)}
          >
            {fast ? 'Fast: 1 min = 1 s' : 'Real time'}
          </button>
        </div>
      </div>

      <div class="controls">
        <div class="segmented control-group">
          @for (const d of DIRECTIONS; key d.id) {
            <button class={d.id === dir ? 'segment segment-on' : 'segment'} onClick={() => setDir(d.id)}>
              {d.label as string}
            </button>
          }
        </div>
        <div class="segmented control-group">
          @for (const d of DAYS; key d.id) {
            <button class={d.id === day ? 'segment segment-on' : 'segment'} onClick={() => setDay(d.id)}>
              {d.label as string}
            </button>
          }
        </div>
      </div>

      <section class="section">
        <p class="eyebrow">Departing from</p>
        <div class="stations">
          @for (const s of STATIONS; key s.id) {
            <button
              class={s.id === STATIONS[station].id ? 'station station-on' : 'station'}
              onClick={() => setStation(STATIONS.indexOf(s))}
            >
              {s.name as string}
            </button>
          }
        </div>
      </section>

      @if (atTerminal) {
        <div class="card empty">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <rect x="5" y="3" width="14" height="14" rx="3" />
            <line x1="5" y1="11" x2="19" y2="11" />
            <line x1="8" y1="21" x2="10" y2="17" />
            <line x1="16" y1="21" x2="14" y2="17" />
          </svg>
          <p class="empty-title">{stationName + ' is the end of the line'}</p>
          <p class="empty-body">
            {direction.label + ' trains finish here. Trains leaving ' + stationName + ' run the other way.'}
          </p>
          <button class="btn" onClick={() => setDir(dir === 'north' ? 'south' : 'north')}>
            {'Show ' + (dir === 'north' ? 'southbound' : 'northbound') + ' departures'}
          </button>
        </div>
      } @else if (next) {
        <div class="card hero">
          <div class="hero-top">
            <p class="eyebrow">{'Next train from ' + stationName}</p>
            @if (boarding) {
              <span class="badge badge-accent">Boarding</span>
            } @else {
              <span class={next.express ? 'badge badge-solid' : 'badge'}>{next.express ? 'Express' : 'Local'}</span>
            }
          </div>
          <div class="count">
            <p class="count-num">{countdown as string}</p>
            <p class="count-unit">{boarding ? 'sec' : 'min'}</p>
          </div>
          <p class="hero-train">{'Train ' + next.number + ' to ' + direction.terminal}</p>
          <div class="facts">
            <div class="fact">
              <p class="eyebrow">Departs</p>
              <p class="fact-value">{hhmm(next.minute) as string}</p>
            </div>
            <div class="fact">
              <p class="eyebrow">Arrives</p>
              <p class="fact-value">{hhmm(next.minute + next.ride) as string}</p>
            </div>
            <div class="fact">
              <p class="eyebrow">Ride</p>
              <p class="fact-value">{next.ride + ' min'}</p>
            </div>
          </div>
        </div>
      } @else {
        <div class="card empty">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15 14" />
          </svg>
          <p class="empty-title">{'No more ' + direction.label.toLowerCase() + ' trains today'}</p>
          <p class="empty-body">
            {'The first train tomorrow leaves ' + stationName + ' at ' + hhmm(all[0].minute) + '.'}
          </p>
        </div>
      }

      @if (shown.length > 0) {
        <section class="section">
          <div class="section-head">
            <p class="eyebrow">Departures</p>
            <p class="eyebrow">{'To ' + direction.terminal}</p>
          </div>
          <ul class="card list">
            @for (const d of shown; key d.id) {
              <li
                class={
                  'dep' +
                  (d.id === shown[0].id ? ' dep-first' : '') +
                  (d.minute * 60 <= clock ? ' dep-gone' : '') +
                  (next && d.id === next.id ? ' dep-next' : '')
                }
              >
                <p class={next && d.id === next.id ? 'dep-time dep-time-next' : 'dep-time'}>{hhmm(d.minute) as string}</p>
                <p class="dep-train">
                  {'Train ' + d.number}
                </p>
                <div class="dep-badge">
                  <span class={d.express ? 'badge badge-solid' : 'badge'}>{d.express ? 'Express' : 'Local'}</span>
                </div>
                <p class="dep-ride">{d.ride + ' min'}</p>
              </li>
            }
          </ul>
        </section>
      }
    </main>
  </>
}
