import { expect, test } from 'vitest';
import { webSourceOrder } from './style-order.js';

test('a style that is ordered twice has the texts of the first time', () => {
  const once = webSourceOrder({ padding: 5, paddingTop: '3px' });
  expect(once).toEqual({
    padding: '5px/*padding:5px;paddingTop:3px*/',
    paddingTop: '3px/*padding:5px;paddingTop:3px*/',
  });
  expect(webSourceOrder({ ...once })).toEqual(once);
});
