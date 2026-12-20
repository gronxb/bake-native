// Deterministic market data (no network): 5,000 coins with a 48-point price series each.
const SYL = [
  'vol',
  'ta',
  'ris',
  'neo',
  'lu',
  'mar',
  'kin',
  'zo',
  'fe',
  'ra',
  'quan',
  'ti',
  'sol',
  've',
  'xa',
  'or',
  'bi',
  'nu',
];
let seed = 49975;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

// HSL(hue, 60%, 45%) expressed in sRGB for both renderers.
function iconColor(hue) {
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (0.45 - 0.27 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return 'rgb(' + channel(0) + ',' + channel(8) + ',' + channel(4) + ')';
}

export function makeCoins(n = 5000) {
  const used = new Set();
  const coins = [];
  for (let i = 0; i < n; i++) {
    const parts = 2 + Math.floor(rnd() * 2);
    let name = '';
    for (let k = 0; k < parts; k++) name += SYL[Math.floor(rnd() * SYL.length)];
    name = name[0].toUpperCase() + name.slice(1);
    const base = (name.slice(0, 1) + name.slice(2, 5))
      .toUpperCase()
      .replace(/[^A-Z]/g, 'X')
      .slice(0, 4);
    let ticker = base;
    // Unique: a counted suffix always terminates (5,000 coins exhaust random letters).
    for (let n = 0; used.has(ticker); n++) ticker = base.slice(0, 2) + n.toString(36).toUpperCase().padStart(2, '0');
    used.add(ticker);
    const price = Math.exp(Math.log(0.0001) + rnd() * (Math.log(60000) - Math.log(0.0001)));
    const change = rnd() * 36 - 18;
    const series = [];
    let p = price / (1 + change / 100);
    for (let k = 0; k < 48; k++) {
      const t = k / 47;
      series.push(p * (1 - t) + price * t + (rnd() - 0.5) * price * 0.03);
    }
    series[47] = price;
    const hue = Math.floor(rnd() * 360);
    coins.push({ id: i, name, ticker, price, change, series, hue, color: iconColor(hue), tick: 0, up: true });
  }
  return coins;
}

/** Tick k updates 40 coins in place (as the crypto-list benchmark spec does). */
export function tick(coins, k) {
  const n = coins.length;
  for (let j = 0; j < 40; j++) {
    const c = coins[(k * 7919 + j * 104729) % n];
    const d = (((k * 31 + j * 17) % 201) - 100) / 10000;
    c.price *= 1 + d;
    c.change += d * 100;
    c.series = c.series.slice(1);
    c.series.push(c.price);
    c.tick = k;
    c.up = d >= 0;
  }
}

export function formatPrice(p) {
  if (p >= 1) {
    // Grouping by hand: Hermes may be built without Intl.
    const [int, frac] = p.toFixed(2).split('.');
    return '$' + int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + frac;
  }
  return '$' + p.toPrecision(4);
}

export function formatChange(c) {
  return (c >= 0 ? '+' : '') + c.toFixed(2) + '%';
}

/** Polyline points for a 96×32 box (min at the bottom, max at the top), and the last point. */
export function chart(series, w = 96, h = 32) {
  let min = Infinity,
    max = -Infinity;
  for (const v of series) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  let pts = '';
  let last = [w, h / 2];
  for (let i = 0; i < series.length; i++) {
    const x = (w * i) / (series.length - 1);
    const y = max === min ? h / 2 : h - (h * (series[i] - min)) / span;
    pts += (i ? ' ' : '') + x.toFixed(1) + ',' + y.toFixed(1);
    last = [x, y];
  }
  return { pts, last };
}
