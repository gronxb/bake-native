export const offers = ['Cedar desk', 'Glass vase', 'Linen throw', 'Clay bowl', 'Reading lamp', 'Oak chair'];

export function createRotation(show, advance) {
  let timer;
  let history = '';
  let settled = 0;
  let last = 0;
  let peak = 0;
  let direction = '';
  function pause() {
    clearInterval(timer);
    timer = undefined;
  }
  function start() {
    pause();
    timer = setInterval(advance, 1000);
    return pause;
  }
  return {
    start,
    begin() {
      pause();
      history = history.endsWith('lift') ? history + ' drag' : 'drag';
      show(history);
    },
    move(x) {
      peak = Math.max(peak, x);
      if (x !== last) {
        const next = x > last ? '→' : '←';
        if (!direction.endsWith(next)) direction += next;
      }
      last = x;
    },
    lift() {
      history += timer === undefined ? ' lift' : ' playing';
      show(history);
    },
    rest(x) {
      show(++settled + ' · ' + history + ' rest ' + Math.round(x) + ' ' + direction + ' peak ' + Math.round(peak));
      direction = '';
      peak = last = x;
      history = '';
      start();
    },
  };
}
