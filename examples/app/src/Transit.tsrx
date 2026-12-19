import { Pressable, Text, View } from '@bake-native/octane';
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
    <View accessibilityRole="main" class="demo">
      <View class="demo-head">
        <View class="demo-heading">
          <Text accessibilityRole="heading" class="demo-title">Tidewater Line</Text>
          <Text class="demo-sub">Bayfront to Northgate, 8 stations. Simulated timetable.</Text>
        </View>
        <View class="clock-box">
          <Text class="clock">{hhmmss(clock) as string}</Text>
          <Pressable
            class={fast ? 'chip chip-on' : 'chip'}
            aria-pressed={fast ? 'true' : 'false'}
            onPress={() => setFast(!fast)}
          >
            {fast ? 'Fast: 1 min = 1 s' : 'Real time'}
          </Pressable>
        </View>
      </View>

      <View class="controls">
        <View class="segmented control-group">
          @for (const d of DIRECTIONS; key d.id) {
            <Pressable class={d.id === dir ? 'segment segment-on' : 'segment'} onPress={() => setDir(d.id)}>
              {d.label as string}
            </Pressable>
          }
        </View>
        <View class="segmented control-group">
          @for (const d of DAYS; key d.id) {
            <Pressable class={d.id === day ? 'segment segment-on' : 'segment'} onPress={() => setDay(d.id)}>
              {d.label as string}
            </Pressable>
          }
        </View>
      </View>

      <View class="section">
        <Text class="eyebrow">Departing from</Text>
        <View class="stations">
          @for (const s of STATIONS; key s.id) {
            <Pressable
              class={s.id === STATIONS[station].id ? 'station station-on' : 'station'}
              onPress={() => setStation(STATIONS.indexOf(s))}
            >
              {s.name as string}
            </Pressable>
          }
        </View>
      </View>

      @if (atTerminal) {
        <View class="card empty">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <rect x="5" y="3" width="14" height="14" rx="3" />
            <line x1="5" y1="11" x2="19" y2="11" />
            <line x1="8" y1="21" x2="10" y2="17" />
            <line x1="16" y1="21" x2="14" y2="17" />
          </svg>
          <Text class="empty-title">{stationName + ' is the end of the line'}</Text>
          <Text class="empty-body">
            {direction.label + ' trains finish here. Trains leaving ' + stationName + ' run the other way.'}
          </Text>
          <Pressable class="btn" onPress={() => setDir(dir === 'north' ? 'south' : 'north')}>
            {'Show ' + (dir === 'north' ? 'southbound' : 'northbound') + ' departures'}
          </Pressable>
        </View>
      } @else if (next) {
        <View class="card hero">
          <View class="hero-top">
            <Text class="eyebrow">{'Next train from ' + stationName}</Text>
            @if (boarding) {
              <Text class="badge badge-accent">Boarding</Text>
            } @else {
              <Text class={next.express ? 'badge badge-solid' : 'badge'}>{next.express ? 'Express' : 'Local'}</Text>
            }
          </View>
          <View class="transit-count">
            <Text class="count-num">{countdown as string}</Text>
            <Text class="count-unit">{boarding ? 'sec' : 'min'}</Text>
          </View>
          <Text class="hero-train">{'Train ' + next.number + ' to ' + direction.terminal}</Text>
          <View class="facts">
            <View class="fact">
              <Text class="eyebrow">Departs</Text>
              <Text class="fact-value">{hhmm(next.minute) as string}</Text>
            </View>
            <View class="fact">
              <Text class="eyebrow">Arrives</Text>
              <Text class="fact-value">{hhmm(next.minute + next.ride) as string}</Text>
            </View>
            <View class="fact">
              <Text class="eyebrow">Ride</Text>
              <Text class="fact-value">{next.ride + ' min'}</Text>
            </View>
          </View>
        </View>
      } @else {
        <View class="card empty">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15 14" />
          </svg>
          <Text class="empty-title">{'No more ' + direction.label.toLowerCase() + ' trains today'}</Text>
          <Text class="empty-body">
            {'The first train tomorrow leaves ' + stationName + ' at ' + hhmm(all[0].minute) + '.'}
          </Text>
        </View>
      }

      @if (shown.length > 0) {
        <View class="section">
          <View class="section-head">
            <Text class="eyebrow">Departures</Text>
            <Text class="eyebrow">{'To ' + direction.terminal}</Text>
          </View>
          <View accessibilityRole="list" class="card transit-list">
            @for (const d of shown; key d.id) {
              <View accessibilityRole="listitem"
                class={
                  'dep' +
                  (d.id === shown[0].id ? ' dep-first' : '') +
                  (d.minute * 60 <= clock ? ' dep-gone' : '') +
                  (next && d.id === next.id ? ' dep-next' : '')
                }
              >
                <Text class={next && d.id === next.id ? 'dep-time dep-time-next' : 'dep-time'}>{hhmm(d.minute) as string}</Text>
                <Text class="dep-train">
                  {'Train ' + d.number}
                </Text>
                <View class="dep-badge">
                  <Text class={d.express ? 'badge badge-solid' : 'badge'}>{d.express ? 'Express' : 'Local'}</Text>
                </View>
                <Text class="dep-ride">{d.ride + ' min'}</Text>
              </View>
            }
          </View>
        </View>
      }
    </View>
  </>
}
