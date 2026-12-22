import { Text, View } from '@bake-native/octane';
import { useState, useEffect, useRef } from 'octane';
import { Notice } from './Notice.tsrx';
import { BOOT } from './boot.js';
import { useRect } from './use-rect.tsrx';
import { prepareArticle, createOrbs, stepOrbs, frame, hitOrb, HEADLINE_TEXT } from './editorial-model.js';
import { BODY_TEXT } from './editorial-text.js';

// Until the stage is measured and the first animation frame laid the article out, the article is
// plain CSS text (one column, no orbs): it needs no measuring in JS, so it is in the first commit
// and in the snapshot the build bakes, and the screen opens with its text instead of an empty
// stage. The first Pretext frame replaces it.
const STATIC_PARAGRAPHS = BODY_TEXT.split(/\n\s*\n/).slice(0, 4);

// Every frame: move the orbs, cut each 30 px line band around them, and let Pretext fill every
// free slot (layoutNextLine, cursor handed from column to column). Octane then moves the line
// spans. Drag an orb, tap one to pause it. Every frame commits: requestAnimationFrame follows the
// display, and on native it waits until the host took the previous frame.

export function Editorial(props) @{
  const [view, setView] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const stageRef = useRef(null);
  const st = useRef(null);
  if (!st.current) {
    st.current = {
      article: null,
      orbs: null,
      x: 0, y: 0, w: 0, h: 0,
      drag: null,
      last: 0,
      raf: 0,
      alive: true,
      frames: 0,
      layoutTotal: 0,
      layoutMax: 0,
      windowStart: 0,
      commits: 0,
    };
  }

  useEffect(() => {
    const s = st.current;
    s.alive = true;
    try {
      s.article = prepareArticle();
    } catch (e) {
      setError(String(e?.message ?? e));
      return undefined;
    }
    const tick = (now) => {
      if (!s.alive) return;
      s.raf = requestAnimationFrame(tick);
      if (!(s.w > 0 && s.h > 0)) return;
      if (!s.orbs) s.orbs = createOrbs(s.w, s.h);
      const dt = s.last ? Math.min((now - s.last) / 1000, 0.05) : 0;
      s.last = now;
      const narrow = s.w < 760;
      stepOrbs(s.orbs, dt, s.w, s.h, narrow, s.drag ? s.drag.index : -1);
      const t0 = performance.now();
      const f = frame(s.article, s.orbs, s.w, s.h);
      const ms = performance.now() - t0;
      s.frames += 1;
      s.layoutTotal += ms;
      if (ms > s.layoutMax) s.layoutMax = ms;
      if (!s.windowStart) s.windowStart = now;
      if (now - s.windowStart >= 500) {
        const secs = (now - s.windowStart) / 1000;
        setStats({
          fps: s.frames / secs,
          shown: s.commits / secs,
          layout: s.layoutTotal / s.frames,
          layoutMax: s.layoutMax,
          lines: f.body.length + f.headline.lines.length,
          prepare: s.article.prepareMs,
          first: s.firstAt,
        });
        s.frames = 0;
        s.commits = 0;
        s.layoutTotal = 0;
        s.layoutMax = 0;
        s.windowStart = now;
      }
      if (!s.firstAt) s.firstAt = Date.now() - BOOT;
      s.commits += 1;
      setView(f);
    };
    s.raf = requestAnimationFrame(tick);
    return () => {
      s.alive = false;
      cancelAnimationFrame(s.raf);
    };
  }, []);

  const stage = useRect((r) => {
    const s = st.current;
    s.w = r.width;
    s.h = r.height;
  });

  const local = (e) => {
    const s = st.current;
    return { x: e.clientX - s.x, y: e.clientY - s.y };
  };
  const down = (e) => {
    const s = st.current;
    if (!s.orbs) return;
    stageRef.current?.measureInWindow((x, y) => {
      s.x = x;
      s.y = y;
    });
    const p = local(e);
    const index = hitOrb(s.orbs, p.x, p.y, s.w < 760);
    if (index < 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const o = s.orbs[index];
    s.drag = { id: e.pointerId, index, px: p.x, py: p.y, ox: o.x, oy: o.y, moved: false };
  };
  const move = (e) => {
    const s = st.current;
    const d = s?.drag;
    if (!d || d.id !== e.pointerId) return;
    const p = local(e);
    if ((p.x - d.px) ** 2 + (p.y - d.py) ** 2 >= 16) d.moved = true;
    s.orbs[d.index].x = d.ox + p.x - d.px;
    s.orbs[d.index].y = d.oy + p.y - d.py;
  };
  const up = (e) => {
    const s = st.current;
    const d = s?.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) s.orbs[d.index].paused = !s.orbs[d.index].paused;
    s.drag = null;
  };

  @if (error) {
    <Notice message={error} />
  } @else {
  <View
    ref={stageRef}
    class="ed-stage"
    onLayout={stage.onLayout}
    onPointerDown={down}
    onPointerMove={move}
    onPointerUp={up}
    onPointerCancel={up}
  >
    @if (!view) {
      <View class="ed-static">
        <Text class="ed-static-headline">{HEADLINE_TEXT}</Text>
        @for (const p of STATIC_PARAGRAPHS; key p) {
          <Text class="ed-static-p">{p}</Text>
        }
      </View>
    }
    @if (view) {
      <>
      @for (const o of view.orbs; key o.color) {
        <View
          class="ed-orb"
          style={{
            left: o.x - o.r + 'px',
            top: o.y - o.r + 'px',
            width: o.r * 2 + 'px',
            height: o.r * 2 + 'px',
            borderRadius: o.r + 'px',
            backgroundColor: 'rgba(' + o.color + ', 0.2)',
            boxShadow: '0 0 60px 15px rgba(' + o.color + ', 0.16)',
            opacity: o.paused ? '0.45' : '1',
          }}
        ></View>
      }
      @for (const l of view.headline.lines; key l.y) {
        <Text
          class="ed-headline"
          style={{
            left: view.headline.x + 'px',
            top: view.headline.y + l.y + 'px',
            fontSize: view.headline.size + 'px',
            lineHeight: view.headline.lineHeight + 'px',
          }}
        >
          {l.text}
        </Text>
      }
      <Text class="ed-dropcap" style={{ left: view.dropCap.x + 'px', top: view.dropCap.y + 'px' }}>{st.current.article ? st.current.article.dropCap : ''}</Text>
      @for (const q of view.quotes; key q.colIdx) {
        <View class="ed-quote" style={{ left: q.x + 'px', top: q.y + 'px', width: q.w + 'px', height: q.h + 'px' }}></View>
      }
      @for (const l of view.quoteLines; key l.k) {
        <Text class="ed-quote-line" style={{ left: l.x + 'px', top: l.y + 'px' }}>{l.text}</Text>
      }
      @for (const l of view.body; key l.k) {
        <Text class="ed-line" style={{ left: l.x + 'px', top: l.y + 'px' }}>{l.text}</Text>
      }
      </>
    }
    @if (stats) {
      <View class="hud">
        <Text class="hud-main">{stats.shown.toFixed(0) + ' updates/s'}</Text>
        <Text class="hud-sub">{'layout ' + stats.layout.toFixed(2) + ' ms · max ' + stats.layoutMax.toFixed(1) + ' · loop ' + stats.fps.toFixed(0) + '/s'}</Text>
        <Text class="hud-sub">{stats.lines + ' lines · prepare ' + stats.prepare.toFixed(0) + ' ms'}</Text>
        <Text class="hud-sub">{'first frame ' + stats.first + ' ms after start'}</Text>
      </View>
    }
    <Text class="ed-hint">Drag an orb · tap to pause</Text>
  </View>
  }
}
