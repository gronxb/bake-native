import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import { STYLE_KEY, UNIT_POINT } from './style-keys.js';

function createSession() {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const apply = (...commands: object[]) => session.applyBatch({ commands }, {}, () => {});
  return { bn, session, apply };
}

test('root <svg style={{ opacity }}> delegates opacity to host view without duplicating it in SVG XML', () => {
  const { bn, session, apply } = createSession();
  apply(
    {
      op: 'create',
      id: 1,
      type: 'svg',
      props: { width: 24, height: 24, viewBox: '0 0 24 24', style: { opacity: 0.5 } },
    },
    { op: 'create', id: 2, type: 'rect', props: { width: 24, height: 24, fill: '#ff0000' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  assert.deepEqual(svgNode.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(
    svgNode.customPayload,
    '<svg width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" fill="#ff0000"/></svg>',
  );
  session.dispose();
});

test('root <svg> omits only opacity from inline style while keeping color, fillOpacity, and CSS custom properties', () => {
  const { bn, session, apply } = createSession();
  apply(
    {
      op: 'create',
      id: 1,
      type: 'svg',
      props: {
        viewBox: '0 0 10 10',
        style: { opacity: 0.5, color: '#00ff00', fillOpacity: 0.8, '--opacity': '0.4' },
      },
    },
    { op: 'create', id: 2, type: 'rect', props: { width: 10, height: 10, fill: 'currentColor' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  assert.deepEqual(svgNode.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(
    svgNode.customPayload,
    '<svg viewBox="0 0 10 10" style="color:#00ff00;fill-opacity:0.8;--opacity:0.4"><rect width="10" height="10" fill="currentColor"/></svg>',
  );
  session.dispose();
});

test('root <svg> omits opacity for string inline style and RN style arrays', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { style: 'opacity: 0.5; color: red' } },
    { op: 'create', id: 2, type: 'svg', props: { style: [{ opacity: 0.4, color: 'blue' }, { color: 'green' }] } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
  );
  const [strSvg, arrSvg] = bn.root().children;
  assert.deepEqual(strSvg.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(strSvg.customPayload, '<svg style="color:red"/>');
  assert.deepEqual(arrSvg.styles.get(STYLE_KEY.opacity), { value: 0.4, unit: UNIT_POINT });
  assert.equal(arrSvg.customPayload, '<svg style="color:green"/>');
  session.dispose();
});

test('root <svg opacity="0.5"> presentation attribute is preserved when inline style does not set opacity', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { opacity: '0.5', viewBox: '0 0 10 10' } },
    { op: 'create', id: 2, type: 'rect', props: { width: 10, height: 10, fill: '#ff0000' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  assert.equal(svgNode.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(
    svgNode.customPayload,
    '<svg opacity="0.5" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>',
  );
  session.dispose();
});

test('root <svg opacity="0.2" style={{ opacity: 0.5 }}> drops presentation opacity because inline style overrides it', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { opacity: '0.2', style: { opacity: 0.5 } } },
    { op: 'create', id: 2, type: 'svg', props: { opacity: '0.2', style: { opacity: 0 } } },
    { op: 'create', id: 3, type: 'svg', props: { opacity: '0.5', style: { opacity: undefined } } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
    { op: 'insert', id: 3, parent: null },
  );
  const [overridden, zero, undef] = bn.root().children;
  assert.deepEqual(overridden.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(overridden.customPayload, '<svg/>');
  assert.deepEqual(zero.styles.get(STYLE_KEY.opacity), { value: 0, unit: UNIT_POINT });
  assert.equal(zero.customPayload, '<svg/>');
  assert.equal(undef.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(undef.customPayload, '<svg opacity="0.5"/>');
  session.dispose();
});

test('child <g> and <rect> elements preserve inline style opacity even when root <svg> also sets style opacity', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { viewBox: '0 0 10 10', style: { opacity: 0.5 } } },
    { op: 'create', id: 2, type: 'g', props: { style: { opacity: 0.6 } } },
    { op: 'create', id: 3, type: 'rect', props: { width: 10, height: 10, fill: '#ff0000', style: { opacity: 0.5 } } },
    { op: 'create', id: 4, type: 'rect', props: { width: 5, height: 5, style: 'opacity: 0.4; fill: blue' } },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'insert', id: 4, parent: 2 },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  assert.deepEqual(svgNode.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(
    svgNode.customPayload,
    '<svg viewBox="0 0 10 10"><g style="opacity:0.6"><rect width="10" height="10" fill="#ff0000" style="opacity:0.5"/><rect width="5" height="5" style="opacity:0.4;fill:blue"/></g></svg>',
  );
  session.dispose();
});

test('nested <svg> keeps inline style opacity inside an outer <svg> and strips it when promoted to root', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { style: { opacity: 0.5 } } },
    { op: 'create', id: 2, type: 'svg', props: { style: { opacity: 0.4 } } },
    { op: 'create', id: 3, type: 'rect', props: { width: 10, height: 10, fill: '#ff0000' } },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const outer = bn.root().children[0];
  assert.deepEqual(outer.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(
    outer.customPayload,
    '<svg><svg style="opacity:0.4"><rect width="10" height="10" fill="#ff0000"/></svg></svg>',
  );

  // Promote inner <svg> back to its own native root view
  apply({ op: 'move', id: 2, parent: null });
  const promoted = bn.root().children[1];
  assert.deepEqual(promoted.styles.get(STYLE_KEY.opacity), { value: 0.4, unit: UNIT_POINT });
  assert.equal(promoted.customPayload, '<svg><rect width="10" height="10" fill="#ff0000"/></svg>');
  session.dispose();
});

test('updating root <svg> opacity keeps SVG XML payload stable across frames', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { viewBox: '0 0 10 10', style: { opacity: 0.5 } } },
    { op: 'create', id: 2, type: 'rect', props: { width: 10, height: 10, fill: '#ff0000' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  const initialXml = svgNode.customPayload;
  apply({ op: 'update', id: 1, props: { viewBox: '0 0 10 10', style: { opacity: 0.8 } } });
  assert.deepEqual(svgNode.styles.get(STYLE_KEY.opacity), { value: 0.8, unit: UNIT_POINT });
  assert.equal(svgNode.customPayload, initialXml);
  session.dispose();
});

test('removing inline style opacity restores root presentation opacity="0.2"', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { opacity: '0.2', style: { opacity: 0.5 } } },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  assert.deepEqual(svgNode.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(svgNode.customPayload, '<svg/>');

  apply({ op: 'update', id: 1, props: { opacity: '0.2', style: {} } });
  assert.equal(svgNode.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(svgNode.customPayload, '<svg opacity="0.2"/>');
  session.dispose();
});

test('uppercase CSS keys, !important, nested style arrays, and CSS comments stay consistent between host and SVG XML', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { opacity: '0.2', style: 'OPACITY: 0.5; COLOR: red' } },
    { op: 'create', id: 2, type: 'svg', props: { opacity: '0.2', style: 'opacity: 0.5 !important; color: red' } },
    { op: 'create', id: 3, type: 'svg', props: { opacity: '0.2', style: [[{ opacity: 0.5 }], [{ color: 'red' }]] } },
    {
      op: 'create',
      id: 4,
      type: 'svg',
      props: { opacity: '0.2', style: "/* don't */ opacity: 0.5; /* a:b */ color: red" },
    },
    { op: 'create', id: 5, type: 'svg', props: { opacity: '0.2', style: 'opacity: 0.5; opacity: ; color: red' } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
    { op: 'insert', id: 3, parent: null },
    { op: 'insert', id: 4, parent: null },
    { op: 'insert', id: 5, parent: null },
  );
  const [upper, important, nestedArr, commented, emptyTrailing] = bn.root().children;
  assert.deepEqual(upper.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(upper.customPayload, '<svg style="color:red"/>');

  assert.equal(important.attrs.get('style'), 'opacity:0.5 !important;');
  assert.equal(important.customPayload, '<svg style="color:red"/>');

  assert.deepEqual(nestedArr.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(nestedArr.customPayload, '<svg style="color:red"/>');

  assert.deepEqual(commented.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(commented.customPayload, '<svg style="color:red"/>');

  assert.deepEqual(emptyTrailing.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(emptyTrailing.customPayload, '<svg style="color:red"/>');
  session.dispose();
});

test('invalid inline opacity and url(...) semicolons do not strip root presentation opacity="0.2"', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { opacity: '0.2', style: { opacity: 'invalid' } } },
    {
      op: 'create',
      id: 2,
      type: 'svg',
      props: { opacity: '0.2', style: 'background: url(data:text/plain;opacity:1)' },
    },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
  );
  const [invalidOp, urlSemi] = bn.root().children;
  assert.equal(invalidOp.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(invalidOp.attrs.get('style'), undefined);
  assert.equal(invalidOp.customPayload, '<svg opacity="0.2" style="opacity:invalid"/>');

  assert.equal(urlSemi.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(urlSemi.customPayload, '<svg opacity="0.2" style="background:url(data:text/plain;opacity:1)"/>');
  session.dispose();
});

test('inline CSS comments in opacity values stay consistent between host and SVG XML for string vs object styles', () => {
  const { bn, session, apply } = createSession();
  apply(
    { op: 'create', id: 1, type: 'svg', props: { opacity: '0.2', style: 'opacity: /* c */ 0.5; color: red' } },
    {
      op: 'create',
      id: 2,
      type: 'svg',
      props: { opacity: '0.2', style: 'opacity: 0.5 !important /* c */; color: red' },
    },
    { op: 'create', id: 3, type: 'svg', props: { opacity: '0.2', style: { opacity: '0.5 /* c */' } } },
    { op: 'create', id: 4, type: 'svg', props: { opacity: '0.2', style: { opacity: '0.5 !important /* c */' } } },
    { op: 'create', id: 5, type: 'svg', props: { opacity: '0.2', style: { opacity: '/* c */ 0.5 !important' } } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
    { op: 'insert', id: 3, parent: null },
    { op: 'insert', id: 4, parent: null },
    { op: 'insert', id: 5, parent: null },
  );
  const [strValComment, strImpComment, objComment, objTrailingComment, objLeadingImpComment] = bn.root().children;
  // CSS string comments outside quotes are stripped for both host and SVG
  assert.deepEqual(strValComment.styles.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(strValComment.customPayload, '<svg style="color:red"/>');
  assert.equal(strImpComment.attrs.get('style'), 'opacity:0.5 !important;');
  assert.equal(strImpComment.customPayload, '<svg style="color:red"/>');

  // JS object values not forwarded by parseDim / CSS_FN_RE do NOT strip root presentation opacity="0.2"
  assert.equal(objComment.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(objComment.attrs.get('style'), undefined);
  assert.equal(objComment.customPayload, '<svg opacity="0.2" style="opacity:0.5 /* c */"/>');

  assert.equal(objTrailingComment.styles.get(STYLE_KEY.opacity), undefined);
  assert.equal(objTrailingComment.attrs.get('style'), undefined);
  assert.equal(objTrailingComment.customPayload, '<svg opacity="0.2" style="opacity:0.5 !important /* c */"/>');

  // JS object value ending with `!important` IS forwarded to bake-css, so root opacity IS omitted
  assert.equal(objLeadingImpComment.attrs.get('style'), 'opacity:/* c */ 0.5 !important;');
  assert.equal(objLeadingImpComment.customPayload, '<svg/>');
  session.dispose();
});

test('SVG fill, stroke, className, and inline var() styles serialize cleanly into XML payload', () => {
  const { bn, session, apply } = createSession();
  apply(
    {
      op: 'create',
      id: 1,
      type: 'svg',
      props: {
        className: 'icon-primary',
        viewBox: '0 0 24 24',
        fill: 'var(--brand)',
        strokeWidth: 2,
        style: { stroke: 'var(--accent)', fillOpacity: 0.9 },
      },
    },
    {
      op: 'create',
      id: 2,
      type: 'path',
      props: {
        className: 'icon-leaf',
        d: 'M0 0h24v24H0z',
        style: { fill: 'var(--leaf)' },
      },
    },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  );
  const svgNode = bn.root().children[0];
  assert.equal(svgNode.attrs.get('style'), 'stroke:var(--accent);');
  assert.equal(
    svgNode.customPayload,
    '<svg class="icon-primary" viewBox="0 0 24 24" fill="var(--brand)" stroke-width="2" style="stroke:var(--accent);fill-opacity:0.9"><path class="icon-leaf" d="M0 0h24v24H0z" style="fill:var(--leaf)"/></svg>',
  );
  session.dispose();
});
