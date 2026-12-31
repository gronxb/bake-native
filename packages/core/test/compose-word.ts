// The native side of a text field while a Korean keyboard composes 한글: it keeps its own text, takes every value
// JavaScript sends, and calls JavaScript once per key, as the hosts do.
const KEYS = ['ㅎ', '하', '한', '한ㄱ', '한그', '한글'];

export function composeWord(bn, field, dispatch: (type: string, extra: string) => unknown) {
  let text = '';
  /** Values from JavaScript that differ from the field's text when they arrive. */
  const older: string[] = [];
  const { attr, customPayload } = bn;
  const take = (value: string) => {
    if (value === text) return;
    older.push(value);
    text = value;
  };
  bn.attr = (node, name, value) => {
    attr.call(bn, node, name, value);
    if (node === field && name === 'value') take(String(value));
  };
  bn.customPayload = (node, json) => {
    customPayload.call(bn, node, json);
    const value = node === field ? JSON.parse(json).value : undefined;
    if (value !== undefined) take(value);
  };
  const data = (value: string) => value.slice(value.startsWith('한') && value !== '한' ? 1 : 0);
  dispatch('compositionstart', JSON.stringify({ data: '' }));
  for (const value of KEYS) {
    if (value === '한ㄱ') {
      dispatch('compositionend', JSON.stringify({ data: '한' }));
      dispatch('compositionstart', JSON.stringify({ data: '' }));
    }
    text = value;
    dispatch(
      'input',
      JSON.stringify({ value, inputType: 'insertCompositionText', data: data(value), isComposing: true }),
    );
  }
  dispatch('compositionend', JSON.stringify({ data: '글' }));
  return { text, older };
}
