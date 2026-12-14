// Testing Library-style query engine over BakeNative's virtual SignalSession tree.
// Pure functions over `rootRec` + `context`: supports getBy / queryBy / getAllBy / queryAllBy / findBy / findAllBy.
import { waitFor } from './async.js';
import {
  accessibleNameOf,
  collectSubtreeText,
  currentCheckedOf,
  currentValueOf,
  formatNodeTree,
  headingLevelOf,
  isDisabledRec,
  isHiddenRec,
  roleOf,
  wrapTestNode,
} from './node.js';

function defaultNormalizer(text) {
  return String(text ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

function matchesText(actual, matcher, options = {}) {
  const normalizer = options.normalizer ?? defaultNormalizer;
  const normalized = normalizer(actual);
  if (typeof matcher === 'function') {
    return Boolean(matcher(normalized, actual));
  }
  if (matcher instanceof RegExp) {
    return matcher.test(normalized);
  }
  const expected = normalizer(String(matcher));
  const exact = options.exact !== false;
  return exact ? normalized === expected : normalized.toLowerCase().includes(expected.toLowerCase());
}

function collectElements(rootRec, includeSelf = false) {
  const out = [];
  function walk(rec) {
    if (!rec || rec.destroyed) return;
    if (rec.type !== '#text' && (includeSelf || rec !== rootRec)) {
      out.push(rec);
    }
    const children = rec.children ?? [];
    for (let i = 0; i < children.length; i++) walk(children[i]);
  }
  walk(rootRec);
  return out;
}

function getAttr(rec, name) {
  if (rec.props && rec.props[name] !== undefined && rec.props[name] !== null) return rec.props[name];
  const fromHandle = rec.handle?.attrs?.get(name);
  return fromHandle !== undefined ? fromHandle : undefined;
}

function formatQueryError(summary, rootRec) {
  const tree = formatNodeTree(rootRec, 0) || '<empty tree>';
  return new Error(`${summary}\n\nRendered tree:\n${tree}`);
}

function buildQueryFamily(name, matcherFn, getRootRec, context) {
  const queryAll = (matcher, options = {}) => {
    const rootRec = getRootRec();
    const matched = matcherFn(rootRec, matcher, options, context.session.rootRec);
    return matched.map((rec) => wrapTestNode(rec, context));
  };

  const getAll = (matcher, options = {}) => {
    const found = queryAll(matcher, options);
    if (found.length === 0) {
      throw formatQueryError(`Unable to find any elements ${name}: ${formatMatcher(matcher, options)}`, getRootRec());
    }
    return found;
  };

  const query = (matcher, options = {}) => {
    const found = queryAll(matcher, options);
    if (found.length > 1) {
      throw formatQueryError(
        `Found multiple elements (${found.length}) ${name}: ${formatMatcher(matcher, options)}`,
        getRootRec(),
      );
    }
    return found[0] ?? null;
  };

  const get = (matcher, options = {}) => {
    const found = query(matcher, options);
    if (!found) {
      throw formatQueryError(`Unable to find an element ${name}: ${formatMatcher(matcher, options)}`, getRootRec());
    }
    return found;
  };

  const find = (matcher, options = {}, waitOptions = {}) => waitFor(() => get(matcher, options), waitOptions);

  const findAll = (matcher, options = {}, waitOptions = {}) => waitFor(() => getAll(matcher, options), waitOptions);

  return { get, query, getAll, queryAll, find, findAll };
}

function formatMatcher(matcher, options) {
  const base = matcher instanceof RegExp ? String(matcher) : JSON.stringify(String(matcher));
  const extras = Object.entries(options ?? {})
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v instanceof RegExp ? String(v) : JSON.stringify(v)}`);
  return extras.length ? `${base} (${extras.join(', ')})` : base;
}

function matchByText(rootRec, matcher, options) {
  const elements = collectElements(rootRec);
  const matching = [];
  for (const rec of elements) {
    if (!options.includeHidden && isHiddenRec(rec)) continue;
    const text = collectSubtreeText(rec);
    if (!text) continue;
    if (!matchesText(text, matcher, options)) continue;
    // Prefer the most specific (leaf-most) element that holds the matching text, like Testing Library.
    const hasChildWithSameMatch = (rec.children ?? []).some(
      (c) =>
        !c.destroyed &&
        c.type !== '#text' &&
        (options.includeHidden || !isHiddenRec(c)) &&
        matchesText(collectSubtreeText(c), matcher, options),
    );
    if (!hasChildWithSameMatch) matching.push(rec);
  }
  return matching;
}

function matchByRole(rootRec, expectedRole, options, documentRoot) {
  const elements = collectElements(rootRec);
  const targetRole = String(expectedRole).toLowerCase();
  const out = [];
  for (const rec of elements) {
    if (!options.hidden && isHiddenRec(rec)) continue;
    const actualRole = roleOf(rec);
    if (actualRole !== targetRole) continue;
    if (options.name !== undefined) {
      const name = accessibleNameOf(rec, documentRoot ?? rootRec);
      if (!matchesText(name, options.name, options)) continue;
    }
    if (options.checked !== undefined) {
      if (currentCheckedOf(rec) !== options.checked) continue;
    }
    if (options.disabled !== undefined) {
      if (isDisabledRec(rec) !== options.disabled) continue;
    }
    if (options.selected !== undefined) {
      const sel = getAttr(rec, 'aria-selected');
      const isSel = sel === true || sel === 'true';
      if (isSel !== options.selected) continue;
    }
    if (options.expanded !== undefined) {
      const exp = getAttr(rec, 'aria-expanded');
      const isExp = exp === true || exp === 'true';
      if (isExp !== options.expanded) continue;
    }
    if (options.pressed !== undefined) {
      const pr = getAttr(rec, 'aria-pressed');
      const isPr = pr === true || pr === 'true';
      if (isPr !== options.pressed) continue;
    }
    if (options.level !== undefined) {
      if (headingLevelOf(rec) !== options.level) continue;
    }
    out.push(rec);
  }
  return out;
}

function matchByTestId(rootRec, matcher, options) {
  return collectElements(rootRec).filter((rec) => {
    const id = getAttr(rec, 'data-testid') ?? getAttr(rec, 'testID');
    return id !== undefined && matchesText(String(id), matcher, options);
  });
}

function matchByLabelText(rootRec, matcher, options) {
  const elements = collectElements(rootRec);
  const out = [];
  const seen = new Set();

  // 1. `<label htmlFor="...">` or wrapping `<label>`
  for (const rec of elements) {
    if (rec.type !== 'label') continue;
    if (!matchesText(collectSubtreeText(rec), matcher, options)) continue;
    const htmlFor = rec.props?.htmlFor ?? rec.props?.for ?? rec.handle?.attrs?.get('for');
    if (htmlFor) {
      const target = elements.find((e) => (e.props?.id ?? e.handle?.attrs?.get('id')) === htmlFor);
      if (target && !seen.has(target)) {
        seen.add(target);
        out.push(target);
      }
    } else {
      const nested = collectElements(rec).find((e) =>
        ['input', 'textarea', 'select', 'button', 'TextInput', 'bake-textinput', 'Switch', 'bake-switch'].includes(
          e.type,
        ),
      );
      if (nested && !seen.has(nested)) {
        seen.add(nested);
        out.push(nested);
      }
    }
  }

  // 2. Direct `aria-label` / `accessibilityLabel`
  for (const rec of elements) {
    if (seen.has(rec)) continue;
    const ariaLabel = getAttr(rec, 'aria-label') ?? getAttr(rec, 'accessibilityLabel');
    if (typeof ariaLabel === 'string' && matchesText(ariaLabel, matcher, options)) {
      seen.add(rec);
      out.push(rec);
    }
  }

  return out;
}

function matchByPlaceholderText(rootRec, matcher, options) {
  return collectElements(rootRec).filter((rec) => {
    const ph = getAttr(rec, 'placeholder');
    return typeof ph === 'string' && matchesText(ph, matcher, options);
  });
}

function matchByDisplayValue(rootRec, matcher, options) {
  return collectElements(rootRec).filter((rec) => {
    if (
      rec.type !== 'input' &&
      rec.type !== 'textarea' &&
      rec.type !== 'select' &&
      rec.type !== 'TextInput' &&
      rec.type !== 'bake-textinput'
    ) {
      return false;
    }
    return matchesText(currentValueOf(rec), matcher, options);
  });
}

/** Build the complete Testing Library query bag bound to a root node getter. */
export function createQueries(getRootRec, context) {
  const byText = buildQueryFamily('with text', matchByText, getRootRec, context);
  const byRole = buildQueryFamily('with role', matchByRole, getRootRec, context);
  const byTestId = buildQueryFamily('with testID', matchByTestId, getRootRec, context);
  const byLabelText = buildQueryFamily('with label', matchByLabelText, getRootRec, context);
  const byPlaceholderText = buildQueryFamily('with placeholder', matchByPlaceholderText, getRootRec, context);
  const byDisplayValue = buildQueryFamily('with display value', matchByDisplayValue, getRootRec, context);

  return {
    getByText: byText.get,
    queryByText: byText.query,
    getAllByText: byText.getAll,
    queryAllByText: byText.queryAll,
    findByText: byText.find,
    findAllByText: byText.findAll,

    getByRole: byRole.get,
    queryByRole: byRole.query,
    getAllByRole: byRole.getAll,
    queryAllByRole: byRole.queryAll,
    findByRole: byRole.find,
    findAllByRole: byRole.findAll,

    getByTestId: byTestId.get,
    queryByTestId: byTestId.query,
    getAllByTestId: byTestId.getAll,
    queryAllByTestId: byTestId.queryAll,
    findByTestId: byTestId.find,
    findAllByTestId: byTestId.findAll,

    getByLabelText: byLabelText.get,
    queryByLabelText: byLabelText.query,
    getAllByLabelText: byLabelText.getAll,
    queryAllByLabelText: byLabelText.queryAll,
    findByLabelText: byLabelText.find,
    findAllByLabelText: byLabelText.findAll,

    getByPlaceholderText: byPlaceholderText.get,
    queryByPlaceholderText: byPlaceholderText.query,
    getAllByPlaceholderText: byPlaceholderText.getAll,
    queryAllByPlaceholderText: byPlaceholderText.queryAll,
    findByPlaceholderText: byPlaceholderText.find,
    findAllByPlaceholderText: byPlaceholderText.findAll,

    getByDisplayValue: byDisplayValue.get,
    queryByDisplayValue: byDisplayValue.query,
    getAllByDisplayValue: byDisplayValue.getAll,
    queryAllByDisplayValue: byDisplayValue.queryAll,
    findByDisplayValue: byDisplayValue.find,
    findAllByDisplayValue: byDisplayValue.findAll,
  };
}

/** Scope queries to the subtree of a specific `TestNode`. */
export function within(node) {
  if (!node || !node._rec || !node._context) {
    throw new Error('within(node): expected a TestNode returned by a BakeNative test query.');
  }
  return createQueries(() => node._rec, node._context);
}
