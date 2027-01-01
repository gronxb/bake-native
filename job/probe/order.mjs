// order.mjs: CSS 2.2 Appendix E over given boxes. It knows nothing of the engine. judge() gives the top box at the 72 points.
// style of a node: [stacking context by opacity/transform/filter/isolation, contains absolute and fixed, z-index, position, clips x, clips y, flex container, pointer-events none]
export function order(nodes, st) {
  const kids = new Map([[-1, []]]), pre = []; nodes.forEach((_, i) => kids.set(i, [])); nodes.forEach((n, i) => kids.get(n.p).push(i)); let c = 0; const num = i => { if (i >= 0) pre[i] = c++; kids.get(i).forEach(num); }; num(-1);
  const inFlex = i => nodes[i].p >= 0 && !!st[nodes[i].p][6], z = i => st[i][3] || inFlex(i) ? st[i][2] : null;   // z-index counts only here
  const ctx = i => i < 0 || !!st[i][0] || z(i) !== null, up = i => ctx(i) || st[i][3] > 0;
  // The boxes of the normal flow in i, back to front. Flex items are painted like inline blocks: after the blocks. Positioned boxes and contexts go to `out`.
  const flow = (i, out) => { const list = i < 0 ? [] : [i], late = []; const walk = k => { for (const m of kids.get(k)) if (up(m)) out.push(m); else if (inFlex(m)) late.push(...flow(m, out)); else { list.push(m); walk(m); } }; walk(i); return [...list, ...late]; };
  const context = i => { const out = [], body = flow(i, out), segs = []; while (out.length) { const k = out.shift(); segs.push([z(k) ?? 0, pre[k], ctx(k) ? context(k) : flow(k, out)]); }
    segs.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const own = i < 0 ? 0 : 1, part = f => segs.filter(s => f(s[0])).flatMap(s => s[2]); return [...body.slice(0, own), ...part(v => v < 0), ...body.slice(own), ...part(v => v >= 0)]; };
  return context(-1);
}
export function judge(nodes, st, rects) {
  const list = order(nodes, st), h = [], s = [];
  const shownAt = (i, x, y) => { let abs = st[i][3] === 2; for (let a = nodes[i].p; a >= 0; a = nodes[a].p) { if (abs && !st[a][3] && !st[a][1]) continue; abs = st[a][3] === 2; const r = rects[a];
    if ((st[a][4] && !(x >= r[0] && x < r[0] + r[2])) || (st[a][5] && !(y >= r[1] && y < r[1] + r[3]))) return false; } return true; };
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) { const X = x * 25 + 12.5, Y = y * 22 + 10.5; let a = -1, b = -1;
    for (const i of list) { const r = rects[i]; if (X >= r[0] && X < r[0] + r[2] && Y >= r[1] && Y < r[1] + r[3] && shownAt(i, X, Y)) { if (!st[i][7]) a = i; if (nodes[i].b) b = i; } } h.push(a); s.push(b); }
  return { h, s };
}
