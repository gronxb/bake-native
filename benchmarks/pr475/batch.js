// Copied into core only for the two unbaked update fixtures.
const GROUP = 64;
const N = 16 * GROUP;
const WARM = GROUP;
const apply = new Float64Array(N + WARM);
const commit = new Float64Array(N + WARM);
let batches = 0;
let commits = 0;
let active = false;
let invalid = false;

/** @param {number} start @param {number} end @param {{op:string,props:{value:string}}[]} commands */
export function endBatch(start, end, commands) {
  if (!active) return;
  apply[batches++] = end - start;
  const op = commands[0];
  if (commands.length !== 1 || op.op !== 'update' || op.props.value !== expected) invalid = true;
}

/** @param {number} start @param {number} end @param {{layoutMs:number}} stats */
export function endCommit(start, end, stats) {
  if (!active) return;
  commit[commits++] = end - start;
  if (stats.layoutMs !== 0) invalid = true;
}

let expected = '';
/** @param {Float64Array} samples */
function groups(samples) {
  const result = [];
  for (let i = WARM; i < samples.length; i += GROUP) {
    let sum = 0;
    for (let j = i; j < i + GROUP; j++) sum += samples[j];
    result.push(sum);
  }
  return result;
}

/** @param {(props:{label:string})=>void} render */
export function run475(render) {
  let resolution = Infinity;
  let prev = performance.now();
  for (let i = 0; i < 10000; i++) {
    const now = performance.now();
    if (now > prev) resolution = Math.min(resolution, now - prev);
    prev = now;
  }
  active = true;
  for (let i = 0; i < N + WARM; i++) {
    expected = i % 2 ? '1000' : '1001';
    render({ label: expected });
    if (batches !== i + 1 || commits !== i + 1) invalid = true;
  }
  active = false;
  console.log(
    'PR475 ' +
      JSON.stringify({
        resolution,
        invalid,
        batches,
        commits,
        apply: groups(apply),
        commit: groups(commit),
      }),
  );
}
