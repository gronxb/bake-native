// The rule of #738 for one row, for run.mjs and android/judge.mjs. gate.py has the same rule; gate_test.py compares the two.
import { execFileSync } from "node:child_process";

const LIMIT = 3; // %, for the change, and points, for the width of the control
export const CONTROL = "CANNOT ANSWER (control)";

/** Whether old against old is steady enough: its 95 % range is at most 3 points wide, and within 3 % on both sides of 0. */
export const steady = (low, high) => high - low <= LIMIT && Math.max(-low, high) <= LIMIT;

/** For run.mjs: the commit itself. A branch or a short name could mean another one tomorrow. */
export function commitOf(repo, name) {
  if (!/^[0-9a-f]{40}$/.test(name)) throw new Error(`"${name}" is not a full commit`);
  execFileSync("git", ["-C", repo, "cat-file", "-e", `${name}:packages/core/src/style-order.js`]);
  return name;
}

/**
 * The whole 95 % range decides. A control that is not steady answers nothing: that is not a pass. The control is always in %; `limit` and `unit`
 * are those of the first range.
 */
export function verdictOf([low, high], [controlLow, controlHigh], limit = LIMIT, unit = "%") {
  if (!steady(controlLow, controlHigh)) return CONTROL;
  if (high <= limit) return "ok";
  return low > limit ? `ABOVE ${limit} ${unit}` : `CANNOT ANSWER (range crosses ${limit} ${unit})`;
}
