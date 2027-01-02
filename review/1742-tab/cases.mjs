// The smallest screen of each class. `dialog`: what a <dialog> does, in Chromium. `modal`: what a Modal has to do, when
// that is something else, because a Modal goes round at its end. run.mjs runs the <dialog> too and compares it.
const on = (at, act, to) => [{ at, do: act, ...(to && { to }) }];
const abcd = { modal: ['a', 'b', 'c', 'd'], page: ['p'] };
const buttons = { ...abcd, buttons: true };
const list = { modal: ['a', { rows: ['r0', 'r1', 'r2', 'r3'], cut: 2 }, 'z'], page: ['p'] };
const onlyList = { modal: [{ rows: ['r0', 'r1', 'r2'], cut: 2 }], page: ['p'] };
const around = { ...abcd, before: ['x'], after: ['y'] };
const T = ['Tab'], S = ['Shift+Tab'];
const c = (group, name, screen, from, keys, handlers, dialog, modal = dialog) => ({ group, name, screen, from, keys, handlers, dialog, modal });

export const cases = [
  c('issue', 'nothing', abcd, 'a', T, [], ['b']),
  c('issue', 'prevents', abcd, 'a', T, on('modal', 'prevent'), ['a']),
  c('issue', 'prevents and focuses c', abcd, 'a', T, on('modal', 'preventAndFocus', 'c'), ['c']),
  c('issue', 'focuses b', abcd, 'a', T, on('modal', 'focus', 'b'), ['c']),
  c('issue', 'a handler on document prevents', abcd, 'a', T, on('document', 'prevent'), ['a']),
  c('issue', 'goes round at the last', abcd, 'd', T, [], ['body'], ['a']),
  c('issue', 'goes round at the first', abcd, 'a', S, [], ['body'], ['d']),

  ...['b', 'modal', 'document', 'window'].map((at) => c('B1', `removes the focused field, in a handler on ${at}`, abcd, 'b', T, on(at, 'remove'), ['c'])),
  c('B1', 'removes the focused field, Shift+Tab', abcd, 'b', S, on('b', 'remove'), ['a']),
  c('B1', 'removes the last field: round', abcd, 'd', T, on('d', 'remove'), ['body'], ['a']),
  c('B1', 'takes the focus away with blur()', abcd, 'b', T, on('b', 'blur'), ['c']),
  c('B1', 'takes the focus away with blur(), Shift+Tab', abcd, 'c', S, on('c', 'blur'), ['b']),
  c('B1', 'hides the focused field', abcd, 'b', T, on('b', 'hide'), ['c']),
  c('B1', 'disables the focused button', buttons, 'b', T, on('b', 'disable'), ['c']),
  c('B1', 'disables the focused button, Shift+Tab', buttons, 'c', S, on('c', 'disable'), ['b']),
  c('B1', 'removes the focused field of a scrolled List', list, 'r1', T, on('r1', 'remove'), ['r2']),

  c('B2', 'stopPropagation in a scrolled List', list, 'a', Array(5).fill('Tab'), on('modal', 'stop'), ['r0', 'r1', 'r2', 'r3', 'z']),
  c('B2', 'stopPropagation, a row follows, nothing after the List', onlyList, 'r1', T, on('modal', 'stop'), ['r2']),
  c('B2', 'the same without stopPropagation', list, 'a', Array(5).fill('Tab'), [], ['r0', 'r1', 'r2', 'r3', 'z']),

  c('end', 'stopPropagation at the last, controls of the host page around', around, 'd', T, on('modal', 'stop'), ['body']),
  c('end', 'stopPropagation at the first, controls of the host page around', around, 'a', S, on('modal', 'stop'), ['body']),
  c('end', 'stopPropagation at the last, a second root', { ...abcd, root2: ['q'] }, 'd', T, on('modal', 'stop'), ['body']),

  c('roots', 'a root with a Modal inside the Modal of another root', { modal: ['a', 'b'], page: ['p'], inner: ['i', 'j', 'k'] }, 'i', ['Tab', 'Tab', 'Tab'], [], ['j', 'k', 'body'], ['j', 'k', 'i']),
  c('roots', 'two roots, the Modal of the second one has closed', { ...abcd, root2: ['q'], closed: ['i'] }, 'd', T, [], ['body'], ['a']),
  c('roots', 'the root is in an open shadow root', { ...abcd, shadow: 'open' }, 'a', ['Tab', 'Tab'], [], ['b', 'c']),
  c('focus', 'a handler gives the focus to a control of the host page', around, 'b', T, on('b', 'focus', 'y'), ['c']),
];
