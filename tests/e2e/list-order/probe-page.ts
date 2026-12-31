// What probe.ts runs in the page: it fills the rows, records events, and says what a row lost.
const page = window as any;
/** The order on the screen. */
page.screen = Array.from({ length: 12 }, (_, i) => i);
const log: string[] = [];
const removed = new Set<string>();
let before = new Map<string, State>();

interface State {
  time?: number;
  at: number;
  animation?: Animation;
  animationTime?: number;
}

const rowOf = (target: any): string => target?.closest?.('.row')?.dataset.row ?? target?.id ?? '';
const list = () => document.getElementById('list')!;
const rows = () => [...list().querySelectorAll<HTMLElement>(':scope > .row')];

for (const type of ['blur', 'focus', 'change', 'click', 'compositionstart', 'compositionend', 'input']) {
  document.addEventListener(type, (e) => log.push(`${type} ${rowOf(e.target)}`), true);
}
/** The renderer's own onFocus and onBlur. */
page.app = (type: string, row: number) => log.push(`app:${type} ${row}`);
page.takeLog = () => log.splice(0);

/** Builds the content of a row once. The renderers only own the row, its field and this box. */
page.fill = (box: HTMLElement, row: number) => {
  if (box.childNodes.length || !page.rich) return;
  const video = document.createElement('video');
  Object.assign(video, { muted: true, loop: true, playsInline: true, tabIndex: -1 });
  if (page.clip) video.src = page.clip;
  else video.srcObject = page.stream;
  for (const type of ['pause', 'emptied', 'error'])
    video.addEventListener(type, () => log.push(`video:${type} ${row}`));
  const frame = document.createElement('iframe');
  frame.tabIndex = -1;
  frame.srcdoc = '<p>frame</p>';
  const spin = document.createElement('div');
  spin.className = 'spin';
  const scroller = document.createElement('div');
  scroller.className = 'scroller';
  scroller.tabIndex = -1;
  scroller.innerHTML = '<div></div>';
  const text = document.createElement('p');
  text.textContent = `Text of row ${row}`;
  box.append(video, frame, spin, scroller, text);
};

/** Without a decoder for the clip the video plays a canvas. */
page.prepare = (rich: boolean, clip: string) => {
  page.rich = rich;
  if (!rich) return 'none';
  if (document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"')) {
    page.clip = clip;
    return 'file';
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const paint = canvas.getContext('2d')!;
  let n = 0;
  setInterval(() => {
    paint.fillStyle = `rgb(${n++ % 255},0,0)`;
    paint.fillRect(0, 0, 32, 32);
  }, 30);
  page.stream = canvas.captureStream(30);
  return 'canvas';
};

/** Every row plays, runs, is scrolled and has a marked frame. Returns whether the videos play. */
page.start = async () => {
  const videos = [...document.querySelectorAll('video')];
  const playing = await Promise.all(
    videos.map((video) =>
      video.play().then(
        () => true,
        () => false,
      ),
    ),
  );
  // A browser that cannot play it says nothing about videos.
  const plays = playing.every(Boolean);
  if (!plays) for (const video of videos) video.remove();
  for (const frame of document.querySelectorAll('iframe')) (frame.contentWindow as any).mark = true;
  for (const scroller of document.querySelectorAll('.scroller')) scroller.scrollLeft = 120;
  return plays;
};

page.watch = () => {
  removed.clear();
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.removedNodes) removed.add(rowOf(node));
  }).observe(list(), { childList: true });
  before = new Map(
    rows().map((row) => {
      const animation = row.querySelector('.spin')?.getAnimations()[0];
      const time = row.querySelector('video')?.currentTime;
      return [
        row.dataset.row!,
        { time, at: performance.now(), animation, animationTime: Number(animation?.currentTime) },
      ];
    }),
  );
  log.length = 0;
};

/** What each row lost since `watch`. */
page.lost = () => {
  const events = new Set(log);
  const lost: Record<string, string[]> = {};
  for (const row of rows()) {
    const id = row.dataset.row!;
    const was = before.get(id)!;
    const out: string[] = [];
    const passed = performance.now() - was.at;
    const video = row.querySelector('video');
    if (video) {
      if (video.paused) out.push('video stopped');
      else if (events.has(`video:emptied ${id}`)) out.push('video loaded again');
      else if (events.has(`video:pause ${id}`)) out.push('video paused and went on');
      else {
        const length = Number.isFinite(video.duration) ? video.duration : Infinity;
        const want = was.time! + passed / 1000;
        const off = Math.abs(video.currentTime - (length === Infinity ? want : want % length));
        if (Math.min(off, length - off) > 0.3) out.push(`video ${off.toFixed(2)} s off`);
      }
    }
    const frame = row.querySelector('iframe');
    if (frame && !(frame.contentWindow as any)?.mark) out.push('iframe');
    const spin = row.querySelector('.spin');
    if (spin) {
      const now = spin.getAnimations()[0];
      const drift = Math.abs(Number(now?.currentTime) - was.animationTime! - passed);
      if (now !== was.animation || !(drift < 100)) out.push('animation');
    }
    const scroller = row.querySelector('.scroller');
    if (scroller && scroller.scrollLeft !== 120) out.push('scroll position');
    if (out.length) lost[id] = out;
  }
  return { moved: [...removed].sort((a, b) => Number(a) - Number(b)), lost };
};

/** Selects from the text of one row to the text of another. */
page.select = (from: string, to: string) => {
  const text = (id: string) =>
    rows()
      .find((row) => row.dataset.row === id)!
      .querySelector('p')!.firstChild!;
  const selection = getSelection()!;
  selection.removeAllRanges();
  const range = document.createRange();
  range.setStart(text(from), 0);
  range.setEnd(text(to), 6);
  selection.addRange(range);
  return selection.toString();
};
page.selected = () => getSelection()!.toString();

page.order = () => rows().map((row) => Number(row.dataset.row));
page.sorted = () => page.order().every((row: number, i: number, all: number[]) => !i || all[i - 1]! < row);

/** Reorders on the Tab keydown, before every other listener. The last listener notes whether the
 * renderer has already changed the document, so whether the browser's own Tab will see it. */
page.reorderOnTab = (order: number[]) => {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab') return;
      log.push(`keydown${e.isComposing ? ' (composing)' : ''}`);
      page.reorder(order);
    },
    true,
  );
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') log.push(page.sorted() ? 'in order' : 'NOT IN ORDER YET');
  });
};

export {};
